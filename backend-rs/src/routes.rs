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

    match app.auth.check_login(&app.security, &password, !client.is_local, &client.ip) {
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

/// `POST /api/auth/setup` - first-run master password.
pub async fn setup(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let password = body.get("password").and_then(|value| value.as_str()).unwrap_or_default();

    if password.len() < 6 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Password must be at least 6 characters long." })),
        )
            .into_response();
    }
    if !app.auth.is_setup_required() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Setup is already completed." })),
        )
            .into_response();
    }

    if app.auth.setup_master_password(password).is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Master password could not be configured." })),
        )
            .into_response();
    }

    match app.auth.generate_token("admin") {
        Ok(token) => Json(json!({ "success": true, "token": token })).into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
    }
}

/// `POST /api/auth/change-password`.
pub async fn change_password(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let current = body.get("currentPassword").and_then(|value| value.as_str()).unwrap_or_default();
    let new_password = body.get("newPassword").and_then(|value| value.as_str()).unwrap_or_default();

    if new_password.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "New password is required." })),
        )
            .into_response();
    }
    if new_password.len() < 6 {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "New password must be at least 6 characters long." })),
        )
            .into_response();
    }

    // Local desktop admin may set the initial password without the old one.
    if app.auth.is_setup_required() {
        if app.auth.setup_master_password(new_password).is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Master password could not be configured." })),
            )
                .into_response();
        }
        return match app.auth.generate_token("admin") {
            Ok(token) => Json(json!({
                "success": true,
                "token": token,
                "message": "Master password configured successfully.",
            }))
            .into_response(),
            Err(error) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": error.to_string() })),
            )
                .into_response(),
        };
    }

    if current.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Current password is required to change existing master password." })),
        )
            .into_response();
    }
    if !app.auth.verify_master_password(current) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "error": "Incorrect current password." })),
        )
            .into_response();
    }

    if app.auth.setup_master_password(new_password).is_err() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Master password could not be updated." })),
        )
            .into_response();
    }

    match app.auth.generate_token("admin") {
        Ok(token) => Json(json!({
            "success": true,
            "token": token,
            "message": "Master password updated successfully.",
        }))
        .into_response(),
        Err(error) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": error.to_string() })),
        )
            .into_response(),
    }
}

/// `GET /api/auth/verify`.
pub async fn verify(State(app): State<Arc<AppState>>, req: axum::extract::Request) -> Response {
    let info = crate::auth::resolve_client(
        req.headers(),
        req.extensions()
            .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
            .map(|value| value.0.ip()),
    );

    if info.is_local {
        return Json(json!({ "valid": true, "source": "local" })).into_response();
    }

    let Some(header) = req
        .headers()
        .get("authorization")
        .and_then(|value| value.to_str().ok())
    else {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "valid": false }))).into_response();
    };

    let token = header.split(' ').nth(1).unwrap_or_default();
    if token == app.auth.local_bypass_token {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({ "valid": false, "error": "Local bypass token not allowed remotely" })),
        )
            .into_response();
    }

    if app.auth.verify_token(token).is_none() {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "valid": false }))).into_response();
    }

    Json(json!({ "valid": true })).into_response()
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
