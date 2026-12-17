//! Brain project listing and persisted CLI Bridge job listing.

use std::fs;
use std::path::Path;
use std::sync::Arc;

use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::workspaces;
use crate::AppState;

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn projects(State(app): State<Arc<AppState>>) -> Response {
    let root = brain::config_root();
    let registry = root.join("projects.json");

    if brain::assert_safe(&root, &registry).is_err() {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Could not list permitted local projects.");
    }
    if !registry.exists() {
        return Json(json!({ "projects": [] })).into_response();
    }

    let Ok(raw) = fs::read_to_string(&registry) else {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Could not list permitted local projects.");
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Could not list permitted local projects.");
    };
    if parsed.get("schemaVersion").and_then(|value| value.as_u64()) != Some(1) {
        return error(StatusCode::SERVICE_UNAVAILABLE, "Could not list permitted local projects.");
    }

    let mut permitted = Vec::new();
    for project in parsed
        .get("projects")
        .and_then(|value| value.as_array())
        .cloned()
        .unwrap_or_default()
    {
        if permitted.len() >= 100 {
            break;
        }
        let enabled = project.get("enabled").and_then(|value| value.as_bool()) == Some(true);
        let is_local = project.get("type").and_then(|value| value.as_str()) == Some("local");
        let id = project.get("id").and_then(|value| value.as_str());
        let project_root = project.get("root").and_then(|value| value.as_str());
        let (Some(id), Some(project_root)) = (id, project_root) else {
            continue;
        };
        if !enabled || !is_local {
            continue;
        }
        if !workspaces::is_registered_workspace(&app, Path::new(project_root)) {
            continue;
        }

        let raw_name = project.get("name").and_then(|value| value.as_str());
        permitted.push(json!({
            "id": id,
            "name": raw_name.unwrap_or(id),
        }));
    }

    Json(json!({ "projects": permitted })).into_response()
}

fn is_snapshot_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    bytes.len() == 13 + 1 + 10 + 1 + 16 + 5
        && name.ends_with(".json")
        && bytes[..13].iter().all(|b| b.is_ascii_digit())
        && bytes[13] == b'-'
        && bytes[14..24].iter().all(|b| b.is_ascii_digit())
        && bytes[24] == b'-'
        && bytes[25..41].iter().all(|b| b.is_ascii_hexdigit())
}

fn is_job_shard(name: &str) -> bool {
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

pub async fn jobs(AxumPath(session_id): AxumPath<String>) -> Response {
    let root = brain::config_root();
    let Ok((dir, _)) = brain::read_session(&root, &session_id) else {
        return error(StatusCode::NOT_FOUND, "Brain delegation metadata unavailable.");
    };

    let scratch = dir.join("scratch");
    if brain::assert_safe(&dir, &scratch).is_err() {
        return error(StatusCode::NOT_FOUND, "Brain delegation metadata unavailable.");
    }
    let Ok(expected) = fs::canonicalize(&scratch) else {
        return error(StatusCode::NOT_FOUND, "Brain delegation metadata unavailable.");
    };

    let canonical = |path: &Path| -> String {
        let value = path.to_string_lossy().to_string();
        if cfg!(windows) {
            value.to_ascii_lowercase()
        } else {
            value
        }
    };
    let expected = canonical(&expected);
    let prefix = format!("{expected}{}", std::path::MAIN_SEPARATOR);

    let shard_root = root.join("cli-bridge").join("delegations").join("jobs.d");
    if brain::assert_safe(&root, &shard_root).is_err() {
        return error(StatusCode::NOT_FOUND, "Brain delegation metadata unavailable.");
    }

    let mut jobs: Vec<Value> = Vec::new();
    if shard_root.exists() {
        let Ok(entries) = fs::read_dir(&shard_root) else {
            return error(StatusCode::NOT_FOUND, "Brain delegation metadata unavailable.");
        };

        for entry in entries.flatten().take(200) {
            let name = entry.file_name().to_string_lossy().to_string();
            if !entry.path().is_dir() || !is_job_shard(&name) {
                continue;
            }

            let shard = shard_root.join(&name);
            if brain::assert_safe(&shard_root, &shard).is_err() {
                continue;
            }
            let Ok(snapshots) = fs::read_dir(&shard) else {
                continue;
            };

            let mut names: Vec<String> = snapshots
                .flatten()
                .filter_map(|snapshot| {
                    let snapshot_name = snapshot.file_name().to_string_lossy().to_string();
                    is_snapshot_name(&snapshot_name).then_some(snapshot_name)
                })
                .collect();
            names.sort();
            names.reverse();

            for snapshot in names.into_iter().take(8) {
                let file = shard.join(&snapshot);
                if brain::assert_safe(&shard, &file).is_err() {
                    continue;
                }
                let Ok(metadata) = fs::symlink_metadata(&file) else {
                    continue;
                };
                if !metadata.is_file() || metadata.len() > 65_536 {
                    continue;
                }
                let Ok(raw) = fs::read_to_string(&file) else {
                    continue;
                };
                let Ok(job) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                if job.get("jobId").and_then(|value| value.as_str()) != Some(name.as_str()) {
                    continue;
                }
                let Some(cwd) = job.get("cwd").and_then(|value| value.as_str()) else {
                    continue;
                };
                let Some(status) = job.get("status").and_then(|value| value.as_str()) else {
                    continue;
                };

                let Ok(cwd_canonical) = fs::canonicalize(cwd) else {
                    continue;
                };
                let cwd_value = canonical(&cwd_canonical);
                if cwd_value != expected && !cwd_value.starts_with(&prefix) {
                    continue;
                }

                let cli = job
                    .get("cliAlias")
                    .and_then(|value| value.as_str())
                    .map(|value| value.chars().take(30).collect::<String>())
                    .unwrap_or_else(|| "unknown".to_string());
                let completion = job
                    .get("completionState")
                    .and_then(|value| value.as_str())
                    .map(|value| value.chars().take(50).collect::<String>())
                    .unwrap_or_else(|| "unverified".to_string());

                jobs.push(json!({
                    "jobId": name,
                    "cli": cli,
                    "status": status.chars().take(40).collect::<String>(),
                    "completionState": completion,
                    "startedAt": job.get("startedAt").and_then(|value| value.as_u64()).unwrap_or(0),
                    "updatedAt": job.get("updatedAt").and_then(|value| value.as_u64()).unwrap_or(0),
                }));
                break;
            }
        }
    }

    jobs.sort_by_key(|entry| std::cmp::Reverse(entry["updatedAt"].as_u64().unwrap_or(0)));
    jobs.truncate(50);

    Json(json!({
        "sessionId": session_id,
        "jobs": jobs,
        "source": "persisted-bridge-snapshots",
        "readOnly": true,
    }))
    .into_response()
}
