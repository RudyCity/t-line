//! Two-step Brain scratch cleanup.
//!
//! Mirrors `prepareBrainCleanup` / `confirmBrainCleanup`: a 60 s one-time
//! challenge pinned to the scratch fingerprint, refused while a delegated job is
//! active, and never touching `artifacts/`, `evidence/` or the manifest.

use std::sync::Arc;

use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::brain_challenge::{self, Challenge, ChallengeAction};
use crate::brain_lock::BrainSessionLock;
use crate::brain_delegation;
use crate::AppState;

pub const CHALLENGE_TTL_MS: u64 = 60_000;
const OWNER: &str = "local-cli";

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn prepare(
    State(app): State<Arc<AppState>>,
    AxumPath(session_id): AxumPath<String>,
) -> Response {
    let root = brain::config_root();
    let Ok((dir, _)) = brain::read_session(&root, &session_id) else {
        return error(StatusCode::CONFLICT, "Unable to prepare Brain cleanup.");
    };

    match brain_delegation::active_delegation(&root, &dir) {
        Ok(true) => {
            return error(
                StatusCode::CONFLICT,
                "Unable to prepare Brain cleanup.",
            )
        }
        Ok(false) => {}
        Err(_) => return error(StatusCode::CONFLICT, "Unable to prepare Brain cleanup."),
    }

    let Ok(scratch) = brain::scan_area(&dir, "scratch") else {
        return error(StatusCode::CONFLICT, "Unable to prepare Brain cleanup.");
    };

    let expires_at = brain::now_millis() + CHALLENGE_TTL_MS;
    let challenge = brain_challenge::issue(
        &app.brain_challenges,
        Challenge {
            action: ChallengeAction::CleanScratch,
            owner: OWNER.to_string(),
            session_id: session_id.clone(),
            fingerprint: scratch.fingerprint.clone(),
            expires_at,
            bytes: scratch.bytes,
            file_path: None,
            destination_path: None,
            project_root: None,
        },
    );

    Json(json!({
        "sessionId": session_id,
        "challenge": challenge,
        "expiresInSeconds": 60,
        "preview": {
            "files": scratch.files,
            "bytes": scratch.bytes,
            "retained": ["artifacts/", "evidence/", "manifest.json"],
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
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    }

    // One-time: remove regardless of validation outcome.
    let entry = brain_challenge::take(&app.brain_challenges, &challenge);

    let Some(entry) = entry else {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    };

    if entry.action != ChallengeAction::CleanScratch
        || entry.owner != OWNER
        || entry.session_id != session_id
        || brain::now_millis() >= entry.expires_at
    {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    }

    let root = brain::config_root();
    let Ok((dir, _)) = brain::read_session(&root, &session_id) else {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    };

    let Ok(_lock) = BrainSessionLock::acquire(&dir) else {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    };

    match brain_delegation::active_delegation(&root, &dir) {
        Ok(true) | Err(_) => {
            return error(
                StatusCode::CONFLICT,
                "Cleanup rejected; request a new preview.",
            )
        }
        Ok(false) => {}
    }

    let Ok(scratch) = brain::scan_area(&dir, "scratch") else {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    };

    if scratch.fingerprint != entry.fingerprint {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    }

    let directory = dir.join("scratch");
    if brain::assert_safe(&dir, &directory).is_err() {
        return error(
            StatusCode::CONFLICT,
            "Cleanup rejected; request a new preview.",
        );
    }

    if let Err(io_error) = std::fs::remove_dir_all(&directory) {
        return error(
            StatusCode::CONFLICT,
            &format!("Cleanup rejected; request a new preview. ({io_error})"),
        );
    }
    let _ = std::fs::create_dir_all(&directory);

    Json(json!({
        "success": true,
        "sessionId": session_id,
        "reclaimedBytes": entry.bytes,
        "retained": ["artifacts/", "evidence/", "manifest.json"],
    }))
    .into_response()
}
