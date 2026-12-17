//! Security and access-management routes.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::auth::ClientInfo;
use crate::AppState;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn connections(State(app): State<Arc<AppState>>) -> Json<Value> {
    Json(app.security.connections())
}

pub async fn set_rule(
    State(app): State<Arc<AppState>>,
    client: ClientInfo,
    Json(body): Json<Value>,
) -> Response {
    let ip = body.get("ip").and_then(|value| value.as_str()).unwrap_or_default();
    let rule = body.get("rule").and_then(|value| value.as_str()).unwrap_or_default();

    match app.security.set_rule(ip, rule, &client.ip) {
        Ok(()) => Json(json!({ "success": true })).into_response(),
        Err(message) => error(StatusCode::BAD_REQUEST, message),
    }
}

pub async fn reset(State(app): State<Arc<AppState>>) -> Json<Value> {
    app.security.reset();
    Json(json!({ "success": true }))
}
