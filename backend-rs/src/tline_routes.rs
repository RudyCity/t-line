//! Fixed-path T-Line helper bridges.
//!
//! Ports `superAgentTaskEvents.ts`, `superAgentTaskCancel.ts`,
//! `superAgentTaskRetry.ts` and `superAgentParityBridge.ts`. Every upstream path
//! is a trusted constant; the renderer can never supply a URL, method or command.

use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

const SESSION_MAX: usize = 128;

fn valid_workspace(value: &str) -> bool {
    !value.is_empty() && value.len() <= 4096 && !value.chars().any(|c| (c as u32) < 0x20)
}

fn valid_session(value: &str, max: usize) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    value.len() <= max
        && first.is_ascii_alphanumeric()
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}

fn hex(value: &str, len: usize) -> bool {
    value.len() == len && value.chars().all(|c| c.is_ascii_hexdigit())
}

fn digits(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len()) && value.chars().all(|c| c.is_ascii_digit())
}

fn valid_event_id(value: &str) -> bool {
    match value.split_once('.') {
        Some((head, tail)) => hex(head, 16) && digits(tail, 1, 12),
        None => false,
    }
}

fn valid_job(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("clj_") else {
        return false;
    };
    let Some((digits_part, suffix)) = rest.rsplit_once('_') else {
        return false;
    };
    digits(digits_part, 8, 17) && hex(suffix, 8)
}

fn no_store(mut response: Response) -> Response {
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

fn query_value(uri: &axum::http::Uri, name: &str) -> Option<String> {
    crate::query::param(uri.query(), name)
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// `GET /api/superagent/tasks/events` - scoped SSE relay.
pub async fn task_events(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = query_value(&uri, "workspace").unwrap_or_default();
    let session = query_value(&uri, "sessionId").unwrap_or_default();
    let last_id = headers
        .get("last-event-id")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .or_else(|| query_value(&uri, "lastEventId"));

    let valid_last = match last_id.as_deref() {
        None => true,
        Some(value) => valid_event_id(value),
    };
    if !valid_workspace(&workspace) || !valid_session(&session, SESSION_MAX) || !valid_last {
        return error(
            StatusCode::BAD_REQUEST,
            "Valid workspace, sessionId and optional SSE event ID required.",
        );
    }

    let path = format!(
        "/api/tline/tasks/events?workspace={}&sessionId={}",
        crate::upstream::encode_component(&workspace),
        crate::upstream::encode_component(&session)
    );
    let mut extra: Vec<(&str, &str)> = vec![("accept", "text/event-stream")];
    if let Some(id) = last_id.as_deref() {
        extra.push(("last-event-id", id));
    }

    let response = app
        .upstream
        .send_custom("GET", &path, Some(&workspace), Some(&session), None, 7_000, &extra)
        .await;

    let response = match response {
        Ok(response) => response,
        Err(crate::upstream::UpstreamError::NoToken) => {
            return error(StatusCode::SERVICE_UNAVAILABLE, "SuperAgent service authorization unavailable.")
        }
        Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "Task stream disconnected."),
    };

    let is_event_stream = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.contains("text/event-stream"))
        .unwrap_or(false);
    if response.status().as_u16() != 200 || !is_event_stream {
        return error(
            if response.status().as_u16() == 403 {
                StatusCode::FORBIDDEN
            } else {
                StatusCode::BAD_GATEWAY
            },
            "SuperAgent task event stream unavailable.",
        );
    }

    let mut out = Body::from_stream(response.bytes_stream()).into_response();
    *out.status_mut() = StatusCode::OK;
    out.headers_mut().insert(
        header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static("text/event-stream; charset=utf-8"),
    );
    out.headers_mut().insert(
        header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-cache, no-transform"),
    );
    out.headers_mut().insert(
        header::CONNECTION,
        axum::http::HeaderValue::from_static("keep-alive"),
    );
    out.headers_mut().insert(
        "x-accel-buffering",
        axum::http::HeaderValue::from_static("no"),
    );
    out
}

async fn control_post(
    app: &Arc<AppState>,
    path: &str,
    workspace: &str,
    body: &Value,
    timeout_ms: u64,
) -> Response {
    let response = app
        .upstream
        .send_request("POST", path, Some(workspace), None, Some(body), timeout_ms)
        .await;

    match response {
        Ok(response) => {
            let status = StatusCode::from_u16(response.status().as_u16())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            match response.text().await {
                Ok(text) if text.len() <= 8_192 => match serde_json::from_str::<Value>(&text) {
                    Ok(payload) if payload.is_object() => (status, Json(payload)).into_response(),
                    _ => error(
                        StatusCode::BAD_GATEWAY,
                        "Invalid SuperAgent task control response.",
                    ),
                },
                _ => error(
                    StatusCode::BAD_GATEWAY,
                    "Invalid SuperAgent task control response.",
                ),
            }
        }
        Err(crate::upstream::UpstreamError::NoToken) => {
            error(StatusCode::SERVICE_UNAVAILABLE, "SuperAgent authorization unavailable.")
        }
        Err(_) => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "SuperAgent task control service unavailable.",
        ),
    }
}

/// `POST /api/superagent/tasks/cancel/:action`
pub async fn task_cancel(
    State(app): State<Arc<AppState>>,
    AxumPath(action): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    if action != "prepare" && action != "confirm" {
        return error(StatusCode::NOT_FOUND, "Unknown task control action.");
    }

    let workspace = body.get("workspace").and_then(|value| value.as_str()).unwrap_or_default();
    let session = body.get("sessionId").and_then(|value| value.as_str()).unwrap_or_default();
    let job = body.get("jobId").and_then(|value| value.as_str()).unwrap_or_default();
    let challenge = body.get("challenge").and_then(|value| value.as_str());

    let valid = valid_workspace(workspace)
        && valid_session(session, SESSION_MAX)
        && valid_job(job)
        && if action == "prepare" {
            challenge.is_none()
        } else {
            challenge.map(|value| hex(value, 48)).unwrap_or(false)
        };
    if !valid {
        return error(StatusCode::BAD_REQUEST, "Invalid task control request.");
    }

    let payload = json!({
        "workspace": workspace,
        "sessionId": session,
        "jobId": job,
        "challenge": challenge,
    });
    control_post(&app, &format!("/api/tline/tasks/cancel/{action}"), workspace, &payload, 5_000).await
}

/// `POST /api/superagent/tasks/retry/:stage`
pub async fn task_retry(
    State(app): State<Arc<AppState>>,
    AxumPath(stage): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    if stage != "prepare" && stage != "confirm" {
        return error(StatusCode::NOT_FOUND, "Unknown retry stage.");
    }

    let workspace = body.get("workspace").and_then(|value| value.as_str()).unwrap_or_default();
    let session = body.get("sessionId").and_then(|value| value.as_str()).unwrap_or_default();
    let job = body.get("jobId").and_then(|value| value.as_str()).unwrap_or_default();
    let prompt = body.get("prompt").and_then(|value| value.as_str());
    let challenge = body.get("challenge").and_then(|value| value.as_str());

    let valid = valid_workspace(workspace)
        && valid_session(session, SESSION_MAX)
        && valid_job(job)
        && if stage == "prepare" {
            prompt
                .map(|value| value.trim().len() >= 20 && value.len() <= 4_000 && !value.contains('\0'))
                .unwrap_or(false)
                && challenge.is_none()
        } else {
            challenge.map(|value| hex(value, 48)).unwrap_or(false) && prompt.is_none()
        };
    if !valid {
        return error(StatusCode::BAD_REQUEST, "Invalid retry request.");
    }

    let payload = json!({
        "workspace": workspace,
        "sessionId": session,
        "jobId": job,
        "prompt": prompt,
        "challenge": challenge,
    });
    control_post(&app, &format!("/api/tline/tasks/retry/{stage}"), workspace, &payload, 8_000).await
}

const PARITY_ACTIONS: [(&str, &str); 10] = [
    ("capabilities", "/api/tline/capabilities"),
    ("daemon.status", "/api/daemon/status"),
    ("gateway.status", "/api/gateway/status"),
    ("mcp.status", "/api/tline/inspect/mcp.status"),
    ("tools.catalog", "/api/tline/inspect/tools.catalog"),
    ("selfdev.status", "/api/tline/inspect/selfdev.status"),
    ("muse.status", "/api/tline/inspect/muse.status"),
    ("tasks.snapshot", "/api/tline/inspect/tasks.snapshot"),
    ("team.state", "/api/team/state"),
    ("studio.status", "/api/motion"),
];

/// `GET /api/superagent/parity/:action`
pub async fn parity(
    State(app): State<Arc<AppState>>,
    AxumPath(action): AxumPath<String>,
    uri: axum::http::Uri,
) -> Response {
    let Some((name, pathname)) = PARITY_ACTIONS.iter().find(|(name, _)| *name == action) else {
        return error(StatusCode::NOT_FOUND, "Unknown desktop parity capability.");
    };

    let workspace = query_value(&uri, "workspace").unwrap_or_default();
    if !valid_workspace(&workspace) {
        return error(StatusCode::BAD_REQUEST, "A valid workspace is required.");
    }

    let cursor = query_value(&uri, "cursor");
    if let Some(cursor) = cursor.as_deref() {
        if *name != "tasks.snapshot" || !hex(cursor, 64) {
            return error(StatusCode::BAD_REQUEST, "Invalid task cursor.");
        }
    }
    let session = query_value(&uri, "sessionId").filter(|value| !value.trim().is_empty());
    if let Some(session) = session.as_deref() {
        if *name != "team.state" || !valid_session(session, 256) {
            return error(StatusCode::BAD_REQUEST, "Invalid session id.");
        }
    }

    let mut path = format!(
        "{pathname}?workspace={}",
        crate::upstream::encode_component(&workspace)
    );
    if let Some(cursor) = cursor.as_deref() {
        path.push_str("&cursor=");
        path.push_str(&crate::upstream::encode_component(cursor));
    }

    let mut extra: Vec<(&str, &str)> = Vec::new();
    if let Some(session) = session.as_deref() {
        extra.push(("x-session-id", session));
    }

    let response = app
        .upstream
        .send_custom("GET", &path, Some(&workspace), None, None, 4_000, &extra)
        .await;

    let response = match response {
        Ok(response) => response,
        Err(crate::upstream::UpstreamError::NoToken) => {
            return error(
                StatusCode::SERVICE_UNAVAILABLE,
                "SuperAgent service token unavailable. Authenticated desktop capabilities cannot be queried.",
            )
        }
        Err(_) => return error(StatusCode::SERVICE_UNAVAILABLE, "SuperAgent capability request failed."),
    };

    let status =
        StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let text = match response.text().await {
        Ok(text) if text.len() <= 1024 * 1024 => text,
        _ => return error(StatusCode::BAD_GATEWAY, "Invalid JSON response from SuperAgent."),
    };
    let payload = match serde_json::from_str::<Value>(&text) {
        Ok(payload) if payload.is_object() => payload,
        _ => return error(StatusCode::BAD_GATEWAY, "Invalid JSON response from SuperAgent."),
    };

    if *name == "capabilities"
        && status.as_u16() == 200
        && (payload.get("server").and_then(|value| value.as_str()) != Some("superagent")
            || payload.get("schemaVersion").and_then(|value| value.as_u64()) != Some(1)
            || !payload.get("commands").map(|value| value.is_array()).unwrap_or(false))
    {
        return error(
            StatusCode::BAD_GATEWAY,
            "Upstream is not a compatible SuperAgent capability server.",
        );
    }

    no_store((status, Json(payload)).into_response())
}

/// `POST /api/superagent/log` - renderer log line, never forwarded upstream.
pub async fn log(Json(body): Json<Value>) -> Response {
    let _category = body.get("category").and_then(|value| value.as_str()).unwrap_or("TLINE-UI");
    let _message = body.get("message").and_then(|value| value.as_str()).unwrap_or("UI Event");
    Json(json!({ "success": true })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_sessions_workspaces_and_ids() {
        assert!(valid_workspace("C:/dev/proj"));
        assert!(!valid_workspace(""));
        assert!(!valid_workspace("bad\u{0001}"));
        assert!(valid_session("s-1", 128));
        assert!(!valid_session("-bad", 128));
        assert!(valid_session("1valid", 128));
        assert!(valid_event_id("0123456789abcdef.42"));
        assert!(!valid_event_id("0123456789abcdef"));
    }

    #[test]
    fn validates_job_ids_and_challenges() {
        assert!(valid_job("clj_12345678_abcdef12"));
        assert!(!valid_job("clj_123_abcdef12"));
        assert!(!valid_job("job_12345678_abcdef12"));
        assert!(hex(&"a".repeat(48), 48));
        assert!(!hex(&"z".repeat(48), 48));
    }

    #[test]
    fn parity_allowlist_is_exact() {
        assert!(PARITY_ACTIONS.iter().any(|(name, _)| *name == "team.state"));
        assert!(!PARITY_ACTIONS.iter().any(|(name, _)| *name == "shell.exec"));
        assert_eq!(PARITY_ACTIONS.len(), 10);
    }
}
