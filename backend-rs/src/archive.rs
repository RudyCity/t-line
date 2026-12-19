//! Archive browsing for ZIP and RAR.
//!
//! Entries are listed and read in memory; nothing is ever extracted into a
//! directory on disk, so a malicious archive cannot traverse paths or overwrite
//! files. ZIP is parsed natively. RAR needs the WinRAR (`UnRAR.exe`) or 7-Zip
//! (`7z.exe`) binary that is already installed on the client.

use axum::{
    extract::Query,
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Serialize;
use serde_json::json;
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

const MAX_ENTRIES: usize = 5000;
const MAX_ENTRY_BYTES: usize = 5 * 1024 * 1024;
const LIST_TIMEOUT: Duration = Duration::from_secs(20);
const READ_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ArchiveEntry {
    pub name: String,
    pub size: Option<u64>,
    pub packed: Option<u64>,
    pub is_dir: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ArchiveFormat {
    Zip,
    Rar,
    SevenZip,
    Tar,
    TarGz,
    Gzip,
}

/// Detection uses the whole file name because `.tar.gz` has two suffixes.
fn format_for_name(name: &str) -> Option<ArchiveFormat> {
    let lower = name.to_lowercase();
    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        return Some(ArchiveFormat::TarGz);
    }
    match lower.rsplit_once('.').map(|(_, extension)| extension)? {
        "zip" => Some(ArchiveFormat::Zip),
        "rar" => Some(ArchiveFormat::Rar),
        "7z" => Some(ArchiveFormat::SevenZip),
        "tar" => Some(ArchiveFormat::Tar),
        "gz" => Some(ArchiveFormat::Gzip),
        _ => None,
    }
}

fn format_label(format: ArchiveFormat) -> &'static str {
    match format {
        ArchiveFormat::Zip => "zip",
        ArchiveFormat::Rar => "rar",
        ArchiveFormat::SevenZip => "7z",
        ArchiveFormat::Tar => "tar",
        ArchiveFormat::TarGz => "tar.gz",
        ArchiveFormat::Gzip => "gz",
    }
}

fn bad_request(message: &str) -> Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({ "error": message, "code": "invalid_request" })),
    )
        .into_response()
}

fn not_found(message: &str) -> Response {
    (
        StatusCode::NOT_FOUND,
        Json(json!({ "error": message, "code": "not_found" })),
    )
        .into_response()
}

fn unsupported(message: &str) -> Response {
    (
        StatusCode::UNSUPPORTED_MEDIA_TYPE,
        Json(json!({ "error": message, "code": "unsupported_type" })),
    )
        .into_response()
}

fn tool_unavailable(message: &str) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "error": message, "code": "archive_tool_unavailable" })),
    )
        .into_response()
}

fn entry_too_large(message: &str) -> Response {
    (
        StatusCode::PAYLOAD_TOO_LARGE,
        Json(json!({ "error": message, "code": "entry_too_large" })),
    )
        .into_response()
}

/// Entry names never reach the filesystem, but rejecting absolute paths, drive
/// letters, `..` segments and option-like names keeps a future extraction path
/// safe and stops tool switches from being smuggled through the argument.
fn safe_entry_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('-') || name.starts_with('@') {
        return false;
    }
    if name.starts_with('/') || name.starts_with('\\') || name.contains(':') {
        return false;
    }
    let normalized = name.replace('\\', "/");
    !normalized.split('/').any(|segment| segment == ".." || segment == ".")
}

fn archive_path(raw: &str) -> Result<PathBuf, Response> {
    if raw.starts_with("ssh://") {
        return Err((
            StatusCode::NOT_IMPLEMENTED,
            Json(json!({ "error": "Remote workspace paths are not supported by this build." })),
        )
            .into_response());
    }
    let path = PathBuf::from(crate::git::normalize_path(raw));
    if !path.is_file() {
        return Err(not_found("Archive does not exist."));
    }
    Ok(path)
}

fn tool_candidates(relative: &[&str]) -> Option<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for key in ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(value) = std::env::var_os(key) {
            roots.push(PathBuf::from(value));
        }
    }
    for root in roots {
        let candidate = relative.iter().fold(root, |path, part| path.join(part));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn unrar_binary() -> Option<PathBuf> {
    tool_candidates(&["WinRAR", "UnRAR.exe"])
        .or_else(|| tool_candidates(&["Programs", "WinRAR", "UnRAR.exe"]))
}

fn seven_zip_binary() -> Option<PathBuf> {
    tool_candidates(&["7-Zip", "7z.exe"])
}

async fn run_tool(mut command: Command, label: &str, timeout: Duration) -> Result<std::process::Output, Response> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = command
        .spawn()
        .map_err(|error| tool_unavailable(&format!("{label} could not start: {error}")))?;
    match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(error)) => Err(tool_unavailable(&format!("{label} failed: {error}"))),
        Err(_) => Err((
            StatusCode::GATEWAY_TIMEOUT,
            Json(json!({ "error": format!("{label} timed out."), "code": "archive_timeout" })),
        )
            .into_response()),
    }
}

// ── ZIP (native) ──────────────────────────────────────────────

fn list_zip(path: &Path) -> Result<(Vec<ArchiveEntry>, bool), String> {
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|error| error.to_string())?;
    let total = archive.len();
    let mut entries = Vec::with_capacity(total.min(MAX_ENTRIES));
    for index in 0..total.min(MAX_ENTRIES) {
        let entry = archive.by_index(index).map_err(|error| error.to_string())?;
        entries.push(ArchiveEntry {
            name: entry.name().to_string(),
            size: Some(entry.size()),
            packed: Some(entry.compressed_size()),
            is_dir: entry.is_dir(),
        });
    }
    Ok((entries, total > MAX_ENTRIES))
}

fn read_zip_entry(path: &Path, name: &str) -> Result<Vec<u8>, Response> {
    let file = std::fs::File::open(path)
        .map_err(|error| not_found(&format!("Could not open the archive: {error}")))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|error| bad_request(&format!("The ZIP archive could not be read: {error}")))?;
    let mut entry = archive
        .by_name(name)
        .map_err(|_| not_found("Entry not found in the archive."))?;
    let mut buffer = Vec::new();
    entry
        .by_ref()
        .take(MAX_ENTRY_BYTES as u64 + 1)
        .read_to_end(&mut buffer)
        .map_err(|error| bad_request(&format!("Entry could not be read: {error}")))?;
    if buffer.len() > MAX_ENTRY_BYTES {
        return Err(entry_too_large("Entry is larger than the 5 MB preview limit."));
    }
    Ok(buffer)
}

// ── RAR (WinRAR / 7-Zip) ─────────────────────────────────────

/// Parses `unrar lt -c-` output: blank-line separated records of `Field: value`.
fn parse_unrar_lt(text: &str) -> Vec<ArchiveEntry> {
    let mut entries: Vec<ArchiveEntry> = Vec::new();
    let mut current: Option<ArchiveEntry> = None;

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if let Some(entry) = current.take() {
                entries.push(entry);
            }
            continue;
        }
        let Some((field, value)) = trimmed.split_once(':') else {
            continue;
        };
        let value = value.trim();
        match field.trim().to_ascii_lowercase().as_str() {
            "name" => {
                if let Some(entry) = current.take() {
                    entries.push(entry);
                }
                current = Some(ArchiveEntry {
                    name: value.to_string(),
                    size: None,
                    packed: None,
                    is_dir: false,
                });
            }
            "type" => {
                if let Some(entry) = current.as_mut() {
                    entry.is_dir = value.to_ascii_lowercase().starts_with("dir");
                }
            }
            "size" => {
                if let Some(entry) = current.as_mut() {
                    entry.size = value.parse().ok();
                }
            }
            "packed size" => {
                if let Some(entry) = current.as_mut() {
                    entry.packed = value.parse().ok();
                }
            }
            _ => {}
        }
    }
    if let Some(entry) = current {
        entries.push(entry);
    }
    entries
}

/// Parses `7z l -slt` output; the first block describes the archive itself.
fn parse_7z_slt(text: &str) -> Vec<ArchiveEntry> {
    let mut blocks: Vec<Vec<(String, String)>> = Vec::new();
    let mut block: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        // 7-Zip separates the archive header from the entries with a dashed rule.
        let separator = trimmed.is_empty() || (trimmed.len() >= 3 && trimmed.chars().all(|c| c == '-'));
        if separator {
            if !block.is_empty() {
                blocks.push(std::mem::take(&mut block));
            }
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            block.push((key.trim().to_ascii_lowercase(), value.trim().to_string()));
        }
    }
    if !block.is_empty() {
        blocks.push(block);
    }

    blocks
        .into_iter()
        .skip(1)
        .filter_map(|fields| {
            let get = |name: &str| fields.iter().find(|(key, _)| key == name).map(|(_, value)| value.clone());
            let name = get("path")?;
            if name.is_empty() {
                return None;
            }
            let is_dir = get("folder").map(|value| value == "+").unwrap_or(false)
                || get("attributes").map(|value| value.to_ascii_uppercase().starts_with('D')).unwrap_or(false);
            Some(ArchiveEntry {
                name,
                size: get("size").and_then(|value| value.parse().ok()),
                packed: get("packed size").and_then(|value| value.parse().ok()),
                is_dir,
            })
        })
        .collect()
}

async fn list_rar(path: &Path) -> Result<(Vec<ArchiveEntry>, bool), Response> {
    if let Some(unrar) = unrar_binary() {
        let mut command = Command::new(unrar);
        command.args(["lt", "-c-"]).arg(path);
        let output = run_tool(command, "UnRAR", LIST_TIMEOUT).await?;
        if !output.status.success() {
            return Err(bad_request("The RAR archive could not be read. It may be encrypted or damaged."));
        }
        let entries = parse_unrar_lt(&String::from_utf8_lossy(&output.stdout));
        let truncated = entries.len() > MAX_ENTRIES;
        return Ok((entries.into_iter().take(MAX_ENTRIES).collect(), truncated));
    }
    if let Some(seven) = seven_zip_binary() {
        let mut command = Command::new(seven);
        command.args(["l", "-slt"]).arg(path);
        let output = run_tool(command, "7-Zip", LIST_TIMEOUT).await?;
        if !output.status.success() {
            return Err(bad_request("The RAR archive could not be read. It may be encrypted or damaged."));
        }
        let entries = parse_7z_slt(&String::from_utf8_lossy(&output.stdout));
        let truncated = entries.len() > MAX_ENTRIES;
        return Ok((entries.into_iter().take(MAX_ENTRIES).collect(), truncated));
    }
    Err(tool_unavailable(
        "Reading RAR needs WinRAR or 7-Zip installed on this client. ZIP archives work without it.",
    ))
}

async fn read_streaming_entry(mut command: Command, label: &str) -> Result<Vec<u8>, Response> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| tool_unavailable(&format!("{label} could not start: {error}")))?;
    let Some(mut stdout) = child.stdout.take() else {
        return Err(tool_unavailable("The archive tool produced no output."));
    };

    let mut buffer = Vec::new();
    let read = async {
        let mut limited = (&mut stdout).take(MAX_ENTRY_BYTES as u64 + 1);
        limited.read_to_end(&mut buffer).await
    };
    match tokio::time::timeout(READ_TIMEOUT, read).await {
        Ok(Ok(_)) => {}
        Ok(Err(error)) => return Err(bad_request(&format!("Entry could not be read: {error}"))),
        Err(_) => {
            let _ = child.kill().await;
            return Err((
                StatusCode::GATEWAY_TIMEOUT,
                Json(json!({ "error": "Reading the entry timed out.", "code": "archive_timeout" })),
            )
                .into_response());
        }
    }
    let _ = child.wait().await;
    if buffer.len() > MAX_ENTRY_BYTES {
        return Err(entry_too_large("Entry is larger than the 5 MB preview limit."));
    }
    if buffer.is_empty() {
        return Err(bad_request(
            "The entry is empty, encrypted, or could not be read by the archive tool.",
        ));
    }
    Ok(buffer)
}

async fn read_rar_entry(path: &Path, name: &str) -> Result<Vec<u8>, Response> {
    let (command, label) = if let Some(unrar) = unrar_binary() {
        let mut command = Command::new(unrar);
        command.args(["p", "-inul"]).arg(path).arg(name);
        (command, "UnRAR")
    } else if let Some(seven) = seven_zip_binary() {
        let mut command = Command::new(seven);
        command.args(["x", "-so", "-y"]).arg(path).arg(name);
        (command, "7-Zip")
    } else {
        return Err(tool_unavailable(
            "Reading RAR needs WinRAR or 7-Zip installed on this client.",
        ));
    };
    read_streaming_entry(command, label).await
}

async fn list_seven_zip(path: &Path) -> Result<(Vec<ArchiveEntry>, bool), Response> {
    let Some(seven) = seven_zip_binary() else {
        return Err(tool_unavailable(
            "Reading 7Z needs 7-Zip installed on this client. ZIP, TAR and GZIP work without it.",
        ));
    };
    let mut command = Command::new(seven);
    command.args(["l", "-slt"]).arg(path);
    let output = run_tool(command, "7-Zip", LIST_TIMEOUT).await?;
    if !output.status.success() {
        return Err(bad_request("The 7Z archive could not be read. It may be encrypted or damaged."));
    }
    let entries = parse_7z_slt(&String::from_utf8_lossy(&output.stdout));
    let truncated = entries.len() > MAX_ENTRIES;
    Ok((entries.into_iter().take(MAX_ENTRIES).collect(), truncated))
}

async fn read_seven_zip_entry(path: &Path, name: &str) -> Result<Vec<u8>, Response> {
    let Some(seven) = seven_zip_binary() else {
        return Err(tool_unavailable("Reading 7Z needs 7-Zip installed on this client."));
    };
    let mut command = Command::new(seven);
    command.args(["x", "-so", "-y"]).arg(path).arg(name);
    read_streaming_entry(command, "7-Zip").await
}

fn tar_reader(path: &Path, gzip: bool) -> Result<Box<dyn Read>, String> {
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    Ok(if gzip {
        Box::new(flate2::read::GzDecoder::new(file))
    } else {
        Box::new(file)
    })
}

fn tar_entries(path: &Path, gzip: bool) -> Result<(Vec<ArchiveEntry>, bool), String> {
    let reader = tar_reader(path, gzip)?;
    let mut archive = tar::Archive::new(reader);
    let mut entries = Vec::new();
    let mut truncated = false;
    for item in archive.entries().map_err(|error| error.to_string())? {
        if entries.len() >= MAX_ENTRIES {
            truncated = true;
            break;
        }
        let item = item.map_err(|error| error.to_string())?;
        let name = item
            .path()
            .map_err(|error| error.to_string())?
            .to_string_lossy()
            .to_string();
        entries.push(ArchiveEntry {
            name,
            size: item.header().size().ok(),
            packed: None,
            is_dir: item.header().entry_type().is_dir(),
        });
    }
    Ok((entries, truncated))
}

fn read_tar_entry(path: &Path, gzip: bool, name: &str) -> Result<Vec<u8>, Response> {
    let reader = tar_reader(path, gzip)
        .map_err(|error| bad_request(&format!("The TAR archive could not be read: {error}")))?;
    let mut archive = tar::Archive::new(reader);
    let entries = archive
        .entries()
        .map_err(|error| bad_request(&format!("The TAR archive could not be read: {error}")))?;
    for item in entries {
        let mut item =
            item.map_err(|error| bad_request(&format!("Entry could not be read: {error}")))?;
        let entry_name = item
            .path()
            .map_err(|error| bad_request(&format!("Entry could not be read: {error}")))?
            .to_string_lossy()
            .to_string();
        if entry_name != name {
            continue;
        }
        let mut buffer = Vec::new();
        item.by_ref()
            .take(MAX_ENTRY_BYTES as u64 + 1)
            .read_to_end(&mut buffer)
            .map_err(|error| bad_request(&format!("Entry could not be read: {error}")))?;
        if buffer.len() > MAX_ENTRY_BYTES {
            return Err(entry_too_large("Entry is larger than the 5 MB preview limit."));
        }
        return Ok(buffer);
    }
    Err(not_found("Entry not found in the archive."))
}

fn gzip_entry_name(path: &Path) -> Result<String, String> {
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let decoder = flate2::read::GzDecoder::new(file);
    let name = decoder
        .header()
        .and_then(|header| header.filename())
        .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| {
            path.file_stem()
                .map(|value| value.to_string_lossy().to_string())
                .unwrap_or_else(|| "decompressed.bin".to_string())
        });
    Ok(name.trim_start_matches("./").to_string())
}

fn list_gzip(path: &Path) -> Result<(Vec<ArchiveEntry>, bool), String> {
    let name = gzip_entry_name(path)?;
    Ok((
        vec![ArchiveEntry {
            name,
            size: None,
            packed: None,
            is_dir: false,
        }],
        false,
    ))
}

fn read_gzip_entry(path: &Path, name: &str) -> Result<Vec<u8>, Response> {
    let listed = gzip_entry_name(path)
        .map_err(|error| bad_request(&format!("The GZIP file could not be read: {error}")))?;
    if listed != name {
        return Err(not_found("Entry not found in the archive."));
    }
    let reader = tar_reader(path, true)
        .map_err(|error| bad_request(&format!("The GZIP file could not be read: {error}")))?;
    let mut buffer = Vec::new();
    reader
        .take(MAX_ENTRY_BYTES as u64 + 1)
        .read_to_end(&mut buffer)
        .map_err(|error| bad_request(&format!("The GZIP stream could not be read: {error}")))?;
    if buffer.len() > MAX_ENTRY_BYTES {
        return Err(entry_too_large("Entry is larger than the 5 MB preview limit."));
    }
    Ok(buffer)
}

// ── Routes ───────────────────────────────────────────────────

pub async fn list(Query(query): Query<HashMap<String, String>>) -> Response {
    let Some(raw) = query.get("path").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("Archive path is required.");
    };
    let path = match archive_path(&raw) {
        Ok(path) => path,
        Err(response) => return response,
    };
    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    let Some(format) = format_for_name(&file_name) else {
        return unsupported(&format!(
            "{file_name} is not a supported archive (ZIP, RAR, 7Z, TAR, TAR.GZ, GZ)."
        ));
    };

    let (entries, truncated) = match format {
        ArchiveFormat::Zip => {
            let path = path.clone();
            match tokio::task::spawn_blocking(move || list_zip(&path)).await {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => return bad_request(&format!("The ZIP archive could not be read: {error}")),
                Err(error) => return bad_request(&format!("The archive reader failed: {error}")),
            }
        }
        ArchiveFormat::Rar => match list_rar(&path).await {
            Ok(result) => result,
            Err(response) => return response,
        },
        ArchiveFormat::SevenZip => match list_seven_zip(&path).await {
            Ok(result) => result,
            Err(response) => return response,
        },
        ArchiveFormat::Tar | ArchiveFormat::TarGz => {
            let gzip = matches!(format, ArchiveFormat::TarGz);
            let label = if gzip { "TAR.GZ" } else { "TAR" };
            let path = path.clone();
            match tokio::task::spawn_blocking(move || tar_entries(&path, gzip)).await {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => {
                    return bad_request(&format!("The {label} archive could not be read: {error}"))
                }
                Err(error) => return bad_request(&format!("The archive reader failed: {error}")),
            }
        }
        ArchiveFormat::Gzip => {
            let path = path.clone();
            match tokio::task::spawn_blocking(move || list_gzip(&path)).await {
                Ok(Ok(result)) => result,
                Ok(Err(error)) => {
                    return bad_request(&format!("The GZIP file could not be read: {error}"))
                }
                Err(error) => return bad_request(&format!("The archive reader failed: {error}")),
            }
        }
    };

    Json(json!({
        "format": format_label(format),
        "truncated": truncated,
        "entries": entries,
    }))
    .into_response()
}

pub async fn read_entry(Query(query): Query<HashMap<String, String>>) -> Response {
    let Some(raw) = query.get("path").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("Archive path is required.");
    };
    let Some(name) = query.get("entry").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("Entry name is required.");
    };
    if !safe_entry_name(&name) {
        return bad_request("Unsafe archive entry name.");
    }

    let path = match archive_path(&raw) {
        Ok(path) => path,
        Err(response) => return response,
    };
    let file_name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_default();
    let Some(format) = format_for_name(&file_name) else {
        return unsupported(&format!(
            "{file_name} is not a supported archive (ZIP, RAR, 7Z, TAR, TAR.GZ, GZ)."
        ));
    };

    let bytes = match format {
        ArchiveFormat::Zip => {
            let path = path.clone();
            let name = name.clone();
            match tokio::task::spawn_blocking(move || read_zip_entry(&path, &name)).await {
                Ok(Ok(bytes)) => bytes,
                Ok(Err(response)) => return response,
                Err(error) => return bad_request(&format!("The archive reader failed: {error}")),
            }
        }
        ArchiveFormat::Rar => match read_rar_entry(&path, &name).await {
            Ok(bytes) => bytes,
            Err(response) => return response,
        },
        ArchiveFormat::SevenZip => match read_seven_zip_entry(&path, &name).await {
            Ok(bytes) => bytes,
            Err(response) => return response,
        },
        ArchiveFormat::Tar | ArchiveFormat::TarGz => {
            let gzip = matches!(format, ArchiveFormat::TarGz);
            let path = path.clone();
            let name = name.clone();
            match tokio::task::spawn_blocking(move || read_tar_entry(&path, gzip, &name)).await {
                Ok(Ok(bytes)) => bytes,
                Ok(Err(response)) => return response,
                Err(error) => return bad_request(&format!("The archive reader failed: {error}")),
            }
        }
        ArchiveFormat::Gzip => {
            let path = path.clone();
            let name = name.clone();
            match tokio::task::spawn_blocking(move || read_gzip_entry(&path, &name)).await {
                Ok(Ok(bytes)) => bytes,
                Ok(Err(response)) => return response,
                Err(error) => return bad_request(&format!("The archive reader failed: {error}")),
            }
        }
    };

    let entry_extension = name
        .rsplit_once('.')
        .map(|(_, suffix)| format!(".{}", suffix.to_lowercase()))
        .unwrap_or_default();
    let mut response = bytes.into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(crate::fs::mime_for(&entry_extension))
            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn detects_every_supported_archive_format() {
        assert!(matches!(format_for_name("bundle.zip"), Some(ArchiveFormat::Zip)));
        assert!(matches!(format_for_name("bundle.rar"), Some(ArchiveFormat::Rar)));
        assert!(matches!(format_for_name("bundle.7z"), Some(ArchiveFormat::SevenZip)));
        assert!(matches!(format_for_name("bundle.tar"), Some(ArchiveFormat::Tar)));
        assert!(matches!(format_for_name("bundle.tar.gz"), Some(ArchiveFormat::TarGz)));
        assert!(matches!(format_for_name("bundle.tgz"), Some(ArchiveFormat::TarGz)));
        assert!(matches!(format_for_name("notes.txt.gz"), Some(ArchiveFormat::Gzip)));
        assert!(format_for_name("bundle.bz2").is_none());
        assert!(format_for_name("bundle").is_none());
    }

    fn write_tar<W: Write>(writer: W) -> W {
        let payload = b"hello tar";
        let mut builder = tar::Builder::new(writer);
        let mut header = tar::Header::new_gnu();
        header.set_size(payload.len() as u64);
        header.set_mode(0o644);
        header.set_mtime(0);
        header.set_cksum();
        builder
            .append_data(&mut header, "docs/hello.txt", &payload[..])
            .expect("append tar entry");
        builder.into_inner().expect("finish tar")
    }

    #[test]
    fn lists_and_reads_plain_tar() {
        let dir = std::env::temp_dir().join("tline-tar-test");
        std::fs::create_dir_all(&dir).expect("temp dir");
        let archive_path = dir.join("sample.tar");
        let file = std::fs::File::create(&archive_path).expect("create tar");
        write_tar(file);

        let (entries, truncated) = tar_entries(&archive_path, false).expect("list tar");
        assert!(!truncated);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "docs/hello.txt");
        assert_eq!(entries[0].size, Some(9));

        let bytes = match read_tar_entry(&archive_path, false, "docs/hello.txt") {
            Ok(bytes) => bytes,
            Err(_) => panic!("tar entry should be readable"),
        };
        assert_eq!(bytes, b"hello tar");
        let _ = std::fs::remove_file(&archive_path);
    }

    #[test]
    fn lists_and_reads_tar_gz() {
        let dir = std::env::temp_dir().join("tline-targz-test");
        std::fs::create_dir_all(&dir).expect("temp dir");
        let archive_path = dir.join("sample.tar.gz");
        let file = std::fs::File::create(&archive_path).expect("create tar.gz");
        let encoder = flate2::write::GzEncoder::new(file, flate2::Compression::default());
        let encoder = write_tar(encoder);
        encoder.finish().expect("finish gzip");

        let (entries, _) = tar_entries(&archive_path, true).expect("list tar.gz");
        assert_eq!(entries[0].name, "docs/hello.txt");

        let bytes = match read_tar_entry(&archive_path, true, "docs/hello.txt") {
            Ok(bytes) => bytes,
            Err(_) => panic!("tar.gz entry should be readable"),
        };
        assert_eq!(bytes, b"hello tar");
        let _ = std::fs::remove_file(&archive_path);
    }

    #[test]
    fn exposes_and_reads_a_single_gzip_stream() {
        let dir = std::env::temp_dir().join("tline-gzip-test");
        std::fs::create_dir_all(&dir).expect("temp dir");
        let archive_path = dir.join("notes.gz");
        {
            let file = std::fs::File::create(&archive_path).expect("create gz");
            let mut encoder = flate2::write::GzEncoder::new(file, flate2::Compression::default());
            encoder.write_all(b"gzip payload").expect("write gzip");
            encoder.finish().expect("finish gzip");
        }

        let (entries, _) = list_gzip(&archive_path).expect("list gz");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "notes");
        assert!(!entries[0].is_dir);

        let bytes = match read_gzip_entry(&archive_path, "notes") {
            Ok(bytes) => bytes,
            Err(_) => panic!("gzip stream should be readable"),
        };
        assert_eq!(bytes, b"gzip payload");
        assert!(read_gzip_entry(&archive_path, "other.bin").is_err());
        let _ = std::fs::remove_file(&archive_path);
    }

    #[test]
    fn rejects_traversal_and_option_like_entries() {
        assert!(safe_entry_name("docs/report.txt"));
        assert!(safe_entry_name("a/b/c.png"));
        assert!(!safe_entry_name("../secret.txt"));
        assert!(!safe_entry_name("a/../../b"));
        assert!(!safe_entry_name("/etc/passwd"));
        assert!(!safe_entry_name("C:/Windows/win.ini"));
        assert!(!safe_entry_name("-switch"));
        assert!(!safe_entry_name("@list.txt"));
        assert!(!safe_entry_name(""));
    }

    #[test]
    fn parses_unrar_technical_listing() {
        let fixture = "Name: docs\nType: Directory\nSize: 0\n\nName: docs/report.txt\nType: File\nSize: 42\nPacked size: 30\n";
        let entries = parse_unrar_lt(fixture);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "docs");
        assert!(entries[0].is_dir);
        assert_eq!(entries[1].name, "docs/report.txt");
        assert_eq!(entries[1].size, Some(42));
        assert_eq!(entries[1].packed, Some(30));
        assert!(!entries[1].is_dir);
    }

    #[test]
    fn parses_7z_machine_listing_and_skips_archive_block() {
        let fixture = "Path = C:\\a.zip\nType = zip\n----------\nPath = docs\nFolder = +\nSize = 0\n\nPath = docs/a.txt\nSize = 12\nPacked Size = 10\nAttributes = A\n";
        let entries = parse_7z_slt(fixture);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].name, "docs");
        assert!(entries[0].is_dir);
        assert_eq!(entries[1].name, "docs/a.txt");
        assert_eq!(entries[1].size, Some(12));
    }

    #[test]
    fn lists_and_reads_a_zip_without_extracting() {
        let dir = std::env::temp_dir().join("tline-archive-test");
        std::fs::create_dir_all(&dir).expect("temp dir");
        let archive_path = dir.join("sample.zip");
        {
            let file = std::fs::File::create(&archive_path).expect("create zip");
            let mut writer = zip::ZipWriter::new(file);
            let options = zip::write::SimpleFileOptions::default();
            writer.start_file("hello.txt", options).expect("start file");
            writer.write_all(b"hello t-line").expect("write entry");
            writer.finish().expect("finish zip");
        }

        let (entries, truncated) = list_zip(&archive_path).expect("list");
        assert!(!truncated);
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "hello.txt");

        let bytes = read_zip_entry(&archive_path, "hello.txt").expect("read entry");
        assert_eq!(bytes, b"hello t-line");

        let _ = std::fs::remove_file(&archive_path);
    }
}
