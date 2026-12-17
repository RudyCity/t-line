//! HTTP surface.
//!
//! Slice 1 covers the auth contract the desktop shell boots against plus the
//! Rune-backed response normaliser that the proxy family will use.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::ClientInfo;
use crate::policy::Classification;
use crate::AppState;

pub async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        "service": "tline-backend-rs",
        "runtime": "rust",
    }))
}

/// `GET /api/auth/setup-status` - parity with `backend/src/authRoutes.ts`.
pub async fn setup_status(State(app): State<Arc<AppState>>, client: ClientInfo) -> Json<Value> {
    if !client.is_local {
        return Json(json!({
            "setupRequired": app.auth.is_setup_required(),
            "isLocalDesktop": false,
            "masterPasswordConfigured": !app.auth.is_setup_required(),
        }));
    }

    Json(json!({
        "setupRequired": false,
        "isLocalDesktop": true,
        "masterPasswordConfigured": !app.auth.is_setup_required(),
        "token": app.auth.local_bypass_token,
    }))
}

#[derive(Debug, Deserialize)]
pub struct LoginBody {
    pub password: Option<String>,
}

/// `POST /api/auth/login` - parity with the Express route, including the
/// remote attempt limit.
pub async fn login(
    State(app): State<Arc<AppState>>,
    client: ClientInfo,
    Json(body): Json<LoginBody>,
) -> Response {
    let Some(password) = body.password else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Password is required." })),
        )
            .into_response();
    };

    match app.auth.check_login(&password, !client.is_local, &client.ip) {
        Ok(()) => match app.auth.generate_token("admin") {
            Ok(token) => Json(json!({ "success": true, "token": token })).into_response(),
            Err(error) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": error.to_string() })),
            )
                .into_response(),
        },
        Err((status, message)) => (status, Json(json!({ "error": message }))).into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct NormalizeBody {
    pub status: u16,
    pub body: String,
}

/// `POST /api/policy/normalize` - the Rune policy decides whether an upstream
/// body is an HTML error page; Rust then produces the JSON envelope so the
/// renderer never receives raw HTML.
pub async fn normalize(State(app): State<Arc<AppState>>, Json(body): Json<NormalizeBody>) -> Response {
    let classification = {
        let mut policy = app.policy.lock().expect("policy lock");
        match policy.classify_body(&body.body) {
            Ok(value) => value,
            Err(error) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": error.to_string() })),
                )
                    .into_response()
            }
        }
    };

    match classification {
        Classification::Json => Json(json!({
            "status": body.status,
            "body": body.body,
            "classification": "json",
            "normalized": false,
        }))
        .into_response(),
        Classification::Html => Json(json!({
            "status": body.status,
            "body": json!({
                "error": "Upstream returned an HTML error page instead of JSON.",
                "upstreamStatus": body.status,
            }).to_string(),
            "classification": "html",
            "normalized": true,
        }))
        .into_response(),
    }
}
