//! Workspace registry, workspace inspection and git routes.
//!
//! Mirrors `backend/src/gitManager.ts` (registry lives in the same
//! `~/.tline-config.json` as the auth config), `backend/src/server.ts`
//! `/api/workspaces*` and `backend/src/gitRoutes.ts` git endpoints.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::git::{self, WorkspaceInfo};
use crate::AppState;

pub const DEFAULT_SHELL: &str = "powershell";
const INFO_CACHE_TTL: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceConfig {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub default_shell: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl WorkspaceConfig {
    pub fn shell(&self) -> String {
        self.default_shell
            .clone()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| DEFAULT_SHELL.to_string())
    }
}

/// Read the workspace list from a config document, migrating the legacy
/// `string[]` format the same way `getWorkspaces()` does.
pub fn workspaces_from_config(config: &Value) -> Vec<WorkspaceConfig> {
    let Some(raw) = config.get("workspaces").and_then(|value| value.as_array()) else {
        return Vec::new();
    };

    raw.iter()
        .filter_map(|item| match item {
            Value::String(path) => Some(WorkspaceConfig {
                path: git::normalize_path(path),
                default_shell: Some(DEFAULT_SHELL.to_string()),
                name: None,
            }),
            Value::Object(map) => {
                let path = map.get("path")?.as_str()?;
                Some(WorkspaceConfig {
                    path: git::normalize_path(path),
                    default_shell: map
                        .get("defaultShell")
                        .and_then(|value| value.as_str())
                        .map(|value| value.to_string()),
                    name: map
                        .get("name")
                        .and_then(|value| value.as_str())
                        .map(|value| value.to_string()),
                })
            }
            _ => None,
        })
        .collect()
}

pub fn read_config_document(path: &Path) -> Value {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| Value::Object(Map::new()))
}

pub fn write_workspaces(path: &Path, list: &[WorkspaceConfig]) -> std::io::Result<()> {
    let mut document = read_config_document(path);
    let serialized: Vec<Value> = list
        .iter()
        .map(|entry| {
            let mut object = Map::new();
            object.insert("path".to_string(), Value::String(entry.path.clone()));
            object.insert("defaultShell".to_string(), Value::String(entry.shell()));
            if let Some(name) = &entry.name {
                object.insert("name".to_string(), Value::String(name.clone()));
            }
            Value::Object(object)
        })
        .collect();

    if let Value::Object(map) = &mut document {
        map.insert("workspaces".to_string(), Value::Array(serialized));
    }

    fs::write(path, serde_json::to_string_pretty(&document).unwrap_or_default())
}

pub fn matches_id(config: &WorkspaceConfig, id: &str) -> bool {
    git::workspace_id(&config.path) == id
}

async fn workspace_info(config: &WorkspaceConfig) -> WorkspaceInfo {
    let path = PathBuf::from(&config.path);
    let name = config
        .name
        .clone()
        .filter(|value| !value.is_empty())
        .or_else(|| {
            path.file_name()
                .map(|value| value.to_string_lossy().to_string())
                .filter(|value| !value.is_empty())
        })
        .unwrap_or_else(|| config.path.clone());

    let is_git = git::is_git_repo(&path);
    let mut worktrees = Vec::new();
    let mut branches = Vec::new();

    if is_git {
        match git::run_git(&["worktree", "list", "--porcelain"], &path).await {
            Ok(output) => {
                for mut worktree in git::parse_worktree_porcelain(&output) {
                    let (dirty, count) = git::worktree_dirty(Path::new(&worktree.path)).await;
                    worktree.is_dirty = dirty;
                    worktree.dirty_count = Some(count);
                    worktrees.push(worktree);
                }
            }
            Err(_) => {
                let (dirty, count) = git::worktree_dirty(&path).await;
                worktrees.push(git::WorktreeInfo {
                    path: config.path.clone(),
                    commit: Some("unknown".to_string()),
                    branch: Some("unknown".to_string()),
                    is_main: true,
                    is_dirty: dirty,
                    dirty_count: Some(count),
                });
            }
        }

        branches = git::repo_branches(&path).await;
    }

    WorkspaceInfo {
        id: git::workspace_id(&config.path),
        name,
        path: config.path.clone(),
        is_git,
        worktrees,
        branches,
        default_shell: config.shell(),
    }
}

async fn cached_workspace_info(app: &AppState, config: &WorkspaceConfig) -> WorkspaceInfo {
    let key = format!("{}|{}|{}", config.path, config.name.clone().unwrap_or_default(), config.shell());

    if let Some((at, info)) = app
        .workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .get(&key)
    {
        if at.elapsed() < INFO_CACHE_TTL {
            return info.clone();
        }
    }

    let info = workspace_info(config).await;
    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .insert(key, (Instant::now(), info.clone()));
    info
}

fn registry_path(app: &AppState) -> &Path {
    &app.auth.config_path
}

pub(crate) fn load_registry(app: &AppState) -> Vec<WorkspaceConfig> {
    workspaces_from_config(&read_config_document(registry_path(app)))
}

/// Canonical local directory identity used for workspace authorization.
fn canonical_local(path: &Path) -> Option<String> {
    let real = fs::canonicalize(path).ok()?;
    if !real.is_dir() {
        return None;
    }
    let value = real.to_string_lossy().to_string();
    Some(if cfg!(windows) {
        value.to_ascii_lowercase()
    } else {
        value
    })
}

/// `isRegisteredStudioWorkspace`: a path is trusted only when it is a directory
/// and it matches a registered T-Line workspace after canonicalization.
pub(crate) fn is_registered_workspace(app: &AppState, requested: &Path) -> bool {
    let Some(wanted) = canonical_local(requested) else {
        return false;
    };

    load_registry(app)
        .iter()
        .filter_map(|entry| canonical_local(Path::new(&entry.path)))
        .any(|registered| registered == wanted)
}

pub(crate) fn error_response(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn list_workspaces(State(app): State<Arc<AppState>>) -> Response {
    let configs = load_registry(&app);
    let mut infos = Vec::with_capacity(configs.len());
    for config in &configs {
        infos.push(cached_workspace_info(&app, config).await);
    }
    Json(infos).into_response()
}

pub async fn add_workspace(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let Some(raw_path) = body.get("path").and_then(|value| value.as_str()) else {
        return error_response(StatusCode::BAD_REQUEST, "Valid directory path is required.");
    };

    let is_ssh = raw_path.starts_with("ssh://");
    if !is_ssh && !Path::new(raw_path).exists() {
        return error_response(StatusCode::BAD_REQUEST, "Valid directory path is required.");
    }

    let normalized = git::normalize_path(raw_path);
    let shell = body
        .get("defaultShell")
        .and_then(|value| value.as_str())
        .unwrap_or(DEFAULT_SHELL)
        .to_string();

    let mut list = load_registry(&app);
    if !list.iter().any(|entry| entry.path == normalized) {
        list.push(WorkspaceConfig {
            path: normalized,
            default_shell: Some(shell),
            name: None,
        });
        if let Err(error) = write_workspaces(registry_path(&app), &list) {
            return error_response(StatusCode::INTERNAL_SERVER_ERROR, &error.to_string());
        }
    }

    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();

    Json(json!({ "success": true, "workspaces": load_registry(&app) })).into_response()
}

pub async fn remove_workspace(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let Some(raw_path) = body.get("path").and_then(|value| value.as_str()) else {
        return error_response(StatusCode::BAD_REQUEST, "Directory path is required.");
    };

    let normalized = git::normalize_path(raw_path);
    let mut list = load_registry(&app);
    list.retain(|entry| entry.path != normalized);

    if let Err(error) = write_workspaces(registry_path(&app), &list) {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, &error.to_string());
    }

    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();

    Json(json!({ "success": true, "workspaces": load_registry(&app) })).into_response()
}

pub async fn update_workspace(State(app): State<Arc<AppState>>, Json(body): Json<Value>) -> Response {
    let Some(raw_path) = body.get("path").and_then(|value| value.as_str()) else {
        return error_response(StatusCode::BAD_REQUEST, "Directory path is required.");
    };

    let normalized = git::normalize_path(raw_path);
    let mut list = load_registry(&app);
    let Some(entry) = list.iter_mut().find(|entry| entry.path == normalized) else {
        return error_response(StatusCode::NOT_FOUND, "Workspace not found.");
    };

    if let Some(shell) = body.get("defaultShell").and_then(|value| value.as_str()) {
        entry.default_shell = Some(shell.to_string());
    }
    if let Some(name) = body.get("name").and_then(|value| value.as_str()) {
        entry.name = Some(name.to_string());
    }

    if let Err(error) = write_workspaces(registry_path(&app), &list) {
        return error_response(StatusCode::INTERNAL_SERVER_ERROR, &error.to_string());
    }

    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();

    Json(json!({ "success": true, "workspaces": load_registry(&app) })).into_response()
}

pub(crate) fn resolve_workspace(app: &AppState, id: &str) -> Option<WorkspaceConfig> {
    load_registry(app)
        .into_iter()
        .find(|config| matches_id(config, id))
}

/// Target repository for a workspace request, honouring `worktreePath`.
pub(crate) fn target_repo(app: &AppState, id: &str, worktree: Option<String>) -> Result<PathBuf, Response> {
    let Some(config) = resolve_workspace(app, id) else {
        return Err(error_response(StatusCode::NOT_FOUND, "Workspace not found."));
    };

    Ok(worktree
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(config.path)))
}

fn query_value(query: &HashMap<String, String>, key: &str) -> Option<String> {
    query.get(key).cloned().filter(|value| !value.is_empty())
}

pub async fn branches(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let Some(config) = resolve_workspace(&app, &id) else {
        return error_response(StatusCode::NOT_FOUND, "Workspace not found.");
    };
    Json(git::repo_branches(Path::new(&config.path)).await).into_response()
}

pub async fn git_status(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let repo = match target_repo(&app, &id, query_value(&query, "worktreePath")) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    Json(git::git_status(&repo).await).into_response()
}

pub async fn git_diff(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let Some(file) = query_value(&query, "filePath") else {
        return error_response(StatusCode::BAD_REQUEST, "filePath is required.");
    };
    let repo = match target_repo(&app, &id, query_value(&query, "worktreePath")) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let diff = git::git_diff(&repo, Path::new(&file)).await;
    Json(json!({ "diff": diff })).into_response()
}

pub async fn git_history(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let repo = match target_repo(&app, &id, query_value(&query, "worktreePath")) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    let limit = query
        .get("limit")
        .and_then(|value| value.parse::<usize>().ok())
        .unwrap_or(50)
        .clamp(1, 500);

    Json(git::git_history(&repo, limit).await).into_response()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitActionBody {
    #[serde(default)]
    pub file_path: Option<String>,
    #[serde(default)]
    pub all: bool,
    #[serde(default)]
    pub message: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub checkout: Option<bool>,
    #[serde(default)]
    pub worktree_path: Option<String>,
}

fn action_result(result: Result<String, String>, message: &str) -> Response {
    match result {
        Ok(output) => Json(json!({ "success": true, "output": output })).into_response(),
        Err(error) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "output": error, "error": message })),
        )
            .into_response(),
    }
}

pub async fn git_stage(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let result = if body.all {
        git::run_git(&["add", "-A"], &repo).await
    } else if let Some(file) = body.file_path.as_deref() {
        git::run_git(&["add", &git::normalize_path(file)], &repo).await
    } else {
        Err("No file path provided.".to_string())
    };

    action_result(result, "Failed to stage changes.")
}

pub async fn git_unstage(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let result = if body.all {
        git::run_git(&["reset", "HEAD"], &repo).await
    } else if let Some(file) = body.file_path.as_deref() {
        git::run_git(&["reset", "HEAD", "--", &git::normalize_path(file)], &repo).await
    } else {
        Err("No file path provided.".to_string())
    };

    action_result(result, "Failed to unstage changes.")
}

pub async fn git_commit(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let Some(message) = body.message.filter(|value| !value.trim().is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "Commit message is required.");
    };

    if body.all {
        if let Err(error) = git::run_git(&["add", "-A"], &repo).await {
            return action_result(Err(error), "Failed to stage changes.");
        }
    }

    let result = git::run_git(&["commit", "-m", &message], &repo).await;
    action_result(result, "Failed to commit.")
}

pub async fn git_checkout(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    let Some(branch) = body.branch.filter(|value| !value.trim().is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "Branch name is required.");
    };

    action_result(git::run_git(&["checkout", &branch], &repo).await, "Failed to checkout.")
}

pub async fn git_branch_create(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    let Some(name) = body.name.clone().filter(|value| !value.trim().is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "Branch name is required.");
    };

    let args: Vec<&str> = if body.checkout.unwrap_or(true) {
        vec!["checkout", "-b", &name]
    } else {
        vec!["branch", &name]
    };

    action_result(git::run_git(&args, &repo).await, "Failed to create branch.")
}

pub async fn git_branch_delete(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    let Some(name) = body.name.clone().filter(|value| !value.trim().is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "Branch name is required.");
    };

    action_result(git::run_git(&["branch", "-D", &name], &repo).await, "Failed to delete branch.")
}

pub async fn git_pull(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let repo = match target_repo(&app, &id, None) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    action_result(git::run_git(&["pull"], &repo).await, "Failed to pull.")
}

pub async fn git_push(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let repo = match target_repo(&app, &id, None) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    action_result(git::run_git(&["push"], &repo).await, "Failed to push.")
}

pub async fn git_fetch(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let repo = match target_repo(&app, &id, None) {
        Ok(repo) => repo,
        Err(response) => return response,
    };
    action_result(
        git::run_git(&["fetch", "--all", "--prune"], &repo).await,
        "Failed to fetch.",
    )
}

pub async fn git_discard(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<GitActionBody>,
) -> Response {
    let repo = match target_repo(&app, &id, body.worktree_path.clone()) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    match git::discard(&repo, body.file_path.as_deref(), body.all).await {
        Ok(output) => {
            app.workspace_info_cache
                .lock()
                .expect("workspace cache lock")
                .clear();
            Json(json!({ "success": true, "output": output })).into_response()
        }
        Err(output) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "success": false, "output": output })),
        )
            .into_response(),
    }
}

pub async fn git_commit_details(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let repo = match target_repo(&app, &id, query.get("worktreePath").cloned()) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let Some(hash) = query.get("commitHash").cloned().filter(|value| !value.is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "commitHash is required.");
    };

    match git::commit_details(&repo, &hash).await {
        Ok(value) => Json(value).into_response(),
        Err(error) => error_response(StatusCode::INTERNAL_SERVER_ERROR, &error),
    }
}

pub async fn git_commit_diff(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let repo = match target_repo(&app, &id, query.get("worktreePath").cloned()) {
        Ok(repo) => repo,
        Err(response) => return response,
    };

    let Some(hash) = query.get("commitHash").cloned().filter(|value| !value.is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "commitHash is required.");
    };
    let Some(file) = query.get("filePath").cloned().filter(|value| !value.is_empty()) else {
        return error_response(StatusCode::BAD_REQUEST, "filePath is required.");
    };
    let compare_worktree = query
        .get("compareWithWorktree")
        .map(|value| value == "true" || value == "1")
        .unwrap_or(false);

    let diff = git::commit_diff(&repo, &hash, Path::new(&file), compare_worktree).await;
    Json(json!({ "diff": diff })).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_config(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tline-ws-{}-{}-{}",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir.join(".tline-config.json")
    }

    #[test]
    fn migrates_legacy_string_workspaces() {
        let config = json!({ "workspaces": ["C:/dev/a", { "path": "C:/dev/b", "name": "Bee" }] });
        let list = workspaces_from_config(&config);

        assert_eq!(list.len(), 2);
        assert_eq!(list[0].shell(), DEFAULT_SHELL);
        assert_eq!(list[1].name.as_deref(), Some("Bee"));
    }

    #[test]
    fn writes_and_reads_registry_without_losing_other_keys() {
        let path = temp_config("registry");
        fs::write(
            &path,
            json!({ "masterPasswordHash": "h", "jwtSecret": "s" }).to_string(),
        )
        .unwrap();

        let list = vec![WorkspaceConfig {
            path: git::normalize_path("C:/dev/a"),
            default_shell: Some("powershell".to_string()),
            name: Some("A".to_string()),
        }];
        write_workspaces(&path, &list).unwrap();

        let document = read_config_document(&path);
        assert_eq!(document["masterPasswordHash"], "h");
        assert_eq!(workspaces_from_config(&document).len(), 1);
        assert_eq!(document["workspaces"][0]["name"], "A");
    }

    #[test]
    fn workspace_ids_match_base64_paths() {
        let config = WorkspaceConfig {
            path: "C:\\dev\\proj".to_string(),
            default_shell: None,
            name: None,
        };
        assert!(matches_id(&config, &git::workspace_id(&config.path)));
        assert!(!matches_id(&config, "bogus"));
    }

    #[test]
    fn empty_or_missing_documents_are_empty() {
        assert!(workspaces_from_config(&json!({})).is_empty());
        assert!(workspaces_from_config(&Value::Null).is_empty());
    }
}
