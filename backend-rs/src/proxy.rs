//! Generic SuperAgent Core proxy.
//!
//! The original module defined 85 near-identical Express handlers; each one
//! forwards to `/api` + its own path and answers with the Core's JSON, or a
//! per-route fallback when the Core is unavailable. That is a table, not code,
//! so here it is one handler plus a Rune policy table.

use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::query;
use crate::AppState;

const PREFIX: &str = "/api/superagent";

pub async fn superagent(
    State(app): State<Arc<AppState>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    superagent_forward(app, method, uri, headers, body).await
}

/// Shared SuperAgent HTTP forwarding (also used by the WebSocket bridge entry
/// point for non-upgrade requests on the same path).
pub async fn superagent_forward(
    app: Arc<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if app.runtime.selected == "testing" && !app.runtime_ownership_verified {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "success": false,
                "error": "SuperAgent Core ownership is unverified; refusing to proxy.",
            })),
        )
            .into_response();
    }

    let rest = uri.path().strip_prefix(PREFIX).unwrap_or("/");
    if !crate::superagent_allowlist::is_allowed(method.as_str(), rest) {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Not found" })),
        )
            .into_response();
    }

    let upstream_path = format!("/api{}", if rest.is_empty() { "/" } else { rest });

    let workspace = query::param(uri.query(), "workspace")
        .or_else(|| header_value(&headers, "x-workspace-path"));
    let session_id = query::param(uri.query(), "sessionId");

    let body_value = if body.is_empty() {
        None
    } else {
        match serde_json::from_slice::<Value>(&body) {
            Ok(value) => Some(value),
            Err(_) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": "Request body must be JSON." })),
                )
                    .into_response()
            }
        }
    };

    let (timeout_ms, fallback) = {
        let mut policy = app.policy.lock().expect("policy lock");
        let timeout_ms = policy
            .superagent_timeout_ms(&upstream_path)
            .unwrap_or(1_500);
        let fallback = policy
            .superagent_fallback(&upstream_path)
            .unwrap_or_else(|_| json!({}));
        (timeout_ms, fallback)
    };

    let result = app
        .upstream
        .send_request(
            method.as_str(),
            &upstream_path,
            workspace.as_deref(),
            session_id.as_deref(),
            body_value.as_ref(),
            timeout_ms,
        )
        .await;

    match result {
        Ok(response) => {
            let is_stream = response
                .headers()
                .get(axum::http::header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                .map(|value| value.to_lowercase().contains("text/event-stream"))
                .unwrap_or(false);

            if is_stream {
                let status =
                    StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::OK);
                let mut out = axum::body::Body::from_stream(response.bytes_stream()).into_response();
                *out.status_mut() = status;
                out.headers_mut().insert(
                    axum::http::header::CONTENT_TYPE,
                    axum::http::HeaderValue::from_static("text/event-stream; charset=utf-8"),
                );
                out.headers_mut().insert(
                    axum::http::header::CACHE_CONTROL,
                    axum::http::HeaderValue::from_static("no-store, no-transform"),
                );
                return out;
            }

            let text = match response.text().await {
                Ok(text) => text,
                Err(_) => return Json(fallback).into_response(),
            };

            match crate::upstream::parse_json_body(&text) {
                Ok(payload) => Json(payload).into_response(),
                Err(_) => Json(fallback).into_response(),
            }
        }
        Err(error) => {
            // Parity with `proxyToSuperAgent`: failures resolve to the fallback
            // payload with HTTP 200, never to a 5xx.
            tracing::debug!(%error, path = %upstream_path, "superagent proxy fell back");
            Json(fallback).into_response()
        }
    }
}

fn header_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.to_string())
}

#[cfg(test)]
mod tests {
    use crate::upstream::UpstreamClient;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    /// Minimal one-shot HTTP stub so the proxy is tested against a real socket,
    /// not a mocked client.
    fn stub_server(body: &'static str, status_line: &'static str) -> (u16, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();

        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 4096];
            let read = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();

            let response = format!(
                "{status_line}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
            request
        });

        (port, handle)
    }

    #[tokio::test]
    async fn forwards_json_and_workspace_contract() {
        let (port, handle) = stub_server(r#"{"ok":true}"#, "HTTP/1.1 200 OK");
        let client = UpstreamClient::with_token(port, "a".repeat(48));

        let value = client
            .request_json(
                "GET",
                "/api/config",
                Some("C:/dev/a b"),
                Some("s-1"),
                None,
                2_000,
            )
            .await
            .expect("upstream must answer");

        assert_eq!(value["ok"], true);

        let request = handle.join().unwrap();
        assert!(request.starts_with("GET /api/config?workspace=C%3A%2Fdev%2Fa%20b&sessionId=s-1"));
        assert!(request.to_lowercase().contains("authorization: bearer aaaa"));
        assert!(request.to_lowercase().contains("x-workspace-path: c:/dev/a b"));
    }

    #[tokio::test]
    async fn html_upstream_falls_back_through_parse() {
        let (port, handle) = stub_server("<!DOCTYPE html><html>nope</html>", "HTTP/1.1 502 Bad Gateway");
        let client = UpstreamClient::with_token(port, "a".repeat(48));

        let result = client
            .request_json("GET", "/api/config", None, None, None, 2_000)
            .await;

        handle.join().unwrap();
        assert!(result.is_err(), "HTML must never be forwarded as JSON");
    }

    #[tokio::test]
    async fn missing_core_is_an_error_not_a_hang() {
        // Bind then drop to obtain a port that is certainly closed.
        let port = {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            listener.local_addr().unwrap().port()
        };

        let client = UpstreamClient::with_token(port, "a".repeat(48));
        let result = client
            .request_json("GET", "/api/config", None, None, None, 500)
            .await;

        assert!(result.is_err());
    }
}
