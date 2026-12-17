//! SuperAgent runtime target selection and Core ownership verification.
//!
//! Mirrors `superAgentRuntimeTarget.ts`, `superAgentCoreOwnership.ts`,
//! `superAgentPortProbe.ts` and `coreReconnectSafety.ts`: selection is fixed at
//! backend startup, a testing target must be an existing non-linked staging
//! profile owned by an authenticated supervisor, and an occupied port is never
//! killed or adopted.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

pub const DEFAULT_CORE_PORT: u16 = 7888;
const PROTECTED_PORTS: [u16; 4] = [6759, 6789, 7888, 9877];
const STAGING_DIR: &str = ".superagent-local-staging";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeTarget {
    pub selected: &'static str,
    pub core_port: u16,
    pub owner_mode: &'static str,
    pub auto_start_core_allowed: bool,
    pub temporary: bool,
}

impl RuntimeTarget {
    pub fn to_json(&self) -> Value {
        json!({
            "selected": self.selected,
            "corePort": self.core_port,
            "ownerMode": self.owner_mode,
            "startupOnly": true,
            "backendCount": 1,
            "autoStartCoreAllowed": self.auto_start_core_allowed,
            "temporary": self.temporary,
        })
    }
}

pub fn resolve_core_port(raw: Option<&str>) -> Result<u16, String> {
    match raw.map(|value| value.trim()).filter(|value| !value.is_empty()) {
        None => Ok(DEFAULT_CORE_PORT),
        Some(value) => {
            let port = value
                .parse::<u16>()
                .map_err(|_| "Invalid SuperAgent Core port".to_string())?;
            if port == 0 {
                return Err("Invalid SuperAgent Core port".to_string());
            }
            Ok(port)
        }
    }
}

pub fn resolve_runtime_target(
    get: impl Fn(&str) -> Option<String>,
    stage_root: &Path,
) -> Result<RuntimeTarget, String> {
    let raw = get("TLINE_SUPERAGENT_RUNTIME").map(|value| value.trim().to_string());
    if let Some(value) = raw.as_deref() {
        if value != "primary" && value != "testing" {
            return Err("Unsupported SuperAgent runtime target".to_string());
        }
    }

    let owner_mode = get("TLINE_SUPERAGENT_OWNER_MODE")
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "legacy".to_string());
    let port = resolve_core_port(get("TLINE_SUPERAGENT_CORE_PORT").as_deref())?;
    let testing = raw.as_deref() == Some("testing")
        || (raw.is_none() && owner_mode == "supervised-external");

    if !testing {
        if let Some(profile) = get("SUPERAGENT_CONFIG_DIR") {
            let profile = PathBuf::from(profile);
            if profile.is_absolute() && is_under(&profile, stage_root) {
                return Err("Primary runtime cannot use a staging data profile".to_string());
            }
        }
        if owner_mode != "legacy" {
            return Err(
                "Primary runtime must not be reclassified as an external test owner".to_string(),
            );
        }
        return Ok(RuntimeTarget {
            selected: "primary",
            core_port: port,
            owner_mode: "legacy",
            auto_start_core_allowed: port == DEFAULT_CORE_PORT,
            temporary: false,
        });
    }

    if owner_mode != "supervised-external" || PROTECTED_PORTS.contains(&port) {
        return Err("Test runtime requires an independent nonlegacy Core owner".to_string());
    }

    let Some(root) = get("SUPERAGENT_CONFIG_DIR") else {
        return Err("Test runtime requires a private absolute staging profile".to_string());
    };
    let root = PathBuf::from(root);
    if !root.is_absolute() || !is_strictly_under(&root, stage_root) {
        return Err("Test runtime profile must be under SuperAgent staging root".to_string());
    }

    // Every component must be a real directory; symlinks and junctions are
    // refused so a test profile cannot alias the primary user profile.
    let mut current = stage_root.to_path_buf();
    let relative = root
        .strip_prefix(stage_root)
        .map_err(|_| "Test runtime profile must be under SuperAgent staging root".to_string())?;
    for part in relative.components() {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {}
            _ => {
                return Err(
                    "Test runtime profile must be an existing nonlinked staging directory"
                        .to_string(),
                )
            }
        }
    }

    let real_root = fs::canonicalize(&root)
        .map_err(|_| "Test runtime profile must be an existing nonlinked staging directory".to_string())?;
    let real_stage = fs::canonicalize(stage_root)
        .map_err(|_| "Test runtime profile must be an existing nonlinked staging directory".to_string())?;
    if real_root != root || real_stage != stage_root {
        return Err("Staging profile alias not allowed".to_string());
    }

    Ok(RuntimeTarget {
        selected: "testing",
        core_port: port,
        owner_mode: "supervised-external",
        auto_start_core_allowed: false,
        temporary: true,
    })
}

fn is_under(path: &Path, root: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    relative.components().next().is_some() || path == root
}

fn is_strictly_under(path: &Path, root: &Path) -> bool {
    path != root && is_under(path, root)
}

pub fn staging_root() -> PathBuf {
    crate::auth::home_dir().join(STAGING_DIR)
}

pub fn resolve_core_ownership_mode(raw: Option<&str>, port: u16) -> Result<&'static str, String> {
    match raw.map(|value| value.trim()) {
        None | Some("") | Some("legacy") => Ok("legacy"),
        Some("supervised-external") => {
            if port == DEFAULT_CORE_PORT {
                Err("External supervised Core requires an explicit separate non-legacy port".to_string())
            } else {
                Ok("supervised-external")
            }
        }
        _ => Err("Unsupported Core ownership mode".to_string()),
    }
}

pub fn config_root() -> PathBuf {
    std::env::var("SUPERAGENT_CONFIG_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::auth::home_dir().join(".superagent-r"))
}

/// Kernel listener PID for `port` from `netstat -ano`, only when exactly one
/// listener matches. Never infers ownership from a PID file alone.
pub fn read_windows_tcp_listener_pid(port: u16) -> Option<u32> {
    if !cfg!(windows) {
        return None;
    }

    let output = std::process::Command::new("netstat.exe")
        .args(["-ano", "-p", "TCP"])
        .output()
        .ok()?;
    let text = String::from_utf8_lossy(&output.stdout);
    let suffix = format!(":{port}");
    let mut matches = Vec::new();

    for line in text.lines() {
        let columns: Vec<&str> = line.split_whitespace().collect();
        if columns.len() < 5
            || columns[0] != "TCP"
            || columns[3] != "LISTENING"
            || !columns[1].ends_with(&suffix)
        {
            continue;
        }
        if let Ok(pid) = columns[4].parse::<u32>() {
            if pid > 0 {
                matches.push(pid);
            }
        }
    }

    if matches.len() == 1 {
        Some(matches[0])
    } else {
        None
    }
}

fn read_supervisor_metadata(port: u16) -> Option<Value> {
    let file = config_root().join(format!("core-supervisor-{port}.json"));
    let meta = fs::symlink_metadata(&file).ok()?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() > 8_192 {
        return None;
    }
    let raw = fs::read_to_string(&file).ok()?;
    serde_json::from_str(&raw).ok()
}

pub fn verify_external_core_owner(port: u16, kernel_pid: Option<u32>) -> bool {
    if resolve_core_ownership_mode(std::env::var("TLINE_SUPERAGENT_OWNER_MODE").ok().as_deref(), port)
        != Ok("supervised-external")
    {
        return false;
    }
    let Some(kernel_pid) = kernel_pid else {
        return false;
    };
    let Some(metadata) = read_supervisor_metadata(port) else {
        return false;
    };

    metadata.get("publicPort").and_then(|value| value.as_u64()) == Some(u64::from(port))
        && metadata.get("supervisorPid").and_then(|value| value.as_u64())
            == Some(u64::from(kernel_pid))
}

/// Authenticated control-plane check: a matching PID file is not enough.
pub async fn verify_authenticated_external_core_owner(port: u16) -> bool {
    let kernel_pid = read_windows_tcp_listener_pid(port);
    if !verify_external_core_owner(port, kernel_pid) {
        return false;
    }
    let Some(metadata) = read_supervisor_metadata(port) else {
        return false;
    };

    let control_port = metadata.get("controlPort").and_then(|value| value.as_u64()).unwrap_or(0);
    let token = metadata.get("controlToken").and_then(|value| value.as_str()).unwrap_or_default();
    if !(1024..=65535).contains(&control_port) || u16::try_from(control_port).ok() == Some(port) {
        return false;
    }
    if token.len() != 64 || !token.chars().all(|c| c.is_ascii_hexdigit()) {
        return false;
    }

    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_millis(1_200))
        .build();
    let Ok(client) = client else {
        return false;
    };

    let response = client
        .get(format!("http://127.0.0.1:{control_port}/status"))
        .header("authorization", format!("Bearer {token}"))
        .header("accept", "application/json")
        .send()
        .await;

    let Ok(response) = response else {
        return false;
    };
    if response.status().as_u16() != 200 {
        return false;
    }
    let Ok(text) = response.text().await else {
        return false;
    };
    if text.len() > 4_096 {
        return false;
    }
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return false;
    };

    let contract = value.get("ownerContract").cloned().unwrap_or(Value::Null);
    value.get("publicPort").and_then(|v| v.as_u64()) == Some(u64::from(port))
        && value.get("supervisorPid").and_then(|v| v.as_u64()) == kernel_pid.map(u64::from)
        && value
            .get("active")
            .and_then(|active| active.get("pid"))
            .and_then(|pid| pid.as_u64())
            .map(|pid| pid > 0)
            .unwrap_or(false)
        && contract.get("version").and_then(|v| v.as_u64()) == Some(1)
        && contract.get("role").and_then(|v| v.as_str()) == Some("core-supervisor")
        && contract.get("mcpLifecycle").and_then(|v| v.as_str()) == Some("not-owned")
        && contract.get("replayPolicy").and_then(|v| v.as_str()) == Some("explicit-resume-only")
}

fn is_semver(value: &str) -> bool {
    let core = value.split(['-', '+']).next().unwrap_or(value);
    let parts: Vec<&str> = core.split('.').collect();
    parts.len() == 3 && parts.iter().all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit()))
}

/// `compatible` | `occupied` | `free`, fail-closed on any doubt.
pub async fn probe_core_port(port: u16) -> &'static str {
    let target = resolve_runtime_target(|key| std::env::var(key).ok(), &staging_root());
    if target.as_ref().map(|t| t.selected == "testing" && t.core_port != port).unwrap_or(true) {
        return "occupied";
    }
    if std::env::var("TLINE_SUPERAGENT_OWNER_MODE").ok().as_deref() == Some("supervised-external")
        && port == DEFAULT_CORE_PORT
    {
        return "occupied";
    }

    let token = crate::upstream::read_service_token(&crate::upstream::info_file_path(port), port);
    let Some(token) = token else {
        return if std::env::var("TLINE_SUPERAGENT_OWNER_MODE").ok().as_deref()
            == Some("supervised-external")
        {
            "occupied"
        } else {
            "free"
        };
    };

    let client = match reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_millis(1_500))
        .build()
    {
        Ok(client) => client,
        Err(_) => return "occupied",
    };

    let response = client
        .get(format!("http://127.0.0.1:{port}/api/ping"))
        .header("authorization", format!("Bearer {token}"))
        .send()
        .await;

    let Ok(response) = response else {
        return if std::env::var("TLINE_SUPERAGENT_OWNER_MODE").ok().as_deref()
            == Some("supervised-external")
        {
            "occupied"
        } else {
            "free"
        };
    };

    let status = response.status().as_u16();
    let Ok(text) = response.text().await else {
        return "occupied";
    };
    if text.len() > 4_096 {
        return "occupied";
    }
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return "occupied";
    };

    let ok = status == 200
        && value.get("status").and_then(|v| v.as_str()) == Some("ok")
        && value
            .get("version")
            .and_then(|v| v.as_str())
            .map(is_semver)
            .unwrap_or(false);
    if !ok {
        return "occupied";
    }

    match resolve_core_ownership_mode(std::env::var("TLINE_SUPERAGENT_OWNER_MODE").ok().as_deref(), port) {
        Ok("supervised-external") => {
            if verify_authenticated_external_core_owner(port).await {
                "compatible"
            } else {
                "occupied"
            }
        }
        Ok(_) => "compatible",
        Err(_) => "occupied",
    }
}

pub fn classify_reconnect(
    session_id: &str,
    upstream_code: Option<&str>,
    status_code: Option<u16>,
    uncertain_write: bool,
    bound_workspace: Option<&str>,
) -> Result<Value, String> {
    if session_id.is_empty()
        || session_id.len() > 128
        || !session_id
            .chars()
            .next()
            .map(|c| c.is_ascii_alphanumeric())
            .unwrap_or(false)
        || !session_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
    {
        return Err("Invalid bound session".to_string());
    }

    let (phase, code, message) = if uncertain_write {
        (
            "review_required",
            "UNCONFIRMED_CHAT_OUTCOME",
            "Chat delivery could not be confirmed. Nothing was resent. Inspect session history before submitting it again.",
        )
    } else if matches!(upstream_code, Some("SESSION_WORKER_DEAD") | Some("SESSION_OWNER_UNAVAILABLE")) {
        (
            "explicit_resume_required",
            upstream_code.unwrap_or("SESSION_OWNER_UNAVAILABLE"),
            "The session's previous worker is unavailable. Resume the saved session explicitly; no chat or tools will replay.",
        )
    } else if upstream_code == Some("SESSION_BOUND_ELSEWHERE")
        || (status_code == Some(409) && bound_workspace.is_some())
    {
        (
            "workspace_conflict",
            "SESSION_BOUND_ELSEWHERE",
            "This chat belongs to another workspace. Open it there, or start a new chat here. Nothing was resent.",
        )
    } else if upstream_code == Some("CORE_SUPERVISOR_UNAVAILABLE") || status_code == Some(503) {
        (
            "offline",
            "CORE_SUPERVISOR_UNAVAILABLE",
            "Core is temporarily unavailable. Check its connection; any unfinished chat will not be resent.",
        )
    } else if status_code == Some(200) {
        (
            "connected",
            "CONNECTED",
            "Core is connected. No previous chat was automatically replayed.",
        )
    } else {
        (
            "review_required",
            "REVIEW_REQUIRED",
            "Core returned an unexpected state. Review session history before resuming.",
        )
    };

    Ok(json!({
        "type": "core_reconnect_state",
        "sessionId": session_id,
        "phase": phase,
        "code": code,
        "automaticChatReplayAllowed": false,
        "message": message,
    }))
}

pub async fn runtime_target(State(app): State<Arc<AppState>>) -> Response {
    let port = app.runtime.core_port;
    let state = probe_core_port(port).await;
    let mut payload = app.runtime.to_json();
    if let Value::Object(map) = &mut payload {
        map.insert("ready".to_string(), Value::Bool(state == "compatible"));
    }
    let mut response = Json(payload).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

fn process_started_at_ms() -> u64 {
    use std::sync::OnceLock;
    static START: OnceLock<u64> = OnceLock::new();
    *START.get_or_init(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis() as u64)
            .unwrap_or(0)
    })
}

/// `GET /api/superagent/core/status` - one read-only readiness answer that never
/// starts, adopts or terminates a process.
pub async fn core_status(State(app): State<Arc<AppState>>) -> Response {
    let target = &app.runtime;
    let state = probe_core_port(target.core_port).await;

    let (phase, reason, message, ready) = match state {
        "compatible" => (
            "ready",
            "CORE_READY",
            "The Core and the session are ready.".to_string(),
            true,
        ),
        "free" if target.auto_start_core_allowed => (
            "absent",
            "PORT_FREE",
            "The SuperAgent Core is not running. Start it to use the assistant.".to_string(),
            false,
        ),
        "free" => (
            "absent",
            "PORT_REQUIRES_EXTERNAL_START",
            format!(
                "The SuperAgent Core is not running on port {}. This profile expects an externally supervised Core; T-Line will not start one.",
                target.core_port
            ),
            false,
        ),
        _ => (
            "error",
            "PORT_UNVERIFIED",
            format!(
                "Port {} is held by an unverified or unauthorised service. T-Line will not adopt or terminate it.",
                target.core_port
            ),
            false,
        ),
    };

    let payload = json!({
        "since": process_started_at_ms(),
        "attempts": 0,
        "nextRetryInMs": null,
        "ready": ready,
        "autoStartAllowed": target.auto_start_core_allowed,
        "targetSelected": target.selected,
        "corePort": target.core_port,
        "phase": phase,
        "reasonCode": reason,
        "message": message,
    });

    let mut response = Json(payload).into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |key| map.get(key).cloned()
    }

    #[test]
    fn primary_defaults_and_auto_start_rules() {
        let target = resolve_runtime_target(env(&[]), Path::new("C:/stage")).unwrap();
        assert_eq!(target.selected, "primary");
        assert_eq!(target.core_port, 7888);
        assert!(target.auto_start_core_allowed);

        let custom = resolve_runtime_target(env(&[("TLINE_SUPERAGENT_CORE_PORT", "7999")]), Path::new("C:/stage")).unwrap();
        assert!(!custom.auto_start_core_allowed);
    }

    #[test]
    fn primary_refuses_staging_profile_and_bad_targets() {
        // Build the profile from the real temp root: a literal "C:/..." path is
        // only absolute on Windows, so the staging guard would not see it on
        // Linux and the assertion would silently fail there.
        let stage_root = std::env::temp_dir().join("tline-primary-stage");
        let staging_profile = stage_root.join("profile");
        let profile = staging_profile.to_str().expect("utf-8 staging profile");

        assert!(resolve_runtime_target(
            env(&[("SUPERAGENT_CONFIG_DIR", profile)]),
            &stage_root
        )
        .is_err());
        assert!(resolve_runtime_target(
            env(&[("TLINE_SUPERAGENT_RUNTIME", "bogus")]),
            &stage_root
        )
        .is_err());
    }

    #[test]
    fn testing_requires_owner_and_nonlegacy_port() {
        assert!(resolve_runtime_target(
            env(&[("TLINE_SUPERAGENT_OWNER_MODE", "supervised-external")]),
            Path::new("C:/stage")
        )
        .is_err(), "no config dir");

        assert!(resolve_runtime_target(
            env(&[
                ("TLINE_SUPERAGENT_RUNTIME", "testing"),
                ("TLINE_SUPERAGENT_OWNER_MODE", "supervised-external"),
                ("TLINE_SUPERAGENT_CORE_PORT", "7888"),
                ("SUPERAGENT_CONFIG_DIR", "C:/stage/profile"),
            ]),
            Path::new("C:/stage")
        )
        .is_err(), "protected port");
    }

    #[test]
    fn ownership_mode_rules() {
        assert_eq!(resolve_core_ownership_mode(None, 7888), Ok("legacy"));
        assert!(resolve_core_ownership_mode(Some("supervised-external"), 7888).is_err());
        assert_eq!(
            resolve_core_ownership_mode(Some("supervised-external"), 7999),
            Ok("supervised-external")
        );
    }

    #[test]
    fn reconnect_notices_are_fail_closed() {
        let notice = classify_reconnect("s-1", Some("SESSION_WORKER_DEAD"), None, false, None).unwrap();
        assert_eq!(notice["phase"], "explicit_resume_required");
        assert_eq!(notice["automaticChatReplayAllowed"], false);

        let conflict =
            classify_reconnect("s-1", None, Some(409), false, Some("C:/other")).unwrap();
        assert_eq!(conflict["phase"], "workspace_conflict");

        assert!(classify_reconnect("bad session", None, Some(200), false, None).is_err());
    }
}
