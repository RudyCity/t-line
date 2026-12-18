//! ACP multi-engine registry.
//!
//! Engine profiles are extracted from the previous implementation into
//! `assets/acp-engines.json` (no machine paths: `%USERPROFILE%`, `%TLINE_ROOT%`
//! and `%SUPERAGENT_SOURCE%` placeholders). Installation status is recomputed on
//! every read, and user-defined servers from `~/.superagent-r/acp-servers.json`
//! are merged in front of the built-ins.

use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock};

use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

const REGISTRY: &str = include_str!("../assets/acp-engines.json");
const PROTOCOL_VERSION: &str = "1.0.0";

fn parsed() -> &'static Value {
    static PARSED: OnceLock<Value> = OnceLock::new();
    PARSED.get_or_init(|| serde_json::from_str(REGISTRY).unwrap_or(Value::Null))
}

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn superagent_source() -> PathBuf {
    std::env::var("TLINE_SUPERAGENT_SOURCE_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| repo_root().join("superagent"))
}

fn expand(value: &str) -> String {
    value
        .replace("%USERPROFILE%", &crate::auth::home_dir().to_string_lossy())
        .replace("%TLINE_ROOT%", &repo_root().to_string_lossy())
        .replace("%SUPERAGENT_SOURCE%", &superagent_source().to_string_lossy())
}

fn path_candidates(command: &str) -> Vec<PathBuf> {
    let path = PathBuf::from(command);
    if (path.is_absolute() || command.contains('/') || command.contains('\\'))
        && !command.contains('%')
    {
        return vec![path];
    }
    Vec::new()
}

fn executable_variants(path: &Path) -> Vec<PathBuf> {
    let mut candidates = vec![path.to_path_buf()];
    if cfg!(windows) {
        for ext in [".exe", ".cmd", ".bat", ".ps1"] {
            candidates.push(PathBuf::from(format!("{}{ext}", path.to_string_lossy())));
        }
    }
    candidates
}

fn find_on_path(command: &str) -> bool {
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".EXE;.CMD;.BAT".to_string())
            .split(';')
            .map(|value| value.trim().to_lowercase())
            .filter(|value| !value.is_empty())
            .collect()
    } else {
        Vec::new()
    };

    for dir in std::env::split_paths(&paths) {
        let base = dir.join(command);
        if base.is_file() {
            return true;
        }
        for ext in &exts {
            let candidate = dir.join(format!("{command}{ext}"));
            if candidate.is_file() {
                return true;
            }
        }
    }
    false
}

pub fn is_binary_installed(command: &str) -> bool {
    let command = command.trim();
    if command.is_empty() {
        return false;
    }
    let expanded = expand(command);
    let direct = path_candidates(&expanded);
    if !direct.is_empty() {
        return direct
            .iter()
            .any(|path| executable_variants(path).iter().any(|candidate| candidate.is_file()));
    }
    find_on_path(&expanded)
}

fn enrich(profile: &Value) -> Value {
    let mut object = profile.as_object().cloned().unwrap_or_default();
    let command = object
        .get("command")
        .and_then(|value| value.as_str())
        .map(expand)
        .unwrap_or_default();
    let installed = is_binary_installed(&command);
    object.insert("command".to_string(), Value::String(command));
    object.insert("isInstalled".to_string(), Value::Bool(installed));
    object.insert(
        "status".to_string(),
        Value::String(if installed { "ready" } else { "not-installed" }.to_string()),
    );
    Value::Object(object)
}

fn custom_servers() -> Vec<Value> {
    let path = crate::auth::home_dir().join(".superagent-r").join("acp-servers.json");
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(value) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let Some(object) = value.as_object() else {
        return Vec::new();
    };
    object.values().map(enrich).collect()
}

/// Installed engines first, then alphabetical by name, matching the previous order.
pub fn list_engines() -> Vec<Value> {
    let mut engines: Vec<Value> = parsed()
        .get("engines")
        .and_then(|value| value.as_object())
        .map(|object| object.values().map(enrich).collect())
        .unwrap_or_default();
    engines.extend(custom_servers());

    engines.sort_by(|a, b| {
        let installed = |value: &Value| {
            value
                .get("isInstalled")
                .and_then(|flag| flag.as_bool())
                .unwrap_or(false)
        };
        installed(b)
            .cmp(&installed(a))
            .then_with(|| {
                a.get("name")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .cmp(
                        b.get("name")
                            .and_then(|value| value.as_str())
                            .unwrap_or_default(),
                    )
            })
    });
    engines
}

pub fn get_engine(engine_id: Option<&str>) -> Option<Value> {
    let id = engine_id.unwrap_or("superagent");
    let engines = list_engines();
    engines
        .iter()
        .find(|engine| engine.get("id").and_then(|value| value.as_str()) == Some(id))
        .cloned()
        .or_else(|| {
            engines
                .iter()
                .find(|engine| engine.get("id").and_then(|value| value.as_str()) == Some("superagent"))
                .cloned()
        })
}

#[cfg(test)]
pub fn engine_ids() -> Vec<String> {
    list_engines()
        .iter()
        .filter_map(|engine| engine.get("id").and_then(|value| value.as_str()).map(str::to_string))
        .collect()
}

fn no_store(mut response: Response) -> Response {
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

/// `GET /api/superagent/acp/status`
pub async fn status() -> Response {
    no_store(
        Json(json!({
            "protocol": "acp",
            "version": PROTOCOL_VERSION,
            "transport": ["stdio", "http", "sse"],
            "supportedMethods": [
                "initialize",
                "session/new",
                "session/prompt",
                "session/cancel",
                "session/update",
                "session/request_permission",
            ],
            "features": {
                "promptStreaming": true,
                "thoughtStreaming": true,
                "toolEventInterception": true,
                "humanInTheLoopApproval": true,
            },
        }))
        .into_response(),
    )
}

/// `GET /api/superagent/acp/engines`
pub async fn engines(State(_app): State<Arc<AppState>>) -> Response {
    no_store(
        Json(json!({
            "engines": list_engines(),
            "defaultEngine": "superagent",
        }))
        .into_response(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registry_loads_all_extracted_engines() {
        let ids = engine_ids();
        for expected in [
            "antigravity",
            "superagent",
            "opencode",
            "cline",
            "kilo",
            "claude-code",
            "cursor",
            "windsurf",
            "codex",
            "zed",
            "continue",
            "goose",
            "aider",
        ] {
            assert!(ids.iter().any(|id| id == expected), "missing {expected}");
        }
    }

    #[test]
    fn placeholders_never_leak_into_public_payloads() {
        let engines = list_engines();
        for engine in &engines {
            let text = engine.to_string();
            assert!(!text.contains("%USERPROFILE%"), "placeholder leaked: {text}");
            assert!(!text.contains("%TLINE_ROOT%"), "placeholder leaked: {text}");
        }
    }

    #[test]
    fn installation_status_is_recomputed() {
        // A definitely-missing absolute path must never report installed.
        assert!(!is_binary_installed(
            "C:/definitely-not-here/tline-missing-binary.exe"
        ));
        let engine = get_engine(Some("superagent")).expect("default engine");
        assert_eq!(
            engine["isInstalled"].as_bool(),
            Some(is_binary_installed(engine["command"].as_str().unwrap()))
        );
    }

    #[test]
    fn installed_engines_sort_first() {
        let engines = list_engines();
        let mut seen_uninstalled = false;
        for engine in engines {
            let installed = engine["isInstalled"].as_bool().unwrap_or(false);
            if !installed {
                seen_uninstalled = true;
            } else {
                assert!(!seen_uninstalled, "installed engine after an uninstalled one");
            }
        }
    }
}
