//! Owner-scoped Brain task agent capabilities.
//!
//! Mirrors `brainAgentCredentials.ts`: plaintext tokens only on issue/rotation,
//! sha256 hashes on disk, TTL bounds, generation counters, a 64-entry audit ring
//! and a single owner recovery secret.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::brain;
use crate::brain_lock::BrainSessionLock;

const DEFAULT_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_TTL_MS: u64 = 7 * DEFAULT_TTL_MS;
const MIN_TTL_MS: u64 = 60_000;
const MAX_STORE_BYTES: u64 = 12_000;
const AUDIT_CAP: usize = 64;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAgent {
    pub hash: String,
    pub issued_at: u64,
    pub expires_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<u64>,
    pub generation: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub at: u64,
    pub action: String,
    pub agent_id: String,
    pub generation: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CredentialStore {
    pub schema_version: u32,
    pub agents: BTreeMap<String, StoredAgent>,
    pub updated_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner_recovery_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub audit: Vec<AuditEntry>,
}

fn is_token(value: &str) -> bool {
    value.len() == 68
        && value.starts_with("bag_")
        && value[4..].chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn new_token() -> String {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut buffer = [0u8; 32];
    let _ = SystemRandom::new().fill(&mut buffer);
    let hex: String = buffer.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("bag_{hex}")
}

fn validated_ttl(ttl: u64) -> Result<u64, String> {
    if !(MIN_TTL_MS..=MAX_TTL_MS).contains(&ttl) {
        return Err("Invalid agent credential TTL.".to_string());
    }
    Ok(ttl)
}

fn location(root: &Path, session: &str, task_id: &str) -> Result<(PathBuf, PathBuf), String> {
    if !crate::brain_tasks::is_task_id(task_id) {
        return Err("Invalid Brain task.".to_string());
    }
    let (dir, _) = brain::read_session(root, session).map_err(|error| error.to_string())?;
    let file = dir.join(".tasks").join(format!("{task_id}.capabilities.json"));
    brain::assert_safe(&dir, &file).map_err(|error| error.to_string())?;
    Ok((dir, file))
}

fn read(file: &Path) -> Result<CredentialStore, String> {
    let metadata = fs::symlink_metadata(file).map_err(|_| "Unsafe Brain capability store.".to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_STORE_BYTES {
        return Err("Unsafe Brain capability store.".to_string());
    }

    let raw = fs::read_to_string(file).map_err(|_| "Unsafe Brain capability store.".to_string())?;
    let value: Value = serde_json::from_str(&raw).map_err(|_| "Invalid capability record.".to_string())?;
    let schema = value.get("schemaVersion").and_then(|v| v.as_u64()).unwrap_or(0);

    if schema == 2 {
        return serde_json::from_value(value).map_err(|_| "Invalid capability record.".to_string());
    }

    if schema == 1 {
        // Legacy records migrate on the next rotation or revoke.
        let created = value.get("createdAt").and_then(|v| v.as_str()).unwrap_or_default();
        let issued_at = parse_iso_millis(created).ok_or_else(|| "Invalid legacy capability.".to_string())?;
        let hashes = value
            .get("agentHashes")
            .and_then(|v| v.as_object())
            .ok_or_else(|| "Invalid legacy capability.".to_string())?;

        let mut agents = BTreeMap::new();
        for (agent, hash) in hashes {
            let hash = hash.as_str().unwrap_or_default();
            if hash.len() != 64 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
                return Err("Invalid legacy credential hash.".to_string());
            }
            agents.insert(
                agent.clone(),
                StoredAgent {
                    hash: hash.to_string(),
                    issued_at,
                    expires_at: issued_at + DEFAULT_TTL_MS,
                    revoked_at: None,
                    generation: 1,
                },
            );
        }

        return Ok(CredentialStore {
            schema_version: 2,
            agents,
            updated_at: issued_at,
            owner_recovery_hash: None,
            audit: Vec::new(),
        });
    }

    Err("Unrecognized credential store.".to_string())
}

fn persist(file: &Path, store: &CredentialStore) -> Result<(), String> {
    let serialized = serde_json::to_string(store).map_err(|error| error.to_string())?;
    let temp = file.with_extension(format!("{}tmp", brain::sha256_hex(serialized.as_bytes())));
    fs::write(&temp, serialized).map_err(|error| error.to_string())?;
    if let Err(error) = fs::rename(&temp, file) {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    Ok(())
}

fn append_audit(store: &mut CredentialStore, action: &str, agent_id: &str, generation: u64, at: u64) {
    if store.audit.len() >= AUDIT_CAP {
        let drain = store.audit.len() - (AUDIT_CAP - 1);
        store.audit.drain(..drain);
    }
    store.audit.push(AuditEntry {
        at,
        action: action.to_string(),
        agent_id: agent_id.to_string(),
        generation,
    });
}

fn parse_iso_millis(value: &str) -> Option<u64> {
    // Only the canonical `YYYY-MM-DDTHH:MM:SS.sssZ` form is produced by this app.
    let bytes = value.as_bytes();
    if bytes.len() < 20 {
        return None;
    }
    let year: i64 = value.get(0..4)?.parse().ok()?;
    let month: i64 = value.get(5..7)?.parse().ok()?;
    let day: i64 = value.get(8..10)?.parse().ok()?;
    let hour: i64 = value.get(11..13)?.parse().ok()?;
    let minute: i64 = value.get(14..16)?.parse().ok()?;
    let second: i64 = value.get(17..19)?.parse().ok()?;

    let days = days_from_civil(year, month as u32, day as u32);
    let seconds = days * 86_400 + hour * 3600 + minute * 60 + second;
    u64::try_from(seconds).ok().map(|value| value * 1000)
}

fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let year_of_era = year - era * 400;
    let month = month as i64;
    let day = day as i64;
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

pub fn issue(root: &Path, session: &str, task_id: &str, ttl_ms: u64) -> Result<BTreeMap<String, String>, String> {
    let ttl = validated_ttl(ttl_ms)?;
    let (dir, file) = location(root, session, task_id)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let task = crate::brain_tasks::inspect(root, session, task_id)?;
    let issued_at = brain::now_millis();
    let mut tokens = BTreeMap::new();
    let mut agents = BTreeMap::new();

    for agent in &task.agents {
        let token = new_token();
        tokens.insert(agent.clone(), token.clone());
        agents.insert(
            agent.clone(),
            StoredAgent {
                hash: brain::sha256_hex(token.as_bytes()),
                issued_at,
                expires_at: issued_at + ttl,
                revoked_at: None,
                generation: 1,
            },
        );
    }

    let audit = task
        .agents
        .iter()
        .map(|agent| AuditEntry {
            at: issued_at,
            action: "issued".to_string(),
            agent_id: agent.clone(),
            generation: 1,
        })
        .collect();

    let store = CredentialStore {
        schema_version: 2,
        agents,
        updated_at: issued_at,
        owner_recovery_hash: None,
        audit,
    };

    let serialized = serde_json::to_string(&store).map_err(|error| error.to_string())?;
    let mut handle = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&file)
        .map_err(|error| error.to_string())?;
    use std::io::Write;
    handle
        .write_all(serialized.as_bytes())
        .map_err(|error| error.to_string())?;

    Ok(tokens)
}

pub fn issue_recovery(root: &Path, session: &str, task_id: &str) -> Result<String, String> {
    let (dir, file) = location(root, session, task_id)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let mut store = read(&file)?;
    if store.owner_recovery_hash.is_some() {
        return Err("Owner recovery credential has already been issued.".to_string());
    }

    let token = new_token();
    store.owner_recovery_hash = Some(brain::sha256_hex(token.as_bytes()));
    store.updated_at = brain::now_millis();
    let updated_at = store.updated_at;
    append_audit(&mut store, "owner-recovery-issued", "owner", 1, updated_at);
    persist(&file, &store)?;
    Ok(token)
}

pub fn status(root: &Path, session: &str, task_id: &str) -> Result<Vec<Value>, String> {
    let (_, file) = location(root, session, task_id)?;
    let store = read(&file)?;
    let now = brain::now_millis();

    Ok(store
        .agents
        .into_iter()
        .map(|(agent_id, agent)| {
            json!({
                "agentId": agent_id,
                "expiresAt": brain::iso_from_millis(agent.expires_at),
                "generation": agent.generation,
                "revoked": agent.revoked_at.is_some(),
                "expired": now >= agent.expires_at,
            })
        })
        .collect())
}

pub fn audit(root: &Path, session: &str, task_id: &str) -> Result<Vec<Value>, String> {
    let (_, file) = location(root, session, task_id)?;
    let store = read(&file)?;
    Ok(store
        .audit
        .into_iter()
        .map(|entry| {
            json!({
                "at": brain::iso_from_millis(entry.at),
                "action": entry.action,
                "agentId": entry.agent_id,
                "generation": entry.generation,
            })
        })
        .collect())
}

pub fn rotate(
    root: &Path,
    session: &str,
    task_id: &str,
    agent_id: &str,
    ttl_ms: u64,
) -> Result<Value, String> {
    let ttl = validated_ttl(ttl_ms)?;
    let (dir, file) = location(root, session, task_id)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let mut store = read(&file)?;
    let Some(existing) = store.agents.get(agent_id).cloned() else {
        return Err("Agent is not a member of this Brain task.".to_string());
    };

    let token = new_token();
    let now = brain::now_millis();
    let generation = existing.generation + 1;
    let expires_at = now + ttl;

    store.agents.insert(
        agent_id.to_string(),
        StoredAgent {
            hash: brain::sha256_hex(token.as_bytes()),
            issued_at: now,
            expires_at,
            revoked_at: None,
            generation,
        },
    );
    store.updated_at = now;
    append_audit(&mut store, "rotated", agent_id, generation, now);
    persist(&file, &store)?;

    Ok(json!({
        "agentId": agent_id,
        "agentCredential": token,
        "expiresAt": brain::iso_from_millis(expires_at),
        "generation": generation,
    }))
}

pub fn revoke(root: &Path, session: &str, task_id: &str, agent_id: &str) -> Result<Value, String> {
    let (dir, file) = location(root, session, task_id)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let mut store = read(&file)?;
    let Some(existing) = store.agents.get(agent_id).cloned() else {
        return Err("Agent is not a member of this Brain task.".to_string());
    };

    let now = brain::now_millis();
    store.agents.insert(
        agent_id.to_string(),
        StoredAgent {
            revoked_at: Some(now),
            ..existing.clone()
        },
    );
    store.updated_at = now;
    append_audit(&mut store, "revoked", agent_id, existing.generation, now);
    persist(&file, &store)?;

    Ok(json!({ "agentId": agent_id, "revoked": true }))
}

pub fn is_well_formed_token(value: &str) -> bool {
    is_token(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brain::owner_hash;
    use serde_json::json;

    fn seed(root: &Path) -> String {
        let dir = brain::owned_dir(root).join("session-a");
        fs::create_dir_all(dir.join("scratch")).unwrap();
        fs::create_dir_all(dir.join("artifacts")).unwrap();
        fs::create_dir_all(dir.join("evidence")).unwrap();
        fs::write(
            dir.join("manifest.json"),
            json!({
                "schemaVersion": 1,
                "sessionId": "session-a",
                "ownerHash": owner_hash(),
                "createdAt": "2026-12-17T00:00:00.000Z",
                "updatedAt": "2026-12-17T00:00:00.000Z",
            })
            .to_string(),
        )
        .unwrap();
        "session-a".to_string()
    }

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "tline-cred-{}-{}-{}",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn validates_tokens_and_ttl() {
        assert!(is_token(&format!("bag_{}", "a".repeat(64))));
        assert!(!is_token("bag_short"));
        assert!(!is_token(&format!("bag_{}", "A".repeat(64))));
        assert!(validated_ttl(MIN_TTL_MS).is_ok());
        assert!(validated_ttl(MIN_TTL_MS - 1).is_err());
        assert!(validated_ttl(MAX_TTL_MS + 1).is_err());
    }

    #[test]
    fn issues_rotates_revokes_and_audits() {
        let root = temp_root("lifecycle");
        let session = seed(&root);
        let task = crate::brain_tasks::create(&root, &session, "Task", &["main".to_string()]).unwrap();

        let tokens = issue(&root, &session, &task.task_id, DEFAULT_TTL_MS).unwrap();
        assert!(tokens.contains_key("main"));
        assert!(is_token(tokens.get("main").unwrap()));

        let recovery = issue_recovery(&root, &session, &task.task_id).unwrap();
        assert!(is_token(&recovery));
        assert!(issue_recovery(&root, &session, &task.task_id).is_err());

        let status_entries = status(&root, &session, &task.task_id).unwrap();
        assert_eq!(status_entries.len(), 1);
        assert_eq!(status_entries[0]["generation"], 1);
        assert_eq!(status_entries[0]["revoked"], false);

        let rotated = rotate(&root, &session, &task.task_id, "main", DEFAULT_TTL_MS).unwrap();
        assert_eq!(rotated["generation"], 2);
        assert!(is_token(rotated["agentCredential"].as_str().unwrap()));

        let revoked = revoke(&root, &session, &task.task_id, "main").unwrap();
        assert_eq!(revoked["revoked"], true);

        let actions: Vec<String> = audit(&root, &session, &task.task_id)
            .unwrap()
            .into_iter()
            .filter_map(|entry| entry["action"].as_str().map(|value| value.to_string()))
            .collect();
        assert!(actions.contains(&"issued".to_string()));
        assert!(actions.contains(&"rotated".to_string()));
        assert!(actions.contains(&"revoked".to_string()));
    }

    #[test]
    fn unknown_agent_is_rejected() {
        let root = temp_root("unknown");
        let session = seed(&root);
        let task = crate::brain_tasks::create(&root, &session, "Task", &["main".to_string()]).unwrap();
        issue(&root, &session, &task.task_id, DEFAULT_TTL_MS).unwrap();

        assert!(rotate(&root, &session, &task.task_id, "ghost", DEFAULT_TTL_MS).is_err());
        assert!(revoke(&root, &session, &task.task_id, "ghost").is_err());
    }
}
