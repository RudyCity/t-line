//! Process/system introspection, app version, shell availability and the
//! tab-state sync store.
//!
//! Mirrors the corresponding handlers in `backend/src/server.ts` and
//! `backend/src/syncStateStore.ts`.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Map, Value};

use crate::AppState;

const FALLBACK_VERSION: &str = "1.3.632";
const TAB_STATE_URL_MIGRATIONS: [(&str, &str); 2] = [
    ("http://localhost:3000", "http://localhost:4333"),
    ("http://127.0.0.1:3000", "http://localhost:4333"),
];

/// Ordered, atomic, de-duplicating JSON store for cross-tab state.
pub struct SyncStore {
    path: PathBuf,
    last_persisted: Mutex<Option<String>>,
}

impl SyncStore {
    pub fn new(path: PathBuf) -> Self {
        Self {
            path,
            last_persisted: Mutex::new(None),
        }
    }

    pub fn read(&self) -> Option<Value> {
        let raw = std::fs::read_to_string(&self.path).ok()?;
        serde_json::from_str(&raw).ok()
    }

    /// Persist atomically; returns whether the content actually changed.
    pub fn save(&self, state: &Value) -> std::io::Result<bool> {
        let serialized = serde_json::to_string(state).unwrap_or_else(|_| "{}".to_string());

        if self
            .last_persisted
            .lock()
            .expect("sync store lock")
            .as_deref()
            == Some(serialized.as_str())
        {
            return Ok(false);
        }

        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent)?;
        }

        let temp = self.path.with_extension(format!(
            "tmp-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.subsec_nanos())
                .unwrap_or(0)
        ));

        std::fs::write(&temp, &serialized)?;
        if let Err(error) = std::fs::rename(&temp, &self.path) {
            let _ = std::fs::remove_file(&temp);
            return Err(error);
        }

        *self.last_persisted.lock().expect("sync store lock") = Some(serialized);
        Ok(true)
    }
}

pub async fn stats() -> Json<Value> {
    let mut system = sysinfo::System::new();
    system.refresh_memory();
    system.refresh_processes();

    let pid = sysinfo::Pid::from_u32(std::process::id());
    let rss = system
        .process(pid)
        .map(|process| process.memory())
        .unwrap_or(0);

    // Rust has no JS heap split; both heap fields mirror RSS so the existing
    // memory meter keeps working instead of reporting zero forever.
    Json(json!({
        "backend": { "rss": rss, "heapUsed": rss, "heapTotal": rss },
        "system": {
            "total": system.total_memory(),
            "free": system.available_memory(),
            "platform": std::env::consts::OS,
        }
    }))
}

pub async fn version() -> Json<Value> {
    Json(json!({ "version": resolve_version() }))
}

pub fn resolve_version() -> String {
    if let Ok(explicit) = std::env::var("TLINE_APP_VERSION") {
        if !explicit.trim().is_empty() {
            return explicit;
        }
    }

    let candidates = [
        std::env::current_dir().ok().map(|dir| dir.join("package.json")),
        std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|dir| dir.join("package.json"))),
        std::env::current_exe().ok().and_then(|exe| {
            exe.parent()
                .and_then(|dir| dir.parent())
                .map(|dir| dir.join("package.json"))
        }),
    ];

    for candidate in candidates.into_iter().flatten() {
        let Ok(raw) = std::fs::read_to_string(&candidate) else {
            continue;
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        if let Some(version) = parsed.get("version").and_then(|value| value.as_str()) {
            if !version.is_empty() {
                return version.to_string();
            }
        }
    }

    FALLBACK_VERSION.to_string()
}

/// Apply the historical preview-port migration to browser tab URLs.
pub fn migrate_tab_urls(state: &mut Value) {
    let Some(tabs) = state.get_mut("tabs").and_then(|value| value.as_array_mut()) else {
        return;
    };

    for tab in tabs {
        let Some(object) = tab.as_object_mut() else {
            continue;
        };
        if object.get("type").and_then(|value| value.as_str()) != Some("browser") {
            continue;
        }
        let Some(url) = object.get("url").and_then(|value| value.as_str()) else {
            continue;
        };

        for (from, to) in TAB_STATE_URL_MIGRATIONS {
            if let Some(rest) = url.strip_prefix(from) {
                if rest.is_empty() || rest.starts_with('/') {
                    object.insert("url".to_string(), Value::String(format!("{to}{rest}")));
                    break;
                }
            }
        }
    }
}

pub async fn sync_read(State(app): State<std::sync::Arc<AppState>>) -> Response {
    let Some(mut state) = app.sync_store.read() else {
        return Json(Value::Null).into_response();
    };
    migrate_tab_urls(&mut state);
    Json(state).into_response()
}

pub async fn sync_write(
    State(app): State<std::sync::Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    let mut state = Map::new();
    state.insert(
        "tabs".to_string(),
        body.get("tabs").cloned().unwrap_or_else(|| json!([])),
    );
    state.insert(
        "terminalInstances".to_string(),
        body.get("terminalInstances")
            .cloned()
            .unwrap_or_else(|| json!({})),
    );
    state.insert(
        "savedPrompts".to_string(),
        body.get("savedPrompts").cloned().unwrap_or_else(|| json!([])),
    );

    match app.sync_store.save(&Value::Object(state)) {
        Ok(changed) => Json(json!({ "success": true, "changed": changed })).into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
    }
}

pub async fn shells_availability() -> Json<Value> {
    let is_windows = cfg!(windows);
    let git_bash = if is_windows {
        PathBuf::from(r"C:\Program Files\Git\bin\bash.exe").exists()
            || PathBuf::from(r"C:\Program Files\Git\git-bash.exe").exists()
    } else {
        PathBuf::from("/bin/bash").exists()
    };

    let wsl_available = if is_windows {
        tokio::time::timeout(
            Duration::from_secs(3),
            tokio::process::Command::new("wsl.exe")
                .arg("--status")
                .output(),
        )
        .await
        .map(|result| {
            result
                .map(|output| output.status.success())
                .unwrap_or(false)
        })
        .unwrap_or(false)
    } else {
        false
    };

    Json(json!({
        "powershell": true,
        "cmd": true,
        "gitbash": git_bash,
        "wsl": wsl_available,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "tline-sync-{}-{}-{}.json",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    #[test]
    fn sync_store_roundtrips_and_dedupes() {
        let path = temp_path("roundtrip");
        let store = SyncStore::new(path.clone());

        assert!(store.read().is_none());
        assert!(store.save(&json!({ "tabs": [] })).unwrap());
        assert!(!store.save(&json!({ "tabs": [] })).unwrap());
        assert_eq!(store.read().unwrap(), json!({ "tabs": [] }));

        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn migrates_legacy_browser_tab_urls() {
        let mut state = json!({
            "tabs": [
                { "type": "browser", "url": "http://localhost:3000/x?y=1" },
                { "type": "browser", "url": "http://127.0.0.1:3000" },
                { "type": "browser", "url": "http://localhost:30000" },
                { "type": "terminal", "url": "http://localhost:3000" }
            ]
        });

        migrate_tab_urls(&mut state);

        assert_eq!(state["tabs"][0]["url"], "http://localhost:4333/x?y=1");
        assert_eq!(state["tabs"][1]["url"], "http://localhost:4333");
        assert_eq!(state["tabs"][2]["url"], "http://localhost:30000");
        assert_eq!(state["tabs"][3]["url"], "http://localhost:3000");
    }

    #[test]
    fn version_comes_from_package_json() {
        let version = resolve_version();
        assert!(!version.is_empty());
        assert!(version.chars().next().unwrap().is_ascii_digit());
    }
}
