//! Embedded-browser preview proxy.
//!
//! Mirrors `previewProxy.ts`: per-tab target resolution (query, cookie, referer),
//! origin validation, HTML injection of the helper script, header/cookie
//! sanitization, redirect rewriting, proxy events and tab purging.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::FromRequestParts;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use tokio::sync::broadcast;
use futures_util::SinkExt;

use crate::AppState;

pub const HELPER_CODE: &str = include_str!("../assets/tline-helper.js");
const MAX_HTML_BYTES: usize = 4 * 1024 * 1024;

pub struct PreviewState {
    current_target: Mutex<String>,
    tab_targets: Mutex<HashMap<String, String>>,
    events: broadcast::Sender<String>,
    http: reqwest::Client,
}

impl PreviewState {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .no_proxy()
            // Redirects must reach the browser already rewritten; following them
            // here would hide Location and break the preview origin mapping.
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("preview proxy client");

        Self {
            current_target: Mutex::new("http://localhost".to_string()),
            tab_targets: Mutex::new(HashMap::new()),
            events: broadcast::channel(64).0,
            http,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<String> {
        self.events.subscribe()
    }

    fn current(&self) -> String {
        self.current_target
            .lock()
            .expect("preview target lock")
            .clone()
    }

    fn target_for_tab(&self, tab_id: &str) -> Option<String> {
        self.tab_targets
            .lock()
            .expect("preview tab lock")
            .get(tab_id)
            .cloned()
    }

    fn remember(&self, tab_id: Option<&str>, target: &str) {
        *self
            .current_target
            .lock()
            .expect("preview target lock") = target.to_string();
        if let Some(tab_id) = tab_id {
            self.tab_targets
                .lock()
                .expect("preview tab lock")
                .insert(tab_id.to_string(), target.to_string());
        }
    }

    pub fn purge(&self, tab_id: &str) -> bool {
        if tab_id.is_empty() {
            return false;
        }
        self.tab_targets
            .lock()
            .expect("preview tab lock")
            .remove(tab_id)
            .is_some()
    }
}

impl Default for PreviewState {
    fn default() -> Self {
        Self::new()
    }
}

pub fn is_valid_tab_id(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-'))
        && value != "null"
        && value != "undefined"
}

/// Absolute HTTP(S) origin only: no credentials, path, query or fragment.
pub fn is_valid_target(value: &str) -> bool {
    if value.len() < 8
        || value.len() > 2048
        || value
            .chars()
            .any(|c| (c as u32) <= 32 || matches!(c, '<' | '>' | '"' | '\''))
    {
        return false;
    }

    let Some(rest) = value
        .strip_prefix("http://")
        .or_else(|| value.strip_prefix("https://"))
    else {
        return false;
    };

    if rest.contains('@') || rest.contains('?') || rest.contains('#') {
        return false;
    }

    let trimmed = rest.strip_suffix('/').unwrap_or(rest);
    !trimmed.is_empty() && !trimmed.contains('/') && trimmed.contains(|c: char| c.is_ascii_alphanumeric())
}

fn clean_target(value: &str) -> String {
    value.trim_end_matches('/').to_string()
}

fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let mut pair = part.trim().splitn(2, '=');
        if pair.next() == Some(name) {
            return pair.next().map(|value| crate::query::decode(value));
        }
    }
    None
}

fn query_param(uri: &Uri, name: &str) -> Option<String> {
    crate::query::param(uri.query(), name)
}

fn referer_param(headers: &HeaderMap, name: &str) -> Option<String> {
    let referer = headers.get(header::REFERER)?.to_str().ok()?;
    let query = referer.split_once('?')?.1;
    crate::query::param(Some(query), name)
}

struct Resolution {
    tab_id: Option<String>,
    target: String,
}

fn resolve(state: &PreviewState, uri: &Uri, headers: &HeaderMap) -> Resolution {
    let mut tab_id = query_param(uri, "tabId")
        .filter(|value| is_valid_tab_id(value))
        .or_else(|| cookie_value(headers, "tline_tab_id").filter(|value| is_valid_tab_id(value)));
    let mut target = query_param(uri, "target").filter(|value| is_valid_target(value));

    if tab_id.is_none() {
        tab_id = referer_param(headers, "tabId").filter(|value| is_valid_tab_id(value));
    }
    if target.is_none() {
        target = referer_param(headers, "target").filter(|value| is_valid_target(value));
    }

    let accept = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_lowercase();
    let is_document = accept.contains("text/html");

    if let Some(target) = target.as_deref() {
        if is_document {
            let cleaned = clean_target(target);
            state.remember(tab_id.as_deref(), &cleaned);
        }
    }

    let active = tab_id
        .as_deref()
        .and_then(|id| state.target_for_tab(id))
        .or_else(|| target.as_ref().map(|value| clean_target(value)))
        .unwrap_or_else(|| state.current());

    Resolution {
        tab_id,
        target: active,
    }
}

fn strip_routing_params(query: Option<&str>) -> String {
    let Some(query) = query else {
        return String::new();
    };

    let kept: Vec<&str> = query
        .split('&')
        .filter(|pair| !pair.is_empty())
        .filter(|pair| {
            let key = pair.split('=').next().unwrap_or_default();
            key != "target" && key != "tabId"
        })
        .collect();

    if kept.is_empty() {
        String::new()
    } else {
        format!("?{}", kept.join("&"))
    }
}

const DROP_HEADERS: [&str; 6] = [
    "content-security-policy",
    "content-security-policy-report-only",
    "x-frame-options",
    "frame-options",
    "cross-origin-opener-policy",
    "cross-origin-embedder-policy",
];

fn sanitize_headers(
    upstream: &HeaderMap,
    tab_id: Option<&str>,
    target: &str,
    is_document: bool,
) -> HeaderMap {
    let mut out = HeaderMap::new();
    let mut set_cookies: Vec<String> = Vec::new();

    for (name, value) in upstream.iter() {
        let lower = name.as_str().to_lowercase();
        if DROP_HEADERS.contains(&lower.as_str())
            || lower == "cross-origin-resource-policy"
            || lower == "content-length"
            || lower == "content-encoding"
            || lower == "transfer-encoding"
            || lower == "connection"
        {
            continue;
        }

        if lower == "set-cookie" {
            if let Ok(text) = value.to_str() {
                set_cookies.push(rewrite_set_cookie(text));
            }
            continue;
        }

        if lower == "location" {
            if let Ok(text) = value.to_str() {
                let rewritten = rewrite_location(text, tab_id, target);
                if let Ok(header_value) = HeaderValue::from_str(&rewritten) {
                    out.append(HeaderName::from_static("location"), header_value);
                }
                continue;
            }
        }

        if lower == "referrer-policy" {
            out.append(
                HeaderName::from_static("referrer-policy"),
                HeaderValue::from_static("no-referrer-when-downgrade"),
            );
            continue;
        }

        out.append(name.clone(), value.clone());
    }

    if is_document || tab_id.is_some() {
        set_cookies.push(format!(
            "tline_proxy_target={}; Path=/; SameSite=Lax",
            crate::upstream::encode_component(target)
        ));
    }
    if let Some(tab_id) = tab_id {
        set_cookies.push(format!(
            "tline_tab_id={}; Path=/; SameSite=Lax",
            crate::upstream::encode_component(tab_id)
        ));
    }

    for cookie in set_cookies {
        if let Ok(value) = HeaderValue::from_str(&cookie) {
            out.append(header::SET_COOKIE, value);
        }
    }

    out
}

fn rewrite_set_cookie(cookie: &str) -> String {
    cookie
        .split(';')
        .map(|part| part.trim())
        .filter(|part| {
            let lower = part.to_lowercase();
            !lower.starts_with("domain=") && lower != "secure"
        })
        .collect::<Vec<_>>()
        .join("; ")
}

fn rewrite_location(location: &str, tab_id: Option<&str>, target: &str) -> String {
    let absolute = if location.starts_with("http://") || location.starts_with("https://") {
        location.to_string()
    } else {
        let base = clean_target(target);
        if location.starts_with('/') {
            format!("{base}{location}")
        } else {
            format!("{base}/{location}")
        }
    };

    let Some((scheme, rest)) = absolute.split_once("://") else {
        return location.to_string();
    };

    let (authority, path) = match rest.find('/') {
        Some(index) => (&rest[..index], &rest[index..]),
        None => (rest, "/"),
    };
    let origin = format!("{scheme}://{authority}");
    let mut rewritten = format!(
        "/api/preview-proxy{path}{}target={}",
        if path.contains('?') { '&' } else { '?' },
        crate::upstream::encode_component(&origin)
    );
    if let Some(tab_id) = tab_id {
        rewritten.push_str("&tabId=");
        rewritten.push_str(&crate::upstream::encode_component(tab_id));
    }
    rewritten
}

/// Case-insensitive search for an opening tag, returning the byte just past it.
fn after_tag(html: &str, needle: &str) -> Option<usize> {
    let index = crate::text_util::find_ascii_ci(html, needle)?;
    let end = html[index..].find('>')?;
    Some(index + end + 1)
}

fn inject_helper(html: &str, tab_id: Option<&str>, target: &str) -> String {
    // Drop meta CSP declarations; they would block the injected helper.
    let mut cleaned = String::with_capacity(html.len());
    let mut cursor = 0usize;
    while let Some(index) = crate::text_util::find_ascii_ci(&html[cursor..], "<meta") {
        let start = cursor + index;
        let Some(close) = html[start..].find('>') else {
            break;
        };
        let tag = &html[start..start + close + 1];
        let tag_lower = tag.to_ascii_lowercase();
        if tag_lower.contains("http-equiv") && tag_lower.contains("content-security-policy") {
            cleaned.push_str(&html[cursor..start]);
            cursor = start + close + 1;
        } else {
            cleaned.push_str(&html[cursor..start + close + 1]);
            cursor = start + close + 1;
            let _ = tag;
        }
    }
    cleaned.push_str(&html[cursor..]);

    let escaped_tab = serde_json::to_string(&tab_id.unwrap_or("")).unwrap_or_else(|_| "\"\"".into());
    let escaped_target = serde_json::to_string(target).unwrap_or_else(|_| "\"\"".into());
    let injection = format!(
        "\n  <base href=\"/api/preview-proxy/\" />\n  <script>window.__TLINE_PROXY_TARGET__={escaped_target}; window.__TLINE_TAB_ID__={escaped_tab};</script>\n  <script src=\"/api/preview-proxy/tline-helper.js\"></script>"
    );

    for anchor in ["<head", "<html", "<!doctype"] {
        if let Some(index) = after_tag(&cleaned, anchor) {
            return format!(
                "{}{}{}",
                &cleaned[..index],
                injection,
                &cleaned[index..]
            );
        }
    }

    format!("{injection}{cleaned}")
}

/// Entry point for `/api/preview-proxy*`: relays WebSocket upgrades (Vite HMR)
/// and forwards ordinary HTTP requests.
pub async fn proxy(State(app): State<Arc<AppState>>, req: axum::extract::Request) -> Response {
    let (mut parts, body) = req.into_parts();
    let is_websocket = parts
        .headers
        .get(header::UPGRADE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);

    if is_websocket {
        let Ok(upgrade) = WebSocketUpgrade::from_request_parts(&mut parts, &()).await else {
            return (StatusCode::BAD_REQUEST, "Invalid WebSocket upgrade").into_response();
        };
        let uri = parts.uri.clone();
        let headers = parts.headers.clone();
        let state = app.clone();
        return upgrade.on_upgrade(move |socket| relay_websocket(socket, state, uri, headers));
    }

    let bytes = match axum::body::to_bytes(body, 64 * 1024 * 1024).await {
        Ok(bytes) => bytes,
        Err(_) => return (StatusCode::BAD_REQUEST, "Preview request body too large").into_response(),
    };

    let method = parts.method.clone();
    let uri = parts.uri.clone();
    let headers = parts.headers.clone();
    proxy_inner(app, method, uri, headers, bytes).await
}

async fn relay_websocket(socket: WebSocket, app: Arc<AppState>, uri: Uri, headers: HeaderMap) {
    let resolution = resolve(&app.preview, &uri, &headers);
    let suffix = uri
        .path()
        .strip_prefix("/api/preview-proxy")
        .unwrap_or("/");
    let suffix = if suffix.is_empty() { "/" } else { suffix };
    let query = strip_routing_params(uri.query());
    let scheme_swapped = clean_target(&resolution.target)
        .replacen("http://", "ws://", 1)
        .replacen("https://", "wss://", 1);
    let upstream_url = format!("{scheme_swapped}{suffix}{query}");

    let Ok((mut upstream, _)) = tokio_tungstenite::connect_async(&upstream_url).await else {
        return;
    };

    let mut client = socket;
    loop {
        tokio::select! {
            inbound = client.recv() => {
                let Some(Ok(message)) = inbound else { break };
                let forward = match message {
                    Message::Text(text) => Some(tokio_tungstenite::tungstenite::Message::Text(
                        text.as_str().to_string(),
                    )),
                    Message::Binary(bytes) => Some(tokio_tungstenite::tungstenite::Message::Binary(
                        bytes.to_vec(),
                    )),
                    Message::Ping(bytes) => {
                        Some(tokio_tungstenite::tungstenite::Message::Ping(bytes.to_vec()))
                    }
                    Message::Pong(bytes) => {
                        Some(tokio_tungstenite::tungstenite::Message::Pong(bytes.to_vec()))
                    }
                    Message::Close(_) => None,
                };
                match forward {
                    Some(message) => {
                        if upstream.send(message).await.is_err() { break }
                    }
                    None => {
                        let _ = upstream.close(None).await;
                        break;
                    }
                }
            }
            outbound = futures_util::StreamExt::next(&mut upstream) => {
                let Some(Ok(message)) = outbound else { break };
                let forward = match message {
                    tokio_tungstenite::tungstenite::Message::Text(text) => {
                        Message::Text(text.into())
                    }
                    tokio_tungstenite::tungstenite::Message::Binary(bytes) => {
                        Message::Binary(bytes.into())
                    }
                    tokio_tungstenite::tungstenite::Message::Ping(bytes) => {
                        Message::Ping(bytes.into())
                    }
                    tokio_tungstenite::tungstenite::Message::Pong(bytes) => {
                        Message::Pong(bytes.into())
                    }
                    tokio_tungstenite::tungstenite::Message::Close(_) => break,
                    _ => continue,
                };
                if client.send(forward).await.is_err() { break }
            }
        }
    }
}

pub async fn proxy_inner(
    app: Arc<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let resolution = resolve(&app.preview, &uri, &headers);
    let suffix = uri
        .path()
        .strip_prefix("/api/preview-proxy")
        .unwrap_or("/");
    let suffix = if suffix.is_empty() { "/" } else { suffix };
    let query = strip_routing_params(uri.query());
    let upstream_url = format!("{}{suffix}{query}", clean_target(&resolution.target));

    let accept = headers
        .get(header::ACCEPT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_lowercase();
    let is_document = accept.contains("text/html");

    let mut request = app
        .preview
        .http
        .request(
            reqwest::Method::from_bytes(method.as_str().as_bytes()).unwrap_or(reqwest::Method::GET),
            &upstream_url,
        )
        .header("accept-encoding", "identity");

    for (name, value) in headers.iter() {
        let lower = name.as_str().to_lowercase();
        if matches!(
            lower.as_str(),
            "host" | "connection" | "content-length" | "accept-encoding" | "cookie" | "origin"
        ) {
            continue;
        }
        if let Ok(text) = value.to_str() {
            request = request.header(name.as_str(), text);
        }
    }

    if let Some(cookie) = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
    {
        request = request.header("cookie", cookie);
    }
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        if origin.starts_with("http://") || origin.starts_with("https://") {
            request = request.header("origin", origin);
        }
    }

    if !body.is_empty() {
        request = request.body(body.to_vec());
    }

    let response = match request.send().await {
        Ok(response) => response,
        Err(_) => return offline_page(&app.preview.current()),
    };

    let status = StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = response.headers().clone();
    let content_type = upstream_headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_lowercase();

    if content_type.contains("text/html") {
        let bytes = match response.bytes().await {
            Ok(bytes) => bytes,
            Err(_) => return offline_page(&app.preview.current()),
        };
        if bytes.len() > MAX_HTML_BYTES {
            return (
                StatusCode::PAYLOAD_TOO_LARGE,
                [(header::CONTENT_TYPE, "text/plain; charset=utf-8")],
                "Preview HTML exceeds 4 MB",
            )
                .into_response();
        }

        let html = String::from_utf8_lossy(&bytes).to_string();
        let rewritten = inject_helper(&html, resolution.tab_id.as_deref(), &resolution.target);
        let headers = sanitize_headers(
            &upstream_headers,
            resolution.tab_id.as_deref(),
            &resolution.target,
            is_document,
        );

        let mut out = (status, rewritten).into_response();
        *out.headers_mut() = headers;
        return out;
    }

    let headers = sanitize_headers(
        &upstream_headers,
        resolution.tab_id.as_deref(),
        &resolution.target,
        is_document,
    );
    let mut out = Body::from_stream(response.bytes_stream()).into_response();
    *out.status_mut() = status;
    *out.headers_mut() = headers;
    out
}

fn offline_page(target: &str) -> Response {
    (
        StatusCode::BAD_GATEWAY,
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        format!(
            "<!DOCTYPE html><html><head><title>Web Preview Offline</title></head><body style=\"font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0\"><div style=\"text-align:center\"><h1>Web Preview Offline</h1><p>Pratinjau web saat ini offline di <strong>{target}</strong>.</p><button onclick=\"window.location.reload()\">Segarkan Koneksi</button></div></body></html>"
        ),
    )
        .into_response()
}

pub async fn helper() -> Response {
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, "application/javascript")],
        HELPER_CODE,
    )
        .into_response()
}

pub async fn event(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let payload = json!({
        "type": "tline-preview-event",
        "tabId": body.get("tabId").cloned().unwrap_or(Value::Null),
        "eventType": body.get("type").cloned().unwrap_or(Value::Null),
        "payload": body.get("payload").cloned().unwrap_or(Value::Null),
    });
    let serialized = payload.to_string();
    let _ = app.preview.events.send(serialized);
    Json(json!({ "ok": true })).into_response()
}

pub async fn purge(State(app): State<Arc<AppState>>, AxumPath(tab_id): AxumPath<String>) -> Response {
    Json(json!({ "ok": true, "purged": app.preview.purge(&tab_id) })).into_response()
}

/// Requests from a proxied page that escape the prefix (absolute asset paths).
pub fn is_preview_escape(path: &str, headers: &HeaderMap) -> bool {
    if path.starts_with("/api") || path == "/tline-helper.js" {
        return false;
    }
    let referer_is_preview = headers
        .get(header::REFERER)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.contains("/api/preview-proxy"))
        .unwrap_or(false);
    referer_is_preview || cookie_value(headers, "tline_tab_id").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_targets_and_tabs() {
        assert!(is_valid_target("http://localhost:4333"));
        assert!(is_valid_target("https://127.0.0.1:3000/"));
        assert!(!is_valid_target("http://user:pw@host"));
        assert!(!is_valid_target("http://host/path"));
        assert!(!is_valid_target("file:///etc/passwd"));
        assert!(!is_valid_target("http://"));

        assert!(is_valid_tab_id("tab-1.a:b"));
        assert!(!is_valid_tab_id("null"));
        assert!(!is_valid_tab_id(""));
    }

    #[test]
    fn strips_routing_params_only() {
        assert_eq!(
            strip_routing_params(Some("target=http%3A%2F%2Fx&a=1&tabId=t")),
            "?a=1"
        );
        assert_eq!(strip_routing_params(Some("target=x")), "");
    }

    #[test]
    fn rewrites_cookies_and_redirects() {
        assert_eq!(
            rewrite_set_cookie("sid=1; Domain=example.com; Path=/; Secure"),
            "sid=1; Path=/"
        );
        assert_eq!(
            rewrite_location("/login?x=1", Some("tab-1"), "http://localhost:4333"),
            "/api/preview-proxy/login?x=1&target=http%3A%2F%2Flocalhost%3A4333&tabId=tab-1"
        );
    }

    #[test]
    fn injects_helper_after_head() {
        let html = "<html><head><title>x</title></head><body></body></html>";
        let output = inject_helper(html, Some("tab-1"), "http://localhost:4333");
        assert!(output.contains("/api/preview-proxy/tline-helper.js"));
        assert!(output.contains("window.__TLINE_PROXY_TARGET__=\"http://localhost:4333\""));
        assert!(output.contains("<head>"));
        assert!(output.find("<head>").unwrap() < output.find("tline-helper.js").unwrap());
    }

    #[test]
    fn strips_meta_csp() {
        let html = "<html><head><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'\"></head></html>";
        let output = inject_helper(html, None, "http://localhost:3000");
        assert!(!output.to_lowercase().contains("content-security-policy"));
    }

    #[test]
    fn injection_survives_non_ascii_before_head() {
        let html = "İİİ<html><head></head><body>ok</body></html>";
        let output = inject_helper(html, None, "http://localhost:3000");
        assert!(output.contains("/api/preview-proxy/tline-helper.js"));
        assert!(output.contains("İİİ"));
    }
}
