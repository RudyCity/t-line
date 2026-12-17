//! Crash diagnostics JSONL.
//!
//! Ports `crashDiagnostics.ts`: sanitized, synchronously appended events at
//! `~/.tline-logs/backend-crashes.jsonl`, rotated to `.1` when the file exceeds
//! 2 MB, with recent backend log context on fatal events.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Instant;

use serde_json::{json, Value};

use crate::logging::iso_now;

const MAX_CRASH_LOG_BYTES: u64 = 2 * 1024 * 1024;
const MAX_CONTEXT_BYTES: usize = 12 * 1024;
const MAX_TEXT_CHARS: usize = 8_000;

fn started() -> &'static Instant {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now)
}

pub fn crash_log_path(home: &Path) -> PathBuf {
    home.join(".tline-logs").join("backend-crashes.jsonl")
}

fn redact_after(text: &str, needle: &str, replacement: &str) -> String {
    let lower = text.to_lowercase();
    let needle_lower = needle.to_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut cursor = 0usize;
    while let Some(index) = lower[cursor..].find(&needle_lower) {
        let start = cursor + index;
        out.push_str(&text[cursor..start]);
        out.push_str(&text[start..start + needle.len()]);
        let rest = &text[start + needle.len()..];
        let value_start = rest
            .find(|c: char| !c.is_whitespace())
            .unwrap_or(rest.len());
        out.push_str(&rest[..value_start]);
        let value = &rest[value_start..];
        let end = value
            .find(|c: char| c.is_whitespace() || ",;'\"}]&".contains(c))
            .unwrap_or(value.len());
        out.push_str(replacement);
        cursor = start + needle.len() + value_start + end.max(0);
        if end == 0 {
            cursor = start + needle.len() + value_start;
            if cursor >= text.len() {
                break;
            }
            out.push_str(&text[cursor..cursor + 1]);
            cursor += 1;
        }
    }
    out.push_str(&text[cursor..]);
    out
}

/// Redact credentials before persisting crash context.
pub fn sanitize_crash_text(value: &str) -> String {
    let mut text = redact_after(value, "Bearer ", "[REDACTED]");

    let mut redacted = String::with_capacity(text.len());
    let mut rest = text.as_str();
    while let Some(index) = rest.find("eyJ") {
        redacted.push_str(&rest[..index]);
        let candidate = &rest[index..];
        let end = candidate
            .find(|c: char| c.is_whitespace() || "'\",;}])&".contains(c))
            .unwrap_or(candidate.len());
        let token = &candidate[..end];
        if token.matches('.').count() == 2 {
            redacted.push_str("[REDACTED_JWT]");
        } else {
            redacted.push_str(token);
        }
        rest = &candidate[end..];
    }
    redacted.push_str(rest);
    text = redacted;

    for key in [
        "api_key",
        "api-key",
        "apikey",
        "access_token",
        "refresh_token",
        "client_secret",
        "password",
        "secret",
        "token",
    ] {
        text = redact_after(&text, &format!("{key}="), "[REDACTED]");
        text = redact_after(&text, &format!("{key}: "), "[REDACTED]");
    }

    text.chars().take(MAX_TEXT_CHARS).collect()
}

fn recent_backend_lines(home: &Path) -> Vec<String> {
    let path = home.join(".tline-backend.log");
    let Ok(raw) = std::fs::read(&path) else {
        return Vec::new();
    };
    let start = raw.len().saturating_sub(MAX_CONTEXT_BYTES);
    let tail = String::from_utf8_lossy(&raw[start..]).to_string();
    let lines: Vec<String> = tail
        .lines()
        .filter(|line| !line.is_empty())
        .rev()
        .take(25)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|line| sanitize_crash_text(line).chars().take(360).collect())
        .collect();
    lines.into_iter().filter(|line| !line.is_empty()).collect()
}

/// Synchronous append so a fatal error cannot lose the record.
pub fn write_crash_event(event: &Value, home: &Path) -> bool {
    let target = crash_log_path(home);
    if let Some(parent) = target.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(metadata) = std::fs::metadata(&target) {
        if metadata.len() > MAX_CRASH_LOG_BYTES {
            let backup = PathBuf::from(format!("{}.1", target.to_string_lossy()));
            let _ = std::fs::remove_file(&backup);
            let _ = std::fs::rename(&target, &backup);
        }
    }

    let mut sanitized = event.clone();
    if let Value::Object(map) = &mut sanitized {
        for key in ["error", "origin"] {
            if let Some(Value::String(text)) = map.get(key) {
                map.insert(key.to_string(), Value::String(sanitize_crash_text(text)));
            }
        }
        if let Some(Value::Array(lines)) = map.get("recentLog") {
            let cleaned: Vec<Value> = lines
                .iter()
                .map(|line| Value::String(sanitize_crash_text(line.as_str().unwrap_or_default())))
                .collect();
            map.insert("recentLog".to_string(), Value::Array(cleaned));
        }
    }

    let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&target)
    else {
        return false;
    };
    match writeln!(file, "{sanitized}") {
        Ok(()) => {
            let _ = file.flush();
            true
        }
        Err(_) => false,
    }
}

fn base_event(kind: &str) -> Value {
    json!({
        "event": kind,
        "at": iso_now(),
        "pid": std::process::id(),
        "uptimeMs": started().elapsed().as_millis() as u64,
        "runtime": "rust",
        "nodeVersion": env!("CARGO_PKG_VERSION"),
    })
}

/// Install startup, panic and exit reporting for this process.
pub fn install(home: PathBuf) {
    let _ = started();
    let _ = write_crash_event(&base_event("startup"), &home);

    let hook_home = home;
    std::panic::set_hook(Box::new(move |info| {
        let mut event = base_event("uncaught_exception");
        let location = info
            .location()
            .map(|location| format!("{}:{}", location.file(), location.line()))
            .unwrap_or_else(|| "unknown".into());
        let message = info
            .payload()
            .downcast_ref::<&str>()
            .map(|value| value.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "panic".into());
        if let Value::Object(map) = &mut event {
            map.insert("origin".into(), Value::String(location));
            map.insert("error".into(), Value::String(message));
            map.insert(
                "recentLog".into(),
                Value::Array(
                    recent_backend_lines(&hook_home)
                        .into_iter()
                        .map(Value::String)
                        .collect(),
                ),
            );
        }
        let _ = write_crash_event(&event, &hook_home);
    }));
}

pub fn record_exit(home: &Path, code: i32) {
    let mut event = base_event("exit");
    if let Value::Object(map) = &mut event {
        map.insert("exitCode".into(), Value::Number(code.into()));
        map.insert(
            "origin".into(),
            Value::String(
                if code == 0 { "normal_exit" } else { "unexpected_exit" }.to_string(),
            ),
        );
    }
    let _ = write_crash_event(&event, home);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_bearer_jwt_and_key_values() {
        assert!(sanitize_crash_text("Authorization: Bearer abc123 secret")
            .contains("Bearer [REDACTED]"));
        let jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature";
        assert_eq!(
            sanitize_crash_text(&format!("token {jwt}")),
            "token [REDACTED_JWT]"
        );
        let scrubbed = sanitize_crash_text("password=hunter2");
        assert!(scrubbed.contains("[REDACTED]"));
        assert!(!scrubbed.contains("hunter2"));
    }

    #[test]
    fn truncates_very_long_text() {
        let text = "x".repeat(20_000);
        assert_eq!(sanitize_crash_text(&text).chars().count(), MAX_TEXT_CHARS);
    }

    #[test]
    fn writes_startup_event_and_rotates() {
        let home = std::env::temp_dir().join(format!(
            "tline-crash-{}-{}",
            std::process::id(),
            iso_now().len()
        ));
        std::fs::create_dir_all(&home).unwrap();
        assert!(write_crash_event(&base_event("startup"), &home));
        let target = crash_log_path(&home);
        let text = std::fs::read_to_string(&target).unwrap();
        assert!(text.contains("\"event\":\"startup\""));
        assert!(text.contains("\"runtime\":\"rust\""));

        std::fs::write(&target, vec![b'x'; (MAX_CRASH_LOG_BYTES as usize) + 10]).unwrap();
        assert!(write_crash_event(&base_event("exit"), &home));
        assert!(PathBuf::from(format!("{}.1", target.to_string_lossy())).exists());
        let _ = std::fs::remove_dir_all(home);
    }
}
