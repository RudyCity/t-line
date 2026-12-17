//! Local CLI Brain explorer (read-only).
//!
//! Mirrors the read surface of `backend/src/brainExplorerRoutes.ts` and
//! `brainStorageManager.ts`: owner-scoped paths, symlink refusal, manifest
//! validation, bounded scans and text-only previews. Nothing here mutates a
//! Brain; mutations live in a later slice.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub const SESSION_MAX_LIST: usize = 100;
pub const MAX_FILES: usize = 250;
pub const MAX_PREVIEW: u64 = 128 * 1024;
pub const MAX_DOWNLOAD: u64 = 20 * 1024 * 1024;
const MAX_SCAN_ENTRIES: usize = 5000;

const TEXT_EXTENSIONS: [&str; 18] = [
    ".txt", ".md", ".json", ".jsonl", ".csv", ".log", ".ts", ".tsx", ".js", ".jsx", ".py", ".css",
    ".html", ".yaml", ".yml", ".xml", ".sh", ".rn",
];

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum BrainError {
    #[error("Invalid Brain session ID.")]
    InvalidSession,
    #[error("Invalid Brain manifest.")]
    InvalidManifest,
    #[error("Brain path outside owner scope.")]
    OutsideScope,
    #[error("Brain symlink not allowed.")]
    Symlink,
    #[error("Unsafe Brain file path.")]
    UnsafePath,
    #[error("Invalid destination path.")]
    UnsafeDestination,
    #[error("Brain session is unavailable.")]
    Unavailable,
    #[error("Preview supports text files up to 128 KiB.")]
    PreviewUnsupported,
    #[error("Binary preview not supported.")]
    PreviewBinary,
    #[error("Unsupported artifact download (20 MiB maximum).")]
    TooLarge,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SessionManifest {
    pub session_id: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AreaScan {
    pub area: String,
    pub files: usize,
    pub bytes: u64,
    pub last_modified_at: Option<String>,
    /// Content fingerprint used by cleanup previews; never serialized.
    #[serde(skip)]
    pub fingerprint: String,
}

pub fn config_root() -> PathBuf {
    std::env::var("SUPERAGENT_CONFIG_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| crate::auth::home_dir().join(".superagent-r"))
}

/// ISO timestamp for "now minus `days`", used for retention cutoffs.
pub fn iso_days_ago(days: i64) -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs() as i64)
        .unwrap_or(0);
    let cutoff = now - days * 86_400;
    system_time_iso(std::time::UNIX_EPOCH + std::time::Duration::from_secs(cutoff.max(0) as u64))
}

pub fn now_iso() -> String {
    system_time_iso(std::time::SystemTime::now())
}

pub fn iso_from_millis(millis: u64) -> String {
    system_time_iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(millis))
}

pub fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or(0)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(&Sha256::digest(bytes))
}

/// `sha256("local-cli")[0..24]` - the desktop CLI owner identity.
pub fn owner_hash() -> String {
    let digest = Sha256::digest(b"local-cli");
    hex(&digest)[..24].to_string()
}

pub fn owned_dir(root: &Path) -> PathBuf {
    root.join("brain").join(owner_hash())
}

fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub fn is_valid_session_id(id: &str) -> bool {
    let mut chars = id.chars();
    let Some(first) = chars.next() else {
        return false;
    };

    first.is_ascii_alphanumeric()
        && id.len() <= 96
        && chars.all(|value| value.is_ascii_alphanumeric() || value == '_' || value == '-')
}

/// Refuse anything outside `start` and anything reached through a symlink.
pub fn assert_safe(start: &Path, target: &Path) -> Result<(), BrainError> {
    let relative = relative_from(start, target)?;

    if is_symlink(start) {
        return Err(BrainError::Symlink);
    }

    let mut current = start.to_path_buf();
    for segment in relative.split('/').filter(|value| !value.is_empty()) {
        current.push(segment);
        if current.exists() && is_symlink(&current) {
            return Err(BrainError::Symlink);
        }
    }

    Ok(())
}

/// Path of `target` relative to `start`, rejecting escapes.
fn relative_from(start: &Path, target: &Path) -> Result<String, BrainError> {
    let start_parts = components_of(start);
    let target_parts = components_of(target);

    if target_parts.len() < start_parts.len() {
        return Err(BrainError::OutsideScope);
    }

    let comparable = |value: &str| {
        if cfg!(windows) {
            value.to_ascii_lowercase()
        } else {
            value.to_string()
        }
    };

    for (left, right) in start_parts.iter().zip(target_parts.iter()) {
        if comparable(left) != comparable(right) {
            return Err(BrainError::OutsideScope);
        }
    }

    let remainder = &target_parts[start_parts.len()..];
    if remainder.iter().any(|part| part == "..") {
        return Err(BrainError::OutsideScope);
    }

    Ok(remainder.join("/"))
}

fn components_of(path: &Path) -> Vec<String> {
    let mut parts: Vec<String> = Vec::new();
    for component in path.components() {
        match component {
            Component::ParentDir => {
                if parts.last().map(|value| value != "..").unwrap_or(false) {
                    parts.pop();
                } else {
                    parts.push("..".to_string());
                }
            }
            Component::CurDir => {}
            Component::RootDir => parts.push(String::new()),
            Component::Prefix(prefix) => parts.push(prefix.as_os_str().to_string_lossy().to_string()),
            Component::Normal(value) => parts.push(value.to_string_lossy().to_string()),
        }
    }
    parts
}

fn is_symlink(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|meta| meta.file_type().is_symlink())
        .unwrap_or(false)
}

/// Validate a Brain-relative artifact path (`artifacts/...`, `evidence/...`).
pub fn validate_destination(value: &str) -> Result<PathBuf, BrainError> {
    if value.is_empty()
        || value.len() > 240
        || value.contains('\\')
        || value.chars().any(|character| (character as u32) < 0x20 || character == '\u{7f}')
        || Path::new(value).is_absolute()
        || is_drive_prefixed(value)
    {
        return Err(BrainError::UnsafeDestination);
    }

    let parts: Vec<&str> = value.split('/').collect();
    if parts.is_empty() || parts.len() > 8 || parts.iter().any(|part| !destination_part_is_safe(part)) {
        return Err(BrainError::UnsafeDestination);
    }

    Ok(parts.iter().collect())
}

fn destination_part_is_safe(part: &str) -> bool {
    if part.is_empty()
        || part == "."
        || part == ".."
        || part.starts_with('.')
        || part.ends_with('.')
        || part.chars().any(|character| matches!(character, ':' | '<' | '>' | '|' | '?' | '*' | '"' | '\\'))
    {
        return false;
    }

    !is_reserved_device_name(part)
}

fn is_reserved_device_name(part: &str) -> bool {
    let lowered = part.split('.').next().unwrap_or(part).to_ascii_lowercase();
    matches!(lowered.as_str(), "con" | "prn" | "aux" | "nul" | "com1" | "com2" | "com3" | "com4"
        | "com5" | "com6" | "com7" | "com8" | "com9" | "lpt1" | "lpt2" | "lpt3" | "lpt4"
        | "lpt5" | "lpt6" | "lpt7" | "lpt8" | "lpt9")
}

fn is_drive_prefixed(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':'
}

/// Validate a preview path: `area/...` with 2..=8 safe segments.
pub fn relative_file(value: &str) -> Result<String, BrainError> {
    if value.is_empty()
        || value.len() > 240
        || value.contains('\\')
        || value.contains('\0')
        || Path::new(value).is_absolute()
        || is_drive_prefixed(value)
    {
        return Err(BrainError::UnsafePath);
    }

    let parts: Vec<&str> = value.split('/').collect();
    if parts.len() < 2 || parts.len() > 8 {
        return Err(BrainError::UnsafePath);
    }
    if !matches!(parts[0], "scratch" | "artifacts" | "evidence") {
        return Err(BrainError::UnsafePath);
    }
    if parts.iter().any(|part| {
        part.is_empty()
            || *part == ".."
            || *part == "."
            || part.starts_with('.')
            || part.ends_with('.')
            || part.chars().any(|c| matches!(c, ':' | '<' | '>' | '|' | '?' | '*' | '"' | '\\'))
    }) {
        return Err(BrainError::UnsafePath);
    }

    Ok(parts.join("/"))
}

/// Resolve and validate a session directory and its manifest.
pub fn read_session(root: &Path, session_id: &str) -> Result<(PathBuf, SessionManifest), BrainError> {
    if !is_valid_session_id(session_id) {
        return Err(BrainError::InvalidSession);
    }

    let brain_root = root.join("brain");
    let dir = owned_dir(root).join(session_id);
    assert_safe(&brain_root, &dir)?;

    let manifest_path = dir.join("manifest.json");
    assert_safe(&dir, &manifest_path)?;

    let raw = fs::read_to_string(&manifest_path).map_err(|_| BrainError::Unavailable)?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|_| BrainError::InvalidManifest)?;

    let manifest = SessionManifest {
        session_id: session_id.to_string(),
        created_at: parsed
            .get("createdAt")
            .and_then(|value| value.as_str())
            .ok_or(BrainError::InvalidManifest)?
            .to_string(),
        updated_at: parsed
            .get("updatedAt")
            .and_then(|value| value.as_str())
            .ok_or(BrainError::InvalidManifest)?
            .to_string(),
    };

    let schema_ok = parsed.get("schemaVersion").and_then(|value| value.as_u64()) == Some(1);
    let owner_ok = parsed.get("ownerHash").and_then(|value| value.as_str()) == Some(owner_hash().as_str());
    let session_ok = parsed.get("sessionId").and_then(|value| value.as_str()) == Some(session_id);

    if !schema_ok || !owner_ok || !session_ok {
        return Err(BrainError::InvalidManifest);
    }

    Ok((dir, manifest))
}

pub fn list_sessions(root: &Path) -> Vec<SessionManifest> {
    let directory = owned_dir(root);
    if assert_safe(&root.join("brain"), &directory).is_err() || !directory.exists() {
        return Vec::new();
    }

    let mut sessions: Vec<SessionManifest> = fs::read_dir(&directory)
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.path().is_dir())
                .filter_map(|entry| {
                    let name = entry.file_name().to_string_lossy().to_string();
                    read_session(root, &name).ok().map(|(_, manifest)| manifest)
                })
                .take(200)
                .collect()
        })
        .unwrap_or_default();

    sessions.sort_by(|left, right| right.updated_at.cmp(&left.updated_at));
    sessions.truncate(SESSION_MAX_LIST);
    sessions
}

/// Walk `scratch`, `artifacts` and `evidence`, refusing symlinks.
pub fn list_files(dir: &Path) -> (Vec<Value>, bool) {
    let mut files: Vec<Value> = Vec::new();

    for area in ["scratch", "artifacts", "evidence"] {
        walk_area(dir, &dir.join(area), 0, &mut files);
        if files.len() >= MAX_FILES {
            break;
        }
    }

    let truncated = files.len() >= MAX_FILES;
    files.truncate(MAX_FILES);
    (files, truncated)
}

fn walk_area(root: &Path, folder: &Path, depth: usize, files: &mut Vec<Value>) {
    if depth > 8 || files.len() >= MAX_FILES {
        return;
    }
    if assert_safe(root, folder).is_err() || !folder.exists() {
        return;
    }

    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };

    for entry in entries.flatten() {
        if files.len() >= MAX_FILES {
            return;
        }
        let path = entry.path();
        if is_symlink(&path) {
            continue;
        }
        if path.is_dir() {
            walk_area(root, &path, depth + 1, files);
        } else if path.is_file() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') {
                continue;
            }
            let Ok(metadata) = fs::metadata(&path) else {
                continue;
            };
            let relative = path
                .strip_prefix(root)
                .map(|value| value.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            files.push(json!({ "path": relative, "bytes": metadata.len() }));
        }
    }
}

pub fn scan_area(dir: &Path, area: &str) -> Result<AreaScan, BrainError> {
    let directory = dir.join(area);
    assert_safe(dir, &directory)?;

    let mut bytes = 0u64;
    let mut count = 0usize;
    let mut latest: Option<std::time::SystemTime> = None;
    let mut hasher = Sha256::new();

    walk_scan(dir, &directory, 0, &mut bytes, &mut count, &mut latest, &mut hasher)?;

    Ok(AreaScan {
        area: area.to_string(),
        files: count,
        bytes,
        last_modified_at: latest.map(system_time_iso),
        fingerprint: hex(&hasher.finalize()),
    })
}

fn walk_scan(
    root: &Path,
    folder: &Path,
    depth: usize,
    bytes: &mut u64,
    count: &mut usize,
    latest: &mut Option<std::time::SystemTime>,
    hasher: &mut Sha256,
) -> Result<(), BrainError> {
    if depth > 10 || *count > MAX_SCAN_ENTRIES {
        return Err(BrainError::Unavailable);
    }
    assert_safe(root, folder)?;
    if !folder.exists() {
        return Ok(());
    }

    let mut entries: Vec<_> = fs::read_dir(folder)
        .map_err(|_| BrainError::Unavailable)?
        .flatten()
        .collect();
    entries.sort_by_key(|entry| entry.file_name());

    for entry in entries {
        let path = entry.path();
        if is_symlink(&path) {
            return Err(BrainError::Symlink);
        }
        assert_safe(root, &path)?;

        if path.is_dir() {
            walk_scan(root, &path, depth + 1, bytes, count, latest, hasher)?;
        } else if path.is_file() {
            let metadata = fs::metadata(&path).map_err(|_| BrainError::Unavailable)?;
            *count += 1;
            *bytes += metadata.len();
            if let Ok(modified) = metadata.modified() {
                if latest.map(|current| modified > current).unwrap_or(true) {
                    *latest = Some(modified);
                }
                let stamp = modified
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|value| value.as_nanos())
                    .unwrap_or(0);
                hasher.update(
                    format!("{}:{}:{stamp}\n", path.to_string_lossy(), metadata.len()).as_bytes(),
                );
            } else {
                hasher.update(format!("{}:{}\n", path.to_string_lossy(), metadata.len()).as_bytes());
            }
        } else {
            return Err(BrainError::Unavailable);
        }
    }

    Ok(())
}

fn system_time_iso(time: std::time::SystemTime) -> String {
    let seconds = time
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0);

    let days = (seconds / 86_400) as i64;
    let seconds_of_day = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);

    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.000Z",
        seconds_of_day / 3600,
        (seconds_of_day % 3600) / 60,
        seconds_of_day % 60
    )
}

/// Howard Hinnant's `civil_from_days` (days since 1970-01-01).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = (day_of_year - (153 * month_prime + 2) / 5 + 1) as u32;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    } as u32;
    let year = if month <= 2 { year + 1 } else { year };

    (year, month, day)
}

pub fn storage_usage(dir: &Path) -> Result<Value, BrainError> {
    let mut areas = Vec::new();
    let mut total = 0u64;

    for area in ["scratch", "artifacts", "evidence"] {
        let scan = scan_area(dir, area)?;
        total += scan.bytes;
        areas.push(serde_json::to_value(scan).unwrap_or_else(|_| json!({})));
    }

    Ok(json!({ "areas": areas, "totalBytes": total }))
}

pub fn read_file_preview(dir: &Path, relative: &str) -> Result<Value, BrainError> {
    let relative = relative_file(relative)?;
    let target = dir.join(&relative);
    assert_safe(dir, &target)?;

    let metadata = fs::metadata(&target).map_err(|_| BrainError::Unavailable)?;
    if !metadata.is_file() {
        return Err(BrainError::Unavailable);
    }
    if metadata.len() > MAX_PREVIEW {
        return Err(BrainError::PreviewUnsupported);
    }

    let extension = Path::new(&relative)
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    if !TEXT_EXTENSIONS.contains(&extension.as_str()) {
        return Err(BrainError::PreviewUnsupported);
    }

    let content = fs::read_to_string(&target).map_err(|_| BrainError::Unavailable)?;
    if content.contains('\0') {
        return Err(BrainError::PreviewBinary);
    }

    Ok(json!({
        "path": relative,
        "bytes": metadata.len(),
        "content": content,
        "readOnly": true,
    }))
}

pub fn download_artifact(dir: &Path, relative: &str) -> Result<(Vec<u8>, String), BrainError> {
    if !relative.starts_with("artifacts/") && !relative.starts_with("evidence/") {
        return Err(BrainError::UnsafePath);
    }

    let destination = validate_destination(relative)?;
    let target = dir.join(destination);
    assert_safe(dir, &target)?;

    let metadata = fs::metadata(&target).map_err(|_| BrainError::Unavailable)?;
    if !metadata.is_file() || metadata.len() > MAX_DOWNLOAD {
        return Err(BrainError::TooLarge);
    }

    let filename: String = Path::new(relative)
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "brain-artifact".to_string())
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '.' | '_' | '-') {
                character
            } else {
                '_'
            }
        })
        .take(120)
        .collect();

    let bytes = fs::read(&target).map_err(|_| BrainError::Unavailable)?;
    Ok((bytes, filename))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "tline-brain-{}-{}-{}",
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

    fn seed_session(root: &Path, id: &str) {
        let dir = owned_dir(root).join(id);
        fs::create_dir_all(dir.join("scratch")).unwrap();
        fs::create_dir_all(dir.join("artifacts")).unwrap();
        fs::create_dir_all(dir.join("evidence")).unwrap();
        fs::write(dir.join("scratch/note.md"), "hello brain").unwrap();
        fs::write(dir.join("artifacts/out.txt"), "artifact body").unwrap();
        fs::write(
            dir.join("manifest.json"),
            json!({
                "schemaVersion": 1,
                "sessionId": id,
                "ownerHash": owner_hash(),
                "createdAt": "2026-12-17T00:00:00.000Z",
                "updatedAt": "2026-12-17T01:00:00.000Z",
            })
            .to_string(),
        )
        .unwrap();
    }

    #[test]
    fn lists_only_valid_sessions() {
        let root = temp_root("sessions");
        seed_session(&root, "session-a");
        seed_session(&root, "session-b");
        fs::create_dir_all(owned_dir(&root).join("not a session")).unwrap();

        let sessions = list_sessions(&root);
        assert_eq!(sessions.len(), 2);
        assert!(sessions.iter().all(|session| session.session_id.starts_with("session-")));
    }

    #[test]
    fn rejects_unsafe_paths_and_destinations() {
        assert!(validate_destination("artifacts/ok.txt").is_ok());
        assert!(validate_destination("../escape.txt").is_err());
        assert!(validate_destination("artifacts/CON.txt").is_err());
        assert!(validate_destination("artifacts/.hidden").is_err());

        assert!(relative_file("scratch/note.md").is_ok());
        assert!(relative_file("scratch").is_err());
        assert!(relative_file("other/note.md").is_err());
        assert!(relative_file("scratch/../escape").is_err());
    }

    #[test]
    fn lists_files_storage_and_previews() {
        let root = temp_root("files");
        seed_session(&root, "session-a");
        let (dir, manifest) = read_session(&root, "session-a").unwrap();
        assert_eq!(manifest.session_id, "session-a");

        let (files, truncated) = list_files(&dir);
        assert!(!truncated);
        let paths: Vec<&str> = files.iter().filter_map(|f| f["path"].as_str()).collect();
        assert!(paths.contains(&"scratch/note.md"));
        assert!(paths.contains(&"artifacts/out.txt"));

        let usage = storage_usage(&dir).unwrap();
        assert!(usage["totalBytes"].as_u64().unwrap() > 0);

        let preview = read_file_preview(&dir, "scratch/note.md").unwrap();
        assert_eq!(preview["content"], "hello brain");

        let (bytes, filename) = download_artifact(&dir, "artifacts/out.txt").unwrap();
        assert_eq!(String::from_utf8(bytes).unwrap(), "artifact body");
        assert_eq!(filename, "out.txt");

        assert!(download_artifact(&dir, "scratch/note.md").is_err());
    }

    #[test]
    fn manifest_must_match_owner_and_session() {
        let root = temp_root("manifest");
        seed_session(&root, "session-a");
        let dir = owned_dir(&root).join("session-a");
        fs::write(
            dir.join("manifest.json"),
            json!({
                "schemaVersion": 1,
                "sessionId": "session-other",
                "ownerHash": owner_hash(),
                "createdAt": "x",
                "updatedAt": "y",
            })
            .to_string(),
        )
        .unwrap();

        assert_eq!(
            read_session(&root, "session-a").unwrap_err(),
            BrainError::InvalidManifest
        );
    }
}
