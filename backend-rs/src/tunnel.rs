//! Cloudflare tunnel lifecycle.
//!
//! Mirrors `backend/src/tunnelManager.ts`: one "t-line" tunnel plus per-port
//! custom tunnels, each backed by a `cloudflared` child process whose stderr is
//! scanned for the quick-tunnel URL. Only child processes this module spawned
//! are ever killed.

use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TunnelKind {
    None,
    Quick,
    Token,
}

impl TunnelKind {
    fn as_str(&self) -> &'static str {
        match self {
            TunnelKind::Quick => "quick",
            TunnelKind::Token => "token",
            TunnelKind::None => "none",
        }
    }
}

pub(crate) struct Slot {
    child: Option<tokio::process::Child>,
    url: Option<String>,
    kind: TunnelKind,
    error: Option<String>,
    port: Option<u16>,
}

impl Slot {
    fn idle() -> Self {
        Self {
            child: None,
            url: None,
            kind: TunnelKind::None,
            error: None,
            port: None,
        }
    }

    fn status(&self) -> Value {
        json!({
            "active": self.child.is_some(),
            "url": self.url,
            "type": self.kind.as_str(),
            "error": self.error,
            "port": self.port,
        })
    }
}

pub struct TunnelManager {
    tline: Arc<Mutex<Slot>>,
    customs: Mutex<HashMap<u16, Arc<Mutex<Slot>>>>,
}

impl Default for TunnelManager {
    fn default() -> Self {
        Self::new()
    }
}

impl TunnelManager {
    pub fn new() -> Self {
        Self {
            tline: Arc::new(Mutex::new(Slot::idle())),
            customs: Mutex::new(HashMap::new()),
        }
    }

    pub(crate) fn slot_for_custom(&self, port: u16) -> Arc<Mutex<Slot>> {
        let mut customs = self.customs.lock().expect("tunnel map lock");
        customs
            .entry(port)
            .or_insert_with(|| Arc::new(Mutex::new(Slot::idle())))
            .clone()
    }

    pub fn status(&self) -> Value {
        let tline = self.tline.lock().expect("tunnel lock").status();
        let customs: Vec<Value> = self
            .customs
            .lock()
            .expect("tunnel map lock")
            .values()
            .map(|slot| slot.lock().expect("tunnel lock").status())
            .collect();

        json!({ "tline": tline, "customs": customs })
    }

    pub fn stop_custom(&self, port: u16) {
        if let Some(slot) = self.customs.lock().expect("tunnel map lock").remove(&port) {
            stop_slot(&slot);
        }
    }

    pub(crate) fn tline_slot(&self) -> Arc<Mutex<Slot>> {
        self.tline.clone()
    }

    pub(crate) fn start_quick(&self, slot: &Arc<Mutex<Slot>>, port: u16) -> Result<(), String> {
        stop_slot(slot);

        let mut child = tokio::process::Command::new("cloudflared")
            .args(vec![
                "tunnel".to_string(),
                "--url".to_string(),
                format!("http://localhost:{port}"),
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .stdin(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;

        let stderr = child.stderr.take();
        {
            let mut state = slot.lock().expect("tunnel lock");
            state.kind = TunnelKind::Quick;
            state.url = None;
            state.error = None;
            state.port = Some(port);
            state.child = Some(child);
        }

        watch_stderr(slot.clone(), stderr);
        watch_exit(slot.clone());
        Ok(())
    }

    pub(crate) fn start_token(&self, slot: &Arc<Mutex<Slot>>, token: &str) -> Result<(), String> {
        stop_slot(slot);

        let mut child = tokio::process::Command::new("cloudflared")
            .args(vec![
                "tunnel".to_string(),
                "run".to_string(),
                "--token".to_string(),
                token.to_string(),
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .stdin(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;

        let stderr = child.stderr.take();
        {
            let mut state = slot.lock().expect("tunnel lock");
            state.kind = TunnelKind::Token;
            state.url = Some("Managed by Cloudflare Panel (Token Tunnel)".to_string());
            state.error = None;
            state.port = None;
            state.child = Some(child);
        }

        watch_stderr(slot.clone(), stderr);
        watch_exit(slot.clone());
        Ok(())
    }

    pub fn is_cloudflared_installed(&self) -> bool {
        std::process::Command::new("cloudflared")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    /// Spawn an arbitrary child into a slot. Used by tests to exercise the
    /// stderr parser and the exit watcher with a real process.
    #[cfg(test)]
    fn start_test_command(&self, slot: &Arc<Mutex<Slot>>, program: &str, args: &[&str]) -> Result<(), String> {
        stop_slot(slot);

        let mut child = tokio::process::Command::new(program)
            .args(args)
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .stdin(Stdio::null())
            .spawn()
            .map_err(|error| error.to_string())?;

        let stderr = child.stderr.take();
        {
            let mut state = slot.lock().expect("tunnel lock");
            state.kind = TunnelKind::Quick;
            state.child = Some(child);
        }

        watch_stderr(slot.clone(), stderr);
        watch_exit(slot.clone());
        Ok(())
    }
}

fn stop_slot(slot: &Arc<Mutex<Slot>>) {
    let mut state = slot.lock().expect("tunnel lock");
    if let Some(mut child) = state.child.take() {
        if let Err(error) = child.start_kill() {
            tracing::warn!(%error, "failed to stop tunnel child");
        }
    }
    state.url = None;
    state.kind = TunnelKind::None;
}

fn watch_stderr(slot: Arc<Mutex<Slot>>, stderr: Option<tokio::process::ChildStderr>) {
    let Some(stderr) = stderr else {
        return;
    };

    tokio::spawn(async move {
        use tokio::io::AsyncBufReadExt;
        let mut lines = tokio::io::BufReader::new(stderr).lines();

        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(url) = extract_quick_url(&line) {
                let mut state = slot.lock().expect("tunnel lock");
                if state.child.is_some() {
                    state.url = Some(url);
                }
            }
            if line.contains("Error") {
                let mut state = slot.lock().expect("tunnel lock");
                state.error = Some(line.trim().to_string());
            }
        }
    });
}

fn watch_exit(slot: Arc<Mutex<Slot>>) {
    tokio::spawn(async move {
        // Poll the slot for an exited child without holding the lock across await.
        loop {
            tokio::time::sleep(Duration::from_millis(250)).await;

            let exited = {
                let mut state = slot.lock().expect("tunnel lock");
                match state.child.as_mut() {
                    None => true,
                    Some(child) => match child.try_wait() {
                        Ok(Some(_)) => {
                            state.child = None;
                            state.url = None;
                            state.kind = TunnelKind::None;
                            true
                        }
                        Ok(None) => false,
                        Err(_) => true,
                    },
                }
            };

            if exited {
                return;
            }
        }
    });
}

/// Extract a `https://<name>.trycloudflare.com` URL from a log line.
pub fn extract_quick_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let rest = &line[start..];
    let end = rest
        .find(|character: char| character.is_whitespace() || character == '"' || character == '\'')
        .unwrap_or(rest.len());
    let candidate = &rest[..end];

    if candidate.ends_with(".trycloudflare.com") && candidate.len() > "https://".len() {
        Some(candidate.to_string())
    } else {
        None
    }
}

pub async fn tunnel_status(State(app): State<Arc<AppState>>) -> Json<Value> {
    Json(app.tunnels.status())
}

pub async fn tunnel_start(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    if !app.tunnels.is_cloudflared_installed() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({
                "error": "cloudflared is not installed or not in system PATH. Please install it to use tunnels."
            })),
        )
            .into_response();
    }

    let kind = body.get("type").and_then(|value| value.as_str()).unwrap_or_default();
    let token = body.get("token").and_then(|value| value.as_str()).unwrap_or_default();
    let target = body.get("target").and_then(|value| value.as_str()).unwrap_or_default();
    let custom_port = body.get("port").and_then(|value| value.as_u64());

    let is_custom = target == "custom";
    if is_custom && custom_port.is_none() {
        return bad_request("Port is required for custom port tunnel.");
    }

    if kind == "token" && token.is_empty() {
        return bad_request("Token is required for named tunnels.");
    }

    let (slot, label) = if is_custom {
        let port = custom_port.unwrap_or(0) as u16;
        (app.tunnels.slot_for_custom(port), format!("port {port}"))
    } else {
        (app.tunnels.tline_slot(), "t-line".to_string())
    };

    let result = match kind {
        "quick" => {
            let port = custom_port.unwrap_or(0) as u16;
            app.tunnels.start_quick(&slot, port)
        }
        "token" => app.tunnels.start_token(&slot, token),
        _ => return bad_request("Invalid tunnel type."),
    };

    match result {
        Ok(()) => Json(json!({
            "success": true,
            "message": if kind == "quick" {
                format!("Quick tunnel starting for {label}...")
            } else {
                format!("Token-based tunnel starting for {label}...")
            },
        }))
        .into_response(),
        Err(error) => bad_request(&error),
    }
}

pub async fn tunnel_stop(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let target = body.get("target").and_then(|value| value.as_str()).unwrap_or_default();

    if target == "custom" {
        let Some(port) = body.get("port").and_then(|value| value.as_u64()) else {
            return bad_request("Port is required to stop custom tunnel.");
        };
        app.tunnels.stop_custom(port as u16);
        return Json(json!({
            "success": true,
            "message": format!("Tunnel for port {port} stopped."),
        }))
        .into_response();
    }

    let slot = app.tunnels.tline_slot();
    {
        let mut state = slot.lock().expect("tunnel lock");
        if let Some(mut child) = state.child.take() {
            if let Err(error) = child.start_kill() {
                tracing::warn!(%error, "failed to stop t-line tunnel child");
            }
        }
        state.url = None;
        state.kind = TunnelKind::None;
    }

    Json(json!({ "success": true, "message": "Tunnel for t-line stopped." })).into_response()
}

fn bad_request(message: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": message })),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_quick_tunnel_urls() {
        let line = "2026-12-17T05:00:00Z INF |  https://brave-otter-blue.trycloudflare.com  |";
        assert_eq!(
            extract_quick_url(line).as_deref(),
            Some("https://brave-otter-blue.trycloudflare.com")
        );

        assert_eq!(
            extract_quick_url(r#"visit "https://x.trycloudflare.com" now"#).as_deref(),
            Some("https://x.trycloudflare.com")
        );

        assert_eq!(extract_quick_url("no url here"), None);
        assert_eq!(extract_quick_url("https://example.com"), None);
    }

    #[tokio::test]
    async fn tracks_a_real_child_process_and_parses_its_url() {
        let manager = TunnelManager::new();
        let slot = manager.tline_slot();

        #[cfg(windows)]
        let (program, args) = (
            "cmd",
            vec![
                "/c",
                "echo https://fake-child.trycloudflare.com 1>&2 & timeout /t 20 >nul",
            ],
        );
        #[cfg(not(windows))]
        let (program, args) = (
            "sh",
            vec![
                "-c",
                "echo https://fake-child.trycloudflare.com 1>&2; sleep 20",
            ],
        );

        manager
            .start_test_command(&slot, program, &args)
            .expect("spawn test child");

        let mut url = None;
        for _ in 0..40 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let state = slot.lock().expect("tunnel lock");
            if state.url.is_some() {
                url = state.url.clone();
                break;
            }
        }

        assert_eq!(
            url.as_deref(),
            Some("https://fake-child.trycloudflare.com"),
            "stderr URL should be captured"
        );

        let status = manager.status();
        assert_eq!(status["tline"]["active"], true);
        assert_eq!(status["tline"]["type"], "quick");

        manager.stop_custom(0);
        {
            let mut state = slot.lock().expect("tunnel lock");
            if let Some(mut child) = state.child.take() {
                let _ = child.kill();
            }
            state.url = None;
            state.kind = TunnelKind::None;
        }
        assert_eq!(manager.status()["tline"]["active"], false);
    }
}
