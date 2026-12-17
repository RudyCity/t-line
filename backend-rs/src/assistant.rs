//! Operator-only, read-only assistant proxies.
//!
//! Mirrors `approvalStatusProxy.ts`, `agentTimelineProxy.ts` and
//! `tlineAssistantTurns.ts`. All three are deliberately narrow: explicit
//! workspace/session parameters, no arbitrary upstream path, a strict size cap,
//! and - for turns - an explicit projection so prompts and credentials can
//! never leak through this surface.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::upstream::{encode_component, UpstreamError};
use crate::AppState;

const WORKSPACE_MAX_LEN: usize = 4096;
const APPROVALS_MAX_BYTES: usize = 64_000;
const TURNS_MAX_BYTES: usize = 96_000;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn workspace_is_valid(workspace: &str) -> bool {
    !workspace.is_empty()
        && workspace.len() <= WORKSPACE_MAX_LEN
        && !workspace.chars().any(|value| (value as u32) < 0x20)
}

/// `^[a-zA-Z0-9_-]{1,128}$` - approvals and timeline scope.
fn scope_session_is_valid(session: &str) -> bool {
    !session.is_empty()
        && session.len() <= 128
        && session
            .chars()
            .all(|value| value.is_ascii_alphanumeric() || value == '_' || value == '-')
}

/// `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$` - chat turn scope.
fn turn_session_is_valid(session: &str) -> bool {
    let mut chars = session.chars();
    let Some(first) = chars.next() else {
        return false;
    };

    first.is_ascii_alphanumeric()
        && session.len() <= 128
        && chars.all(|value| value.is_ascii_alphanumeric() || matches!(value, '.' | '_' | ':' | '-'))
}

fn cursor_is_valid(cursor: &str) -> bool {
    !cursor.is_empty() && cursor.len() <= 15 && cursor.chars().all(|value| value.is_ascii_digit())
}

pub async fn approvals(State(app): State<Arc<AppState>>, Query(query): Query<HashMap<String, String>>) -> Response {
    let workspace = query.get("workspace").cloned().unwrap_or_default();
    let session = query.get("sessionId").cloned().unwrap_or_default();

    if !workspace_is_valid(&workspace) || !scope_session_is_valid(&session) {
        return error(StatusCode::BAD_REQUEST, "Invalid approval scope");
    }

    let result = app
        .upstream
        .request_raw(
            "GET",
            "/api/tline/approvals",
            Some(&workspace),
            Some(&session),
            None,
            8_000,
            APPROVALS_MAX_BYTES,
        )
        .await;

    match result {
        Ok((status, body)) => match serde_json::from_str::<Value>(&body) {
            Ok(value) => (
                StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
                Json(value),
            )
                .into_response(),
            Err(_) => error(StatusCode::BAD_GATEWAY, "Invalid Core approval state"),
        },
        Err(UpstreamError::NoToken) => {
            error(StatusCode::SERVICE_UNAVAILABLE, "Core authorization unavailable")
        }
        Err(_) => error(StatusCode::SERVICE_UNAVAILABLE, "Core approval state unavailable"),
    }
}

pub async fn agent_timeline(State(app): State<Arc<AppState>>, Query(query): Query<HashMap<String, String>>) -> Response {
    let workspace = query.get("workspace").cloned().unwrap_or_default();
    let session = query.get("sessionId").cloned().unwrap_or_default();
    let cursor = query.get("cursor").cloned().unwrap_or_else(|| "0".to_string());

    if !workspace_is_valid(&workspace) || !scope_session_is_valid(&session) || !cursor_is_valid(&cursor)
    {
        return error(StatusCode::BAD_REQUEST, "Exact workspace, session and cursor required");
    }

    let path = format!(
        "/api/tline/agent-timeline?workspace={}&sessionId={}&cursor={}",
        encode_component(&workspace),
        encode_component(&session),
        cursor
    );

    match app
        .upstream
        .request_json("GET", &path, Some(&workspace), None, None, 8_000)
        .await
    {
        Ok(value) => Json(value).into_response(),
        Err(UpstreamError::NoToken) => {
            error(StatusCode::SERVICE_UNAVAILABLE, "Core authorization unavailable")
        }
        Err(UpstreamError::NonJson) => error(StatusCode::BAD_GATEWAY, "Invalid Core timeline response"),
        Err(_) => error(StatusCode::SERVICE_UNAVAILABLE, "Core timeline unavailable"),
    }
}

/// `GET /api/superagent/assistant/agent-stream` - SSE passthrough of the Core
/// agent journal (mirrors `agentTimelineStreamProxy.ts`).
pub async fn agent_stream(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let workspace = query.get("workspace").cloned().unwrap_or_default();
    let session = query.get("sessionId").cloned().unwrap_or_default();
    let cursor = query.get("cursor").cloned().unwrap_or_else(|| "0".to_string());

    if !workspace_is_valid(&workspace)
        || !scope_session_is_valid(&session)
        || !cursor_is_valid(&cursor)
    {
        return error(StatusCode::BAD_REQUEST, "Exact journal scope required");
    }

    let path = format!(
        "/api/tline/agent-timeline/stream?workspace={}&sessionId={}&cursor={}",
        encode_component(&workspace),
        encode_component(&session),
        cursor
    );

    let response = app
        .upstream
        .send_request("GET", &path, Some(&workspace), Some(&session), None, 45_000)
        .await;

    let response = match response {
        Ok(response) => response,
        Err(UpstreamError::NoToken) => {
            return error(StatusCode::SERVICE_UNAVAILABLE, "Core authorization unavailable")
        }
        Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "Core stream unavailable"),
    };

    let is_event_stream = response
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.contains("text/event-stream"))
        .unwrap_or(false);

    if response.status().as_u16() != 200 || !is_event_stream {
        return error(
            StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY),
            "Core timeline stream refused",
        );
    }

    let mut out = axum::body::Body::from_stream(response.bytes_stream()).into_response();
    *out.status_mut() = StatusCode::OK;
    let headers = out.headers_mut();
    headers.insert(
        axum::http::header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static("text/event-stream; charset=utf-8"),
    );
    headers.insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store, no-transform"),
    );
    headers.insert(
        "x-accel-buffering",
        axum::http::HeaderValue::from_static("no"),
    );
    out
}

pub async fn assistant_turns(State(app): State<Arc<AppState>>, Query(query): Query<HashMap<String, String>>) -> Response {
    forward_turns(app, query, false).await
}

pub async fn assistant_turns_recover(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    forward_turns(app, query, true).await
}

async fn forward_turns(app: Arc<AppState>, query: HashMap<String, String>, recover: bool) -> Response {
    let workspace = query.get("workspace").cloned().unwrap_or_default();
    let session = query.get("sessionId").cloned().unwrap_or_default();

    if !workspace_is_valid(&workspace) || !turn_session_is_valid(&session) {
        return error(StatusCode::BAD_REQUEST, "Explicit workspace/session required");
    }

    let (method, path, body) = if recover {
        (
            "POST",
            "/api/chat/turns/recover".to_string(),
            Some(json!({ "sessionId": session })),
        )
    } else {
        ("GET", "/api/chat/turns".to_string(), None)
    };

    let (status, text) = match app
        .upstream
        .request_raw(
            method,
            &path,
            Some(&workspace),
            Some(&session),
            body.as_ref(),
            6_000,
            TURNS_MAX_BYTES,
        )
        .await
    {
        Ok(value) => value,
        Err(UpstreamError::NoToken) => {
            return error(StatusCode::SERVICE_UNAVAILABLE, "Core authentication unavailable")
        }
        Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "Core turn service unavailable"),
    };

    let payload: Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(_) => return error(StatusCode::BAD_GATEWAY, "Invalid Core turn metadata"),
    };

    if status >= 300 {
        let message = if status == 400 {
            "Chat session not initialized"
        } else {
            "Core request rejected"
        };
        return error(
            StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
            message,
        );
    }

    if recover {
        let resumed = payload.get("resumed").and_then(|value| value.as_i64());
        let success = payload.get("success").and_then(|value| value.as_bool());
        let echoed = payload.get("sessionId").and_then(|value| value.as_str());

        if success != Some(true) || echoed != Some(session.as_str()) || resumed.is_none() {
            return error(StatusCode::BAD_GATEWAY, "Invalid Core turn metadata");
        }

        return Json(json!({ "success": true, "sessionId": session, "resumed": resumed }))
            .into_response();
    }

    let Some(turns) = payload.get("turns").and_then(|value| value.as_array()) else {
        return error(StatusCode::BAD_GATEWAY, "Invalid Core turn metadata");
    };

    if payload.get("sessionId").and_then(|value| value.as_str()) != Some(session.as_str())
        || turns.len() > 100
    {
        return error(StatusCode::BAD_GATEWAY, "Invalid Core turn metadata");
    }

    let mut projected = Vec::with_capacity(turns.len());
    for turn in turns {
        let turn_id = turn.get("turnId").and_then(|value| value.as_str()).unwrap_or_default();
        let state = turn.get("state").and_then(|value| value.as_str()).unwrap_or_default();

        let turn_id_valid = (8..=128).contains(&turn_id.len())
            && turn_id
                .chars()
                .all(|value| value.is_ascii_alphanumeric() || value == '_' || value == '-');
        let state_valid = matches!(
            state,
            "accepted"
                | "queued"
                | "recoverable"
                | "running"
                | "completed"
                | "failed"
                | "cancelled"
                | "interrupted"
        );

        if !turn_id_valid || !state_valid {
            return error(StatusCode::BAD_GATEWAY, "Invalid Core turn metadata");
        }

        projected.push(json!({
            "turnId": turn_id,
            "state": state,
            "createdAt": turn.get("createdAt").and_then(|value| value.as_i64()).unwrap_or(0),
            "startedAt": turn.get("startedAt").and_then(|value| value.as_i64()),
            "finishedAt": turn.get("finishedAt").and_then(|value| value.as_i64()),
        }));
    }

    Json(json!({ "success": true, "sessionId": session, "turns": projected })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_workspace_scope() {
        assert!(workspace_is_valid("C:/dev/proj"));
        assert!(!workspace_is_valid(""));
        assert!(!workspace_is_valid("bad\u{0001}path"));
        assert!(!workspace_is_valid(&"a".repeat(WORKSPACE_MAX_LEN + 1)));
    }

    #[test]
    fn validates_session_formats() {
        assert!(scope_session_is_valid("session_1-A"));
        assert!(!scope_session_is_valid("session.1"));
        assert!(!scope_session_is_valid(""));
        assert!(turn_session_is_valid("studio-123.a:b"));
        assert!(!turn_session_is_valid("-leading-dash"));
    }

    #[test]
    fn validates_cursor() {
        assert!(cursor_is_valid("0"));
        assert!(cursor_is_valid("123456789012345"));
        assert!(!cursor_is_valid(""));
        assert!(!cursor_is_valid("12a"));
        assert!(!cursor_is_valid("1234567890123456"));
    }
}
