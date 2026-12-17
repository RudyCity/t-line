//! SuperAgent plugin API bridge.
//!
//! Ports `superAgentPluginRoutes.ts`: list with a last-resort empty shape, detail,
//! logs with a clamped line count, UI metadata and management actions, all on
//! fixed `/api/plugins*` Core paths.

use std::sync::Arc;

use axum::extract::{Path as AxumPath, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

fn workspace_of(headers: &HeaderMap, uri: &axum::http::Uri) -> String {
    headers
        .get("x-workspace-path")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .or_else(|| crate::query::param(uri.query(), "workspace"))
        .unwrap_or_default()
}

async fn call_core(
    app: &Arc<AppState>,
    method: &str,
    path: &str,
    workspace: &str,
    body: Option<&Value>,
    timeout_ms: u64,
) -> (u16, Value) {
    let workspace = if workspace.is_empty() { None } else { Some(workspace) };
    let response = app
        .upstream
        .send_request(method, path, workspace, None, body, timeout_ms)
        .await;
    match response {
        Ok(response) => {
            let status = response.status().as_u16();
            match response.text().await {
                Ok(text) if text.len() <= 1024 * 1024 => {
                    let payload = if text.is_empty() {
                        json!({})
                    } else {
                        serde_json::from_str(&text).unwrap_or_else(|_| {
                            json!({ "success": false, "error": "Invalid response from SuperAgent Core." })
                        })
                    };
                    (status, payload)
                }
                _ => (
                    502,
                    json!({ "success": false, "error": "Invalid response from SuperAgent Core." }),
                ),
            }
        }
        Err(crate::upstream::UpstreamError::NoToken) => (
            503,
            json!({ "success": false, "error": "SuperAgent service authentication is unavailable." }),
        ),
        Err(_) => (
            503,
            json!({ "success": false, "error": "SuperAgent plugin API is unavailable." }),
        ),
    }
}

fn clamp_lines(raw: Option<&str>) -> u32 {
    raw.and_then(|value| value.trim().parse::<i64>().ok())
        .map(|value| value.clamp(1, 400) as u32)
        .unwrap_or(80)
}

/// `GET /api/superagent/plugins`
pub async fn list(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&headers, &uri);
    let (status, payload) = call_core(&app, "GET", "/api/plugins", &workspace, None, 3_000).await;
    if status >= 400 || !payload.get("plugins").map(|value| value.is_array()).unwrap_or(false) {
        return Json(json!({
            "success": false,
            "error": payload.get("error").cloned().unwrap_or_else(|| Value::String(
                "SuperAgent plugin API unavailable".into()
            )),
            "plugins": [],
            "staged": [],
            "diagnostics": [],
        }))
        .into_response();
    }
    Json(payload).into_response()
}

/// `GET /api/superagent/plugins/:id`
pub async fn detail(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&headers, &uri);
    let path = format!("/api/plugins/{}", crate::upstream::encode_component(&id));
    status_json(call_core(&app, "GET", &path, &workspace, None, 4_000).await)
}

/// `GET /api/superagent/plugins/:id/logs?lines=N`
pub async fn logs(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&headers, &uri);
    let lines = clamp_lines(crate::query::param(uri.query(), "lines").as_deref());
    let path = format!(
        "/api/plugins/{}/logs?lines={lines}",
        crate::upstream::encode_component(&id)
    );
    status_json(call_core(&app, "GET", &path, &workspace, None, 4_000).await)
}

/// `GET /api/superagent/plugins/:id/ui`
pub async fn ui(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let trimmed = id.trim().to_string();
    if trimmed.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "error": "Plugin id is required." })),
        )
            .into_response();
    }
    let workspace = workspace_of(&headers, &uri);
    let path = format!(
        "/api/plugins/{}/ui",
        crate::upstream::encode_component(&trimmed)
    );
    status_json(call_core(&app, "GET", &path, &workspace, None, 4_000).await)
}

/// `POST /api/superagent/plugins/:id/action`
pub async fn action(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let workspace = workspace_of(&headers, &uri);
    let path = format!(
        "/api/plugins/{}/action",
        crate::upstream::encode_component(&id)
    );
    status_json(call_core(&app, "POST", &path, &workspace, Some(&body), 6_000).await)
}

fn status_json((status, payload): (u16, Value)) -> Response {
    (
        StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
        Json(payload),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::clamp_lines;

    #[test]
    fn log_line_counts_are_bounded() {
        assert_eq!(clamp_lines(None), 80);
        assert_eq!(clamp_lines(Some("10")), 10);
        assert_eq!(clamp_lines(Some("0")), 1);
        assert_eq!(clamp_lines(Some("9999")), 400);
        assert_eq!(clamp_lines(Some("abc")), 80);
    }
}
