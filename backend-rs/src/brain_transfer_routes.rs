//! Routes for resumable Brain artifact transfers.

use std::collections::HashMap;

use axum::body::Bytes;
use axum::extract::{Path as AxumPath, Query};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::brain_transfers;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn begin(AxumPath(session_id): AxumPath<String>, Json(body): Json<Value>) -> Response {
    let root = brain::config_root();
    let filename = body.get("filename").and_then(|value| value.as_str()).unwrap_or_default();
    let total_bytes = body.get("totalBytes").and_then(|value| value.as_u64()).unwrap_or(0);
    let sha256 = body.get("sha256").and_then(|value| value.as_str()).unwrap_or_default();

    match brain_transfers::begin(&root, &session_id, filename, total_bytes, sha256) {
        Ok(value) => (StatusCode::CREATED, Json(value)).into_response(),
        Err(_) => error(
            StatusCode::CONFLICT,
            "Brain transfer initialization rejected.",
        ),
    }
}

pub async fn inspect(
    AxumPath((session_id, transfer_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_transfers::inspect(&root, &session_id, &transfer_id) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::NOT_FOUND, "Brain transfer not available."),
    }
}

pub async fn chunk(
    AxumPath((session_id, transfer_id)): AxumPath<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    body: Bytes,
) -> Response {
    let Some(offset) = query.get("offset").and_then(|value| value.parse::<u64>().ok()) else {
        return error(
            StatusCode::CONFLICT,
            "Brain transfer chunk rejected; check current offset.",
        );
    };

    let root = brain::config_root();
    match brain_transfers::append(&root, &session_id, &transfer_id, offset, &body) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(
            StatusCode::CONFLICT,
            "Brain transfer chunk rejected; check current offset.",
        ),
    }
}

pub async fn finish(
    AxumPath((session_id, transfer_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_transfers::finish(&root, &session_id, &transfer_id) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(
            StatusCode::CONFLICT,
            "Brain transfer is incomplete or checksum mismatch.",
        ),
    }
}

pub async fn abort(
    AxumPath((session_id, transfer_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match brain_transfers::abort(&root, &session_id, &transfer_id) {
        Ok(value) => Json(value).into_response(),
        Err(_) => error(StatusCode::NOT_FOUND, "Brain transfer not available."),
    }
}
