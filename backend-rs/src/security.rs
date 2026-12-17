//! Connection tracking, IP rules and login blocks.
//!
//! Mirrors `authRoutes.ts` + the access middleware in `server.ts`: rules and
//! blocks persist to the user profile, blocks expire after 24 h, and only the
//! 100 most recent peers are retained in memory.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::Response;
use serde_json::{json, Value};

use crate::AppState;

const BLOCK_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_ACCESSES: usize = 100;

#[derive(Debug, Clone)]
pub struct Block {
    pub blocked_at: u64,
    pub attempts: u64,
}

#[derive(Debug, Clone)]
pub struct Access {
    pub ip: String,
    pub user_agent: String,
    pub device_type: String,
    pub last_active: u64,
    pub path: String,
}

pub struct SecurityState {
    rules_path: PathBuf,
    blocks_path: PathBuf,
    rules: Mutex<HashMap<String, String>>,
    blocks: Mutex<HashMap<String, Block>>,
    failed_attempts: Mutex<HashMap<String, u64>>,
    accesses: Mutex<Vec<Access>>,
}

impl SecurityState {
    pub fn load(home: &PathBuf) -> Self {
        let rules_path = home.join(".tline-ip-rules.json");
        let blocks_path = home.join(".tline-login-blocks.json");

        let rules = fs::read_to_string(&rules_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<HashMap<String, String>>(&raw).ok())
            .unwrap_or_default();

        let blocks = fs::read_to_string(&blocks_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<HashMap<String, serde_json::Value>>(&raw).ok())
            .map(|raw| {
                raw.into_iter()
                    .filter_map(|(ip, value)| {
                        Some((
                            ip,
                            Block {
                                blocked_at: value.get("blockedAt")?.as_u64()?,
                                attempts: value.get("attempts").and_then(|v| v.as_u64()).unwrap_or(0),
                            },
                        ))
                    })
                    .collect()
            })
            .unwrap_or_default();

        let state = Self {
            rules_path,
            blocks_path,
            rules: Mutex::new(rules),
            blocks: Mutex::new(blocks),
            failed_attempts: Mutex::new(HashMap::new()),
            accesses: Mutex::new(Vec::new()),
        };
        state.sweep_blocks();
        state
    }

    fn sweep_blocks(&self) {
        let now = crate::brain::now_millis();
        let mut blocks = self.blocks.lock().expect("blocks lock");
        blocks.retain(|_, block| now.saturating_sub(block.blocked_at) <= BLOCK_TTL_MS);
    }

    pub fn record_access(&self, ip: &str, user_agent: &str, path: &str) {
        if !path.starts_with("/api/") {
            return;
        }

        let device = device_type(user_agent);
        let now = crate::brain::now_millis();
        let mut accesses = self.accesses.lock().expect("accesses lock");

        if let Some(existing) = accesses.iter_mut().find(|entry| entry.ip == ip) {
            existing.last_active = now;
            existing.path = path.to_string();
            if !user_agent.is_empty() {
                existing.user_agent = user_agent.to_string();
                existing.device_type = device;
            }
            return;
        }

        accesses.insert(
            0,
            Access {
                ip: ip.to_string(),
                user_agent: user_agent.to_string(),
                device_type: device,
                last_active: now,
                path: path.to_string(),
            },
        );
        accesses.truncate(MAX_ACCESSES);
    }

    pub fn is_blocked(&self, ip: &str) -> bool {
        self.sweep_blocks();
        self.rules
            .lock()
            .expect("rules lock")
            .get(ip)
            .map(|rule| rule == "block")
            .unwrap_or(false)
            || self.blocks.lock().expect("blocks lock").contains_key(ip)
    }

    pub fn clear_attempts(&self, ip: &str) {
        self.failed_attempts.lock().expect("attempts lock").remove(ip);
    }

    pub fn register_failure(&self, ip: &str) -> u64 {
        let mut attempts = self.failed_attempts.lock().expect("attempts lock");
        let count = attempts.entry(ip.to_string()).or_insert(0);
        *count += 1;
        *count
    }

    pub fn block(&self, ip: &str, attempts: u64) {
        {
            let mut blocks = self.blocks.lock().expect("blocks lock");
            blocks.insert(
                ip.to_string(),
                Block {
                    blocked_at: crate::brain::now_millis(),
                    attempts,
                },
            );
        }
        {
            let mut rules = self.rules.lock().expect("rules lock");
            rules.insert(ip.to_string(), "block".to_string());
        }
        self.save_blocks();
        self.save_rules();
    }

    pub fn connections(&self) -> Value {
        self.sweep_blocks();

        let accesses: Vec<Value> = self
            .accesses
            .lock()
            .expect("accesses lock")
            .iter()
            .map(|entry| {
                json!({
                    "ip": entry.ip,
                    "userAgent": entry.user_agent,
                    "deviceType": entry.device_type,
                    "lastActive": entry.last_active,
                    "path": entry.path,
                })
            })
            .collect();

        let rules: serde_json::Map<String, Value> = self
            .rules
            .lock()
            .expect("rules lock")
            .iter()
            .map(|(ip, rule)| (ip.clone(), Value::String(rule.clone())))
            .collect();

        let blocks: serde_json::Map<String, Value> = self
            .blocks
            .lock()
            .expect("blocks lock")
            .iter()
            .map(|(ip, block)| {
                (
                    ip.clone(),
                    json!({ "blockedAt": block.blocked_at, "attempts": block.attempts }),
                )
            })
            .collect();

        json!({ "accesses": accesses, "rules": rules, "loginBlocks": blocks })
    }

    /// `Err` carries the user-facing validation message.
    pub fn set_rule(&self, ip: &str, rule: &str, current_ip: &str) -> Result<(), &'static str> {
        if ip.is_empty() {
            return Err("IP address is required.");
        }
        if ip == current_ip && rule == "block" {
            return Err("You cannot block your own current IP address.");
        }

        if rule == "block" {
            self.rules
                .lock()
                .expect("rules lock")
                .insert(ip.to_string(), "block".to_string());
        } else {
            self.rules.lock().expect("rules lock").remove(ip);
            self.blocks.lock().expect("blocks lock").remove(ip);
            self.save_blocks();
        }

        self.save_rules();
        Ok(())
    }

    pub fn reset(&self) {
        self.rules.lock().expect("rules lock").clear();
        self.blocks.lock().expect("blocks lock").clear();
        self.failed_attempts.lock().expect("attempts lock").clear();
        self.save_rules();
        self.save_blocks();
    }

    fn save_rules(&self) {
        let rules = self.rules.lock().expect("rules lock").clone();
        if let Ok(serialized) = serde_json::to_string_pretty(&rules) {
            let _ = fs::write(&self.rules_path, serialized);
        }
    }

    fn save_blocks(&self) {
        self.sweep_blocks();
        let blocks = self.blocks.lock().expect("blocks lock").clone();
        let document: HashMap<String, Value> = blocks
            .into_iter()
            .map(|(ip, block)| {
                (
                    ip,
                    json!({ "blockedAt": block.blocked_at, "attempts": block.attempts }),
                )
            })
            .collect();
        if let Ok(serialized) = serde_json::to_string_pretty(&document) {
            let _ = fs::write(&self.blocks_path, serialized);
        }
    }
}

fn device_type(user_agent: &str) -> String {
    let ua = user_agent.to_lowercase();
    if ua.is_empty() {
        return "Unknown Device".to_string();
    }
    if ua.contains("windows") {
        return "Windows PC".to_string();
    }
    if ua.contains("macintosh") || ua.contains("mac os") {
        return "Mac".to_string();
    }
    if ua.contains("iphone") {
        return "iPhone".to_string();
    }
    if ua.contains("ipad") {
        return "iPad".to_string();
    }
    if ua.contains("android") {
        return if ua.contains("mobile") {
            "Android Mobile".to_string()
        } else {
            "Android Tablet".to_string()
        };
    }
    if ua.contains("linux") {
        return "Linux PC".to_string();
    }
    "Web Client".to_string()
}

/// Record every API request's peer, mirroring the Express access middleware.
pub async fn log_access(State(app): State<Arc<AppState>>, req: Request, next: Next) -> Response {
    let ip = req
        .extensions()
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|info| info.0.ip().to_string())
        .unwrap_or_else(|| "unknown".to_string());
    let user_agent = req
        .headers()
        .get("user-agent")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    let path = req.uri().path().to_string();

    app.security.record_access(&ip, &user_agent, &path);
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_home(label: &str) -> PathBuf {
        let home = std::env::temp_dir().join(format!(
            "tline-sec-{}-{}-{}",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&home).unwrap();
        home
    }

    #[test]
    fn tracks_accesses_and_blocks() {
        let home = temp_home("blocks");
        let state = SecurityState::load(&home);

        state.record_access("127.0.0.1", "Mozilla Windows", "/api/health");
        state.record_access("127.0.0.1", "Mozilla Windows", "/api/workspaces");
        state.record_access("10.0.0.2", "", "/api/health");

        let connections = state.connections();
        assert_eq!(connections["accesses"].as_array().unwrap().len(), 2);
        let windows = connections["accesses"]
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["ip"] == "127.0.0.1")
            .expect("loopback access");
        assert_eq!(windows["deviceType"], "Windows PC");

        assert!(!state.is_blocked("10.0.0.2"));
        assert!(state.set_rule("10.0.0.2", "block", "127.0.0.1").is_ok());
        assert!(state.is_blocked("10.0.0.2"));
        assert!(state.set_rule("127.0.0.1", "block", "127.0.0.1").is_err());

        state.reset();
        assert!(!state.is_blocked("10.0.0.2"));
        assert!(fs::read_to_string(home.join(".tline-ip-rules.json")).is_ok());
    }

    #[test]
    fn failure_counter_blocks_after_limit() {
        let home = temp_home("failures");
        let state = SecurityState::load(&home);

        assert_eq!(state.register_failure("10.0.0.9"), 1);
        assert_eq!(state.register_failure("10.0.0.9"), 2);
        state.block("10.0.0.9", 2);
        assert!(state.is_blocked("10.0.0.9"));
        state.clear_attempts("10.0.0.9");
    }
}
