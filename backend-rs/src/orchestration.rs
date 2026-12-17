//! SuperAgent orchestration proxy.
//!
//! Mirrors `backend/src/orchestrationProxy.ts`: a fixed set of read/mutate
//! endpoints, a 10 s timeout, a 512 KB response cap, status pass-through, and a
//! 503 with a descriptive error when the Core is unreachable.

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::upstream::UpstreamError;
use crate::AppState;

const MAX_BYTES: usize = 512_000;
const TIMEOUT_MS: u64 = 10_000;

async fn forward(
    app: Arc<AppState>,
    method: &str,
    path: &str,
    workspace: Option<String>,
    body: Option<Value>,
) -> Response {
    let result = app
        .upstream
        .request_raw(
            method,
            path,
            workspace.as_deref(),
            None,
            body.as_ref(),
            TIMEOUT_MS,
            MAX_BYTES,
        )
        .await;

    match result {
        Ok((status, text)) => {
            let status = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY);
            match serde_json::from_str::<Value>(&text) {
                Ok(value) => (status, Json(value)).into_response(),
                Err(_) => (status, [("content-type", "application/json")], text).into_response(),
            }
        }
        Err(UpstreamError::NoToken) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "success": false,
                "error": "Orchestration service unreachable: SuperAgent service authentication is unavailable.",
            })),
        )
            .into_response(),
        Err(error) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "success": false,
                "error": format!("Orchestration service unreachable: {error}"),
            })),
        )
            .into_response(),
    }
}

async fn forward_get(app: Arc<AppState>, path: &str, workspace: Option<String>) -> Response {
    let mut path = path.to_string();
    if let Some(workspace) = workspace.as_deref() {
        path.push_str("?workspace=");
        path.push_str(&crate::upstream::encode_component(workspace));
    }
    forward(app, "GET", &path, workspace, None).await
}

pub async fn status(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    forward_get(app, "/api/orchestration/status", query.get("workspace").cloned()).await
}

pub async fn metrics(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    forward_get(app, "/api/orchestration/metrics", query.get("workspace").cloned()).await
}

pub async fn dags(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    forward_get(app, "/api/orchestration/dags", query.get("workspace").cloned()).await
}

pub async fn dag(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let workspace = body
        .get("workspace")
        .and_then(|value| value.as_str())
        .map(|value| value.to_string());
    forward(app, "POST", "/api/orchestration/dag", workspace, Some(body)).await
}

pub async fn dag_cancel(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let workspace = body
        .get("workspace")
        .and_then(|value| value.as_str())
        .map(|value| value.to_string());
    forward(app, "POST", "/api/orchestration/dag/cancel", workspace, Some(body)).await
}
