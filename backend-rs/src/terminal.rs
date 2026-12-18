//! PTY-backed terminal sessions.
//!
//! Mirrors `backend/src/terminalManager.ts` for the local (non-SSH) cases:
//! shell selection, a rolling replay buffer, a batched output fan-out to
//! subscribed sockets, resize, and removal.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use tokio::sync::mpsc::UnboundedSender;

use crate::git;

/// Cap for the replay buffer, in bytes of UTF-8 text.
const OUTPUT_BUFFER_LIMIT: usize = 200_000;
/// Coalesce bursts of PTY output into one socket message.
const FLUSH_INTERVAL: Duration = Duration::from_millis(8);

pub const DEFAULT_COLS: u16 = 80;
pub const DEFAULT_ROWS: u16 = 24;

pub struct Session {
    id: String,
    pub pid: Option<u32>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    writer: Mutex<Box<dyn Write + Send>>,
    output: Mutex<String>,
    subscribers: Mutex<Vec<UnboundedSender<String>>>,
    alive: AtomicBool,
    shell_type: String,
    cwd: String,
    size: Mutex<(u16, u16)>,
}

impl Session {
    pub fn shell_type(&self) -> &str {
        &self.shell_type
    }

    pub fn cwd(&self) -> &str {
        &self.cwd
    }

    pub fn size(&self) -> (u16, u16) {
        *self.size.lock().expect("pty size lock")
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::Relaxed)
    }

    pub fn write(&self, data: &str) {
        if let Ok(mut writer) = self.writer.lock() {
            let _ = writer.write_all(data.as_bytes());
            let _ = writer.flush();
        }
    }

    pub fn resize(&self, cols: u16, rows: u16) -> bool {
        if cols == 0 || rows == 0 {
            return false;
        }
        let Ok(master) = self.master.lock() else {
            return false;
        };
        let Some(master) = master.as_ref() else {
            return false;
        };

        let ok = master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .is_ok();

        if ok {
            *self.size.lock().expect("pty size lock") = (cols, rows);
        }
        ok
    }

    /// Register a subscriber and hand back both ends: the sender is the handle
    /// needed to unsubscribe later, the receiver belongs to the socket task.
    pub fn subscribe(
        &self,
    ) -> (
        UnboundedSender<String>,
        tokio::sync::mpsc::UnboundedReceiver<String>,
    ) {
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel::<String>();
        self.subscribers
            .lock()
            .expect("subscriber lock")
            .push(sender.clone());
        (sender, receiver)
    }

    /// Number of live fan-out targets. Used by tests to prove that a repeated
    /// `init` replaces a subscription instead of adding a second one.
    #[cfg(test)]
    pub fn subscriber_count(&self) -> usize {
        self.subscribers.lock().expect("subscriber lock").len()
    }

    pub fn unsubscribe(&self, sender: &UnboundedSender<String>) {
        self.subscribers
            .lock()
            .expect("subscriber lock")
            .retain(|existing| !existing.same_channel(sender));
    }

    fn broadcast(&self, payload: String) {
        let mut subscribers = self.subscribers.lock().expect("subscriber lock");
        subscribers.retain(|sender| sender.send(payload.clone()).is_ok());
    }

    fn append_output(&self, chunk: &str) {
        let mut buffer = self.output.lock().expect("output lock");
        buffer.push_str(chunk);
        if buffer.len() > OUTPUT_BUFFER_LIMIT {
            let cut = buffer.len() - OUTPUT_BUFFER_LIMIT;
            let boundary = buffer[cut..]
                .find('\n')
                .map(|offset| cut + offset + 1)
                .unwrap_or(cut);
            *buffer = buffer[boundary..].to_string();
        }
    }

    pub fn output_buffer(&self) -> String {
        self.output.lock().expect("output lock").clone()
    }

    pub fn snapshot(&self) -> Value {
        let (cols, rows) = self.size();
        json!({
            "id": self.id,
            "pid": self.pid,
            "shellType": self.shell_type,
            "cwd": self.cwd,
            "cols": cols,
            "rows": rows,
            "isAlive": self.is_alive(),
        })
    }

    fn shutdown(&self) {
        if !self.alive.swap(false, Ordering::SeqCst) {
            return;
        }
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
        self.broadcast(json!({ "type": "exit", "id": self.id, "code": 0 }).to_string());
    }
}

pub struct TerminalManager {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TerminalManager {
    pub fn new() -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
        }
    }

    pub fn get(&self, id: &str) -> Option<Arc<Session>> {
        self.sessions
            .lock()
            .expect("sessions lock")
            .get(id)
            .cloned()
    }

    pub fn list(&self) -> Vec<Value> {
        self.sessions
            .lock()
            .expect("sessions lock")
            .values()
            .map(|session| session.snapshot())
            .collect()
    }

    pub fn remove(&self, id: &str) {
        let session = self.sessions.lock().expect("sessions lock").remove(id);
        if let Some(session) = session {
            session.shutdown();
        }
    }

    pub fn create(
        &self,
        id: &str,
        cwd: &str,
        cols: u16,
        rows: u16,
        shell_type: &str,
    ) -> Result<Arc<Session>, String> {
        if let Some(existing) = self.get(id) {
            if existing.is_alive() {
                existing.resize(cols.max(1), rows.max(1));
                return Ok(existing);
            }
            self.remove(id);
        }

        let (shell, args) = resolve_shell(shell_type);
        let working_dir = if cwd.is_empty() {
            crate::auth::home_dir()
        } else {
            PathBuf::from(git::normalize_path(cwd))
        };

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("failed to open pty: {error}"))?;

        let mut command = CommandBuilder::new(&shell);
        for arg in &args {
            command.arg(arg);
        }
        command.cwd(&working_dir);

        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| format!("failed to spawn {shell}: {error}"))?;
        drop(pair.slave);

        let pid = child.process_id();
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| format!("failed to clone pty reader: {error}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| format!("failed to take pty writer: {error}"))?;

        let session = Arc::new(Session {
            id: id.to_string(),
            pid,
            master: Mutex::new(Some(pair.master)),
            child: Mutex::new(child),
            writer: Mutex::new(writer),
            output: Mutex::new(String::new()),
            subscribers: Mutex::new(Vec::new()),
            alive: AtomicBool::new(true),
            shell_type: shell_type.to_string(),
            cwd: working_dir.to_string_lossy().to_string(),
            size: Mutex::new((cols.max(1), rows.max(1))),
        });

        self.sessions
            .lock()
            .expect("sessions lock")
            .insert(id.to_string(), session.clone());

        spawn_reader(session.clone(), reader);
        Ok(session)
    }
}

/// Pump PTY output into the session with a small coalescing window.
fn spawn_reader(session: Arc<Session>, mut reader: Box<dyn Read + Send>) {
    let session_for_thread = session.clone();
    let id = session.id.clone();

    std::thread::spawn(move || {
        let mut buffer = [0u8; 8192];
        let mut pending = String::new();
        let mut last_flush = Instant::now();

        loop {
            match reader.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    let chunk = String::from_utf8_lossy(&buffer[..read]).to_string();
                    session_for_thread.append_output(&chunk);
                    pending.push_str(&chunk);

                    if last_flush.elapsed() >= FLUSH_INTERVAL {
                        let payload =
                            json!({ "type": "data", "id": id, "data": pending }).to_string();
                        session_for_thread.broadcast(payload);
                        pending.clear();
                        last_flush = Instant::now();
                    }
                }
            }
        }

        if !pending.is_empty() {
            let payload = json!({ "type": "data", "id": id, "data": pending }).to_string();
            session_for_thread.broadcast(payload);
        }

        session_for_thread.alive.store(false, Ordering::SeqCst);
        session_for_thread.broadcast(json!({ "type": "exit", "id": id, "code": 0 }).to_string());
    });
}

/// Shell selection rules from `createTerminal`, minus the SSH branch.
pub fn resolve_shell(shell_type: &str) -> (String, Vec<String>) {
    let requested = shell_type.trim().to_lowercase();

    if cfg!(windows) {
        if let Some(custom) = requested.strip_prefix("custom:") {
            let path = shell_type.trim_start_matches(|c: char| c != ':').trim_start_matches(':').trim();
            if !custom.is_empty() {
                return (path.to_string(), Vec::new());
            }
        }

        match requested.as_str() {
            "gitbash" | "bash" | "bash.exe" | "git-bash" | "sh" => {
                (git_bash_path(), vec!["--login".to_string(), "-i".to_string()])
            }
            "cmd" | "cmd.exe" => ("cmd.exe".to_string(), vec!["/k".to_string()]),
            "wsl" => ("wsl.exe".to_string(), Vec::new()),
            _ => ("powershell.exe".to_string(), vec!["-NoLogo".to_string()]),
        }
    } else {
        let shell = match requested.as_str() {
            "cmd" => "sh",
            _ => "bash",
        };
        (shell.to_string(), Vec::new())
    }
}

fn git_bash_path() -> String {
    let candidates = [
        PathBuf::from(r"C:\Program Files\Git\bin\bash.exe"),
        PathBuf::from(r"C:\Program Files\Git\git-bash.exe"),
        crate::auth::home_dir().join(r"AppData\Local\Programs\Git\bin\bash.exe"),
    ];

    for candidate in candidates {
        if candidate.exists() {
            return candidate.to_string_lossy().to_string();
        }
    }

    "bash.exe".to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_shells_like_the_typescript_manager() {
        let (powershell, args) = resolve_shell("");
        if cfg!(windows) {
            assert_eq!(powershell, "powershell.exe");
            assert!(args.contains(&"-NoLogo".to_string()));
        } else {
            assert_eq!(powershell, "bash");
        }

        let (cmd, args) = resolve_shell("cmd");
        if cfg!(windows) {
            assert_eq!(cmd, "cmd.exe");
            assert_eq!(args, vec!["/k".to_string()]);
        } else {
            assert_eq!(cmd, "sh");
        }
    }

    #[test]
    fn unsubscribe_detaches_exactly_one_subscriber() {
        let manager = TerminalManager::new();
        let shell = if cfg!(windows) { "cmd" } else { "bash" };
        let session = manager.create("sub1", "", 80, 24, shell).expect("pty");

        let (first, mut first_rx) = session.subscribe();
        let (_second, mut second_rx) = session.subscribe();
        assert_eq!(session.subscriber_count(), 2);

        // Let the shell's own startup output drain so the assertion below can
        // only be satisfied by the broadcast under test.
        std::thread::sleep(Duration::from_millis(300));
        while first_rx.try_recv().is_ok() {}
        while second_rx.try_recv().is_ok() {}

        session.unsubscribe(&first);
        assert_eq!(session.subscriber_count(), 1);
        session.broadcast("tline-broadcast-probe".to_string());
        std::thread::sleep(Duration::from_millis(50));

        let mut detached_saw_probe = false;
        while let Ok(payload) = first_rx.try_recv() {
            if payload.contains("tline-broadcast-probe") {
                detached_saw_probe = true;
            }
        }
        let mut attached_saw_probe = false;
        while let Ok(payload) = second_rx.try_recv() {
            if payload.contains("tline-broadcast-probe") {
                attached_saw_probe = true;
            }
        }

        assert!(
            !detached_saw_probe,
            "an unsubscribed socket must stop receiving PTY output"
        );
        assert!(
            attached_saw_probe,
            "the remaining subscriber must still receive PTY output"
        );

        manager.remove("sub1");
    }

    #[test]
    fn spawns_a_terminal_and_captures_output() {
        let manager = TerminalManager::new();
        let shell = if cfg!(windows) { "cmd" } else { "bash" };
        let session = manager.create("t1", "", 80, 24, shell).expect("pty");

        // Give the shell a moment to start, then run a command that prints a marker.
        std::thread::sleep(Duration::from_millis(400));
        let command = if cfg!(windows) {
            "echo TLINE_PTY_OK\r\n"
        } else {
            "echo TLINE_PTY_OK\n"
        };
        session.write(command);

        let mut found = false;
        for _ in 0..40 {
            std::thread::sleep(Duration::from_millis(100));
            if session.output_buffer().contains("TLINE_PTY_OK") {
                found = true;
                break;
            }
        }

        assert!(found, "expected marker in PTY output");
        assert!(manager.get("t1").is_some());
        assert_eq!(manager.list().len(), 1);

        manager.remove("t1");
        assert!(manager.get("t1").is_none());
    }
}
