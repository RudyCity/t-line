//! Desktop backend identity proof.
//!
//! Mirrors `backend/src/backendIdentity.ts`: a loopback-only challenge/response
//! that proves the shell is talking to *this* backend process. The bypass token
//! itself is never disclosed, and the check deliberately uses the raw socket
//! address - never proxy headers - so a tunnel cannot request proofs.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::header::{CACHE_CONTROL, CONTENT_TYPE};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use ring::hmac;
use serde_json::json;

use crate::query;
use crate::AppState;

pub const PROTOCOL: &str = "tline-backend-v1";
pub const NONCE_LEN: usize = 32;

/// Compute the identity proof for a challenge nonce.
///
/// Returns `None` when the nonce is not 32 lowercase hex characters, matching
/// the `^[a-f0-9]{32}$` check in the TypeScript implementation.
pub fn identity_proof(token: &str, nonce: &str) -> Option<String> {
    if !is_valid_nonce(nonce) {
        return None;
    }

    let key = hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes());
    let mut signed = String::with_capacity(PROTOCOL.len() + 1 + nonce.len());
    signed.push_str(PROTOCOL);
    signed.push(':');
    signed.push_str(nonce);

    let tag = hmac::sign(&key, signed.as_bytes());
    Some(hex(tag.as_ref()))
}

fn is_valid_nonce(nonce: &str) -> bool {
    nonce.len() == NONCE_LEN
        && nonce
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub async fn desktop_identity(
    State(app): State<Arc<AppState>>,
    req: Request,
) -> Response {
    let socket_ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|info| info.0.ip());
    let is_socket_loopback = socket_ip.map(|ip| ip.is_loopback()).unwrap_or(false);

    if !is_socket_loopback {
        return hardened(
            StatusCode::FORBIDDEN,
            json!({ "error": "Local identity probe only" }),
        );
    }

    let nonce = query::param(req.uri().query(), "nonce").unwrap_or_default();
    let Some(proof) = identity_proof(&app.auth.local_bypass_token, &nonce) else {
        return hardened(
            StatusCode::BAD_REQUEST,
            json!({ "error": "Invalid backend identity challenge" }),
        );
    };

    hardened(
        StatusCode::OK,
        json!({ "protocol": PROTOCOL, "proof": proof }),
    )
}

fn hardened(status: StatusCode, body: serde_json::Value) -> Response {
    let mut response = (status, Json(body)).into_response();
    let headers = response.headers_mut();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proof_matches_node_hmac_vector() {
        // Generated once with node:crypto from the TypeScript implementation:
        // createHmac('sha256', 'a'.repeat(64)).update('tline-backend-v1:' + '0'.repeat(32))
        let token = "a".repeat(64);
        let nonce = "0".repeat(32);
        assert_eq!(
            identity_proof(&token, &nonce).as_deref(),
            Some("12fee2d913ed17ccdbd91e75058932d98b4e31a290a28343e199f4164bd7dbe1")
        );
    }

    #[test]
    fn rejects_invalid_nonces() {
        let token = "a".repeat(64);
        let cases = vec![
            String::new(),
            "abc".to_string(),
            "Z".repeat(32),
            "0".repeat(31),
            "0".repeat(33),
        ];
        for nonce in cases {
            assert!(identity_proof(&token, &nonce).is_none(), "nonce={nonce}");
        }
    }

    #[test]
    fn proof_is_stable_per_nonce() {
        let token = "b".repeat(64);
        let first = identity_proof(&token, &"1".repeat(32)).unwrap();
        let second = identity_proof(&token, &"1".repeat(32)).unwrap();
        assert_eq!(first, second);
        assert_eq!(first.len(), 64);
    }
}
