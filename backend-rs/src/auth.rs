//! Authentication contract, mirrored from `backend/src/auth.ts` and
//! `backend/src/authRoutes.ts`.
//!
//! Two access classes exist:
//! * loopback (the desktop shell) - trusted, no password prompt;
//! * tunnel/remote - bearer JWT only, and the local bypass token is refused.

use std::collections::HashMap;
use std::fs;
use std::net::{IpAddr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use axum::extract::{ConnectInfo, Request, FromRequestParts};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::extract::State;
use axum::Json;
use jsonwebtoken::{decode, encode, Algorithm, DecodingKey, EncodingKey, Header, Validation};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::AppState;

pub const CONFIG_FILE_NAME: &str = ".tline-config.json";
pub const BYPASS_TOKEN_FILE_NAME: &str = ".tline-bypass-token";
const TOKEN_TTL_SECONDS: u64 = 7 * 24 * 60 * 60;
const MIN_SECRET_LEN: usize = 32;
const MAX_TUNNEL_ATTEMPTS: u32 = 3;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct AppConfig {
    #[serde(rename = "masterPasswordHash", default)]
    pub master_password_hash: String,
    #[serde(rename = "jwtSecret", default)]
    pub jwt_secret: String,
    #[serde(flatten)]
    pub extra: serde_json::Map<String, Value>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Claims {
    pub role: String,
    pub iat: u64,
    pub exp: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum AuthError {
    #[error("JWT secret is not configured. Complete setup before issuing tokens.")]
    SecretNotConfigured,
    #[error("token encoding failed: {0}")]
    Encode(String),
    #[error("config file could not be parsed: {0}")]
    ConfigParse(String),
}

/// Resolve the user home directory without pulling in the `dirs` crate.
pub fn home_dir() -> PathBuf {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub struct AuthState {
    pub config_path: PathBuf,
    pub bypass_token_path: PathBuf,
    /// Ephemeral per-process token: proof of possession for the local desktop.
    pub local_bypass_token: String,
    cached: RwLock<Option<AppConfig>>,
    tunnel_attempts: Mutex<HashMap<String, u32>>,
    blocked: Mutex<HashMap<String, u64>>,
}

impl AuthState {
    pub fn new(config_path: PathBuf, bypass_token_path: PathBuf) -> Self {
        Self {
            config_path,
            bypass_token_path,
            local_bypass_token: random_hex(32),
            cached: RwLock::new(None),
            tunnel_attempts: Mutex::new(HashMap::new()),
            blocked: Mutex::new(HashMap::new()),
        }
    }

    pub fn from_home() -> Self {
        let home = home_dir();
        let bypass_path = std::env::var_os("TLINE_BYPASS_TOKEN_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(BYPASS_TOKEN_FILE_NAME));
        Self::new(home.join(CONFIG_FILE_NAME), bypass_path)
    }

    pub fn load_config(&self) -> Option<AppConfig> {
        if let Ok(cache) = self.cached.read() {
            if let Some(config) = cache.as_ref() {
                return Some(config.clone());
            }
        }

        let raw = fs::read_to_string(&self.config_path).ok()?;
        let config: AppConfig = serde_json::from_str(&raw).ok()?;

        if let Ok(mut cache) = self.cached.write() {
            *cache = Some(config.clone());
        }

        Some(config)
    }

    pub fn is_setup_required(&self) -> bool {
        self.load_config()
            .map(|config| config.master_password_hash.trim().is_empty())
            .unwrap_or(true)
    }

    /// Hash a new master password and rotate the JWT secret, preserving every
    /// other key in the config document.
    pub fn setup_master_password(&self, password: &str) -> Result<(), AuthError> {
        let hash = bcrypt::hash(password, 10).map_err(|error| AuthError::ConfigParse(error.to_string()))?;
        let secret = random_hex(64);

        let mut document = fs::read_to_string(&self.config_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .unwrap_or_else(|| serde_json::json!({}));

        if let Value::Object(map) = &mut document {
            map.insert("masterPasswordHash".to_string(), Value::String(hash));
            map.insert("jwtSecret".to_string(), Value::String(secret));
        }

        let serialized = serde_json::to_string_pretty(&document)
            .map_err(|error| AuthError::ConfigParse(error.to_string()))?;
        fs::write(&self.config_path, serialized)
            .map_err(|error| AuthError::ConfigParse(error.to_string()))?;

        if let Ok(mut cache) = self.cached.write() {
            *cache = None;
        }
        Ok(())
    }

    /// Verify the master password against the stored bcrypt hash.
    pub fn verify_master_password(&self, password: &str) -> bool {
        let Some(config) = self.load_config() else {
            return false;
        };
        if config.master_password_hash.is_empty() {
            return false;
        }
        bcrypt::verify(password, &config.master_password_hash).unwrap_or(false)
    }

    pub fn generate_token(&self, role: &str) -> Result<String, AuthError> {
        let config = self.load_config().ok_or(AuthError::SecretNotConfigured)?;
        if config.jwt_secret.trim().len() < MIN_SECRET_LEN {
            return Err(AuthError::SecretNotConfigured);
        }

        let now = now_secs();
        let claims = Claims {
            role: role.to_string(),
            iat: now,
            exp: now + TOKEN_TTL_SECONDS,
        };

        encode(
            &Header::new(Algorithm::HS256),
            &claims,
            &EncodingKey::from_secret(config.jwt_secret.as_bytes()),
        )
        .map_err(|error| AuthError::Encode(error.to_string()))
    }

    pub fn verify_token(&self, token: &str) -> Option<Claims> {
        let config = self.load_config()?;
        if config.jwt_secret.trim().len() < MIN_SECRET_LEN {
            return None;
        }

        let validation = Validation::new(Algorithm::HS256);
        decode::<Claims>(
            token,
            &DecodingKey::from_secret(config.jwt_secret.as_bytes()),
            &validation,
        )
        .ok()
        .map(|data| data.claims)
    }

    /// Publish the bypass token for the local desktop, owner-read only.
    pub fn publish_bypass_token(&self) -> std::io::Result<()> {
        fs::write(&self.bypass_token_path, &self.local_bypass_token)?;
        restrict_to_owner(&self.bypass_token_path)
    }

    pub fn cleanup_bypass_token(&self) {
        let _ = fs::remove_file(&self.bypass_token_path);
    }

    fn register_failed_tunnel_attempt(&self, ip: &str) -> u32 {
        let mut attempts = self.tunnel_attempts.lock().expect("attempts lock");
        let count = attempts.entry(ip.to_string()).or_insert(0);
        *count += 1;
        *count
    }

    fn block(&self, ip: &str) {
        let mut blocked = self.blocked.lock().expect("blocked lock");
        blocked.insert(ip.to_string(), now_secs());
    }

    fn is_blocked(&self, ip: &str) -> bool {
        self.blocked
            .lock()
            .expect("blocked lock")
            .contains_key(ip)
    }

    fn clear_attempts(&self, ip: &str) {
        self.tunnel_attempts
            .lock()
            .expect("attempts lock")
            .remove(ip);
    }
}

/// A request's trust class, resolved once and shared with handlers.
#[derive(Debug, Clone)]
pub struct ClientInfo {
    pub ip: String,
    pub is_local: bool,
}

impl<S> FromRequestParts<S> for ClientInfo
where
    S: Send + Sync,
{
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let socket_ip = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|info| info.0.ip());

        Ok(resolve_client(&parts.headers, socket_ip))
    }
}

/// Resolve the client address from proxy headers, then the socket.
///
/// Mirrors `getClientIp` + `isTunnelRequest`: loopback never counts as a tunnel,
/// and anything unattributable is treated as remote (fail closed).
pub fn resolve_client(headers: &HeaderMap, socket_ip: Option<IpAddr>) -> ClientInfo {
    let ip = client_ip(headers, socket_ip);
    let is_local = is_loopback(&ip);
    ClientInfo { ip, is_local }
}

fn client_ip(headers: &HeaderMap, socket_ip: Option<IpAddr>) -> String {
    if let Some(value) = header_str(headers, "cf-connecting-ip") {
        return value.to_string();
    }

    if let Some(value) = header_str(headers, "x-forwarded-for") {
        return value
            .split(',')
            .next()
            .unwrap_or_default()
            .trim()
            .to_string();
    }

    socket_ip
        .map(|ip| ip.to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

fn header_str<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers.get(name).and_then(|value| value.to_str().ok())
}

fn is_loopback(ip: &str) -> bool {
    matches!(
        ip,
        "127.0.0.1" | "::1" | "::ffff:127.0.0.1" | "localhost"
    )
}

/// Bearer-or-query token extraction, matching the Express middleware.
pub fn extract_token(headers: &HeaderMap, query: Option<&str>) -> Option<String> {
    if let Some(value) = header_str(headers, "authorization") {
        if let Some(token) = value.split(' ').nth(1) {
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
    }

    crate::query::param(query, "token")
}

pub async fn require_admin(State(app): State<std::sync::Arc<AppState>>, req: Request, next: Next) -> Response {
    let info = resolve_client(
        req.headers(),
        req.extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|value| value.0.ip()),
    );

    if info.is_local {
        return next.run(req).await;
    }

    let token = extract_token(req.headers(), req.uri().query());
    let Some(token) = token else {
        return unauthorized("Token required for remote access.");
    };

    if token == app.auth.local_bypass_token {
        return unauthorized("Local bypass token is not allowed for remote access.");
    }

    match app.auth.verify_token(&token) {
        Some(claims) if claims.role == "admin" => next.run(req).await,
        _ => unauthorized("Invalid or expired token"),
    }
}

fn unauthorized(message: &str) -> Response {
    (StatusCode::UNAUTHORIZED, Json(json!({ "error": message }))).into_response()
}

impl AuthState {
    pub fn check_login(
        &self,
        password: &str,
        is_tunnel: bool,
        ip: &str,
    ) -> Result<(), (StatusCode, String)> {
        if !is_tunnel {
            if self.verify_master_password(password) {
                return Ok(());
            }
            return Err((StatusCode::UNAUTHORIZED, "Invalid master password.".to_string()));
        }

        if self.is_blocked(ip) {
            return Err((
                StatusCode::FORBIDDEN,
                "Your IP has been blocked due to too many failed login attempts.".to_string(),
            ));
        }

        if self.verify_master_password(password) {
            self.clear_attempts(ip);
            return Ok(());
        }

        let attempts = self.register_failed_tunnel_attempt(ip);
        let remaining = MAX_TUNNEL_ATTEMPTS.saturating_sub(attempts);

        if attempts >= MAX_TUNNEL_ATTEMPTS {
            self.block(ip);
            self.clear_attempts(ip);
            return Err((
                StatusCode::FORBIDDEN,
                "Too many failed login attempts. Your IP has been blocked.".to_string(),
            ));
        }

        Err((
            StatusCode::UNAUTHORIZED,
            format!("Invalid master password. {remaining} attempts remaining."),
        ))
    }
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn random_hex(bytes: usize) -> String {
    let mut buffer = vec![0u8; bytes];
    if let Ok(mut handle) = fs::File::open("/dev/urandom") {
        use std::io::Read;
        let _ = handle.read_exact(&mut buffer);
    } else {
        // Windows: derive from the OS-provided randomness in `getrandom`-free
        // form using std's RandomState twice, which is seeded from the OS.
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        for chunk in buffer.chunks_mut(16) {
            let state = RandomState::new();
            let mut hasher = state.build_hasher();
            hasher.write_u128(now_secs() as u128);
            let value = hasher.finish().to_le_bytes().to_vec();
            let value2 = state.build_hasher().finish().to_le_bytes().to_vec();
            let mut source = value;
            source.extend_from_slice(&value2);
            for (slot, byte) in chunk.iter_mut().zip(source.iter()) {
                *slot = *byte;
            }
        }
    }

    buffer
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
}

#[cfg(unix)]
fn restrict_to_owner(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
}

#[cfg(not(unix))]
fn restrict_to_owner(_path: &Path) -> std::io::Result<()> {
    // Windows ACL hardening is out of scope for this slice; the file lives in
    // the user profile, which already limits access to the account.
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (key, value) in pairs {
            map.insert(
                axum::http::HeaderName::from_bytes(key.as_bytes()).unwrap(),
                value.parse().unwrap(),
            );
        }
        map
    }

    #[test]
    fn loopback_socket_is_local() {
        let info = resolve_client(&headers(&[]), Some("127.0.0.1".parse().unwrap()));
        assert!(info.is_local);
    }

    #[test]
    fn cf_header_forces_tunnel_even_from_loopback() {
        let info = resolve_client(
            &headers(&[("cf-connecting-ip", "203.0.113.9")]),
            Some("127.0.0.1".parse().unwrap()),
        );
        assert!(!info.is_local);
        assert_eq!(info.ip, "203.0.113.9");
    }

    #[test]
    fn unknown_socket_fails_closed() {
        let info = resolve_client(&headers(&[]), None);
        assert!(!info.is_local);
        assert_eq!(info.ip, "unknown");
    }

    #[test]
    fn token_from_header_and_query() {
        let map = headers(&[("authorization", "Bearer abc123")]);
        assert_eq!(extract_token(&map, None).as_deref(), Some("abc123"));

        let empty = HeaderMap::new();
        assert_eq!(
            extract_token(&empty, Some("workspace=x&token=t%2B1")).as_deref(),
            Some("t+1")
        );
    }

    #[test]
    fn jwt_roundtrip_rejects_short_secret() {
        let dir = tempdir("short-secret");
        let state = AuthState::new(dir.join("config.json"), dir.join("bypass"));

        // No config file at all: issuing must fail, mirroring auth.ts.
        assert!(state.generate_token("admin").is_err());

        fs::write(
            &state.config_path,
            r#"{"masterPasswordHash":"","jwtSecret":"short"}"#,
        )
        .unwrap();
        let reloaded = AuthState::new(state.config_path.clone(), state.bypass_token_path.clone());
        assert!(reloaded.generate_token("admin").is_err());
    }

    #[test]
    fn jwt_roundtrip_accepts_configured_secret() {
        let dir = tempdir("long-secret");
        let config_path = dir.join("config.json");
        let secret = "a".repeat(64);
        fs::write(
            &config_path,
            format!(r#"{{"masterPasswordHash":"","jwtSecret":"{secret}"}}"#),
        )
        .unwrap();

        let state = AuthState::new(config_path, dir.join("bypass"));
        let token = state.generate_token("admin").expect("token");
        let claims = state.verify_token(&token).expect("claims");
        assert_eq!(claims.role, "admin");
        assert!(claims.exp > claims.iat);
    }

    #[test]
    fn bypass_token_is_high_entropy_hex() {
        let dir = tempdir("bypass");
        let state = AuthState::new(dir.join("config.json"), dir.join("bypass"));
        assert_eq!(state.local_bypass_token.len(), 64);
        assert!(state.local_bypass_token.chars().all(|c| c.is_ascii_hexdigit()));
    }

    /// Tests run in parallel inside one process, so the directory name must be
    /// unique per test as well as per process.
    fn tempdir(label: &str) -> PathBuf {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static COUNTER: AtomicUsize = AtomicUsize::new(0);

        let base = std::env::temp_dir().join(format!(
            "tline-rs-test-{}-{}-{}",
            std::process::id(),
            label,
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&base).unwrap();
        base
    }
}
