//! Git worktree creation and removal.
//!
//! Mirrors `addWorktree` / `removeWorktree` in `backend/src/gitManager.ts`,
//! including both fallbacks: detached HEAD when the branch is already checked
//! out, and filesystem removal plus `worktree prune` when Windows refuses to
//! delete a locked worktree.

use std::path::Path;
use std::sync::Arc;

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::git;
use crate::AppState;

/// Read a `camelCase` string field, mirroring `req.body.<field>`.
fn field(body: &Value, name: &str) -> String {
    body.get(name)
        .and_then(|value| value.as_str())
        .unwrap_or_default()
        .to_string()
}

fn flag(body: &Value, name: &str) -> bool {
    body.get(name).and_then(|value| value.as_bool()).unwrap_or(false)
}

fn result(status: StatusCode, success: bool, output: &str) -> Response {
    (
        status,
        Json(json!({ "success": success, "output": output })),
    )
        .into_response()
}

pub async fn add_worktree(
    State(app): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    let repo_path = field(&body, "repoPath");
    let worktree_path = field(&body, "worktreePath");
    let branch_name = field(&body, "branchName");
    let new_branch = flag(&body, "newBranch");
    let new_branch_name = body
        .get("newBranchName")
        .and_then(|value| value.as_str())
        .map(|value| value.to_string());

    if repo_path.is_empty() || worktree_path.is_empty() || branch_name.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "repoPath, worktreePath, and branchName are required." })),
        )
            .into_response();
    }

    let repo = git::normalize_path(&repo_path);
    let worktree = git::normalize_path(&worktree_path);

    let mut args: Vec<&str> = vec!["worktree", "add"];
    if new_branch {
        args.extend(["-b", branch_name.as_str(), worktree.as_str()]);
    } else if let Some(name) = new_branch_name.as_deref() {
        args.extend(["-b", name, worktree.as_str(), branch_name.as_str()]);
    } else {
        args.extend([worktree.as_str(), branch_name.as_str()]);
    }

    match git::run_git(&args, Path::new(&repo)).await {
        Ok(output) => {
            app.workspace_info_cache
                .lock()
                .expect("workspace cache lock")
                .clear();
            result(StatusCode::OK, true, &output)
        }
        Err(error) if error.contains("is already used by worktree") => {
            let target_branch = new_branch_name
                .as_deref()
                .unwrap_or(branch_name.as_str());

            let detach_args = [
                "worktree",
                "add",
                "--detach",
                worktree.as_str(),
                target_branch,
            ];

            match git::run_git(&detach_args, Path::new(&repo)).await {
                Ok(output) => {
                    app.workspace_info_cache
                        .lock()
                        .expect("workspace cache lock")
                        .clear();
                    result(
                        StatusCode::OK,
                        true,
                        &format!(
                            "{output}\n(Note: Branch was already checked out elsewhere; created as a detached HEAD to avoid conflicts.)"
                        ),
                    )
                }
                Err(detach_error) => result(StatusCode::BAD_REQUEST, false, &detach_error),
            }
        }
        Err(error) => result(StatusCode::BAD_REQUEST, false, &error),
    }
}

pub async fn remove_worktree(
    State(app): State<Arc<AppState>>,
    Json(body): Json<Value>,
) -> Response {
    let repo_path = field(&body, "repoPath");
    let worktree_path = field(&body, "worktreePath");
    let force = flag(&body, "force");

    if repo_path.is_empty() || worktree_path.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "repoPath and worktreePath are required." })),
        )
            .into_response();
    }

    let repo = git::normalize_path(&repo_path);
    let worktree = git::normalize_path(&worktree_path);

    let mut args: Vec<&str> = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(worktree.as_str());

    match git::run_git(&args, Path::new(&repo)).await {
        Ok(output) => {
            app.workspace_info_cache
                .lock()
                .expect("workspace cache lock")
                .clear();
            result(StatusCode::OK, true, &output)
        }
        Err(error) => {
            let lowered = error.to_lowercase();
            let permission_like = lowered.contains("permission")
                || lowered.contains("failed to delete")
                || lowered.contains("unable to");

            if !permission_like {
                return result(StatusCode::BAD_REQUEST, false, &error);
            }

            if let Err(fs_error) = force_remove(&worktree) {
                return result(
                    StatusCode::BAD_REQUEST,
                    false,
                    &format!("Git error: {error} | Filesystem fallback error: {fs_error}"),
                );
            }

            match git::run_git(&["worktree", "prune"], Path::new(&repo)).await {
                Ok(_) => {
                    app.workspace_info_cache
                        .lock()
                        .expect("workspace cache lock")
                        .clear();
                    result(
                        StatusCode::OK,
                        true,
                        "Worktree forcefully removed via filesystem fallback and git metadata pruned.",
                    )
                }
                Err(prune_error) => result(
                    StatusCode::BAD_REQUEST,
                    false,
                    &format!("Git error: {error} | Filesystem fallback error: {prune_error}"),
                ),
            }
        }
    }
}

/// Clear read-only bits then delete the tree, matching the Windows fallback.
fn force_remove(path: &str) -> std::io::Result<()> {
    let root = Path::new(path);
    if !root.exists() {
        return Ok(());
    }

    clear_read_only(root);
    std::fs::remove_dir_all(root)
}

fn clear_read_only(path: &Path) {
    let Ok(metadata) = std::fs::symlink_metadata(path) else {
        return;
    };

    if metadata.is_dir() {
        if let Ok(entries) = std::fs::read_dir(path) {
            for entry in entries.flatten() {
                clear_read_only(&entry.path());
            }
        }
    }

    let mut permissions = metadata.permissions();
    if permissions.readonly() {
        permissions.set_readonly(false);
        let _ = std::fs::set_permissions(path, permissions);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[tokio::test]
    async fn creates_and_removes_a_real_worktree() {
        let root = std::env::temp_dir().join(format!(
            "tline-wt-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let repo = root.join("repo");
        let worktree = root.join("repo-wt");
        fs::create_dir_all(&repo).unwrap();

        git::run_git(&["init", "-q"], &repo).await.unwrap();
        git::run_git(&["config", "user.email", "t@e.com"], &repo)
            .await
            .unwrap();
        git::run_git(&["config", "user.name", "T"], &repo).await.unwrap();
        fs::write(repo.join("a.txt"), "x").unwrap();
        git::run_git(&["add", "a.txt"], &repo).await.unwrap();
        git::run_git(&["commit", "-q", "-m", "init"], &repo)
            .await
            .unwrap();

        let repo_arg = repo.to_string_lossy().to_string();
        let worktree_arg = worktree.to_string_lossy().to_string();

        let added = git::run_git(
            &["worktree", "add", "-b", "wt-branch", &worktree_arg],
            &repo,
        )
        .await;
        assert!(added.is_ok(), "{added:?}");
        assert!(worktree.exists());

        let removed = git::run_git(&["worktree", "remove", "--force", &worktree_arg], &repo).await;
        assert!(removed.is_ok(), "{removed:?}");
        assert!(!worktree.exists());

        let _ = &repo_arg;
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn force_remove_clears_read_only_files() {
        let root = std::env::temp_dir().join(format!("tline-wt-ro-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("nested")).unwrap();
        let file = root.join("nested").join("locked.txt");
        fs::write(&file, "x").unwrap();
        let mut permissions = fs::metadata(&file).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&file, permissions).unwrap();

        force_remove(&root.to_string_lossy()).expect("fallback removal");
        assert!(!root.exists());
    }
}
