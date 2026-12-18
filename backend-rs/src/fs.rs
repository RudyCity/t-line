//! Filesystem routes.
//!
//! Mirrors `backend/src/fsRoutes.ts` for local paths: directory browsing, file
//! reads with the same BOM/UTF-16 heuristics, raw streaming with the same MIME
//! table, and the write/create/rename/delete operations.
//!
//! Remote `ssh://` paths are not implemented yet; they are rejected explicitly
//! instead of silently misbehaving (tracked in the migration plan).

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncSeekExt, SeekFrom};
use tokio_util::io::ReaderStream;

use crate::git;
use crate::AppState;

const MAX_READ_BYTES: u64 = 1024 * 1024;

#[derive(Debug, Deserialize)]
pub struct PathBody {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default, rename = "isDirectory")]
    pub is_directory: Option<bool>,
    #[serde(default, rename = "oldPath")]
    pub old_path: Option<String>,
    #[serde(default, rename = "newPath")]
    pub new_path: Option<String>,
}

fn bad_request(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "error": message }))).into_response()
}

fn not_found(message: &str) -> Response {
    (StatusCode::NOT_FOUND, Json(json!({ "error": message }))).into_response()
}

fn server_error(error: impl std::fmt::Display) -> Response {
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(json!({ "error": error.to_string() })),
    )
        .into_response()
}

fn reject_remote(raw: &str) -> Option<Response> {
    if raw.starts_with("ssh://") {
        return Some((
            StatusCode::NOT_IMPLEMENTED,
            Json(json!({ "error": "Remote workspace paths are not supported by this build." })),
        )
            .into_response());
    }
    None
}

fn invalidate_status_cache(app: &AppState) {
    // The TypeScript version notifies file watchers so git status refreshes;
    // here the equivalent effect is dropping the cached workspace inspection.
    app.workspace_info_cache
        .lock()
        .expect("workspace cache lock")
        .clear();
}

pub async fn list(State(app): State<Arc<AppState>>, Query(query): Query<std::collections::HashMap<String, String>>) -> Response {
    let target = query.get("path").cloned().unwrap_or_default();

    if let Some(response) = reject_remote(&target) {
        return response;
    }

    if target.is_empty() {
        if cfg!(windows) {
            let drives: Vec<Value> = ('A'..='Z')
                .map(|letter| format!("{letter}:\\"))
                .filter(|drive| Path::new(drive).exists())
                .map(|drive| json!({ "name": drive, "path": drive }))
                .collect();

            return Json(json!({ "currentPath": "", "parentPath": null, "directories": drives }))
                .into_response();
        }

        let home = crate::auth::home_dir();
        let directories = if home.parent().is_some() {
            json!([
                { "name": "Root (/)", "path": "/" },
                { "name": "User Home", "path": home.to_string_lossy() }
            ])
        } else {
            json!([])
        };

        return Json(json!({
            "currentPath": home.to_string_lossy(),
            "parentPath": home.parent().map(|value| value.to_string_lossy().to_string()).unwrap_or_default(),
            "directories": directories,
        }))
        .into_response();
    }

    let resolved = PathBuf::from(git::normalize_path(&target));
    if !resolved.exists() {
        return not_found("Path does not exist.");
    }
    if !resolved.is_dir() {
        return bad_request("Path is not a directory.");
    }

    let mut directories: Vec<Value> = match std::fs::read_dir(&resolved) {
        Ok(entries) => entries
            .flatten()
            .filter(|entry| entry.path().is_dir())
            .filter(|entry| entry.file_name() != ".git")
            .map(|entry| {
                json!({
                    "name": entry.file_name().to_string_lossy(),
                    "path": resolved.join(entry.file_name()).to_string_lossy(),
                })
            })
            .collect(),
        Err(error) => return server_error(error),
    };

    directories.sort_by_key(|entry| {
        entry["name"]
            .as_str()
            .unwrap_or_default()
            .to_lowercase()
    });

    let current = resolved.to_string_lossy().to_string();
    let parent = resolved
        .parent()
        .filter(|parent| *parent != resolved)
        .map(|parent| parent.to_string_lossy().to_string())
        .unwrap_or_default();

    let _ = &app;
    Json(json!({ "currentPath": current, "parentPath": parent, "directories": directories }))
        .into_response()
}

pub async fn explore(State(_app): State<Arc<AppState>>, Query(query): Query<std::collections::HashMap<String, String>>) -> Response {
    let Some(target) = query.get("path").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("Path is required.");
    };

    if let Some(response) = reject_remote(&target) {
        return response;
    }

    let resolved = PathBuf::from(git::normalize_path(&target));
    if !resolved.exists() {
        return not_found("Path does not exist.");
    }
    if !resolved.is_dir() {
        return bad_request("Path is not a directory.");
    }

    let mut contents: Vec<Value> = match std::fs::read_dir(&resolved) {
        Ok(entries) => entries
            .flatten()
            .filter(|entry| entry.file_name() != ".git")
            .map(|entry| {
                json!({
                    "name": entry.file_name().to_string_lossy(),
                    "path": resolved.join(entry.file_name()).to_string_lossy(),
                    "isDirectory": entry.path().is_dir(),
                })
            })
            .collect(),
        Err(error) => return server_error(error),
    };

    contents.sort_by(|left, right| {
        let left_dir = left["isDirectory"].as_bool().unwrap_or(false);
        let right_dir = right["isDirectory"].as_bool().unwrap_or(false);
        match left_dir.cmp(&right_dir).reverse() {
            std::cmp::Ordering::Equal => left["name"]
                .as_str()
                .unwrap_or_default()
                .to_lowercase()
                .cmp(&right["name"].as_str().unwrap_or_default().to_lowercase()),
            other => other,
        }
    });

    let current = resolved.to_string_lossy().to_string();
    let parent = resolved
        .parent()
        .filter(|parent| *parent != resolved)
        .map(|parent| parent.to_string_lossy().to_string())
        .unwrap_or_default();

    Json(json!({ "currentPath": current, "parentPath": parent, "contents": contents }))
        .into_response()
}

pub async fn read(Query(query): Query<std::collections::HashMap<String, String>>) -> Response {
    let Some(file) = query.get("path").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("File path is required.");
    };

    if let Some(response) = reject_remote(&file) {
        return response;
    }

    let resolved = PathBuf::from(git::normalize_path(&file));
    if !resolved.exists() {
        return not_found("File does not exist.");
    }
    if !resolved.is_file() {
        return bad_request("Path is not a file.");
    }

    let bytes = match std::fs::read(&resolved) {
        Ok(bytes) => bytes,
        Err(error) => return server_error(error),
    };

    let read_len = bytes.len().min(MAX_READ_BYTES as usize);
    let buffer = &bytes[..read_len];
    let content = decode_text(buffer);

    Json(json!({ "content": content, "truncated": bytes.len() > read_len })).into_response()
}

/// Decode a buffer using the same BOM and UTF-16 heuristics as `fsRoutes.ts`.
fn decode_text(buffer: &[u8]) -> String {
    if buffer.len() >= 2 && buffer[0] == 0xFF && buffer[1] == 0xFE {
        return decode_utf16le(&buffer[2..]);
    }

    if buffer.len() >= 3 && buffer[0] == 0xEF && buffer[1] == 0xBB && buffer[2] == 0xBF {
        return String::from_utf8_lossy(&buffer[3..]).to_string();
    }

    let limit = buffer.len().min(100);
    let mut nulls_at_odd = 0;
    let mut nulls_at_even = 0;
    for (index, byte) in buffer[..limit].iter().enumerate() {
        if *byte == 0 {
            if index % 2 == 1 {
                nulls_at_odd += 1;
            } else {
                nulls_at_even += 1;
            }
        }
    }

    if nulls_at_odd > 5 && nulls_at_even == 0 {
        return decode_utf16le(buffer);
    }

    String::from_utf8_lossy(buffer).to_string()
}

fn decode_utf16le(bytes: &[u8]) -> String {
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
        .collect();
    String::from_utf16_lossy(&units)
}

/// Parse one `bytes=` range against the file length.
///
/// `None` means "serve the whole file": the header was absent, malformed or
/// asked for multiple ranges, which the HTTP spec allows a server to ignore.
/// `Some(Err(()))` means the range is valid syntax but unsatisfiable, so the
/// caller must answer `416 Range Not Satisfiable`.
fn parse_range(value: &str, total: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = value.trim().strip_prefix("bytes=")?.trim();
    if spec.contains(',') {
        return None;
    }

    let (start, end) = spec.split_once('-')?;
    let start = start.trim();
    let end = end.trim();

    if start.is_empty() {
        let requested: u64 = end.parse().ok()?;
        if requested == 0 || total == 0 {
            return Some(Err(()));
        }
        return Some(Ok((total.saturating_sub(requested), total - 1)));
    }

    let first: u64 = start.parse().ok()?;
    let last = if end.is_empty() {
        total.saturating_sub(1)
    } else {
        end.parse::<u64>().ok()?.min(total.saturating_sub(1))
    };

    if total == 0 || first >= total || last < first {
        return Some(Err(()));
    }

    Some(Ok((first, last)))
}

pub async fn raw(
    Query(query): Query<std::collections::HashMap<String, String>>,
    headers: HeaderMap,
) -> Response {
    let Some(file) = query.get("path").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("File path is required.");
    };

    if let Some(response) = reject_remote(&file) {
        return response;
    }

    let resolved = PathBuf::from(git::normalize_path(&file));
    if !resolved.exists() {
        return not_found("File does not exist.");
    }
    if !resolved.is_file() {
        return bad_request("Path is not a file.");
    }

    let total = match tokio::fs::metadata(&resolved).await {
        Ok(metadata) => metadata.len(),
        Err(error) => return server_error(error),
    };

    let mut handle = match tokio::fs::File::open(&resolved).await {
        Ok(handle) => handle,
        Err(error) => return server_error(error),
    };

    let extension = resolved
        .extension()
        .map(|value| format!(".{}", value.to_string_lossy().to_lowercase()))
        .unwrap_or_default();
    let filename = resolved
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();

    let requested = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_range(value, total));

    let (status, first, length, content_range) = match requested {
        Some(Ok((first, last))) => (
            StatusCode::PARTIAL_CONTENT,
            first,
            last - first + 1,
            Some(format!("bytes {first}-{last}/{total}")),
        ),
        Some(Err(())) => {
            let mut response = StatusCode::RANGE_NOT_SATISFIABLE.into_response();
            let head = response.headers_mut();
            head.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
            if let Ok(value) = HeaderValue::from_str(&format!("bytes */{total}")) {
                head.insert(header::CONTENT_RANGE, value);
            }
            return response;
        }
        None => (StatusCode::OK, 0, total, None),
    };

    if first > 0 {
        if let Err(error) = handle.seek(SeekFrom::Start(first)).await {
            return server_error(error);
        }
    }

    let mut response = (status, Body::from_stream(ReaderStream::new(handle.take(length)))).into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(mime_for(&extension)).unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(value) = HeaderValue::from_str(&length.to_string()) {
        headers.insert(header::CONTENT_LENGTH, value);
    }
    if let Some(content_range) = content_range {
        if let Ok(value) = HeaderValue::from_str(&content_range) {
            headers.insert(header::CONTENT_RANGE, value);
        }
    }
    if let Ok(value) = HeaderValue::from_str(&format!("inline; filename=\"{filename}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    response
}

pub fn mime_for(extension: &str) -> &'static str {
    match extension {
        ".pdf" => "application/pdf",
        ".json" => "application/json",
        ".txt" => "text/plain; charset=utf-8",
        ".html" | ".htm" => "text/html; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".js" | ".mjs" => "application/javascript; charset=utf-8",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".svg" => "image/svg+xml",
        ".ico" => "image/x-icon",
        ".bmp" => "image/bmp",
        ".avif" => "image/avif",
        ".mp4" => "video/mp4",
        ".webm" => "video/webm",
        ".ogv" => "video/ogg",
        ".mov" => "video/quicktime",
        ".mkv" => "video/x-matroska",
        ".mp3" => "audio/mpeg",
        ".wav" => "audio/wav",
        ".ogg" | ".oga" => "audio/ogg",
        ".m4a" => "audio/mp4",
        ".aac" => "audio/aac",
        ".flac" => "audio/flac",
        _ => "application/octet-stream",
    }
}

pub async fn write(
    State(app): State<Arc<AppState>>,
    Json(body): Json<PathBody>,
) -> Response {
    let Some(file) = body.path.filter(|value| !value.is_empty()) else {
        return bad_request("File path is required.");
    };
    let Some(content) = body.content else {
        return bad_request("Content is required.");
    };

    if let Some(response) = reject_remote(&file) {
        return response;
    }

    match std::fs::write(git::normalize_path(&file), content) {
        Ok(()) => {
            invalidate_status_cache(&app);
            Json(json!({ "success": true })).into_response()
        }
        Err(error) => server_error(error),
    }
}

pub async fn delete(
    State(app): State<Arc<AppState>>,
    Query(query): Query<std::collections::HashMap<String, String>>,
    body: axum::body::Bytes,
) -> Response {
    let parsed: Option<PathBody> = if body.is_empty() {
        None
    } else {
        serde_json::from_slice(&body).ok()
    };

    let target = query
        .get("path")
        .cloned()
        .or_else(|| parsed.and_then(|value| value.path))
        .filter(|value| !value.is_empty());

    let Some(target) = target else {
        return bad_request("Path is required.");
    };

    if let Some(response) = reject_remote(&target) {
        return response;
    }

    let resolved = PathBuf::from(git::normalize_path(&target));
    if !resolved.exists() {
        return not_found("Path does not exist.");
    }

    let result = if resolved.is_dir() {
        std::fs::remove_dir_all(&resolved)
    } else {
        std::fs::remove_file(&resolved)
    };

    match result {
        Ok(()) => {
            invalidate_status_cache(&app);
            Json(json!({ "success": true })).into_response()
        }
        Err(error) => server_error(error),
    }
}

pub async fn create(
    State(app): State<Arc<AppState>>,
    Json(body): Json<PathBody>,
) -> Response {
    let Some(target) = body.path.filter(|value| !value.is_empty()) else {
        return bad_request("Path is required.");
    };

    if let Some(response) = reject_remote(&target) {
        return response;
    }

    let resolved = PathBuf::from(git::normalize_path(&target));
    if resolved.exists() {
        return bad_request("Path already exists.");
    }
    if resolved.parent().map(|parent| !parent.exists()).unwrap_or(true) {
        return bad_request("Parent directory does not exist.");
    }

    let result = if body.is_directory.unwrap_or(false) {
        std::fs::create_dir_all(&resolved)
    } else {
        std::fs::write(&resolved, "")
    };

    match result {
        Ok(()) => {
            invalidate_status_cache(&app);
            Json(json!({ "success": true })).into_response()
        }
        Err(error) => server_error(error),
    }
}

pub async fn rename(
    State(app): State<Arc<AppState>>,
    Json(body): Json<PathBody>,
) -> Response {
    let (Some(old_path), Some(new_path)) = (body.old_path, body.new_path) else {
        return bad_request("oldPath and newPath are required.");
    };

    if let Some(response) = reject_remote(&old_path) {
        return response;
    }
    if let Some(response) = reject_remote(&new_path) {
        return response;
    }

    let source = PathBuf::from(git::normalize_path(&old_path));
    let destination = PathBuf::from(git::normalize_path(&new_path));

    if !source.exists() {
        return not_found("Source path does not exist.");
    }
    if destination.exists() {
        return bad_request("Destination path already exists.");
    }
    if destination
        .parent()
        .map(|parent| !parent.exists())
        .unwrap_or(true)
    {
        return bad_request("Parent directory does not exist.");
    }

    match std::fs::rename(&source, &destination) {
        Ok(()) => {
            invalidate_status_cache(&app);
            Json(json!({ "success": true })).into_response()
        }
        Err(error) => server_error(error),
    }
}

pub async fn open_explorer(Json(body): Json<PathBody>) -> Response {
    let Some(target) = body.path.filter(|value| !value.is_empty()) else {
        return bad_request("Path is required.");
    };

    if target.starts_with("ssh://") {
        return Json(json!({ "success": true })).into_response();
    }

    let resolved = PathBuf::from(git::normalize_path(&target));
    if !resolved.exists() {
        return not_found("Path does not exist.");
    }

    let is_directory = resolved.is_dir();
    let spawn = if cfg!(windows) {
        if is_directory {
            Command::new("explorer.exe").arg(&resolved).spawn()
        } else {
            Command::new("explorer.exe")
                .arg(format!("/select,{}", resolved.to_string_lossy()))
                .spawn()
        }
    } else if cfg!(target_os = "macos") {
        if is_directory {
            Command::new("open").arg(&resolved).spawn()
        } else {
            Command::new("open").arg("-R").arg(&resolved).spawn()
        }
    } else {
        Command::new("xdg-open").arg(&resolved).spawn()
    };

    match spawn {
        Ok(_) => Json(json!({ "success": true })).into_response(),
        Err(error) => server_error(error),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_tree(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tline-fs-{}-{}-{}",
            std::process::id(),
            label,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn decodes_bom_and_heuristic_utf16() {
        let utf8_bom = [0xEF, 0xBB, 0xBF, b'h', b'i'];
        assert_eq!(decode_text(&utf8_bom), "hi");

        let mut utf16 = vec![0xFF, 0xFE];
        for unit in "ok".encode_utf16() {
            utf16.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_text(&utf16), "ok");

        // No BOM, nulls only on odd offsets.
        let mut heuristic = Vec::new();
        for unit in "abcdef".encode_utf16() {
            heuristic.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_text(&heuristic), "abcdef");

        assert_eq!(decode_text(b"plain ascii"), "plain ascii");
    }

    #[test]
    fn mime_table_matches_the_typescript_mapping() {
        assert_eq!(mime_for(".png"), "image/png");
        assert_eq!(mime_for(".mp4"), "video/mp4");
        assert_eq!(mime_for(".ts"), "application/octet-stream");
    }

    #[test]
    fn parses_single_byte_ranges() {
        assert_eq!(parse_range("bytes=0-4", 10), Some(Ok((0, 4))));
        assert_eq!(parse_range("bytes=5-", 10), Some(Ok((5, 9))));
        assert_eq!(parse_range("bytes=-3", 10), Some(Ok((7, 9))));
        assert_eq!(parse_range("bytes=8-99", 10), Some(Ok((8, 9))));
        assert_eq!(parse_range(" bytes=0-0 ", 10), Some(Ok((0, 0))));

        assert_eq!(parse_range("bytes=20-30", 10), Some(Err(())));
        assert_eq!(parse_range("bytes=-0", 10), Some(Err(())));
        assert_eq!(parse_range("bytes=0-1,4-5", 10), None);
        assert_eq!(parse_range("items=0-4", 10), None);
        assert_eq!(parse_range("bytes=abc", 10), None);
    }

    #[tokio::test]
    async fn serves_seekable_media_ranges() {
        let root = temp_tree("range");
        let file = root.join("clip.mp4");
        let payload: Vec<u8> = (0u8..10).collect();
        fs::write(&file, &payload).unwrap();

        let query: std::collections::HashMap<String, String> =
            [("path".to_string(), file.to_string_lossy().to_string())]
                .into_iter()
                .collect();

        let full = raw(Query(query.clone()), HeaderMap::new()).await;
        assert_eq!(full.status(), StatusCode::OK);
        assert_eq!(full.headers().get(header::ACCEPT_RANGES).unwrap(), "bytes");
        assert_eq!(full.headers().get(header::CONTENT_LENGTH).unwrap(), "10");
        let body = axum::body::to_bytes(full.into_body(), usize::MAX).await.unwrap();
        assert_eq!(body.as_ref(), &payload[..]);

        let mut headers = HeaderMap::new();
        headers.insert(header::RANGE, HeaderValue::from_static("bytes=2-5"));
        let partial = raw(Query(query.clone()), headers).await;
        assert_eq!(partial.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(partial.headers().get(header::CONTENT_RANGE).unwrap(), "bytes 2-5/10");
        assert_eq!(partial.headers().get(header::ACCEPT_RANGES).unwrap(), "bytes");
        let body = axum::body::to_bytes(partial.into_body(), usize::MAX).await.unwrap();
        assert_eq!(body.as_ref(), &payload[2..=5]);

        let mut headers = HeaderMap::new();
        headers.insert(header::RANGE, HeaderValue::from_static("bytes=-4"));
        let tail = raw(Query(query.clone()), headers).await;
        assert_eq!(tail.status(), StatusCode::PARTIAL_CONTENT);
        let body = axum::body::to_bytes(tail.into_body(), usize::MAX).await.unwrap();
        assert_eq!(body.as_ref(), &payload[6..]);

        let mut headers = HeaderMap::new();
        headers.insert(header::RANGE, HeaderValue::from_static("bytes=40-"));
        let unsatisfiable = raw(Query(query), headers).await;
        assert_eq!(unsatisfiable.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(
            unsatisfiable.headers().get(header::CONTENT_RANGE).unwrap(),
            "bytes */10"
        );

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn writes_reads_renames_and_deletes() {
        let root = temp_tree("crud");
        let file = root.join("a.txt");
        fs::write(&file, "hello").unwrap();
        assert_eq!(decode_text(&fs::read(&file).unwrap()), "hello");

        let renamed = root.join("b.txt");
        fs::rename(&file, &renamed).unwrap();
        assert!(renamed.exists() && !file.exists());

        fs::remove_file(&renamed).unwrap();
        assert!(!renamed.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn normalizes_paths_before_io() {
        let root = temp_tree("normalize");
        let nested = root.join("sub").join("deep.txt");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(&nested, "x").unwrap();

        let messy = format!("{}/sub/../sub/./deep.txt", root.to_string_lossy());
        let resolved = PathBuf::from(git::normalize_path(&messy));
        assert!(resolved.exists(), "{}", resolved.to_string_lossy());
        let _ = fs::remove_dir_all(&root);
    }
}
