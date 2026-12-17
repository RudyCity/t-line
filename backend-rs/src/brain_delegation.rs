//! CLI Bridge delegation evidence helpers for Brain tasks.
//!
//! Extracted from `brain_tasks.rs` to keep both modules under the repository
//! file-length limit. Behaviour is unchanged.

use std::fs;
use std::path::Path;

use serde_json::Value;

use crate::brain;
use crate::brain_tasks::BrainTask;

const ACTIVE_STATUSES: [&str; 3] = ["starting", "running", "cancelling"];


/// Latest committed CLI Bridge snapshot for a delegated job.
fn latest_delegation_snapshot(root: &Path, job_id: &str) -> Option<Value> {
    let shard = root.join("cli-bridge").join("delegations").join("jobs.d").join(job_id);
    if brain::assert_safe(root, &shard).is_err() || !shard.exists() {
        return None;
    }

    let mut names: Vec<String> = fs::read_dir(&shard)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            is_snapshot_name(&name).then_some(name)
        })
        .collect();
    names.sort();
    names.reverse();

    for name in names.into_iter().take(8) {
        let file = shard.join(&name);
        let Ok(metadata) = fs::symlink_metadata(&file) else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > 65_536 {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&file) else {
            continue;
        };
        let Ok(value) = serde_json::from_str::<Value>(&raw) else {
            continue;
        };
        if value.get("jobId").and_then(|v| v.as_str()) == Some(job_id)
            && value.get("status").and_then(|v| v.as_str()).is_some()
            && value.get("cwd").and_then(|v| v.as_str()).is_some()
        {
            return Some(value);
        }
    }

    None
}

fn is_snapshot_name(name: &str) -> bool {
    // 13 digits, '-', 10 digits, '-', 16 hex, '.json'
    let bytes = name.as_bytes();
    if bytes.len() != 13 + 1 + 10 + 1 + 16 + 5 || !name.ends_with(".json") {
        return false;
    }
    bytes[..13].iter().all(|b| b.is_ascii_digit())
        && bytes[13] == b'-'
        && bytes[14..24].iter().all(|b| b.is_ascii_digit())
        && bytes[24] == b'-'
        && bytes[25..41].iter().all(|b| b.is_ascii_hexdigit())
}

pub(crate) fn active_delegation(root: &Path, dir: &Path) -> Result<bool, String> {
    let jobs_root = root.join("cli-bridge").join("delegations").join("jobs.d");
    brain::assert_safe(root, &jobs_root).map_err(|error| error.to_string())?;
    if !jobs_root.exists() {
        return Ok(false);
    }

    let scratch = dir.join("scratch");
    let scratch = fs::canonicalize(&scratch).map_err(|error| error.to_string())?;
    let normalize = |path: &Path| {
        let value = path.to_string_lossy().to_string();
        if cfg!(windows) {
            value.to_ascii_lowercase()
        } else {
            value
        }
    };
    let expected = normalize(&scratch);

    let entries: Vec<_> = fs::read_dir(&jobs_root)
        .map_err(|error| error.to_string())?
        .flatten()
        .take(5001)
        .collect();
    if entries.len() > 5000 {
        return Err("Delegation index requires maintenance.".to_string());
    }

    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if !is_job_shard_name(&name) {
            continue;
        }
        let Some(snapshot) = latest_delegation_snapshot(root, &name) else {
            continue;
        };
        let Some(cwd) = snapshot.get("cwd").and_then(|value| value.as_str()) else {
            continue;
        };
        let Ok(canonical) = fs::canonicalize(cwd) else {
            continue;
        };
        let normalized = normalize(&canonical);
        if !(normalized == expected || normalized.starts_with(&format!("{expected}\\"))
            || normalized.starts_with(&format!("{expected}/")))
        {
            continue;
        }
        if let Some(status) = snapshot.get("status").and_then(|value| value.as_str()) {
            if ACTIVE_STATUSES.contains(&status) {
                return Ok(true);
            }
        }
    }

    Ok(false)
}

pub(crate) fn is_job_shard_name(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("clj_") else {
        return false;
    };
    let mut parts = rest.split('_');
    let (Some(digits), Some(hex), None) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    !digits.is_empty()
        && digits.chars().all(|c| c.is_ascii_digit())
        && (8..=32).contains(&hex.len())
        && hex.chars().all(|c| c.is_ascii_hexdigit())
}

pub(crate) fn assert_recorded_delegations_terminal(
    root: &Path,
    dir: &Path,
    task: &BrainTask,
    next: &str,
) -> Result<(), String> {
    let refs = task.delegation_jobs.clone().unwrap_or_default();
    if refs.is_empty() {
        return Ok(());
    }

    for (index, reference) in refs.iter().enumerate() {
        let Some(snapshot) = latest_delegation_snapshot(root, &reference.job_id) else {
            return Err("Delegation terminal evidence missing; operator review required.".to_string());
        };

        let expected = dir
            .join("scratch")
            .join("agents")
            .join(&reference.agent_id)
            .join(&task.task_id);
        if !expected.exists() {
            return Err("Delegation snapshot cwd mismatch.".to_string());
        }

        let Some(cwd) = snapshot.get("cwd").and_then(|value| value.as_str()) else {
            return Err("Delegation snapshot cwd mismatch.".to_string());
        };
        let actual = fs::canonicalize(cwd).map_err(|_| "Delegation snapshot cwd mismatch.".to_string())?;
        let expected_canonical =
            fs::canonicalize(&expected).map_err(|_| "Delegation snapshot cwd mismatch.".to_string())?;
        let same = if cfg!(windows) {
            actual
                .to_string_lossy()
                .eq_ignore_ascii_case(&expected_canonical.to_string_lossy())
        } else {
            actual == expected_canonical
        };
        if !same {
            return Err("Delegation snapshot cwd mismatch.".to_string());
        }

        let status = snapshot.get("status").and_then(|value| value.as_str()).unwrap_or_default();
        if ACTIVE_STATUSES.contains(&status) {
            return Err("Delegation still active; task cannot finish.".to_string());
        }
        if matches!(status, "interrupted" | "verification_failed") {
            return Err("Delegation requires operator review.".to_string());
        }

        let is_last = index + 1 == refs.len();
        if next == "cancelled" && !matches!(status, "cancelled" | "timed_out" | "failed") {
            return Err("Delegation cancellation not verified.".to_string());
        }
        if next == "completed" && is_last {
            let completion = snapshot
                .get("completionState")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            if status != "succeeded" || completion != "artifacts_verified" {
                return Err(
                    "Task cannot complete without verified CLI artifact evidence.".to_string(),
                );
            }
        }
    }

    Ok(())
}
