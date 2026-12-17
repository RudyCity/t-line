//! Routes for the local CLI Brain explorer (read-only slice).
//!
//! Mounted at `/api/superagent/brain` exactly like `superAgentRoutes.ts` does.

use std::path::Path;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain::{self, BrainError};
use crate::AppState;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn metrics() -> Response {
    let root = brain::config_root();
    match crate::brain_metrics::summarize(&root) {
        Ok(summary) => Json(summary).into_response(),
        Err(_) => error(StatusCode::SERVICE_UNAVAILABLE, "Brain metrics unavailable."),
    }
}

pub async fn sessions() -> Response {
    let root = brain::config_root();
    let sessions = brain::list_sessions(&root);
    Json(json!({ "sessions": sessions, "mode": "local-cli", "readOnly": true })).into_response()
}

fn resolve(root: &Path, id: &str) -> Result<std::path::PathBuf, Response> {
    brain::read_session(root, id)
        .map(|(dir, _)| dir)
        .map_err(|_| error(StatusCode::NOT_FOUND, "Brain session is unavailable."))
}

pub async fn files(AxumPath(session_id): AxumPath<String>) -> Response {
    let root = brain::config_root();
    let Ok(dir) = resolve(&root, &session_id) else {
        return error(StatusCode::NOT_FOUND, "Brain session is unavailable.");
    };

    let (files, truncated) = brain::list_files(&dir);
    Json(json!({
        "sessionId": session_id,
        "files": files,
        "readOnly": true,
        "truncated": truncated,
    }))
    .into_response()
}

pub async fn storage(AxumPath(session_id): AxumPath<String>) -> Response {
    let root = brain::config_root();
    let Ok(dir) = resolve(&root, &session_id) else {
        return error(StatusCode::NOT_FOUND, "Brain storage unavailable.");
    };

    match brain::storage_usage(&dir) {
        Ok(mut usage) => {
            if let Value::Object(map) = &mut usage {
                map.insert("sessionId".to_string(), json!(session_id));
                map.insert("readOnly".to_string(), json!(true));
            }
            Json(usage).into_response()
        }
        Err(_) => error(StatusCode::NOT_FOUND, "Brain storage unavailable."),
    }
}

pub async fn retention_preview(Query(query): Query<std::collections::HashMap<String, String>>) -> Response {
    let days = query
        .get("days")
        .and_then(|value| value.parse::<i64>().ok())
        .unwrap_or(30);

    if ![7, 30, 90].contains(&days) {
        return error(
            StatusCode::BAD_REQUEST,
            "Retention preview supports 7, 30 or 90 days.",
        );
    }

    let root = brain::config_root();
    let cutoff = crate::brain::iso_days_ago(days);
    let mut candidates = Vec::new();
    let mut scanned = 0usize;

    for session in brain::list_sessions(&root) {
        scanned += 1;
        if scanned > 200 || candidates.len() >= brain::SESSION_MAX_LIST {
            break;
        }

        let Ok((dir, _)) = brain::read_session(&root, &session.session_id) else {
            continue;
        };
        let Ok(scan) = brain::scan_area(&dir, "scratch") else {
            continue;
        };

        if scan.files > 0 {
            if let Some(modified) = scan.last_modified_at.as_deref() {
                if modified < cutoff.as_str() {
                    candidates.push(json!({
                        "sessionId": session.session_id,
                        "scratchFiles": scan.files,
                        "scratchBytes": scan.bytes,
                        "lastModifiedAt": scan.last_modified_at,
                    }));
                }
            }
        }
    }

    let total: u64 = candidates
        .iter()
        .filter_map(|entry| entry["scratchBytes"].as_u64())
        .sum();

    Json(json!({
        "days": days,
        "dryRun": true,
        "autoDelete": false,
        "candidates": candidates,
        "scanned": scanned,
        "partial": scanned > 200 || candidates.len() >= brain::SESSION_MAX_LIST,
        "totalCandidateBytes": total,
    }))
    .into_response()
}

pub async fn file(
    AxumPath(session_id): AxumPath<String>,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> Response {
    let root = brain::config_root();
    let Ok(dir) = resolve(&root, &session_id) else {
        return error(StatusCode::NOT_FOUND, "Brain file is unavailable.");
    };

    let relative = query.get("path").cloned().unwrap_or_default();
    match brain::read_file_preview(&dir, &relative) {
        Ok(mut preview) => {
            if let Value::Object(map) = &mut preview {
                map.insert("sessionId".to_string(), json!(session_id));
            }
            Json(preview).into_response()
        }
        Err(BrainError::PreviewUnsupported) => error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Preview supports text files up to 128 KiB.",
        ),
        Err(BrainError::PreviewBinary) => {
            error(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Binary preview not supported.")
        }
        Err(_) => error(StatusCode::NOT_FOUND, "Brain file is unavailable."),
    }
}

pub async fn download(
    AxumPath(session_id): AxumPath<String>,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> Response {
    let root = brain::config_root();
    let Ok(dir) = resolve(&root, &session_id) else {
        return error(StatusCode::NOT_FOUND, "Artifact unavailable.");
    };

    let relative = query.get("path").cloned().unwrap_or_default();
    match brain::download_artifact(&dir, &relative) {
        Ok((bytes, filename)) => {
            let mut response = Body::from(bytes).into_response();
            let headers = response.headers_mut();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/octet-stream"),
            );
            headers.insert(
                header::CONTENT_DISPOSITION,
                HeaderValue::from_str(&format!("attachment; filename=\"{filename}\""))
                    .unwrap_or(HeaderValue::from_static("attachment")),
            );
            headers.insert(
                "x-content-type-options",
                HeaderValue::from_static("nosniff"),
            );
            headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(BrainError::TooLarge) => error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Unsupported artifact download (20 MiB maximum).",
        ),
        Err(_) => error(StatusCode::NOT_FOUND, "Artifact unavailable."),
    }
}

#[allow(dead_code)]
fn unused(_: Arc<AppState>) {}
