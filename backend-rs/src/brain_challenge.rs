//! One-time Brain operator challenges (cleanup and publish).

use std::collections::HashMap;
use std::sync::Mutex;

use crate::brain;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChallengeAction {
    CleanScratch,
    Publish,
}

#[derive(Debug, Clone)]
pub struct Challenge {
    pub action: ChallengeAction,
    pub owner: String,
    pub session_id: String,
    pub fingerprint: String,
    pub expires_at: u64,
    pub bytes: u64,
    pub file_path: Option<String>,
    pub destination_path: Option<String>,
    pub project_root: Option<String>,
}

pub type Store = Mutex<HashMap<String, Challenge>>;

pub fn issue(store: &Store, challenge: Challenge) -> String {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut buffer = [0u8; 24];
    let _ = SystemRandom::new().fill(&mut buffer);
    let id: String = buffer.iter().map(|byte| format!("{byte:02x}")).collect();

    let now = brain::now_millis();
    let mut entries = store.lock().expect("challenge store");
    entries.retain(|_, entry| entry.expires_at > now);
    entries.insert(id.clone(), challenge);
    id
}

/// Remove a challenge by id. One-time regardless of later validation.
pub fn take(store: &Store, id: &str) -> Option<Challenge> {
    store.lock().expect("challenge store").remove(id)
}

pub fn is_challenge_id(value: &str) -> bool {
    value.len() == 48 && value.chars().all(|c| c.is_ascii_hexdigit())
}
