//! OS "open this URL" helper and the SPA catch-all fallback.

use std::path::PathBuf;
use std::process::Command;
use std::sync::Arc;

use axum::extract::State;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

/// `POST /api/browser/open` - hand a validated URL to the OS default browser.
pub async fn open(Json(body): Json<Value>) -> Response {
    let Some(url) = body.get("url").and_then(|value| value.as_str()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "URL is required" })),
        )
            .into_response();
    };

    if !is_openable_url(url) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Invalid URL" })),
        )
            .into_response();
    }

    let spawn = if cfg!(windows) {
        // `start` is a cmd builtin; the URL is passed as a separate argument so
        // no shell metacharacters from the URL can be interpreted.
        Command::new("cmd").args(["/c", "start", "", url]).spawn()
    } else if cfg!(target_os = "macos") {
        Command::new("open").arg(url).spawn()
    } else {
        Command::new("xdg-open").arg(url).spawn()
    };

    match spawn {
        Ok(_) => Json(json!({ "ok": true })).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Failed to open browser" })),
        )
            .into_response(),
    }
}

fn is_openable_url(url: &str) -> bool {
    if url.is_empty() || url.len() > 8192 || url.chars().any(|c| (c as u32) < 0x20) {
        return false;
    }

    let Some(rest) = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
    else {
        return false;
    };

    !rest.is_empty()
        && !rest.starts_with('/')
        && !rest.contains(' ')
        && rest
            .split('/')
            .next()
            .map(|authority| !authority.is_empty())
            .unwrap_or(false)
}

/// Serve the built frontend for non-API GETs, like `app.get('*')` does.
pub async fn fallback(State(_app): State<Arc<AppState>>, req: axum::extract::Request) -> Response {
    let path = req.uri().path().to_string();

    if crate::preview_proxy::is_preview_escape(&path, req.headers()) {
        let method = req.method().clone();
        let uri = req.uri().clone();
        let headers = req.headers().clone();
        return crate::preview_proxy::proxy_inner(
            _app,
            method,
            uri,
            headers,
            axum::body::Bytes::new(),
        )
        .await;
    }

    if path.starts_with("/api/") {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Not found" })),
        )
            .into_response();
    }

    let Some(index) = frontend_index_path() else {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Frontend build not found" })),
        )
            .into_response();
    };

    match std::fs::read(&index) {
        Ok(bytes) => {
            let mut response = bytes.into_response();
            response.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            );
            response
        }
        Err(_) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Frontend build not found" })),
        )
            .into_response(),
    }
}

fn frontend_index_path() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(explicit) = std::env::var("TLINE_FRONTEND_DIST") {
        if !explicit.trim().is_empty() {
            candidates.push(PathBuf::from(explicit).join("index.html"));
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("frontend/dist/index.html"));
        candidates.push(cwd.join("../frontend/dist/index.html"));
    }

    candidates.into_iter().find(|candidate| candidate.exists())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_openable_urls() {
        assert!(is_openable_url("https://example.com/path"));
        assert!(is_openable_url("http://localhost:4333"));
        assert!(!is_openable_url("javascript:alert(1)"));
        assert!(!is_openable_url("file:///etc/passwd"));
        assert!(!is_openable_url("https://"));
        assert!(!is_openable_url(""));
        assert!(!is_openable_url("https://example.com/\u{0000}"));
    }
}
