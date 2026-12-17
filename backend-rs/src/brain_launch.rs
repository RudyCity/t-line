//! Evidence-bound Brain launch recovery.
//!
//! Mirrors `brainLaunchRecovery.ts`: a reservation may only be reconciled with a
//! persisted CLI Bridge job bearing the exact idempotency key **and** the task
//! scratch cwd. Nothing here launches, kills or blindly unlocks a process.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::brain;
use crate::brain_tasks;
use crate::AppState;

#[derive(Debug, Clone)]
struct Reservation {
    agent_id: String,
    token: String,
    created_at: u64,
    idempotency_key: Option<String>,
}

#[derive(Debug, Clone)]
struct BridgeMatch {
    job_id: String,
    cli: String,
    status: String,
    completion_state: String,
    updated_at: u64,
}

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn session_paths(root: &Path, session: &str, task_id: &str) -> Result<(PathBuf, PathBuf), String> {
    if !brain_tasks::is_task_id(task_id) {
        return Err("Invalid Brain task ID.".to_string());
    }
    let (dir, _) = brain::read_session(root, session).map_err(|error| error.to_string())?;
    let file = dir.join(".tasks").join(format!("{task_id}.launch.json"));
    brain::assert_safe(&dir, &file).map_err(|error| error.to_string())?;
    Ok((dir, file))
}

fn read_reservation(file: &Path) -> Result<Option<Reservation>, String> {
    if !file.exists() {
        return Ok(None);
    }

    let metadata = fs::symlink_metadata(file).map_err(|_| "Unsafe Brain launch reservation".to_string())?;
    if !metadata.is_file() || metadata.len() > 2048 {
        return Err("Unsafe Brain launch reservation".to_string());
    }

    let raw = fs::read_to_string(file).map_err(|_| "Invalid Brain launch reservation".to_string())?;
    let value: Value =
        serde_json::from_str(&raw).map_err(|_| "Invalid Brain launch reservation".to_string())?;

    let agent_id = value.get("agentId").and_then(|v| v.as_str()).unwrap_or_default();
    let token = value.get("token").and_then(|v| v.as_str()).unwrap_or_default();
    let created_at = value.get("createdAt").and_then(|v| v.as_u64()).unwrap_or(0);
    let idempotency_key = value
        .get("idempotencyKey")
        .and_then(|v| v.as_str())
        .map(|v| v.to_string());

    let agent_ok = brain_tasks::is_agent_id(agent_id);
    let token_ok = token.len() == 32 && token.chars().all(|c| c.is_ascii_hexdigit());

    if !agent_ok || !token_ok || created_at == 0 {
        return Err("Invalid Brain launch reservation".to_string());
    }

    Ok(Some(Reservation {
        agent_id: agent_id.to_string(),
        token: token.to_string(),
        created_at,
        idempotency_key,
    }))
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

fn is_job_name(name: &str) -> bool {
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

fn canonical(path: &Path) -> String {
    let value = fs::canonicalize(path)
        .map(|real| real.to_string_lossy().to_string())
        .unwrap_or_else(|_| path.to_string_lossy().to_string());
    if cfg!(windows) {
        value.to_ascii_lowercase()
    } else {
        value
    }
}

fn matching_jobs(root: &Path, cwd: &Path, key: &str) -> Result<Vec<BridgeMatch>, String> {
    let folder = root.join("cli-bridge").join("delegations").join("jobs.d");
    if brain::assert_safe(root, &folder).is_err() {
        return Err("CLI Bridge job index unavailable".to_string());
    }
    if !folder.exists() {
        return Ok(Vec::new());
    }

    let entries: Vec<_> = fs::read_dir(&folder)
        .map_err(|_| "CLI Bridge job index unavailable".to_string())?
        .flatten()
        .collect();
    if entries.len() > 5000 {
        return Err("CLI Bridge job index too large; operator review required".to_string());
    }

    let expected = canonical(cwd);
    let mut matches = Vec::new();

    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        if !entry.path().is_dir() || !is_job_name(&name) {
            continue;
        }
        let shard = folder.join(&name);
        if brain::assert_safe(&folder, &shard).is_err() {
            continue;
        }

        let Ok(listing) = fs::read_dir(&shard) else {
            continue;
        };
        let mut names: Vec<String> = listing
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
            let Ok(data) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if data.get("jobId").and_then(|v| v.as_str()) != Some(name.as_str()) {
                continue;
            }
            let Some(job_cwd) = data.get("cwd").and_then(|v| v.as_str()) else {
                continue;
            };
            if data.get("status").and_then(|v| v.as_str()).is_none() {
                continue;
            }

            if data.get("idempotencyKey").and_then(|v| v.as_str()) != Some(key) {
                break;
            }
            if !Path::new(job_cwd).exists() {
                return Err("Bridge job cwd missing; operator review required".to_string());
            }
            if canonical(Path::new(job_cwd)) != expected {
                return Err("Bridge idempotency key belongs to another directory".to_string());
            }

            matches.push(BridgeMatch {
                job_id: name.clone(),
                cli: data
                    .get("cliAlias")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                status: data
                    .get("status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                completion_state: data
                    .get("completionState")
                    .and_then(|v| v.as_str())
                    .unwrap_or("unknown")
                    .to_string(),
                updated_at: data.get("updatedAt").and_then(|v| v.as_u64()).unwrap_or(0),
            });
            break;
        }
    }

    Ok(matches)
}

fn inspect(root: &Path, session: &str, task_id: &str) -> Result<Value, String> {
    let (dir, file) = session_paths(root, session, task_id)?;
    let task = brain_tasks::inspect(root, session, task_id)?;
    let Some(reservation) = read_reservation(&file)? else {
        return Ok(json!({
            "taskId": task_id,
            "state": "clear",
            "matches": [],
            "reviewRequired": false,
        }));
    };

    let cwd = dir
        .join("scratch")
        .join("agents")
        .join(&reservation.agent_id)
        .join(task_id);
    if !cwd.exists() {
        return Err("Task scratch unavailable; operator review required".to_string());
    }
    brain::assert_safe(&dir, &cwd).map_err(|error| error.to_string())?;

    if !task.agents.iter().any(|agent| agent == &reservation.agent_id) {
        return Err("Reservation agent not a task member".to_string());
    }

    let key = format!("brain:{task_id}:{}", reservation.token);
    if let Some(stored) = &reservation.idempotency_key {
        if stored != &key {
            return Err("Reservation idempotency key mismatch".to_string());
        }
    } else {
        return Ok(json!({
            "taskId": task_id,
            "agentId": reservation.agent_id,
            "state": "legacy-unknown",
            "reviewRequired": true,
            "matches": [],
            "createdAt": reservation.created_at,
        }));
    }

    let matches = matching_jobs(root, &cwd, &key)?;
    let recorded = task.delegation_jobs.clone().unwrap_or_default();
    let state = if matches.len() > 1 {
        "conflicting-jobs"
    } else if matches.is_empty() {
        "missing-evidence"
    } else if recorded.iter().any(|entry| entry.job_id == matches[0].job_id) {
        "already-recorded"
    } else {
        "verified-match"
    };

    Ok(json!({
        "taskId": task_id,
        "agentId": reservation.agent_id,
        "state": state,
        "reviewRequired": state != "already-recorded",
        "createdAt": reservation.created_at,
        "matches": matches.iter().map(|entry| json!({
            "jobId": entry.job_id,
            "cli": entry.cli,
            "status": entry.status,
            "completionState": entry.completion_state,
            "updatedAt": entry.updated_at,
        })).collect::<Vec<_>>(),
    }))
}

pub async fn inspect_route(
    State(_app): State<Arc<AppState>>,
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
) -> Response {
    let root = brain::config_root();
    match inspect(&root, &session_id, &task_id) {
        Ok(value) => no_store(Json(value).into_response()),
        Err(_) => error(
            StatusCode::CONFLICT,
            "Launch recovery requires operator review.",
        ),
    }
}

pub async fn recover_route(
    State(_app): State<Arc<AppState>>,
    AxumPath((session_id, task_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    if body.get("confirm").and_then(|value| value.as_bool()) != Some(true) {
        return error(
            StatusCode::CONFLICT,
            "Cannot reconcile launch without verified job evidence.",
        );
    }

    let job_id = body.get("jobId").and_then(|value| value.as_str()).unwrap_or_default();
    let root = brain::config_root();

    match recover(&root, &session_id, &task_id, job_id) {
        Ok(value) => no_store(Json(value).into_response()),
        Err(_) => error(
            StatusCode::CONFLICT,
            "Cannot reconcile launch without verified job evidence.",
        ),
    }
}

fn recover(root: &Path, session: &str, task_id: &str, job_id: &str) -> Result<Value, String> {
    if !is_job_name(job_id) {
        return Err("Explicit operator confirmation and job ID required".to_string());
    }

    let inspection = inspect(root, session, task_id)?;
    let state = inspection.get("state").and_then(|value| value.as_str()).unwrap_or_default();
    if state != "verified-match" && state != "already-recorded" {
        return Err(
            "No uniquely evidenced CLI Bridge job; reservation must remain for manual review".to_string(),
        );
    }

    let matches = inspection.get("matches").and_then(|value| value.as_array()).cloned().unwrap_or_default();
    if matches.len() != 1 || matches[0].get("jobId").and_then(|value| value.as_str()) != Some(job_id) {
        return Err("Bridge job ID does not match reservation evidence".to_string());
    }

    let (dir, file) = session_paths(root, session, task_id)?;
    let Some(reservation) = read_reservation(&file)? else {
        return Err("Launch reservation changed; inspect again".to_string());
    };
    let expected_key = format!("brain:{task_id}:{}", reservation.token);
    if reservation.idempotency_key.as_deref() != Some(expected_key.as_str()) {
        return Err("Launch reservation changed; inspect again".to_string());
    }

    let task = brain_tasks::inspect(root, session, task_id)?;
    let cli = matches[0].get("cli").and_then(|value| value.as_str()).unwrap_or_default().to_string();

    if task.assigned_to.as_deref() != Some(reservation.agent_id.as_str())
        || matches!(task.status.as_str(), "completed" | "cancelled")
    {
        return Err("Task ownership changed; cannot safely attach".to_string());
    }
    if !["agy", "claude", "codex"].contains(&cli.as_str()) {
        return Err("Unrecognized CLI for recovery".to_string());
    }

    if task.status == "blocked" {
        brain_tasks::update_status(root, session, task_id, &reservation.agent_id, "running")?;
    }
    if state == "verified-match" {
        brain_tasks::record_delegation(
            root,
            session,
            task_id,
            &reservation.agent_id,
            &cli,
            job_id,
        )?;
    }
    brain_tasks::finish_launch(
        root,
        session,
        task_id,
        &reservation.agent_id,
        &reservation.token,
        job_id,
    )?;

    let audit = dir.join(".tasks").join("launch-recovery-audit.jsonl");
    if brain::assert_safe(&dir, &audit).is_err() {
        return Err("Recovery audit path refused".to_string());
    }
    if audit.exists() && fs::metadata(&audit).map(|meta| meta.len() > 1024 * 1024).unwrap_or(false) {
        return Err("Recovery completed but audit requires maintenance".to_string());
    }

    use std::io::Write;
    let row = json!({
        "at": brain::now_iso(),
        "taskId": task_id,
        "jobId": job_id,
        "action": "evidence-attach",
        "result": "attached",
    })
    .to_string();
    if let Ok(mut handle) = fs::OpenOptions::new().create(true).append(true).open(&audit) {
        let _ = writeln!(handle, "{row}");
    }

    Ok(json!({
        "taskId": task_id,
        "jobId": job_id,
        "status": matches[0].get("status").and_then(|value| value.as_str()).unwrap_or_default(),
        "recovered": true,
        "retryDispatched": false,
    }))
}

fn no_store(mut response: Response) -> Response {
    response.headers_mut().insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    response
}
