//! Managed-browser handoff proxy.
//!
//! Ports `managedBrowserHandoff.ts`: the renderer proves which owned tab it is
//! handing off, while the browser-level CDP fingerprint is computed here from the
//! live loopback endpoint so a compromised renderer cannot register a forged
//! identity. Core credentials never leave the backend.

use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};

use crate::AppState;

const MAX_IDENTITY_BYTES: usize = 4096;

#[derive(Clone)]
struct HandoffIdentity {
    profile_id: String,
    generation: String,
    port: u16,
    target_id: String,
}

fn valid_profile(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    value.len() <= 40
        && (first.is_ascii_lowercase() || first.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
}

fn valid_generation(value: &str) -> bool {
    (1..=96).contains(&value.len())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_target(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn validate_identity(body: &Value) -> Option<HandoffIdentity> {
    let object = body.as_object()?;
    if body.to_string().len() > MAX_IDENTITY_BYTES {
        return None;
    }
    let profile_id = object.get("profileId")?.as_str()?;
    let generation = object.get("generation")?.as_str()?;
    let port = object.get("port")?.as_u64()?;
    let target_id = object.get("targetId")?.as_str()?;

    if !valid_profile(profile_id)
        || !valid_generation(generation)
        || !(1024..=65535).contains(&port)
        || !valid_target(target_id)
    {
        return None;
    }

    Some(HandoffIdentity {
        profile_id: profile_id.to_string(),
        generation: generation.to_string(),
        port: port as u16,
        target_id: target_id.to_string(),
    })
}

fn is_uuid(value: &str) -> bool {
    value.len() == 36
        && value.chars().enumerate().all(|(index, c)| {
            c.is_ascii_hexdigit() || (c == '-' && matches!(index, 8 | 13 | 18 | 23))
        })
}

/// Pure part of `browserFingerprint`: validate the reported debugger URL and hash
/// its pathname.
pub fn fingerprint_from_version(version: &Value, port: u16) -> Option<String> {
    let websocket = version.get("webSocketDebuggerUrl")?.as_str()?;
    if websocket.len() > 512 {
        return None;
    }
    let rest = websocket
        .strip_prefix("ws://")
        .or_else(|| websocket.strip_prefix("WS://"))?;
    let (authority, path) = rest.split_once('/')?;
    if authority != format!("127.0.0.1:{port}") || !path.starts_with("devtools/browser/") {
        return None;
    }
    if websocket.contains('?') || websocket.contains('#') || websocket.contains('@') {
        return None;
    }
    let browser_id = path.strip_prefix("devtools/browser/")?;
    if !is_uuid(browser_id) {
        return None;
    }

    let mut hasher = Sha256::new();
    hasher.update(format!("/{path}").as_bytes());
    Some(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

async fn browser_fingerprint(port: u16) -> Option<String> {
    let client = reqwest::Client::builder()
        .no_proxy()
        .timeout(std::time::Duration::from_millis(2_000))
        .build()
        .ok()?;
    let response = client
        .get(format!("http://127.0.0.1:{port}/json/version"))
        .send()
        .await
        .ok()?;
    if !response.status().is_success() {
        return None;
    }
    let text = response.text().await.ok()?;
    if text.len() > 64 * 1024 {
        return None;
    }
    let value: Value = serde_json::from_str(&text).ok()?;
    fingerprint_from_version(&value, port)
}

fn register_payload(identity: &HandoffIdentity, fingerprint: &str) -> Value {
    json!({
        "profileId": identity.profile_id,
        "generation": identity.generation,
        "port": identity.port,
        "targetId": identity.target_id,
        "browserFingerprint": fingerprint,
    })
}

fn json_object(payload: Value) -> Value {
    if payload.is_object() {
        payload
    } else {
        let mut map = Map::new();
        map.insert("success".into(), Value::Bool(false));
        map.insert("error".into(), Value::String("Invalid browser endpoint response.".into()));
        Value::Object(map)
    }
}

async fn proxy(app: &Arc<AppState>, path: &str, body: &Value, timeout_ms: u64) -> (u16, Value) {
    let response = app
        .upstream
        .send_request("POST", path, None, None, Some(body), timeout_ms)
        .await;
    match response {
        Ok(response) => {
            let status = response.status().as_u16();
            match response.text().await {
                Ok(text) if text.len() <= 64 * 1024 => match serde_json::from_str::<Value>(&text) {
                    Ok(payload) => (status, json_object(payload)),
                    Err(_) => (502, json!({ "success": false, "error": "Invalid browser endpoint response." })),
                },
                _ => (502, json!({ "success": false, "error": "Invalid browser endpoint response." })),
            }
        }
        Err(crate::upstream::UpstreamError::NoToken) => (
            503,
            json!({ "success": false, "error": "SuperAgent authorization unavailable." }),
        ),
        Err(_) => (
            503,
            json!({ "success": false, "error": "Browser endpoint timed out." }),
        ),
    }
}

fn handoff_response(status: u16, payload: Value) -> Response {
    let mut response = (
        StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY),
        Json(payload),
    )
        .into_response();
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}

/// `POST /api/superagent/browser/managed/register`
pub async fn register(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let Some(identity) = validate_identity(&body) else {
        return handoff_response(
            400,
            json!({ "success": false, "error": "Invalid browser handoff identity." }),
        );
    };
    let Some(fingerprint) = browser_fingerprint(identity.port).await else {
        return handoff_response(
            409,
            json!({ "success": false, "error": "The owned browser debugging endpoint is unavailable." }),
        );
    };

    let (_, payload) = proxy(
        &app,
        "/api/browser/managed/register",
        &register_payload(&identity, &fingerprint),
        5_000,
    )
    .await;
    let ok = payload.get("success").and_then(|value| value.as_bool()) == Some(true);
    handoff_response(if ok { 200 } else { 409 }, payload)
}

/// `POST /api/superagent/browser/managed/control`
pub async fn control(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let Some(identity) = validate_identity(&body) else {
        return handoff_response(
            400,
            json!({ "success": false, "error": "Invalid browser control request." }),
        );
    };
    let mode = body.get("mode").and_then(|value| value.as_str()).unwrap_or_default();
    if mode != "human" && mode != "agent" {
        return handoff_response(
            400,
            json!({ "success": false, "error": "Invalid browser control request." }),
        );
    }
    let Some(fingerprint) = browser_fingerprint(identity.port).await else {
        return handoff_response(
            409,
            json!({ "success": false, "error": "The owned browser debugging endpoint is unavailable." }),
        );
    };

    let (_, registration) = proxy(
        &app,
        "/api/browser/managed/register",
        &register_payload(&identity, &fingerprint),
        5_000,
    )
    .await;
    if registration.get("success").and_then(|value| value.as_bool()) != Some(true) {
        return handoff_response(409, registration);
    }

    let mut payload = register_payload(&identity, &fingerprint);
    if let Value::Object(map) = &mut payload {
        map.insert("mode".into(), Value::String(mode.to_string()));
    }
    let (_, result) = proxy(&app, "/api/browser/managed/control", &payload, 6_000).await;
    let ok = result.get("success").and_then(|value| value.as_bool()) == Some(true)
        && result.get("mode").and_then(|value| value.as_str()) == Some(mode);
    handoff_response(if ok { 200 } else { 409 }, result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn identity(profile: &str, generation: &str, port: u64, target: &str) -> Value {
        json!({ "profileId": profile, "generation": generation, "port": port, "targetId": target })
    }

    #[test]
    fn identity_rules_match_the_previous_contract() {
        assert!(validate_identity(&identity("default", "gen-1", 9222, "tab_1")).is_some());
        assert!(validate_identity(&identity("UPPER", "gen-1", 9222, "tab_1")).is_none());
        assert!(validate_identity(&identity("default", "bad gen", 9222, "tab_1")).is_none());
        assert!(validate_identity(&identity("default", "gen-1", 80, "tab_1")).is_none());
        assert!(validate_identity(&identity("default", "gen-1", 9222, "bad/tab")).is_none());
    }

    #[test]
    fn fingerprint_hashes_only_a_trusted_loopback_debugger_path() {
        let uuid = "01234567-89ab-cdef-0123-456789abcdef";
        let valid = json!({ "webSocketDebuggerUrl": format!("ws://127.0.0.1:9222/devtools/browser/{uuid}") });
        let fingerprint = fingerprint_from_version(&valid, 9222).expect("fingerprint");
        assert_eq!(fingerprint.len(), 64);

        let foreign = json!({ "webSocketDebuggerUrl": format!("ws://example.com:9222/devtools/browser/{uuid}") });
        assert!(fingerprint_from_version(&foreign, 9222).is_none());
        let wrong_path = json!({ "webSocketDebuggerUrl": format!("ws://127.0.0.1:9222/json/list/{uuid}") });
        assert!(fingerprint_from_version(&wrong_path, 9222).is_none());
        let credentials = json!({ "webSocketDebuggerUrl": format!("ws://user@127.0.0.1:9222/devtools/browser/{uuid}") });
        assert!(fingerprint_from_version(&credentials, 9222).is_none());
    }
}
