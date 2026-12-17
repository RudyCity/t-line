//! Cross-process Brain session write lock.
//!
//! Mirrors `brainSessionLock.ts`: an exclusive `.brain-write.lock` created with
//! `create_new`, and stale reclamation only when the recording process is
//! provably gone.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use ring::rand::{SecureRandom, SystemRandom};
use serde_json::json;

const LOCK_FILE: &str = ".brain-write.lock";
const STALE_GRACE: Duration = Duration::from_secs(5);

#[derive(Debug, thiserror::Error)]
pub enum LockError {
    #[error("Brain session is being modified by another process.")]
    Busy,
    #[error("Unsafe Brain lock.")]
    Unsafe,
    #[error("Brain lock could not be created: {0}")]
    Io(String),
}

pub struct BrainSessionLock {
    path: PathBuf,
    marker: String,
}

impl BrainSessionLock {
    /// Acquire the write lock for a session directory.
    pub fn acquire(dir: &Path) -> Result<Self, LockError> {
        let path = dir.join(LOCK_FILE);
        let marker = random_marker();

        match create_lock(&path, &marker) {
            Ok(()) => Ok(Self { path, marker }),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                let metadata = fs::symlink_metadata(&path).map_err(|_| LockError::Unsafe)?;
                if metadata.file_type().is_symlink() || !metadata.is_file() {
                    return Err(LockError::Unsafe);
                }

                let owner_pid = fs::read_to_string(&path)
                    .ok()
                    .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
                    .and_then(|value| value.get("pid").and_then(|pid| pid.as_u64()))
                    .unwrap_or(0);

                let age = metadata
                    .modified()
                    .ok()
                    .and_then(|modified| SystemTime::now().duration_since(modified).ok())
                    .unwrap_or_default();

                if age < STALE_GRACE || process_alive(owner_pid) {
                    return Err(LockError::Busy);
                }

                // The owner is provably gone; reclaim and retry once.
                let _ = fs::remove_file(&path);
                create_lock(&path, &marker).map_err(|error| LockError::Io(error.to_string()))?;
                Ok(Self { path, marker })
            }
            Err(error) => Err(LockError::Io(error.to_string())),
        }
    }
}

fn create_lock(path: &Path, marker: &str) -> std::io::Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;

    let payload = json!({
        "pid": std::process::id(),
        "marker": marker,
        "acquiredAt": now_millis(),
    })
    .to_string();

    file.write_all(payload.as_bytes())?;
    file.sync_all()?;
    Ok(())
}

impl Drop for BrainSessionLock {
    fn drop(&mut self) {
        // Only remove the lock when we still own it.
        let owned = fs::read_to_string(&self.path)
            .ok()
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|value| value.get("marker").and_then(|marker| marker.as_str()).map(|m| m == self.marker))
            .unwrap_or(false);

        if owned {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn random_marker() -> String {
    let mut buffer = [0u8; 16];
    let _ = SystemRandom::new().fill(&mut buffer);
    buffer.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

fn process_alive(pid: u64) -> bool {
    if pid == 0 || pid > u32::MAX as u64 {
        return true;
    }

    let mut system = sysinfo::System::new();
    system.refresh_processes();
    system.process(sysinfo::Pid::from_u32(pid as u32)).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn acquires_and_releases_the_lock() {
        let dir = std::env::temp_dir().join(format!("tline-lock-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let guard = BrainSessionLock::acquire(&dir).expect("first lock");
        assert!(dir.join(LOCK_FILE).exists());
        assert!(matches!(
            BrainSessionLock::acquire(&dir),
            Err(LockError::Busy)
        ));

        drop(guard);
        assert!(!dir.join(LOCK_FILE).exists());
        assert!(BrainSessionLock::acquire(&dir).is_ok());

        let _ = fs::remove_dir_all(&dir);
    }
}
