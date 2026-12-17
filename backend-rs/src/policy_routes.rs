//! Operator YOLO policy and manual context compaction.
//!
//! Mirrors `backend/src/superAgentPolicyRoutes.ts`. Core stays the single source
//! of truth: YOLO reads fail closed to `off`, and a write is confirmed by
//! re-reading rather than echoing the request.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::upstream::UpstreamError;
use crate::AppState;

const YOLO_MODES: [&str; 3] = ["off", "scoped", "full"];
const YOLO_MAX_BYTES: usize = 64_000;

fn is_mode(mode: &str) -> bool {
    YOLO_MODES.contains(&mode)
}

fn offline(status: StatusCode, error: &str) -> Response {
    (
        status,
        Json(json!({ "success": false, "mode": "off", "error": error })),
    )
        .into_response()
}

pub async fn get_yolo(State(app): State<Arc<AppState>>) -> Response {
    let result = app
        .upstream
        .request_raw("GET", "/api/desktop/yolo", None, None, None, 3_000, YOLO_MAX_BYTES)
        .await;

    let (status, payload) = match result {
        Ok((status, text)) => (
            status,
            serde_json::from_str::<Value>(&text).unwrap_or(Value::Null),
        ),
        Err(UpstreamError::NoToken) => {
            return offline(
                StatusCode::SERVICE_UNAVAILABLE,
                "SuperAgent YOLO state is unavailable.",
            )
        }
        Err(error) => return offline(StatusCode::SERVICE_UNAVAILABLE, &error.to_string()),
    };

    let mode = payload.get("mode").and_then(|value| value.as_str());
    if status != 200 || !mode.map(is_mode).unwrap_or(false) {
        let error = payload
            .get("error")
            .and_then(|value| value.as_str())
            .unwrap_or("SuperAgent YOLO state is unavailable.");

        return offline(
            if status == 200 {
                StatusCode::BAD_GATEWAY
            } else {
                StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY)
            },
            error,
        );
    }

    Json(json!({ "success": true, "mode": mode })).into_response()
}

pub async fn set_yolo(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let mode = body
        .get("mode")
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_lowercase())
        .unwrap_or_default();

    if !is_mode(&mode) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "error": "Invalid mode. Allowed: off, scoped, full" })),
        )
            .into_response();
    }

    let write = app
        .upstream
        .request_raw(
            "POST",
            "/api/desktop/yolo",
            None,
            None,
            Some(&json!({ "mode": mode })),
            3_000,
            YOLO_MAX_BYTES,
        )
        .await;

    let (status, payload) = match write {
        Ok((status, text)) => (
            status,
            serde_json::from_str::<Value>(&text).unwrap_or(Value::Null),
        ),
        Err(UpstreamError::NoToken) => {
            return offline(
                StatusCode::SERVICE_UNAVAILABLE,
                "SuperAgent YOLO state could not be updated.",
            )
        }
        Err(error) => return offline(StatusCode::SERVICE_UNAVAILABLE, &error.to_string()),
    };

    if status != 200 {
        let error = payload
            .get("error")
            .and_then(|value| value.as_str())
            .unwrap_or("SuperAgent YOLO state could not be updated.");
        return (
            StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
            Json(json!({ "success": false, "error": error })),
        )
            .into_response();
    }

    let confirmed = app
        .upstream
        .request_raw("GET", "/api/desktop/yolo", None, None, None, 3_000, YOLO_MAX_BYTES)
        .await;

    let effective = match confirmed {
        Ok((_, text)) => serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|payload| {
                payload
                    .get("mode")
                    .and_then(|value| value.as_str())
                    .map(|value| value.to_string())
            })
            .filter(|value| is_mode(value))
            .unwrap_or_else(|| "off".to_string()),
        Err(_) => "off".to_string(),
    };

    Json(json!({ "success": true, "mode": effective })).into_response()
}

/// `^[A-Za-z0-9._:-]{1,128}$`
fn session_id_is_valid(session: &str) -> bool {
    !session.is_empty()
        && session.len() <= 128
        && session
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || matches!(value, '.' | '_' | ':' | '-'))
}

pub async fn compact(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
    Json(body): Json<Value>,
) -> Response {
    if !app.upstream.has_service_token() {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "success": false, "error": "SuperAgent service authentication is unavailable." })),
        )
            .into_response();
    }

    let session = body
        .get("sessionId")
        .and_then(|value| value.as_str())
        .map(|value| value.trim().to_string())
        .unwrap_or_default();

    if !session.is_empty() && !session_id_is_valid(&session) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "error": "Invalid sessionId." })),
        )
            .into_response();
    }

    let mut path = String::from("/api/history/compaction/compact");
    let mut separator = '?';
    if let Some(workspace) = query.get("workspace").filter(|value| !value.is_empty()) {
        path.push(separator);
        path.push_str("workspace=");
        path.push_str(&crate::upstream::encode_component(workspace));
        separator = '&';
    }
    if !session.is_empty() {
        path.push(separator);
        path.push_str("sessionId=");
        path.push_str(&crate::upstream::encode_component(&session));
    }

    let result = app
        .upstream
        .request_raw("POST", &path, None, None, Some(&json!({})), 30_000, 512_000)
        .await;

    status_with_payload(result)
}

pub async fn compaction_status(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let mut path = String::from("/api/history/compaction");
    if let Some(workspace) = query.get("workspace").filter(|value| !value.is_empty()) {
        path.push_str("?workspace=");
        path.push_str(&crate::upstream::encode_component(workspace));
    }

    let result = app
        .upstream
        .request_raw("GET", &path, None, None, None, 5_000, 512_000)
        .await;

    status_with_payload(result)
}

fn status_with_payload(result: Result<(u16, String), UpstreamError>) -> Response {
    match result {
        Ok((status, text)) => {
            let status = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
            match serde_json::from_str::<Value>(&text) {
                Ok(value) => (status, Json(value)).into_response(),
                Err(_) => (
                    status,
                    Json(json!({ "success": false, "error": "Invalid Core response." })),
                )
                    .into_response(),
            }
        }
        Err(UpstreamError::NoToken) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "success": false, "error": "SuperAgent service authentication is unavailable." })),
        )
            .into_response(),
        Err(error) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "success": false, "error": error.to_string() })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_yolo_modes() {
        assert!(is_mode("off"));
        assert!(is_mode("scoped"));
        assert!(is_mode("full"));
        assert!(!is_mode("admin"));
        assert!(!is_mode(""));
    }

    #[test]
    fn validates_compaction_session_ids() {
        assert!(session_id_is_valid("studio-1.a:b"));
        assert!(!session_id_is_valid(""));
        assert!(!session_id_is_valid("bad/id"));
        assert!(!session_id_is_valid(&"a".repeat(129)));
    }
}
