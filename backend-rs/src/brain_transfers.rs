//! Resumable Brain artifact transfers.
//!
//! Mirrors `brainTransfers.ts`: staged `.part` + `.json` pairs under
//! `.transfers/`, offset-exact appends, sha256 verification before promotion
//! into `artifacts/`, 24 h expiry, a 10-transfer cap and the 50 MiB session
//! quota.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::brain;
use crate::brain_lock::BrainSessionLock;

pub const CHUNK_LIMIT: usize = 256 * 1024;
pub const TOTAL_LIMIT: u64 = 20 * 1024 * 1024;
pub const STORAGE_LIMIT: u64 = 50 * 1024 * 1024;
pub const TRANSFER_TTL_MS: u64 = 24 * 60 * 60 * 1000;
const MAX_PENDING: usize = 10;

const EXTENSIONS: [&str; 14] = [
    ".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".zip", ".mp4", ".webm", ".wav", ".mp3",
    ".csv", ".json", ".txt",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Transfer {
    pub version: u32,
    pub id: String,
    pub filename: String,
    pub total_bytes: u64,
    pub received_bytes: u64,
    pub sha256: String,
    pub created_at: u64,
    pub updated_at: u64,
}

pub fn is_transfer_id(value: &str) -> bool {
    value.len() == 36
        && value.starts_with("btx_")
        && value[4..].chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

fn session_dirs(root: &Path, session: &str) -> Result<(PathBuf, PathBuf), String> {
    let (dir, _) = brain::read_session(root, session).map_err(|error| error.to_string())?;
    let transfer_dir = dir.join(".transfers");
    brain::assert_safe(&dir, &transfer_dir).map_err(|error| error.to_string())?;
    Ok((dir, transfer_dir))
}

fn paths(
    root: &Path,
    session: &str,
    transfer_id: &str,
) -> Result<(PathBuf, PathBuf, PathBuf), String> {
    if !is_transfer_id(transfer_id) {
        return Err("Invalid transfer ID.".to_string());
    }
    let (dir, transfer_dir) = session_dirs(root, session)?;
    let meta = transfer_dir.join(format!("{transfer_id}.json"));
    let part = transfer_dir.join(format!("{transfer_id}.part"));
    brain::assert_safe(&dir, &meta).map_err(|error| error.to_string())?;
    brain::assert_safe(&dir, &part).map_err(|error| error.to_string())?;
    Ok((dir, meta, part))
}

fn read_meta(meta: &Path, transfer_id: &str) -> Result<Transfer, String> {
    let raw = fs::read_to_string(meta).map_err(|_| "Transfer metadata invalid or expired.".to_string())?;
    let data: Transfer =
        serde_json::from_str(&raw).map_err(|_| "Transfer metadata invalid or expired.".to_string())?;

    let now = brain::now_millis();
    let valid = data.version == 1
        && data.id == transfer_id
        && data.received_bytes <= data.total_bytes
        && (1..=TOTAL_LIMIT).contains(&data.total_bytes)
        && now.saturating_sub(data.updated_at) <= TRANSFER_TTL_MS;

    if !valid {
        return Err("Transfer metadata invalid or expired.".to_string());
    }

    Ok(data)
}

fn load(
    root: &Path,
    session: &str,
    transfer_id: &str,
) -> Result<(PathBuf, PathBuf, PathBuf, Transfer), String> {
    let (dir, meta, part) = paths(root, session, transfer_id)?;
    let data = read_meta(&meta, transfer_id)?;

    let metadata = fs::symlink_metadata(&part).map_err(|_| "Unsafe transfer staging file.".to_string())?;
    if !metadata.is_file() {
        return Err("Unsafe transfer staging file.".to_string());
    }
    if metadata.len() < data.received_bytes {
        return Err("Transfer staging is shorter than committed metadata.".to_string());
    }
    if metadata.len() > data.received_bytes {
        // Crash after the chunk fsync but before the metadata commit: replay
        // from the committed offset.
        let file = fs::OpenOptions::new()
            .write(true)
            .open(&part)
            .map_err(|error| error.to_string())?;
        file.set_len(data.received_bytes).map_err(|error| error.to_string())?;
    }

    Ok((dir, meta, part, data))
}

fn write_meta(meta: &Path, data: &Transfer) -> Result<(), String> {
    let serialized = serde_json::to_string(data).map_err(|error| error.to_string())?;
    let temp = meta.with_extension("json.tmp");
    fs::write(&temp, serialized).map_err(|error| error.to_string())?;
    if let Err(error) = fs::rename(&temp, meta) {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    Ok(())
}

fn pending_transfers(transfer_dir: &Path) -> Vec<(PathBuf, Transfer)> {
    let Ok(entries) = fs::read_dir(transfer_dir) else {
        return Vec::new();
    };

    entries
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let id = name.strip_suffix(".json")?;
            if !is_transfer_id(id) {
                return None;
            }
            let raw = fs::read_to_string(entry.path()).ok()?;
            let data: Transfer = serde_json::from_str(&raw).ok()?;
            Some((entry.path(), data))
        })
        .take(MAX_PENDING + 1)
        .collect()
}

/// Reclaim expired partial uploads and stale temporary files.
fn prune_expired(dir: &Path, transfer_dir: &Path) -> (usize, u64) {
    if !transfer_dir.exists() {
        return (0, 0);
    }

    let mut removed = 0usize;
    let mut reclaimed = 0u64;
    let now = brain::now_millis();

    let Ok(entries) = fs::read_dir(transfer_dir) else {
        return (0, 0);
    };

    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        if brain::assert_safe(dir, &path).is_err() {
            continue;
        }

        if let Some(id) = name.strip_suffix(".json") {
            if !is_transfer_id(id) {
                continue;
            }
            let Ok(data) = read_meta(&path, id) else {
                continue;
            };
            if now.saturating_sub(data.updated_at) <= TRANSFER_TTL_MS {
                continue;
            }

            let part = transfer_dir.join(format!("{id}.part"));
            if let Ok(metadata) = fs::symlink_metadata(&part) {
                if metadata.is_file() {
                    reclaimed += metadata.len();
                    let _ = fs::remove_file(&part);
                }
            }
            let _ = fs::remove_file(&path);
            removed += 1;
        } else if let Some(id) = name.strip_suffix(".part") {
            if !is_transfer_id(id) {
                continue;
            }
            let meta = transfer_dir.join(format!("{id}.json"));
            if meta.exists() {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                continue;
            };
            let age = metadata
                .modified()
                .ok()
                .and_then(|modified| std::time::SystemTime::now().duration_since(modified).ok())
                .map(|duration| duration.as_millis() as u64)
                .unwrap_or(0);
            if age > TRANSFER_TTL_MS {
                reclaimed += metadata.len();
                let _ = fs::remove_file(&path);
                removed += 1;
            }
        } else if name.ends_with(".tmp") {
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                continue;
            };
            let age = metadata
                .modified()
                .ok()
                .and_then(|modified| std::time::SystemTime::now().duration_since(modified).ok())
                .map(|duration| duration.as_millis() as u64)
                .unwrap_or(0);
            if age > 5_000 {
                let _ = fs::remove_file(&path);
            }
        }
    }

    (removed, reclaimed)
}

fn usage(dir: &Path) -> Result<u64, String> {
    Ok(brain::storage_usage(dir)
        .map_err(|error| error.to_string())?
        .get("totalBytes")
        .and_then(|value| value.as_u64())
        .unwrap_or(0))
}

pub fn begin(
    root: &Path,
    session: &str,
    filename: &str,
    total_bytes: u64,
    sha256: &str,
) -> Result<Value, String> {
    if filename.contains('/')
        || filename.contains('\\')
        || !EXTENSIONS.contains(&extension_of(filename).as_str())
    {
        return Err("Unsupported artifact filename.".to_string());
    }
    if brain::validate_destination(&format!("artifacts/{filename}")).is_err() {
        return Err("Unsupported artifact filename.".to_string());
    }
    if !(1..=TOTAL_LIMIT).contains(&total_bytes)
        || sha256.len() != 64
        || !sha256.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err("Invalid transfer size or SHA256.".to_string());
    }

    let (dir, transfer_dir) = session_dirs(root, session)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    fs::create_dir_all(&transfer_dir).map_err(|error| error.to_string())?;
    prune_expired(&dir, &transfer_dir);

    let target = dir.join("artifacts").join(filename);
    brain::assert_safe(&dir, &target).map_err(|error| error.to_string())?;
    if target.exists() {
        return Err("Artifact already exists.".to_string());
    }

    let pending = pending_transfers(&transfer_dir);
    if pending.len() >= MAX_PENDING {
        return Err("Maximum 10 pending transfers per Brain session.".to_string());
    }

    let mut reserved = 0u64;
    for (_, data) in &pending {
        if data.filename.eq_ignore_ascii_case(filename) {
            return Err("Artifact filename is reserved by a pending transfer.".to_string());
        }
        reserved += data.total_bytes;
    }

    if usage(&dir)? + reserved + total_bytes > STORAGE_LIMIT {
        return Err("Brain session quota exceeded by pending transfers.".to_string());
    }

    let id = format!("btx_{}", random_hex(16));
    let (_, meta, part) = paths(root, session, &id)?;
    let now = brain::now_millis();
    let data = Transfer {
        version: 1,
        id: id.clone(),
        filename: filename.to_string(),
        total_bytes,
        received_bytes: 0,
        sha256: sha256.to_string(),
        created_at: now,
        updated_at: now,
    };

    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&part)
        .map_err(|error| error.to_string())?;

    if let Err(error) = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&meta)
        .and_then(|mut file| {
            use std::io::Write;
            file.write_all(serde_json::to_string(&data).unwrap_or_default().as_bytes())
        })
    {
        let _ = fs::remove_file(&part);
        return Err(error.to_string());
    }

    Ok(json!({
        "transferId": id,
        "offset": 0,
        "chunkLimit": CHUNK_LIMIT,
        "expiresInSeconds": TRANSFER_TTL_MS / 1000,
    }))
}

pub fn inspect(root: &Path, session: &str, transfer_id: &str) -> Result<Value, String> {
    let (dir, _) = session_dirs(root, session)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;
    let (_, _, _, data) = load(root, session, transfer_id)?;

    Ok(json!({
        "transferId": transfer_id,
        "filename": data.filename,
        "offset": data.received_bytes,
        "totalBytes": data.total_bytes,
        "sha256": data.sha256,
    }))
}

pub fn append(
    root: &Path,
    session: &str,
    transfer_id: &str,
    offset: u64,
    chunk: &[u8],
) -> Result<Value, String> {
    if chunk.is_empty() || chunk.len() > CHUNK_LIMIT {
        return Err("Invalid canonical transfer chunk (256 KiB maximum).".to_string());
    }

    let (dir, _) = session_dirs(root, session)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let (_, meta, part, mut data) = load(root, session, transfer_id)?;
    if offset != data.received_bytes {
        return Err("Transfer offset mismatch; inspect before retrying.".to_string());
    }
    if offset + chunk.len() as u64 > data.total_bytes {
        return Err("Chunk exceeds expected transfer size.".to_string());
    }

    {
        use std::io::{Seek, SeekFrom, Write};
        let mut file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&part)
            .map_err(|error| error.to_string())?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        if metadata.len() != offset {
            return Err("Transfer mutated during append.".to_string());
        }
        file.seek(SeekFrom::Start(offset))
            .map_err(|error| error.to_string())?;
        file.write_all(chunk).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
    }

    data.received_bytes += chunk.len() as u64;
    data.updated_at = brain::now_millis();
    write_meta(&meta, &data)?;

    Ok(json!({
        "transferId": transfer_id,
        "offset": data.received_bytes,
        "complete": data.received_bytes == data.total_bytes,
    }))
}

pub fn finish(root: &Path, session: &str, transfer_id: &str) -> Result<Value, String> {
    let (dir, _) = session_dirs(root, session)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let (_, meta, part, data) = load(root, session, transfer_id)?;
    if data.received_bytes != data.total_bytes {
        return Err("Transfer incomplete.".to_string());
    }

    let bytes = fs::read(&part).map_err(|_| "Transfer changed before finalization.".to_string())?;
    if bytes.len() as u64 != data.total_bytes {
        return Err("Transfer changed before finalization.".to_string());
    }

    let digest = brain::sha256_hex(&bytes);
    if digest != data.sha256 {
        return Err("Artifact SHA256 mismatch; transfer not promoted.".to_string());
    }

    let reserved: u64 = pending_transfers(&dir.join(".transfers"))
        .into_iter()
        .filter(|(path, _)| {
            path.file_name()
                .map(|name| name.to_string_lossy() != format!("{transfer_id}.json"))
                .unwrap_or(true)
        })
        .map(|(_, entry)| entry.total_bytes)
        .sum();

    if usage(&dir)? + reserved + data.total_bytes > STORAGE_LIMIT {
        return Err("Brain quota exceeded before finalization.".to_string());
    }

    let target = dir.join("artifacts").join(&data.filename);
    brain::assert_safe(&dir, &target).map_err(|error| error.to_string())?;

    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map_err(|error| format!("Artifact could not be promoted: {error}"))?;

    use std::io::Write;
    if let Err(error) = file.write_all(&bytes).and_then(|_| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&target);
        return Err(error.to_string());
    }
    drop(file);

    let _ = fs::remove_file(&meta);
    let _ = fs::remove_file(&part);

    Ok(json!({
        "success": true,
        "sessionId": session,
        "filePath": format!("artifacts/{}", data.filename),
        "bytes": data.total_bytes,
        "sha256": digest,
    }))
}

pub fn abort(root: &Path, session: &str, transfer_id: &str) -> Result<Value, String> {
    let (dir, _) = session_dirs(root, session)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;

    let (_, meta, part, _) = load(root, session, transfer_id)?;
    let _ = fs::remove_file(&meta);
    let _ = fs::remove_file(&part);

    Ok(json!({ "aborted": true, "transferId": transfer_id }))
}

pub fn prune(root: &Path, session: &str) -> Result<Value, String> {
    let (dir, transfer_dir) = session_dirs(root, session)?;
    let _lock = BrainSessionLock::acquire(&dir).map_err(|error| error.to_string())?;
    let (removed, reclaimed) = prune_expired(&dir, &transfer_dir);
    Ok(json!({ "removed": removed, "reclaimedBytes": reclaimed }))
}

fn extension_of(filename: &str) -> String {
    Path::new(filename)
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy().to_lowercase()))
        .unwrap_or_default()
}

fn random_hex(bytes: usize) -> String {
    use ring::rand::{SecureRandom, SystemRandom};
    let mut buffer = vec![0u8; bytes];
    let _ = SystemRandom::new().fill(&mut buffer);
    buffer.iter().map(|byte| format!("{byte:02x}")).collect()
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
            "tline-btx-{}-{}-{}",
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
    fn runs_a_resumable_transfer() {
        let root = temp_root("lifecycle");
        let session = seed(&root);
        let payload = b"brain artifact bytes";
        let digest = brain::sha256_hex(payload);

        let begun = begin(&root, &session, "report.txt", payload.len() as u64, &digest).unwrap();
        let id = begun["transferId"].as_str().unwrap().to_string();

        let first = append(&root, &session, &id, 0, &payload[..5]).unwrap();
        assert_eq!(first["offset"], 5);
        assert!(append(&root, &session, &id, 0, &payload[5..]).is_err());

        let second = append(&root, &session, &id, 5, &payload[5..]).unwrap();
        assert_eq!(second["complete"], true);

        let inspected = inspect(&root, &session, &id).unwrap();
        assert_eq!(inspected["offset"], payload.len() as u64);

        let finished = finish(&root, &session, &id).unwrap();
        assert_eq!(finished["filePath"], "artifacts/report.txt");
        assert_eq!(finished["sha256"], digest);

        let dir = brain::owned_dir(&root).join(&session);
        assert_eq!(fs::read(dir.join("artifacts/report.txt")).unwrap(), payload);
    }

    #[test]
    fn rejects_checksum_mismatch_and_bad_filenames() {
        let root = temp_root("reject");
        let session = seed(&root);
        let payload = b"payload";
        let wrong = "0".repeat(64);

        assert!(begin(&root, &session, "shell.exe", 7, &wrong).is_err());
        assert!(begin(&root, &session, "../escape.txt", 7, &wrong).is_err());

        let begun = begin(&root, &session, "good.txt", payload.len() as u64, &wrong).unwrap();
        let id = begun["transferId"].as_str().unwrap().to_string();
        append(&root, &session, &id, 0, payload).unwrap();
        assert!(finish(&root, &session, &id).is_err());

        let aborted = abort(&root, &session, &id).unwrap();
        assert_eq!(aborted["aborted"], true);
    }

    #[test]
    fn enforces_single_pending_filename() {
        let root = temp_root("reserved");
        let session = seed(&root);
        let digest = "a".repeat(64);

        begin(&root, &session, "same.txt", 4, &digest).unwrap();
        assert!(begin(&root, &session, "same.txt", 4, &digest).is_err());
        assert!(begin(&root, &session, "other.txt", 4, &digest).is_ok());
    }
}
