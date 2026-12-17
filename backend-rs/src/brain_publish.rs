//! Two-step Brain artifact publication into a registered local project.
//!
//! Mirrors `prepareBrainPublish` / `confirmBrainPublish`: the destination must
//! live under a project that is both enabled in SuperAgent's registry and
//! registered as a T-Line workspace, the artifact hash is pinned in a one-time
//! challenge, and an existing destination is never overwritten.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::brain_challenge::{self, Challenge, ChallengeAction};
use crate::brain_lock::BrainSessionLock;
use crate::AppState;

const MAX_ARTIFACT_BYTES: u64 = 20 * 1024 * 1024;
const OWNER: &str = "local-cli";
const TTL_MS: u64 = 60_000;

fn preview_error() -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({
            "error": "Publish preview rejected. Check registrations, file path and destination.",
        })),
    )
        .into_response()
}

fn confirm_error() -> Response {
    (
        StatusCode::CONFLICT,
        Json(json!({ "error": "Publish rejected; request a new preview." })),
    )
        .into_response()
}

fn is_project_id(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_lowercase() || first.is_ascii_digit())
        && value.len() <= 63
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Resolve an enabled local project root, authorized by the T-Line registry.
fn authorized_project_root(app: &AppState, project_id: &str) -> Option<PathBuf> {
    if !is_project_id(project_id) {
        return None;
    }

    let root = brain::config_root();
    let registry = root.join("projects.json");
    if brain::assert_safe(&root, &registry).is_err() {
        return None;
    }
    let raw = fs::read_to_string(&registry).ok()?;
    let parsed: Value = serde_json::from_str(&raw).ok()?;
    if parsed.get("schemaVersion").and_then(|value| value.as_u64()) != Some(1) {
        return None;
    }

    let project = parsed
        .get("projects")?
        .as_array()?
        .iter()
        .find(|entry| {
            entry.get("id").and_then(|value| value.as_str()) == Some(project_id)
                && entry.get("enabled").and_then(|value| value.as_bool()) == Some(true)
                && entry.get("type").and_then(|value| value.as_str()) == Some("local")
                && entry.get("root").and_then(|value| value.as_str()).is_some()
        })?;

    let requested = PathBuf::from(project.get("root")?.as_str()?);
    if !crate::workspaces::is_registered_workspace(app, &requested) {
        return None;
    }

    fs::canonicalize(requested).ok()
}

pub async fn prepare(
    State(app): State<Arc<AppState>>,
    AxumPath(session_id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    let root = brain::config_root();
    let Ok((dir, _)) = brain::read_session(&root, &session_id) else {
        return preview_error();
    };

    let Some(project_id) = body.get("projectId").and_then(|value| value.as_str()) else {
        return preview_error();
    };
    let Some(project_root) = authorized_project_root(&app, project_id) else {
        return preview_error();
    };

    let file_path = body.get("filePath").and_then(|value| value.as_str()).unwrap_or_default();
    let destination_path = body
        .get("destinationPath")
        .and_then(|value| value.as_str())
        .unwrap_or_default();

    if !file_path.starts_with("artifacts/") {
        return preview_error();
    }

    let Ok(relative) = brain::validate_destination(file_path) else {
        return preview_error();
    };
    let source = dir.join(relative);
    if brain::assert_safe(&dir, &source).is_err() {
        return preview_error();
    }

    let Ok(metadata) = fs::symlink_metadata(&source) else {
        return preview_error();
    };
    if !metadata.is_file() || metadata.len() > MAX_ARTIFACT_BYTES {
        return preview_error();
    }
    let Ok(bytes) = fs::read(&source) else {
        return preview_error();
    };

    if !project_root.is_dir() {
        return preview_error();
    }

    let Ok(target_relative) = brain::validate_destination(destination_path) else {
        return preview_error();
    };
    let target = project_root.join(target_relative);
    if brain::assert_safe(&project_root, &target).is_err() || target.exists() {
        return preview_error();
    }

    let sha256 = brain::sha256_hex(&bytes);
    let challenge = brain_challenge::issue(
        &app.brain_challenges,
        Challenge {
            action: ChallengeAction::Publish,
            owner: OWNER.to_string(),
            session_id: session_id.clone(),
            fingerprint: sha256.clone(),
            expires_at: brain::now_millis() + TTL_MS,
            bytes: bytes.len() as u64,
            file_path: Some(file_path.to_string()),
            destination_path: Some(destination_path.to_string()),
            project_root: Some(project_root.to_string_lossy().to_string()),
        },
    );

    Json(json!({
        "sessionId": session_id,
        "challenge": challenge,
        "expiresInSeconds": 60,
        "preview": {
            "filePath": file_path,
            "destinationPath": destination_path,
            "projectRoot": project_root.to_string_lossy(),
            "bytes": bytes.len(),
            "sha256": sha256,
            "overwrite": false,
        },
    }))
    .into_response()
}

pub async fn confirm(
    State(app): State<Arc<AppState>>,
    AxumPath(session_id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    let challenge = body
        .get("challenge")
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .to_string();
    if !brain_challenge::is_challenge_id(&challenge) {
        return confirm_error();
    }

    let entry = brain_challenge::take(&app.brain_challenges, &challenge);
    let Some(entry) = entry else {
        return confirm_error();
    };

    if entry.action != ChallengeAction::Publish
        || entry.owner != OWNER
        || entry.session_id != session_id
        || brain::now_millis() >= entry.expires_at
    {
        return confirm_error();
    }

    let Some(project_id) = body.get("projectId").and_then(|value| value.as_str()) else {
        return confirm_error();
    };
    let Some(project_root) = authorized_project_root(&app, project_id) else {
        return confirm_error();
    };
    if entry.project_root.as_deref() != Some(project_root.to_string_lossy().as_ref()) {
        return confirm_error();
    }

    let root = brain::config_root();
    let Ok((dir, _)) = brain::read_session(&root, &session_id) else {
        return confirm_error();
    };
    let Ok(_lock) = BrainSessionLock::acquire(&dir) else {
        return confirm_error();
    };

    let (Some(file_path), Some(destination_path)) = (entry.file_path.clone(), entry.destination_path.clone())
    else {
        return confirm_error();
    };

    let Ok(relative) = brain::validate_destination(&file_path) else {
        return confirm_error();
    };
    let source = dir.join(relative);
    if brain::assert_safe(&dir, &source).is_err() {
        return confirm_error();
    }

    let Ok(bytes) = fs::read(&source) else {
        return confirm_error();
    };
    if bytes.len() as u64 != entry.bytes || brain::sha256_hex(&bytes) != entry.fingerprint {
        return confirm_error();
    }

    let Ok(target_relative) = brain::validate_destination(&destination_path) else {
        return confirm_error();
    };
    let target = project_root.join(target_relative);
    if brain::assert_safe(&project_root, &target).is_err() {
        return confirm_error();
    }
    if let Some(parent) = target.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if brain::assert_safe(&project_root, &target).is_err() {
        return confirm_error();
    }

    let write = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)?;
        file.write_all(&bytes)?;
        file.sync_all()
    })();

    if write.is_err() {
        let _ = fs::remove_file(&target);
        return confirm_error();
    }

    Json(json!({
        "success": true,
        "sessionId": session_id,
        "destinationPath": destination_path,
        "bytes": bytes.len(),
        "sha256": entry.fingerprint,
    }))
    .into_response()
}

/// Test-only helpers keep the module free of unused imports in release builds.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_project_ids() {
        assert!(is_project_id("proj-1"));
        assert!(is_project_id("a"));
        assert!(!is_project_id(""));
        assert!(!is_project_id("Upper"));
        assert!(!is_project_id("bad_id"));
        assert!(!is_project_id(&"a".repeat(64)));
    }

    #[test]
    fn rejects_path_escape_in_destinations() {
        assert!(brain::validate_destination("docs/report.md").is_ok());
        assert!(brain::validate_destination("../escape").is_err());
    }
}
