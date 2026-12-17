//! Owner-scoped Brain artifact metadata index.
//!
//! Mirrors `brainIndex.ts`: one `artifact-index.json` per session (max 300
//! records, 256 KiB), explicit human summaries, sha256 verification before a
//! search hit or an RMemory candidate is produced.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::brain;

const MAX_INDEX_BYTES: u64 = 256 * 1024;
const MAX_RECORDS: usize = 300;
const MAX_ARTIFACT_BYTES: u64 = 20 * 1024 * 1024;
const MAX_SEARCH_HASH_BYTES: u64 = 40 * 1024 * 1024;
const MAX_SEARCH_RESULTS: usize = 50;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BrainRecord {
    pub path: String,
    pub summary: String,
    pub tags: Vec<String>,
    pub updated_at: String,
    pub sha256: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Index {
    #[serde(rename = "schemaVersion")]
    schema_version: u32,
    records: Vec<BrainRecord>,
}

fn index_path(dir: &Path) -> Result<PathBuf, String> {
    let index = dir.join("artifact-index.json");
    brain::assert_safe(dir, &index).map_err(|error| error.to_string())?;
    Ok(index)
}

fn read_index(dir: &Path) -> Result<Vec<BrainRecord>, String> {
    let index = index_path(dir)?;
    if !index.exists() {
        return Ok(Vec::new());
    }

    let metadata = fs::symlink_metadata(&index).map_err(|_| "Invalid Brain artifact index.".to_string())?;
    if metadata.len() > MAX_INDEX_BYTES {
        return Err("Artifact index exceeds safe read limit.".to_string());
    }

    let raw = fs::read_to_string(&index).map_err(|_| "Invalid Brain artifact index.".to_string())?;
    let parsed: Index = serde_json::from_str(&raw).map_err(|_| "Invalid Brain artifact index.".to_string())?;

    if parsed.schema_version != 1 || parsed.records.len() > MAX_RECORDS {
        return Err("Invalid Brain artifact index.".to_string());
    }

    Ok(parsed.records)
}

fn write_index(dir: &Path, records: &[BrainRecord]) -> Result<(), String> {
    let index = index_path(dir)?;
    let serialized = serde_json::to_string_pretty(&json!({
        "schemaVersion": 1,
        "records": records,
    }))
    .map_err(|error| error.to_string())?;

    let temp = index.with_extension("json.tmp");
    fs::write(&temp, serialized).map_err(|error| error.to_string())?;
    if let Err(error) = fs::rename(&temp, &index) {
        let _ = fs::remove_file(&temp);
        return Err(error.to_string());
    }
    Ok(())
}

fn valid_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= 40
        && tag
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-' || c == ' ')
}

pub fn annotate(
    root: &Path,
    session: &str,
    file_path: &str,
    summary: &str,
    tags: &[String],
) -> Result<Value, String> {
    let summary = summary.trim();
    if summary.is_empty() || summary.len() > 800 {
        return Err("Brain annotation requires a concise summary and valid tags.".to_string());
    }
    if tags.len() > 10 || !tags.iter().all(|tag| valid_tag(tag.trim())) {
        return Err("Brain annotation requires a concise summary and valid tags.".to_string());
    }
    if !file_path.starts_with("artifacts/") && !file_path.starts_with("evidence/") {
        return Err("Only artifacts and evidence can be indexed.".to_string());
    }

    let (dir, _) = brain::read_session(root, session).map_err(|error| error.to_string())?;
    let destination = brain::validate_destination(file_path).map_err(|error| error.to_string())?;
    let file = dir.join(destination);
    brain::assert_safe(&dir, &file).map_err(|error| error.to_string())?;

    let metadata = fs::symlink_metadata(&file).map_err(|_| "Unsupported Brain artifact.".to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_ARTIFACT_BYTES {
        return Err("Unsupported Brain artifact.".to_string());
    }

    let bytes = fs::read(&file).map_err(|_| "Unsupported Brain artifact.".to_string())?;
    let digest = brain::sha256_hex(&bytes);

    let mut records = read_index(&dir)?;
    records.retain(|record| record.path != file_path);

    let mut normalized_tags: Vec<String> = Vec::new();
    for tag in tags {
        let lowered = tag.trim().to_lowercase();
        if !normalized_tags.contains(&lowered) {
            normalized_tags.push(lowered);
        }
    }

    records.push(BrainRecord {
        path: file_path.to_string(),
        summary: summary.to_string(),
        tags: normalized_tags,
        updated_at: brain::now_iso(),
        sha256: digest,
        bytes: bytes.len() as u64,
    });

    if records.len() > MAX_RECORDS {
        return Err("Brain metadata index is full.".to_string());
    }

    write_index(&dir, &records)?;
    Ok(json!({ "sessionId": session, "record": records.last() }))
}

pub fn search(root: &Path, query: &str) -> Result<Vec<Value>, String> {
    if query.len() > 160 {
        return Err("Invalid search query.".to_string());
    }
    let term = query.trim().to_lowercase();
    if term.is_empty() {
        return Ok(Vec::new());
    }

    let mut found: Vec<Value> = Vec::new();
    let mut budget = MAX_SEARCH_HASH_BYTES;

    for session in brain::list_sessions(root) {
        let Ok((dir, _)) = brain::read_session(root, &session.session_id) else {
            continue;
        };
        let Ok(records) = read_index(&dir) else {
            continue;
        };

        for record in records {
            let matches = record.path.to_lowercase().contains(&term)
                || record.summary.to_lowercase().contains(&term)
                || record.tags.iter().any(|tag| tag.to_lowercase().contains(&term));
            if !matches {
                continue;
            }

            let Ok(destination) = brain::validate_destination(&record.path) else {
                continue;
            };
            let file = dir.join(destination);
            if brain::assert_safe(&dir, &file).is_err() || !file.exists() {
                continue;
            }
            let Ok(metadata) = fs::symlink_metadata(&file) else {
                continue;
            };
            if !metadata.is_file() || metadata.len() != record.bytes {
                continue;
            }
            if metadata.len() > budget {
                continue;
            }

            let Ok(bytes) = fs::read(&file) else {
                continue;
            };
            budget = budget.saturating_sub(bytes.len() as u64);
            if brain::sha256_hex(&bytes) != record.sha256 {
                continue;
            }

            found.push(json!({
                "path": record.path,
                "summary": record.summary,
                "tags": record.tags,
                "updatedAt": record.updated_at,
                "sha256": record.sha256,
                "bytes": record.bytes,
                "sessionId": session.session_id,
                "verified": true,
            }));

            if found.len() >= MAX_SEARCH_RESULTS {
                return Ok(found);
            }
        }
    }

    found.sort_by(|left, right| {
        right["updatedAt"]
            .as_str()
            .unwrap_or_default()
            .cmp(left["updatedAt"].as_str().unwrap_or_default())
    });
    Ok(found)
}

pub fn resume_context(root: &Path, session: &str) -> Result<Value, String> {
    let (dir, _) = brain::read_session(root, session).map_err(|error| error.to_string())?;
    let records = read_index(&dir)?;
    let (files, _) = brain::list_files(&dir);

    let filter = |prefix: &str| -> Vec<Value> {
        files
            .iter()
            .filter(|entry| {
                entry["path"]
                    .as_str()
                    .map(|path: &str| path.starts_with(prefix))
                    .unwrap_or(false)
            })
            .cloned()
            .collect()
    };

    let mut pending_scratch = filter("scratch/");
    pending_scratch.truncate(80);

    Ok(json!({
        "sessionId": session,
        "artifacts": filter("artifacts/"),
        "evidence": filter("evidence/"),
        "records": records,
        "pendingScratch": pending_scratch,
        "historyNote": "Chat history is stored in SuperAgent History SQLite; RMemory is a separate memory service.",
    }))
}

pub fn memory_candidate(root: &Path, session: &str, file_path: &str) -> Result<Value, String> {
    let (dir, _) = brain::read_session(root, session).map_err(|error| error.to_string())?;
    let records = read_index(&dir)?;

    let Some(record) = records.into_iter().find(|record| record.path == file_path) else {
        return Err("Annotate artifact before exporting an RMemory candidate.".to_string());
    };

    let destination = brain::validate_destination(&record.path).map_err(|error| error.to_string())?;
    let source = dir.join(destination);
    brain::assert_safe(&dir, &source).map_err(|error| error.to_string())?;

    let metadata = fs::symlink_metadata(&source).map_err(|_| "Brain artifact unavailable.".to_string())?;
    if !metadata.is_file() || metadata.len() != record.bytes {
        return Err("Brain artifact changed since annotation; re-annotate before RMemory promotion.".to_string());
    }

    let bytes = fs::read(&source).map_err(|_| "Brain artifact unavailable.".to_string())?;
    if brain::sha256_hex(&bytes) != record.sha256 {
        return Err("Brain artifact changed since annotation; re-annotate before RMemory promotion.".to_string());
    }
    if record.summary.len() > 800 {
        return Err("Invalid memory candidate.".to_string());
    }

    Ok(json!({
        "type": "task-summary",
        "scope": "project",
        "assertionKey": format!("brain:{}:{}", session, &record.sha256[..16]),
        "retentionClass": "task-summary",
        "content": format!(
            "Brain artifact {} (session {}): {}. Tags: {}.",
            record.path,
            session,
            record.summary,
            record.tags.join(", ")
        ),
        "source": "brain-artifact-metadata",
        "requiresExplicitRMemorySave": true,
    }))
}

pub fn is_importable_filename(filename: &str) -> bool {
    const EXTENSIONS: [&str; 14] = [
        ".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".zip", ".mp4", ".webm", ".wav", ".mp3",
        ".csv", ".json", ".txt",
    ];

    if filename.contains('/') || filename.contains('\\') {
        return false;
    }
    let extension = Path::new(filename)
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    EXTENSIONS.contains(&extension.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::brain::owner_hash;

    fn seed(root: &Path) -> String {
        let dir = brain::owned_dir(root).join("session-a");
        fs::create_dir_all(dir.join("scratch")).unwrap();
        fs::create_dir_all(dir.join("artifacts")).unwrap();
        fs::create_dir_all(dir.join("evidence")).unwrap();
        fs::write(dir.join("artifacts/out.txt"), "artifact body").unwrap();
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
            "tline-idx-{}-{}-{}",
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
    fn annotates_searches_and_resolves_a_memory_candidate() {
        let root = temp_root("search");
        let session = seed(&root);

        let record = annotate(
            &root,
            &session,
            "artifacts/out.txt",
            "Quarterly report",
            &["Finance".to_string(), "Q4".to_string()],
        )
        .unwrap();
        assert_eq!(record["record"]["tags"][0], "finance");

        let hits = search(&root, "quarterly").unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["verified"], true);

        let none = search(&root, "absent-term").unwrap();
        assert!(none.is_empty());

        let candidate = memory_candidate(&root, &session, "artifacts/out.txt").unwrap();
        assert_eq!(candidate["requiresExplicitRMemorySave"], true);
        assert!(candidate["content"].as_str().unwrap().contains("Quarterly report"));

        let resume = resume_context(&root, &session).unwrap();
        assert_eq!(resume["artifacts"].as_array().unwrap().len(), 1);
        assert_eq!(resume["records"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn tampered_artifact_is_not_a_search_hit() {
        let root = temp_root("tamper");
        let session = seed(&root);
        annotate(&root, &session, "artifacts/out.txt", "note", &[]).unwrap();

        let dir = brain::owned_dir(&root).join(&session);
        fs::write(dir.join("artifacts/out.txt"), "artifact BODY").unwrap();

        assert!(search(&root, "note").unwrap().is_empty());
        assert!(memory_candidate(&root, &session, "artifacts/out.txt").is_err());
    }

    #[test]
    fn rejects_invalid_annotations() {
        let root = temp_root("reject");
        let session = seed(&root);

        assert!(annotate(&root, &session, "scratch/x.txt", "s", &[]).is_err());
        assert!(annotate(&root, &session, "artifacts/out.txt", "", &[]).is_err());
        assert!(annotate(
            &root,
            &session,
            "artifacts/out.txt",
            "summary",
            &["bad/tag".to_string()]
        )
        .is_err());
    }

    #[test]
    fn validates_import_filenames() {
        assert!(is_importable_filename("report.pdf"));
        assert!(is_importable_filename("data.JSON"));
        assert!(!is_importable_filename("script.sh"));
        assert!(!is_importable_filename("../escape.txt"));
    }
}
