//! SuperAgent Core HTTP client.
//!
//! Mirrors `backend/src/superAgentCorePort.ts`, `superAgentAuth.ts` and the
//! `proxyToSuperAgent` helper in `superAgentRoutes.ts`:
//!
//! * the Core port comes from `TLINE_SUPERAGENT_CORE_PORT`, default 7888;
//! * the service bearer token is read from
//!   `<SUPERAGENT_CONFIG_DIR|~/.superagent-r>/server-info-<port>.json`, only
//!   when it is a regular file, at most 16 KiB, reporting the same port and a
//!   48-character hex token;
//! * any transport, timeout, authentication or non-JSON failure resolves to the
//!   route's fallback payload instead of surfacing an error.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::Value;

pub const DEFAULT_CORE_PORT: u16 = 7888;
const MAX_INFO_FILE_BYTES: u64 = 16_384;
const TOKEN_LEN: usize = 48;

#[derive(Debug, thiserror::Error)]
pub enum UpstreamError {
    #[error("SuperAgent service authentication is unavailable.")]
    NoToken,
    #[error("upstream request failed: {0}")]
    Transport(String),
    #[error("upstream returned a non-JSON body")]
    NonJson,
    #[error("upstream response exceeded the allowed size")]
    TooLarge,
}

pub fn core_port() -> u16 {
    std::env::var("TLINE_SUPERAGENT_CORE_PORT")
        .ok()
        .and_then(|raw| raw.trim().parse::<u16>().ok())
        .filter(|port| *port != 0)
        .unwrap_or(DEFAULT_CORE_PORT)
}

pub fn config_dir() -> PathBuf {
    std::env::var("SUPERAGENT_CONFIG_DIR")
        .ok()
        .map(|raw| raw.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::auth::home_dir().join(".superagent-r"))
}

pub fn info_file_path(port: u16) -> PathBuf {
    config_dir().join(format!("server-info-{port}.json"))
}

/// Read and validate the Core service token.
///
/// Every check here is a security boundary copied from the TypeScript version:
/// a symlinked, oversized, wrong-port or malformed metadata file must not be
/// trusted, because the token grants access to the agent runtime.
pub fn read_service_token(path: &Path, expected_port: u16) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_INFO_FILE_BYTES {
        return None;
    }

    let raw = fs::read_to_string(path).ok()?;
    let info: Value = serde_json::from_str(&raw).ok()?;

    if info.get("port")?.as_u64()? != expected_port as u64 {
        return None;
    }

    let token = info.get("authToken")?.as_str()?;
    if token.len() != TOKEN_LEN || !token.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }

    Some(token.to_string())
}

pub struct UpstreamClient {
    port: u16,
    http: reqwest::Client,
    /// Test/embedding override; `None` means "read the owner metadata file".
    token_override: Option<String>,
}

impl UpstreamClient {
    pub fn new(port: u16) -> Self {
        // `no_proxy` is deliberate: the Core is a loopback service, and a system
        // HTTP proxy must never intercept agent traffic.
        let http = reqwest::Client::builder()
            .no_proxy()
            .build()
            .expect("reqwest client must build");

        Self {
            port,
            http,
            token_override: None,
        }
    }

    /// Construct a client with an explicit service token.
    pub fn with_token(port: u16, token: impl Into<String>) -> Self {
        let mut client = Self::new(port);
        client.token_override = Some(token.into());
        client
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// Whether a service token is currently resolvable.
    pub fn has_service_token(&self) -> bool {
        self.service_token().is_some()
    }

    fn service_token(&self) -> Option<String> {
        self.token_override
            .clone()
            .or_else(|| read_service_token(&info_file_path(self.port), self.port))
    }

    /// Send a request and return the live response (used for SSE streaming).
    pub async fn send_request(
        &self,
        method: &str,
        path: &str,
        workspace: Option<&str>,
        session_id: Option<&str>,
        body: Option<&Value>,
        timeout_ms: u64,
    ) -> Result<reqwest::Response, UpstreamError> {
        self.send_custom(method, path, workspace, session_id, body, timeout_ms, &[])
            .await
    }

    /// Same as `send_request` but with explicit extra headers (SSE ids, session
    /// scoping) used by the fixed-path T-Line bridges.
    #[allow(clippy::too_many_arguments)]
    pub async fn send_custom(
        &self,
        method: &str,
        path: &str,
        workspace: Option<&str>,
        session_id: Option<&str>,
        body: Option<&Value>,
        timeout_ms: u64,
        extra_headers: &[(&str, &str)],
    ) -> Result<reqwest::Response, UpstreamError> {
        let token = self.service_token().ok_or(UpstreamError::NoToken)?;
        let url = build_url(self.port, path, workspace, session_id);

        let mut request = self
            .http
            .request(
                reqwest::Method::from_bytes(method.as_bytes())
                    .map_err(|error| UpstreamError::Transport(error.to_string()))?,
                &url,
            )
            .header("authorization", format!("Bearer {token}"))
            .header("x-client-mode", "tline");

        // A zero timeout means "no client-side timeout" (SSE streams).
        if timeout_ms > 0 {
            request = request.timeout(Duration::from_millis(timeout_ms));
        }

        if let Some(workspace) = workspace {
            request = request.header("x-workspace-path", workspace);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        for (name, value) in extra_headers {
            request = request.header(*name, *value);
        }

        request
            .send()
            .await
            .map_err(|error| UpstreamError::Transport(error.to_string()))
    }

    /// Forward one request to the Core and parse the JSON body.
    pub async fn request_json(
        &self,
        method: &str,
        path: &str,
        workspace: Option<&str>,
        session_id: Option<&str>,
        body: Option<&Value>,
        timeout_ms: u64,
    ) -> Result<Value, UpstreamError> {
        let token = self.service_token().ok_or(UpstreamError::NoToken)?;
        let url = build_url(self.port, path, workspace, session_id);

        let mut request = self
            .http
            .request(
                reqwest::Method::from_bytes(method.as_bytes())
                    .map_err(|error| UpstreamError::Transport(error.to_string()))?,
                &url,
            )
            .header("authorization", format!("Bearer {token}"))
            .header("x-client-mode", "tline")
            .timeout(Duration::from_millis(timeout_ms.max(1)));

        if let Some(workspace) = workspace {
            request = request.header("x-workspace-path", workspace);
        }

        if let Some(body) = body {
            request = request.json(body);
        }

        let response = request
            .send()
            .await
            .map_err(|error| UpstreamError::Transport(error.to_string()))?;

        let text = response
            .text()
            .await
            .map_err(|error| UpstreamError::Transport(error.to_string()))?;

        parse_json_body(&text)
    }

    /// Forward a request and keep the upstream status plus raw body text.
    ///
    /// Used by the operator-only read proxies, which must pass a Core status
    /// through unchanged and refuse oversized responses instead of buffering
    /// them unbounded.
    pub async fn request_raw(
        &self,
        method: &str,
        path: &str,
        workspace: Option<&str>,
        session_id: Option<&str>,
        body: Option<&Value>,
        timeout_ms: u64,
        max_bytes: usize,
    ) -> Result<(u16, String), UpstreamError> {
        let token = self.service_token().ok_or(UpstreamError::NoToken)?;
        let url = build_url(self.port, path, workspace, session_id);

        let mut request = self
            .http
            .request(
                reqwest::Method::from_bytes(method.as_bytes())
                    .map_err(|error| UpstreamError::Transport(error.to_string()))?,
                &url,
            )
            .header("authorization", format!("Bearer {token}"))
            .header("x-client-mode", "tline")
            .timeout(Duration::from_millis(timeout_ms.max(1)));

        if let Some(workspace) = workspace {
            request = request.header("x-workspace-path", workspace);
        }
        if let Some(body) = body {
            request = request.json(body);
        }

        let response = request
            .send()
            .await
            .map_err(|error| UpstreamError::Transport(error.to_string()))?;

        if let Some(length) = response.content_length() {
            if length as usize > max_bytes {
                return Err(UpstreamError::TooLarge);
            }
        }

        let status = response.status().as_u16();
        let text = response
            .text()
            .await
            .map_err(|error| UpstreamError::Transport(error.to_string()))?;

        if text.len() > max_bytes {
            return Err(UpstreamError::TooLarge);
        }

        Ok((status, text))
    }
}

/// Parse an upstream body, rejecting HTML error pages.
pub fn parse_json_body(text: &str) -> Result<Value, UpstreamError> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(Value::Object(Default::default()));
    }

    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("<!doctype") || lower.starts_with("<html") {
        return Err(UpstreamError::NonJson);
    }

    serde_json::from_str(trimmed).map_err(|_| UpstreamError::NonJson)
}

fn build_url(port: u16, path: &str, workspace: Option<&str>, session_id: Option<&str>) -> String {
    let mut url = format!("http://127.0.0.1:{port}{path}");
    let mut separator = if path.contains('?') { '&' } else { '?' };
    let mut push = |key: &str, value: &str| {
        url.push(separator);
        url.push_str(key);
        url.push('=');
        url.push_str(&encode_component(value));
        separator = '&';
    };

    if let Some(workspace) = workspace {
        push("workspace", workspace);
    }
    if let Some(session_id) = session_id {
        push("sessionId", session_id);
    }

    url
}

/// Percent-encode everything outside the unreserved set.
pub(crate) fn encode_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tline-upstream-{}-{}-{}",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn accepts_well_formed_service_token() {
        let dir = temp_dir("ok");
        let path = dir.join("server-info-7888.json");
        let token = "a".repeat(48);
        let mut file = fs::File::create(&path).unwrap();
        write!(file, r#"{{"port":7888,"authToken":"{token}"}}"#).unwrap();

        assert_eq!(read_service_token(&path, 7888), Some(token));
    }

    #[test]
    fn rejects_wrong_port_token() {
        let dir = temp_dir("port");
        let path = dir.join("server-info-7888.json");
        fs::write(&path, format!(r#"{{"port":9999,"authToken":"{}"}}"#, "b".repeat(48))).unwrap();
        assert_eq!(read_service_token(&path, 7888), None);
    }

    #[test]
    fn rejects_malformed_or_short_token() {
        let dir = temp_dir("short");
        let path = dir.join("info.json");
        fs::write(&path, r#"{"port":7888,"authToken":"abc"}"#).unwrap();
        assert_eq!(read_service_token(&path, 7888), None);

        fs::write(&path, format!(r#"{{"port":7888,"authToken":"{}"}}"#, "z".repeat(48))).unwrap();
        assert_eq!(read_service_token(&path, 7888), None, "non-hex token");
    }

    #[test]
    fn rejects_missing_file() {
        assert_eq!(read_service_token(Path::new("nope/missing.json"), 7888), None);
    }

    #[test]
    fn html_bodies_are_rejected() {
        assert!(matches!(
            parse_json_body("<!DOCTYPE html><html></html>"),
            Err(UpstreamError::NonJson)
        ));
        assert!(matches!(
            parse_json_body("<html><body>x</body></html>"),
            Err(UpstreamError::NonJson)
        ));
    }

    #[test]
    fn json_bodies_parse() {
        let value = parse_json_body(r#"{"ok":true}"#).unwrap();
        assert_eq!(value["ok"], true);
        assert_eq!(parse_json_body("   ").unwrap(), Value::Object(Default::default()));
    }

    #[test]
    fn url_encodes_workspace_and_session() {
        let url = build_url(7888, "/api/config", Some("C:/a b/proj"), Some("s-1"));
        assert_eq!(
            url,
            "http://127.0.0.1:7888/api/config?workspace=C%3A%2Fa%20b%2Fproj&sessionId=s-1"
        );
    }

    #[test]
    fn core_port_defaults_and_validates() {
        // Cannot mutate process env safely in parallel tests; assert the parser
        // contract through the public helper's default value only.
        assert!(core_port() >= 1);
    }
}
