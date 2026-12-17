//! Workspace checkpoints.
//!
//! Mirrors `backend/src/checkpointManager.ts`: snapshots are git stashes kept
//! alive by a custom ref (`refs/tline/checkpoints/<id>`), indexed in
//! `<git-common-dir>/tline-checkpoints.json`, and restoring first autosaves the
//! current dirty state.
//!
//! Local paths only; SSH repositories are rejected by the workspace layer.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::git;
use crate::workspaces::{error_response, target_repo};
use crate::AppState;

const META_FILE: &str = "tline-checkpoints.json";
const MAX_SNAPSHOT_FILE: u64 = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Checkpoint {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub timestamp: i64,
    pub commit_hash: String,
    pub parent_commit: String,
    pub branch: String,
    pub is_dirty: bool,
    pub worktree_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateResult {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub checkpoint: Option<Checkpoint>,
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub has_large_files: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub large_files_list: Option<Vec<String>>,
}

/// Resolve `<git-common-dir>/tline-checkpoints.json` for a repository.
async fn meta_path(repo: &Path) -> Result<PathBuf, String> {
    let common = git::run_git(&["rev-parse", "--git-common-dir"], repo).await?;
    let trimmed = common.trim().replace('\\', "/");
    let base = Path::new(&trimmed);

    if base.is_absolute() {
        Ok(base.join(META_FILE))
    } else {
        Ok(repo.join(trimmed).join(META_FILE))
    }
}

fn read_checkpoints(path: &Path) -> Vec<Checkpoint> {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Vec<Checkpoint>>(&raw).ok())
        .unwrap_or_default()
}

fn write_checkpoints(path: &Path, checkpoints: &[Checkpoint]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let serialized =
        serde_json::to_string_pretty(checkpoints).map_err(|error| error.to_string())?;
    std::fs::write(path, serialized).map_err(|error| error.to_string())
}

/// Drop entries whose commit no longer exists, rewriting the metadata file.
async fn list_valid(repo: &Path) -> Vec<Checkpoint> {
    let Ok(path) = meta_path(repo).await else {
        return Vec::new();
    };
    if !path.exists() {
        return Vec::new();
    }

    let checkpoints = read_checkpoints(&path);
    let mut refs: HashSet<String> = HashSet::new();
    if let Ok(output) = git::run_git(&["show-ref"], repo).await {
        for line in output.lines() {
            if let Some(hash) = line.split_whitespace().next() {
                refs.insert(hash.to_string());
            }
        }
    }

    let mut valid = Vec::with_capacity(checkpoints.len());
    for checkpoint in checkpoints {
        if refs.contains(&checkpoint.commit_hash)
            || git::run_git(&["cat-file", "-t", &checkpoint.commit_hash], repo)
                .await
                .is_ok()
        {
            valid.push(checkpoint);
        }
    }

    if valid.len()
        != std::fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<Checkpoint>>(&raw).ok())
            .map(|list| list.len())
            .unwrap_or(0)
    {
        let _ = write_checkpoints(&path, &valid);
    }

    valid
}

/// `HH:MM:SS` label for autosave checkpoints.
fn clock_label() -> String {
    let seconds = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or(0)
        % 86_400;

    format!(
        "{:02}:{:02}:{:02}",
        seconds / 3600,
        (seconds % 3600) / 60,
        seconds % 60
    )
}

async fn large_files(repo: &Path) -> Vec<String> {
    let Ok(status) = git::run_git(&["status", "--porcelain", "-u"], repo).await else {
        return Vec::new();
    };

    let mut found = Vec::new();
    for line in status.lines() {
        let trimmed = line.trim();
        if trimmed.len() < 4 {
            continue;
        }
        let code = &trimmed[..2];
        if code.starts_with('D') || code.ends_with('D') {
            continue;
        }

        let mut relative = trimmed[3..].trim();
        if let Some((_, destination)) = relative.split_once(" -> ") {
            relative = destination.trim();
        }
        let relative = git::unquote_git_path(relative);
        let full = repo.join(&relative);

        if let Ok(metadata) = std::fs::metadata(&full) {
            if metadata.is_file() && metadata.len() > MAX_SNAPSHOT_FILE {
                found.push(format!(
                    "{relative} ({:.1} MB)",
                    metadata.len() as f64 / (1024.0 * 1024.0)
                ));
            }
        }
    }

    found
}

pub async fn create_checkpoint(
    repo: &Path,
    name: &str,
    description: &str,
    force: bool,
) -> CreateResult {
    let result = create_inner(repo, name, description, force).await;
    result
}

async fn create_inner(repo: &Path, name: &str, description: &str, force: bool) -> CreateResult {
    let head = match git::run_git(&["rev-parse", "HEAD"], repo).await {
        Ok(value) => value,
        Err(error) => {
            return CreateResult {
                success: false,
                checkpoint: None,
                output: error,
                has_large_files: None,
                large_files_list: None,
            }
        }
    };

    let branch = git::run_git(&["rev-parse", "--abbrev-ref", "HEAD"], repo)
        .await
        .unwrap_or_else(|_| "detached".to_string());

    let is_dirty = !git::git_status(repo).await.is_empty();

    if is_dirty && !force {
        let oversized = large_files(repo).await;
        if !oversized.is_empty() {
            let mut output = String::from("Warning: Large files detected (over 10MB):\n");
            for file in &oversized {
                output.push_str(&format!("- {file}\n"));
            }
            output.push_str(
                "\nCreating a snapshot with these files might be slow. Do you want to proceed?",
            );

            return CreateResult {
                success: false,
                checkpoint: None,
                output,
                has_large_files: Some(true),
                large_files_list: Some(oversized),
            };
        }
    }

    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|value| value.as_millis() as i64)
        .unwrap_or(0);
    let checkpoint_id = format!("cp_{timestamp}");
    let mut commit_hash = head.clone();

    if is_dirty {
        let stash_message = format!("tline-checkpoint:{checkpoint_id}");
        if let Err(error) = git::run_git(
            &["stash", "push", "--include-untracked", "-m", &stash_message],
            repo,
        )
        .await
        {
            return CreateResult {
                success: false,
                checkpoint: None,
                output: error,
                has_large_files: None,
                large_files_list: None,
            };
        }

        commit_hash = match git::run_git(&["rev-parse", "stash@{0}"], repo).await {
            Ok(value) => value,
            Err(error) => {
                return CreateResult {
                    success: false,
                    checkpoint: None,
                    output: error,
                    has_large_files: None,
                    large_files_list: None,
                }
            }
        };

        let reference = format!("refs/tline/checkpoints/{checkpoint_id}");
        if let Err(error) = git::run_git(&["update-ref", &reference, &commit_hash], repo).await {
            tracing::warn!(reference, commit = %commit_hash, %error, "checkpoint ref creation failed");
            return CreateResult {
                success: false,
                checkpoint: None,
                output: format!("Failed to pin checkpoint commit: {error}"),
                has_large_files: None,
                large_files_list: None,
            };
        }
        let _ = git::run_git(&["stash", "drop", "stash@{0}"], repo).await;

        if git::run_git(&["stash", "apply", "--index", &commit_hash], repo)
            .await
            .is_err()
        {
            let _ = git::run_git(&["stash", "apply", &commit_hash], repo).await;
        }
    }

    let checkpoint = Checkpoint {
        id: checkpoint_id,
        name: name.to_string(),
        description: description.to_string(),
        timestamp,
        commit_hash,
        parent_commit: head,
        branch,
        is_dirty,
        worktree_path: repo.to_string_lossy().to_string(),
    };

    let Ok(path) = meta_path(repo).await else {
        return CreateResult {
            success: false,
            checkpoint: None,
            output: "Unable to resolve the checkpoint metadata path.".to_string(),
            has_large_files: None,
            large_files_list: None,
        };
    };

    let mut checkpoints = read_checkpoints(&path);
    checkpoints.push(checkpoint.clone());
    if let Err(error) = write_checkpoints(&path, &checkpoints) {
        return CreateResult {
            success: false,
            checkpoint: None,
            output: error,
            has_large_files: None,
            large_files_list: None,
        };
    }

    CreateResult {
        success: true,
        checkpoint: Some(checkpoint),
        output: "Checkpoint created successfully.".to_string(),
        has_large_files: None,
        large_files_list: None,
    }
}

pub async fn restore_checkpoint(repo: &Path, checkpoint_id: &str) -> (bool, String) {
    let Ok(path) = meta_path(repo).await else {
        return (false, "No checkpoints found.".to_string());
    };
    if !path.exists() {
        return (false, "No checkpoints found.".to_string());
    }

    let checkpoints = read_checkpoints(&path);
    let Some(checkpoint) = checkpoints.iter().find(|entry| entry.id == checkpoint_id) else {
        return (false, "Checkpoint not found.".to_string());
    };

    if !git::git_status(repo).await.is_empty() {
        let label = clock_label();
        let autosave = create_inner(
            repo,
            &format!("Autosave ({label})"),
            &format!(
                "Autosave created before restoring snapshot '{}'",
                checkpoint.name
            ),
            true,
        )
        .await;

        if !autosave.success {
            return (
                false,
                format!(
                    "Failed to create autosave checkpoint before restore: {}",
                    autosave.output
                ),
            );
        }

        let _ = git::run_git(&["reset", "--hard", "HEAD"], repo).await;
        let _ = git::run_git(&["clean", "-fd"], repo).await;
    }

    if git::run_git(&["checkout", &checkpoint.branch], repo)
        .await
        .is_err()
    {
        let _ = git::run_git(&["checkout", "--detach", &checkpoint.parent_commit], repo).await;
    }

    let mut applied = !checkpoint.is_dirty;
    if checkpoint.is_dirty {
        if let Err(index_error) =
            git::run_git(&["stash", "apply", "--index", &checkpoint.commit_hash], repo).await
        {
            if let Err(plain_error) =
                git::run_git(&["stash", "apply", &checkpoint.commit_hash], repo).await
            {
                return (
                    false,
                    format!(
                        "Checkpoint data could not be applied (index: {index_error} | plain: {plain_error})."
                    ),
                );
            } else {
                applied = true;
            }
        } else {
            applied = true;
        }
    }

    (
        applied,
        if applied {
            format!("Checkpoint '{}' restored successfully.", checkpoint.name)
        } else {
            format!(
                "Checkpoint '{}' could not restore its snapshot data.",
                checkpoint.name
            )
        },
    )
}

pub async fn delete_checkpoint(repo: &Path, checkpoint_id: &str) -> (bool, String) {
    let Ok(path) = meta_path(repo).await else {
        return (false, "No checkpoints found.".to_string());
    };
    if !path.exists() {
        return (false, "No checkpoints found.".to_string());
    }

    let mut checkpoints = read_checkpoints(&path);
    if checkpoints.iter().any(|entry| entry.id == checkpoint_id) {
        let reference = format!("refs/tline/checkpoints/{checkpoint_id}");
        let _ = git::run_git(&["update-ref", "-d", &reference], repo).await;
        checkpoints.retain(|entry| entry.id != checkpoint_id);

        if let Err(error) = write_checkpoints(&path, &checkpoints) {
            return (false, error);
        }
    }

    (true, "Checkpoint deleted.".to_string())
}

pub async fn list_checkpoints(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> Response {
    let repo = match target_repo(&app, &id, query.get("worktreePath").cloned()) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    Json(list_valid(&repo).await).into_response()
}

pub async fn create_checkpoint_route(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<Value>,
) -> Response {
    let Some(name) = body
        .get("name")
        .and_then(|value| value.as_str())
        .filter(|value| !value.is_empty())
    else {
        return error_response(StatusCode::BAD_REQUEST, "Checkpoint name is required.");
    };

    let repo = match target_repo(
        &app,
        &id,
        body.get("worktreePath")
            .and_then(|value| value.as_str())
            .map(|value| value.to_string()),
    ) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let description = body
        .get("description")
        .and_then(|value| value.as_str())
        .unwrap_or_default();
    let force = body
        .get("force")
        .and_then(|value| value.as_bool())
        .unwrap_or(false);

    let result = create_checkpoint(&repo, name, description, force).await;
    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();

    if result.success {
        Json(result).into_response()
    } else {
        (StatusCode::BAD_REQUEST, Json(result)).into_response()
    }
}

pub async fn restore_checkpoint_route(
    State(app): State<Arc<AppState>>,
    AxumPath((id, checkpoint_id)): AxumPath<(String, String)>,
    Json(body): Json<Value>,
) -> Response {
    let repo = match target_repo(
        &app,
        &id,
        body.get("worktreePath")
            .and_then(|value| value.as_str())
            .map(|value| value.to_string()),
    ) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let (success, output) = restore_checkpoint(&repo, &checkpoint_id).await;
    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();

    let payload = json!({ "success": success, "output": output });
    if success {
        Json(payload).into_response()
    } else {
        (StatusCode::BAD_REQUEST, Json(payload)).into_response()
    }
}

pub async fn delete_checkpoint_route(
    State(app): State<Arc<AppState>>,
    AxumPath((id, checkpoint_id)): AxumPath<(String, String)>,
    Query(query): Query<std::collections::HashMap<String, String>>,
    body: axum::body::Bytes,
) -> Response {
    let parsed: Option<Value> = if body.is_empty() {
        None
    } else {
        serde_json::from_slice(&body).ok()
    };

    let worktree = query.get("worktreePath").cloned().or_else(|| {
        parsed
            .as_ref()
            .and_then(|value| value.get("worktreePath"))
            .and_then(|value| value.as_str())
            .map(|value| value.to_string())
    });

    let repo = match target_repo(&app, &id, worktree) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let (success, output) = delete_checkpoint(&repo, &checkpoint_id).await;
    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();

    Json(json!({ "success": success, "output": output })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    async fn temp_repo(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tline-cp-{}-{}-{}",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        git::run_git(&["init", "-q"], &dir).await.unwrap();
        git::run_git(&["config", "user.email", "t@e.com"], &dir)
            .await
            .unwrap();
        git::run_git(&["config", "user.name", "T"], &dir).await.unwrap();
        fs::write(dir.join("a.txt"), "one\n").unwrap();
        git::run_git(&["add", "a.txt"], &dir).await.unwrap();
        git::run_git(&["commit", "-q", "-m", "init"], &dir)
            .await
            .unwrap();
        dir
    }

    #[tokio::test]
    async fn creates_lists_restores_and_deletes_a_checkpoint() {
        let repo = temp_repo("lifecycle").await;
        fs::write(repo.join("a.txt"), "two\n").unwrap();

        let created = create_checkpoint(&repo, "Before change", "desc", true).await;
        assert!(created.success, "{}", created.output);
        let checkpoint = created.checkpoint.expect("checkpoint");
        assert!(checkpoint.is_dirty);

        // Working tree changes must survive snapshot creation.
        assert_eq!(
            fs::read_to_string(repo.join("a.txt")).unwrap().trim(),
            "two"
        );

        let listed = list_valid(&repo).await;
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].name, "Before change");

        // Reverting the file then restoring the checkpoint brings the change back.
        fs::write(repo.join("a.txt"), "one\n").unwrap();
        let (restored, output) = restore_checkpoint(&repo, &checkpoint.id).await;
        assert!(restored, "{output}");
        assert_eq!(
            fs::read_to_string(repo.join("a.txt")).unwrap().trim(),
            "two"
        );

        let (deleted, _) = delete_checkpoint(&repo, &checkpoint.id).await;
        assert!(deleted);
        assert!(list_valid(&repo).await.is_empty());

        let _ = fs::remove_dir_all(&repo);
    }

    #[tokio::test]
    async fn missing_repository_reports_empty_list() {
        let missing = std::env::temp_dir().join("tline-cp-does-not-exist");
        assert!(list_valid(&missing).await.is_empty());
    }

    #[test]
    fn clock_label_is_compact() {
        let label = clock_label();
        assert_eq!(label.len(), 8);
        assert_eq!(label.matches(':').count(), 2);
    }
}
