//! Routes for Brain artifact indexing, search, resume context, RMemory
//! candidates and binary import.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use axum::body::Bytes;
use axum::extract::{Path as AxumPath, Query};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::brain_index;

const MAX_IMPORT_BYTES: usize = 5 * 1024 * 1024;
const STORAGE_LIMIT: u64 = 50 * 1024 * 1024;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn annotate(AxumPath(session_id): AxumPath<String>, Json(body): Json<Value>) -> Response {
    let root = brain::config_root();
    let file_path = body.get("filePath").and_then(|value| value.as_str()).unwrap_or_default();
    let summary = body.get("summary").and_then(|value| value.as_str()).unwrap_or_default();
    let tags: Vec<String> = body
        .get("tags")
        .and_then(|value| value.as_array())
        .map(|values| {
            values
                .iter()
                .filter_map(|value| value.as_str().map(|text| text.to_string()))
                .collect()
        })
        .unwrap_or_default();

    match brain_index::annotate(&root, &session_id, file_path, summary, &tags) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::CONFLICT, "Brain annotation rejected."),
    }
}

pub async fn search(Query(query): Query<HashMap<String, String>>) -> Response {
    let root = brain::config_root();
    let term = query.get("q").cloned().unwrap_or_default();
    if term.trim().is_empty() {
        return error(StatusCode::BAD_REQUEST, "Invalid Brain search.");
    }

    match brain_index::search(&root, &term) {
        Ok(records) => Json(json!({ "records": records, "owner": "local-cli" })).into_response(),
        Err(_) => error(StatusCode::BAD_REQUEST, "Invalid Brain search."),
    }
}

pub async fn resume(AxumPath(session_id): AxumPath<String>) -> Response {
    let root = brain::config_root();
    match brain_index::resume_context(&root, &session_id) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::NOT_FOUND, "Brain session resume unavailable."),
    }
}

pub async fn memory_candidate(
    AxumPath(session_id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let root = brain::config_root();
    let path = query.get("path").cloned().unwrap_or_default();
    match brain_index::memory_candidate(&root, &session_id, &path) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(
            StatusCode::NOT_FOUND,
            "No verified Brain memory candidate available.",
        ),
    }
}

pub async fn import(
    AxumPath(session_id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
    body: Bytes,
) -> Response {
    let Some(name) = query.get("name").cloned().filter(|value| !value.is_empty()) else {
        return error(
            StatusCode::CONFLICT,
            "Artifact upload rejected (type, size, path, quota or collision).",
        );
    };

    if body.is_empty() || body.len() > MAX_IMPORT_BYTES || !brain_index::is_importable_filename(&name) {
        return error(
            StatusCode::CONFLICT,
            "Artifact upload rejected (type, size, path, quota or collision).",
        );
    }

    let root = brain::config_root();
    let Ok((dir, _)) = brain::read_session(&root, &session_id) else {
        return error(
            StatusCode::CONFLICT,
            "Artifact upload rejected (type, size, path, quota or collision).",
        );
    };

    let Some(destination) = brain::validate_destination(&format!("artifacts/{name}")).ok() else {
        return error(
            StatusCode::CONFLICT,
            "Artifact upload rejected (type, size, path, quota or collision).",
        );
    };

    let target = dir.join(destination);
    if brain::assert_safe(&dir, &target).is_err() || target.exists() {
        return error(
            StatusCode::CONFLICT,
            "Artifact upload rejected (type, size, path, quota or collision).",
        );
    }

    let usage = brain::storage_usage(&dir)
        .ok()
        .and_then(|value| value.get("totalBytes").and_then(|total| total.as_u64()))
        .unwrap_or(0);
    if usage + reserved_bytes(&dir) + body.len() as u64 > STORAGE_LIMIT {
        return error(
            StatusCode::CONFLICT,
            "Artifact upload rejected (type, size, path, quota or collision).",
        );
    }

    if let Some(parent) = target.parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let write_result = (|| -> std::io::Result<()> {
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)?;
        file.write_all(&body)?;
        Ok(())
    })();

    match write_result {
        Ok(()) => (
            StatusCode::CREATED,
            Json(json!({
                "success": true,
                "filePath": format!("artifacts/{name}"),
                "bytes": body.len(),
                "sha256": brain::sha256_hex(&body),
            })),
        )
            .into_response(),
        Err(_) => {
            let _ = std::fs::remove_file(&target);
            error(
                StatusCode::CONFLICT,
                "Artifact upload rejected (type, size, path, quota or collision).",
            )
        }
    }
}

fn reserved_bytes(dir: &Path) -> u64 {
    let reservations: PathBuf = dir.join(".transfers");
    let Ok(entries) = std::fs::read_dir(&reservations) else {
        return 0;
    };

    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with("btx_") || !name.ends_with(".json") {
                return None;
            }
            let raw = std::fs::read_to_string(entry.path()).ok()?;
            serde_json::from_str::<Value>(&raw)
                .ok()?
                .get("totalBytes")
                .and_then(|value| value.as_u64())
        })
        .sum()
}
