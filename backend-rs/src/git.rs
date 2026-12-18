//! Git plumbing and workspace inspection.
//!
//! Mirrors `backend/src/gitManager.ts`: same commands, same porcelain parsers,
//! same 15 s subprocess timeout, so the renderer receives byte-compatible data.

use std::path::Path;
#[cfg(test)]
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tokio::process::Command;

pub const GIT_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeInfo {
    pub path: String,
    /// `git worktree list --porcelain` reports `HEAD <sha>`; the TypeScript
    /// parser only recognises `commit <sha>`, so in practice this stays absent.
    /// Keep it optional to match the wire shape the renderer already receives.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    pub is_main: bool,
    pub is_dirty: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dirty_count: Option<usize>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitFileStatus {
    pub path: String,
    pub status: String,
    pub staged: bool,
    pub unstaged: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub author_name: String,
    pub author_email: String,
    pub date: String,
    pub subject: String,
    pub graph_prefix: String,
    pub ref_names: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub is_git: bool,
    pub worktrees: Vec<WorktreeInfo>,
    pub branches: Vec<String>,
    pub default_shell: String,
}

/// Lexically normalise a path the way `path.normalize` does.
pub fn normalize_path(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }

    let separator = if cfg!(windows) { '\\' } else { '/' };
    let unified: String = if cfg!(windows) {
        raw.replace('/', "\\")
    } else {
        raw.to_string()
    };

    let (prefix, rest) = split_prefix(&unified, separator);
    let mut parts: Vec<&str> = Vec::new();

    for part in rest.split(separator) {
        match part {
            "" | "." => {}
            ".." => {
                if parts.last().map(|last| *last != "..").unwrap_or(false) {
                    parts.pop();
                } else if prefix.is_empty() {
                    parts.push("..");
                }
            }
            other => parts.push(other),
        }
    }

    let joined = parts.join(&separator.to_string());
    match (prefix.is_empty(), joined.is_empty()) {
        (true, true) => ".".to_string(),
        (true, false) => joined,
        (false, true) => prefix,
        (false, false) if prefix.ends_with(separator) => format!("{prefix}{joined}"),
        (false, false) => format!("{prefix}{separator}{joined}"),
    }
}

/// Split a Windows drive/UNC prefix or a Unix root from the remaining path.
fn split_prefix(path: &str, separator: char) -> (String, &str) {
    if cfg!(windows) {
        let bytes = path.as_bytes();
        if bytes.len() >= 2 && bytes[1] == b':' {
            return (path[..2].to_string(), &path[2..]);
        }
        if path.starts_with("\\\\") {
            return ("\\\\".to_string(), &path[2..]);
        }
        return (String::new(), path);
    }

    if path.starts_with(separator) {
        return (separator.to_string(), &path[1..]);
    }

    (String::new(), path)
}

/// `git` quotes unusual paths in porcelain output; undo that quoting.
pub fn unquote_git_path(raw: &str) -> String {
    if !(raw.starts_with('"') && raw.ends_with('"') && raw.len() >= 2) {
        return raw.to_string();
    }

    let inner = &raw[1..raw.len() - 1];
    let mut bytes: Vec<u8> = Vec::with_capacity(inner.len());
    let mut chars = inner.as_bytes().iter().copied();

    while let Some(byte) = chars.next() {
        if byte != b'\\' {
            bytes.push(byte);
            continue;
        }

        match chars.next() {
            Some(b'n') => bytes.push(b'\n'),
            Some(b't') => bytes.push(b'\t'),
            Some(b'r') => bytes.push(b'\r'),
            Some(b'b') => bytes.push(0x08),
            Some(b'f') => bytes.push(0x0c),
            Some(b'a') => bytes.push(0x07),
            Some(b'v') => bytes.push(0x0b),
            Some(b'"') => bytes.push(b'"'),
            Some(b'\\') => bytes.push(b'\\'),
            Some(digit @ b'0'..=b'7') => {
                let mut value = digit - b'0';
                for _ in 0..2 {
                    match chars.next() {
                        Some(next @ b'0'..=b'7') => value = value * 8 + (next - b'0'),
                        _ => break,
                    }
                }
                bytes.push(value);
            }
            Some(other) => bytes.push(other),
            None => {}
        }
    }

    String::from_utf8_lossy(&bytes).to_string()
}

pub fn parse_worktree_porcelain(porcelain: &str) -> Vec<WorktreeInfo> {
    let mut worktrees: Vec<WorktreeInfo> = Vec::new();
    let mut current: Option<WorktreeInfo> = None;

    for line in porcelain.split('\n') {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("worktree ") {
            if let Some(done) = current.take() {
                worktrees.push(done);
            }
            current = Some(WorktreeInfo {
                path: normalize_path(rest.trim()),
                commit: None,
                branch: None,
                is_main: worktrees.is_empty(),
                is_dirty: false,
                dirty_count: None,
            });
        } else if let Some(rest) = trimmed.strip_prefix("commit ") {
            if let Some(entry) = current.as_mut() {
                entry.commit = Some(rest.trim().to_string());
            }
        } else if let Some(rest) = trimmed.strip_prefix("branch ") {
            if let Some(entry) = current.as_mut() {
                let full = rest.trim();
                entry.branch = Some(
                    full.strip_prefix("refs/heads/")
                        .unwrap_or(full)
                        .to_string(),
                );
            }
        }
    }

    if let Some(done) = current.take() {
        worktrees.push(done);
    }

    worktrees
}

pub fn parse_status_porcelain(output: &str) -> Vec<GitFileStatus> {
    if output.trim().is_empty() {
        return Vec::new();
    }

    let mut items = Vec::new();

    for line in output.split('\n') {
        if line.len() < 4 {
            continue;
        }

        let bytes = line.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let mut path = line[3..].trim().to_string();

        if x == 'R' || y == 'R' {
            if let Some((_, destination)) = path.split_once(" -> ") {
                path = destination.trim().to_string();
            }
        }
        path = unquote_git_path(&path);

        let staged = matches!(x, 'M' | 'A' | 'D' | 'R' | 'C');
        let unstaged = matches!(y, 'M' | 'D' | 'T') || (x == '?' && y == '?');

        let status = if x == '?' && y == '?' {
            "untracked"
        } else if x == 'A' || y == 'A' {
            "added"
        } else if x == 'D' || y == 'D' {
            "deleted"
        } else if x == 'R' || y == 'R' {
            "renamed"
        } else {
            "modified"
        };

        if path.is_empty() || path.ends_with('/') {
            continue;
        }

        items.push(GitFileStatus {
            path,
            status: status.to_string(),
            staged,
            unstaged,
        });
    }

    items
}

pub fn parse_history(output: &str) -> Vec<CommitInfo> {
    if output.trim().is_empty() {
        return Vec::new();
    }

    output
        .split('\n')
        .map(|line| {
            let (graph_prefix, payload) = match line.split_once("__COMMIT__|") {
                Some((prefix, payload)) => (prefix.to_string(), Some(payload)),
                None => (line.to_string(), None),
            };

            let Some(payload) = payload else {
                return CommitInfo {
                    hash: String::new(),
                    short_hash: String::new(),
                    author_name: String::new(),
                    author_email: String::new(),
                    date: String::new(),
                    subject: String::new(),
                    graph_prefix,
                    ref_names: String::new(),
                };
            };

            let mut parts = payload.split('|');
            let hash = parts.next().unwrap_or_default().to_string();
            let short_hash = parts.next().unwrap_or_default().to_string();
            let author_name = parts.next().unwrap_or_default().to_string();
            let author_email = parts.next().unwrap_or_default().to_string();
            let date = parts.next().unwrap_or_default().to_string();
            let subject = parts.next().unwrap_or_default().to_string();
            let raw_refs = parts.next().unwrap_or_default().trim();
            let ref_names = raw_refs
                .strip_prefix('(')
                .and_then(|value| value.strip_suffix(')'))
                .unwrap_or(raw_refs)
                .to_string();

            CommitInfo {
                hash,
                short_hash,
                author_name,
                author_email,
                date,
                subject,
                graph_prefix,
                ref_names,
            }
        })
        .collect()
}

pub async fn run_git(args: &[&str], cwd: &Path) -> Result<String, String> {
    let mut command = Command::new("git");
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = tokio::time::timeout(GIT_TIMEOUT, command.output())
        .await
        .map_err(|_| "git command timed out".to_string())?
        .map_err(|error| error.to_string())?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "git command failed".to_string()
        } else {
            stderr
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout)
        .trim_end()
        .to_string())
}

pub async fn repo_branches(repo: &Path) -> Vec<String> {
    match run_git(&["branch", "--format=%(refname:short)"], repo).await {
        Ok(output) => output
            .split('\n')
            .map(|line| line.trim().to_string())
            .filter(|line| !line.is_empty())
            .collect(),
        Err(_) => Vec::new(),
    }
}

pub async fn worktree_dirty(path: &Path) -> (bool, usize) {
    match run_git(&["status", "--porcelain"], path).await {
        Ok(output) => {
            let count = output
                .split('\n')
                .filter(|line| !line.trim().is_empty())
                .count();
            (count > 0, count)
        }
        Err(_) => (false, 0),
    }
}

pub async fn git_status(repo: &Path) -> Vec<GitFileStatus> {
    match run_git(&["status", "--porcelain", "-u"], repo).await {
        Ok(output) => parse_status_porcelain(&output),
        Err(_) => Vec::new(),
    }
}

pub async fn git_diff(repo: &Path, file: &Path) -> String {
    let file_arg = file.to_string_lossy().to_string();
    match run_git(&["diff", &file_arg], repo).await {
        Ok(output) => output,
        Err(error) => format!("Error generating diff: {error}"),
    }
}

pub async fn git_history(repo: &Path, limit: usize) -> Vec<CommitInfo> {
    let format = "--format=__COMMIT__|%H|%h|%an|%ae|%ar|%s|%d";
    let count = limit.to_string();
    match run_git(&["log", "--graph", "--date-order", format, "-n", &count], repo).await {
        Ok(output) => parse_history(&output),
        Err(_) => Vec::new(),
    }
}

/// Commit details: author/date/message plus the changed file list.
pub async fn commit_details(repo: &Path, hash: &str) -> Result<Value, String> {
    let info = run_git(&["show", "-s", "--format=%an|%ae|%ad|%B", hash], repo).await?;
    let mut parts = info.splitn(4, '|');
    let author_name = parts.next().unwrap_or_default().to_string();
    let author_email = parts.next().unwrap_or_default().to_string();
    let date = parts.next().unwrap_or_default().to_string();
    let message = parts.next().unwrap_or_default().trim().to_string();

    let files_output = run_git(
        &["diff-tree", "--no-commit-id", "--name-status", "-r", hash],
        repo,
    )
    .await?;

    let mut files = Vec::new();
    for line in files_output.lines().filter(|line| !line.is_empty()) {
        let mut parts = line.split_whitespace();
        let Some(code) = parts.next() else { continue };
        let Some(path) = parts.next() else { continue };
        let status = if code.starts_with('A') {
            "added"
        } else if code.starts_with('D') {
            "deleted"
        } else if code.starts_with('R') {
            "renamed"
        } else {
            "modified"
        };
        files.push(json!({ "path": path, "status": status }));
    }

    Ok(json!({
        "hash": hash,
        "authorName": author_name,
        "authorEmail": author_email,
        "date": date,
        "message": message,
        "files": files,
    }))
}

/// Diff of one file inside a commit (optionally against the worktree).
pub async fn commit_diff(repo: &Path, hash: &str, file: &Path, worktree: bool) -> String {
    let file_arg = file.to_string_lossy().to_string();
    let result = if worktree {
        run_git(&["diff", hash, "--", &file_arg], repo).await
    } else {
        run_git(&["show", "--format=", hash, "--", &file_arg], repo).await
    };

    match result {
        Ok(output) => output,
        Err(error) => format!("Error generating commit diff: {error}"),
    }
}

/// Discard worktree changes: all files, or a single path.
pub async fn discard(repo: &Path, file: Option<&str>, all: bool) -> Result<String, String> {
    if all {
        let _ = run_git(&["reset", "HEAD"], repo).await;
        let _ = run_git(&["checkout", "--", "."], repo).await;
        let _ = run_git(&["clean", "-fd"], repo).await;
        return Ok("Discarded all changes.".to_string());
    }

    let Some(file) = file.filter(|value| !value.is_empty()) else {
        return Err("No file path provided.".to_string());
    };

    let normalized = normalize_path(file);
    let _ = run_git(&["reset", "HEAD", "--", &normalized], repo).await;

    if run_git(&["checkout", "--", &normalized], repo).await.is_err() {
        let full = repo.join(&normalized);
        if full.exists() {
            if full.is_dir() {
                let _ = std::fs::remove_dir_all(&full);
            } else {
                let _ = std::fs::remove_file(&full);
            }
        }
    }

    Ok(format!("Discarded changes for {file}"))
}

pub fn is_git_repo(path: &Path) -> bool {
    path.join(".git").exists()
}

pub fn workspace_id(normalized_path: &str) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(normalized_path.as_bytes())
}

#[cfg(test)]
pub fn workspace_path_from_id(id: &str) -> Option<PathBuf> {
    use base64::Engine;
    let decoded = base64::engine::general_purpose::STANDARD.decode(id).ok()?;
    let text = String::from_utf8(decoded).ok()?;
    Some(PathBuf::from(text))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn parses_worktree_porcelain() {
        let porcelain = "worktree C:/repo\nHEAD abc\nbranch refs/heads/main\n\nworktree C:/repo-wt\nHEAD def\nbranch refs/heads/feat\n";
        let trees = parse_worktree_porcelain(porcelain);

        assert_eq!(trees.len(), 2);
        assert!(trees[0].is_main);
        assert_eq!(trees[0].branch.as_deref(), Some("main"));
        assert!(!trees[1].is_main);
        assert_eq!(trees[1].branch.as_deref(), Some("feat"));
    }

    #[test]
    fn parses_status_codes() {
        let output = " M src/a.ts\n?? docs/new.md\nA  src/b.ts\nR  old.ts -> new.ts\nD  gone.ts\n";
        let items = parse_status_porcelain(output);
        let by_path = |path: &str| items.iter().find(|item| item.path == path).cloned();

        let modified = by_path("src/a.ts").unwrap();
        assert_eq!(modified.status, "modified");
        assert!(!modified.staged && modified.unstaged);

        let untracked = by_path("docs/new.md").unwrap();
        assert_eq!(untracked.status, "untracked");
        assert!(untracked.unstaged);

        let added = by_path("src/b.ts").unwrap();
        assert_eq!(added.status, "added");
        assert!(added.staged);

        assert_eq!(by_path("new.ts").unwrap().status, "renamed");
        assert_eq!(by_path("gone.ts").unwrap().status, "deleted");
    }

    #[test]
    fn parses_history_with_graph_prefix() {
        let output = "* __COMMIT__|deadbeef|deadbee|Ann|ann@x|2 hours ago|fix: thing| (HEAD -> main)";
        let commits = parse_history(output);

        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].graph_prefix, "* ");
        assert_eq!(commits[0].hash, "deadbeef");
        assert_eq!(commits[0].subject, "fix: thing");
        assert_eq!(commits[0].ref_names, "HEAD -> main");
    }

    #[test]
    fn unquotes_git_paths() {
        assert_eq!(unquote_git_path(r#""src/\303\251.ts""#), "src/é.ts");
        assert_eq!(unquote_git_path("plain/path.ts"), "plain/path.ts");
    }

    #[test]
    fn normalizes_lexically() {
        let normalized = normalize_path("a/./b/../c");
        assert!(normalized.ends_with(&format!("a{}c", std::path::MAIN_SEPARATOR)), "{normalized}");
        assert_eq!(normalize_path(""), "");
    }

    #[test]
    fn workspace_id_roundtrips() {
        let path = if cfg!(windows) { "C:\\dev\\proj" } else { "/dev/proj" };
        let id = workspace_id(path);
        assert_eq!(workspace_path_from_id(&id).unwrap().to_string_lossy(), path);
        assert!(workspace_path_from_id("!!!not-base64!!!").is_none());
    }

    #[tokio::test]
    async fn reads_status_and_history_from_a_real_repository() {
        let repo = std::env::temp_dir().join(format!("tline-git-{}", std::process::id()));
        let _ = fs::remove_dir_all(&repo);
        fs::create_dir_all(&repo).unwrap();

        run_git(&["init", "-q"], &repo).await.expect("init");
        run_git(&["config", "user.email", "test@example.com"], &repo)
            .await
            .unwrap();
        run_git(&["config", "user.name", "Test"], &repo).await.unwrap();

        fs::write(repo.join("a.txt"), "one\n").unwrap();
        run_git(&["add", "a.txt"], &repo).await.unwrap();
        run_git(&["commit", "-q", "-m", "feat: first"], &repo)
            .await
            .unwrap();

        fs::write(repo.join("a.txt"), "two\n").unwrap();
        fs::write(repo.join("b.txt"), "new\n").unwrap();

        let status = git_status(&repo).await;
        assert!(status.iter().any(|item| item.path == "a.txt" && item.unstaged));
        assert!(status
            .iter()
            .any(|item| item.path == "b.txt" && item.status == "untracked"));

        let history = git_history(&repo, 5).await;
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].subject, "feat: first");
        assert!(!history[0].short_hash.is_empty());

        let branches = repo_branches(&repo).await;
        assert!(!branches.is_empty());

        // A missing repository must degrade to empty results, never panic.
        let missing = repo.join("does-not-exist");
        assert!(git_status(&missing).await.is_empty());
        assert!(git_history(&missing, 5).await.is_empty());

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn detects_git_repositories() {
        let dir = std::env::temp_dir().join(format!("tline-git-detect-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".git")).unwrap();
        assert!(is_git_repo(&dir));
        let _ = fs::remove_dir_all(&dir);
    }
}
