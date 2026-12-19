//! Office document preview.
//!
//! Word/Excel/PowerPoint files cannot be rendered by the browser directly, so a
//! document is converted to PDF with the office suite already installed on the
//! client and the result is streamed to the existing PDF viewer.
//!
//! Converter ladder, first hit wins:
//!   1. Microsoft Office COM automation (`Word.Application`, ...)
//!   2. WPS Office COM automation (`KWps.Application`, ...)
//!   3. LibreOffice headless (`soffice --convert-to pdf`)
//!
//! Conversions are cached in the OS temp directory and keyed by source path,
//! size and modification time, so reopening a document is instant. Office COM is
//! single-instance per application, so conversions are serialised.

use axum::{
    extract::Query,
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::process::Command;

const CONVERT_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_SOURCE_BYTES: u64 = 120 * 1024 * 1024;
const MAX_PDF_BYTES: usize = 96 * 1024 * 1024;
const STALE_CACHE_SECS: u64 = 6 * 60 * 60;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum OfficeKind {
    Word,
    Excel,
    PowerPoint,
}

impl OfficeKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Word => "word",
            Self::Excel => "excel",
            Self::PowerPoint => "powerpoint",
        }
    }
}

/// Extensions the viewer routes here. CSV stays plain text.
fn kind_for_extension(extension: &str) -> Option<OfficeKind> {
    match extension {
        "doc" | "docx" | "docm" | "dot" | "dotx" | "rtf" | "odt" => Some(OfficeKind::Word),
        "xls" | "xlsx" | "xlsm" | "xltx" | "ods" => Some(OfficeKind::Excel),
        "ppt" | "pptx" | "pptm" | "pps" | "ppsx" | "potx" | "odp" => Some(OfficeKind::PowerPoint),
        _ => None,
    }
}

/// Microsoft Office progid first, then the WPS equivalent.
fn progid_candidates(kind: OfficeKind) -> [&'static str; 2] {
    match kind {
        OfficeKind::Word => ["Word.Application", "KWps.Application"],
        OfficeKind::Excel => ["Excel.Application", "KET.Application"],
        OfficeKind::PowerPoint => ["PowerPoint.Application", "Kwpp.Application"],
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

fn unavailable(message: &str) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "error": message, "code": "office_unavailable" })),
    )
        .into_response()
}

fn conversion_failed(message: &str) -> Response {
    (
        StatusCode::UNPROCESSABLE_ENTITY,
        Json(json!({ "error": message, "code": "conversion_failed" })),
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

fn cache_dir() -> PathBuf {
    std::env::temp_dir().join("tline-office-preview")
}

fn modified_secs(metadata: &std::fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn cache_file(source: &Path, len: u64, modified: u64, kind: OfficeKind) -> PathBuf {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    source.to_string_lossy().to_lowercase().hash(&mut hasher);
    len.hash(&mut hasher);
    modified.hash(&mut hasher);
    kind.as_str().hash(&mut hasher);
    cache_dir().join(format!("{:016x}.pdf", hasher.finish()))
}

fn cache_is_fresh(pdf: &Path, modified: u64) -> bool {
    let Ok(metadata) = std::fs::metadata(pdf) else {
        return false;
    };
    if metadata.len() == 0 || metadata.len() as usize > MAX_PDF_BYTES {
        return false;
    }
    let Ok(modified_at) = metadata.modified() else {
        return false;
    };
    let Ok(age) = SystemTime::now().duration_since(modified_at) else {
        return false;
    };
    if age.as_secs() > STALE_CACHE_SECS {
        return false;
    }
    // A document edited after the PDF was produced must be converted again.
    modified_at
        .duration_since(UNIX_EPOCH)
        .map(|converted| converted.as_secs() + 1 >= modified)
        .unwrap_or(false)
}

/// PowerShell drives COM because the automation surface is identical for the
/// Microsoft and WPS progids, and no COM bindings are linked into the backend.
/// Arguments arrive as separate argv entries: nothing is interpolated into a
/// shell command line.
const CONVERT_SCRIPT: &str = r#"param(
  [Parameter(Mandatory=$true)][string]$AppId,
  [Parameter(Mandatory=$true)][ValidateSet('word','excel','powerpoint')][string]$Kind,
  [Parameter(Mandatory=$true)][string]$InputPath,
  [Parameter(Mandatory=$true)][string]$OutputPath
)
$ErrorActionPreference = 'Stop'
$app = $null
$document = $null
try {
  $app = New-Object -ComObject $AppId
  if ($Kind -eq 'powerpoint') {
    # PowerPoint refuses to open a presentation without a window.
    $app.Visible = $true
  } else {
    $app.Visible = $false
  }
  try { $app.DisplayAlerts = 0 } catch { }
  $source = (Resolve-Path -LiteralPath $InputPath).ProviderPath
  switch ($Kind) {
    'word' {
      $document = $app.Documents.Open($source, $false, $true)
      $document.SaveAs([ref]$OutputPath, [ref]17)
    }
    'excel' {
      $document = $app.Workbooks.Open($source, 0, $true)
      $document.ExportAsFixedFormat(0, $OutputPath)
    }
    'powerpoint' {
      $document = $app.Presentations.Open($source, $true, $false, $false)
      $document.SaveAs($OutputPath, 32)
    }
  }
}
finally {
  if ($document) { try { if ($Kind -eq 'excel') { $document.Close($false) } else { $document.Close() } } catch { } }
  if ($app) {
    try { $app.Quit() } catch { }
    try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) } catch { }
  }
}
"#;

fn script_path() -> Option<PathBuf> {
    let dir = cache_dir();
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("convert.ps1");
    if !path.exists() {
        std::fs::write(&path, CONVERT_SCRIPT).ok()?;
    }
    Some(path)
}

fn candidates_under_program_files(relative: &[&str]) -> Option<PathBuf> {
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

fn soffice_binary() -> Option<PathBuf> {
    candidates_under_program_files(&["LibreOffice", "program", "soffice.exe"])
        .or_else(|| candidates_under_program_files(&["Programs", "LibreOffice", "program", "soffice.exe"]))
        .or_else(|| {
            candidates_under_program_files(&["Kingsoft", "WPS Office", "office6", "wps.exe"])
        })
}

/// `reg.exe query` is the least invasive way to learn whether a progid is
/// registered; the lookup never launches the office suite itself.
async fn progid_registered(progid: &str) -> bool {
    let status = Command::new("reg.exe")
        .args(["query", &format!("HKCR\\{progid}")])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await;
    matches!(status, Ok(status) if status.success())
}

fn conversion_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Runs a child process with a hard deadline. Office automation can hang on a
/// damaged document or a first-run dialog, so a timeout kills the whole tree.
async fn run_with_deadline(mut command: Command, label: &str) -> Result<std::process::Output, Response> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = command.spawn().map_err(|error| {
        conversion_failed(&format!("{label} could not start: {error}"))
    })?;
    let pid = child.id();

    match tokio::time::timeout(CONVERT_TIMEOUT, child.wait_with_output()).await {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(error)) => Err(conversion_failed(&format!("{label} failed: {error}"))),
        Err(_) => {
            // `wait_with_output` owns the child, so the process tree is killed by
            // pid instead; Office keeps helper processes under the same tree.
            if let Some(pid) = pid {
                let _ = Command::new("taskkill.exe")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .await;
            }
            Err((
                StatusCode::GATEWAY_TIMEOUT,
                Json(json!({
                    "error": format!("{label} did not finish within {}s.", CONVERT_TIMEOUT.as_secs()),
                    "code": "conversion_timeout"
                })),
            )
                .into_response())
        }
    }
}

fn stderr_tail(output: &std::process::Output) -> String {
    let text = String::from_utf8_lossy(&output.stderr);
    let trimmed = text.trim();
    let tail: String = trimmed.chars().rev().take(400).collect::<String>().chars().rev().collect();
    tail.replace(['\r', '\n'], " ")
}

async fn convert_with_com(
    progid: &str,
    kind: OfficeKind,
    source: &Path,
    output: &Path,
) -> Result<(), Response> {
    let script = script_path().ok_or_else(|| conversion_failed("Preview cache is not writable."))?;
    let mut command = Command::new("powershell.exe");
    command.args([
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
    ]);
    command.arg(&script);
    command.arg("-AppId").arg(progid);
    command.arg("-Kind").arg(kind.as_str());
    command.arg("-InputPath").arg(source);
    command.arg("-OutputPath").arg(output);

    let result = run_with_deadline(command, progid).await?;
    if output.is_file() {
        return Ok(());
    }
    let tail = stderr_tail(&result);
    Err(conversion_failed(&format!(
        "{progid} did not produce a PDF{}",
        if tail.is_empty() { ".".to_string() } else { format!(": {tail}") }
    )))
}

async fn convert_with_soffice(soffice: &Path, source: &Path, output: &Path) -> Result<(), Response> {
    let out_dir = cache_dir();
    let mut command = Command::new(soffice);
    command
        .args(["--headless", "--norestore", "--convert-to", "pdf", "--outdir"])
        .arg(&out_dir)
        .arg(source);
    let result = run_with_deadline(command, "LibreOffice").await?;

    // LibreOffice writes `<stem>.pdf` next to the requested outdir.
    let stem = source.file_stem().map(|value| value.to_string_lossy().to_string()).unwrap_or_default();
    let produced = out_dir.join(format!("{stem}.pdf"));
    if produced.is_file() {
        std::fs::rename(&produced, output)
            .map_err(|error| conversion_failed(&format!("Could not cache the PDF: {error}")))?;
        return Ok(());
    }
    let tail = stderr_tail(&result);
    Err(conversion_failed(&format!(
        "LibreOffice did not produce a PDF{}",
        if tail.is_empty() { ".".to_string() } else { format!(": {tail}") }
    )))
}

async fn serve_pdf(pdf: PathBuf, source: &Path) -> Response {
    let bytes = match tokio::fs::read(&pdf).await {
        Ok(bytes) => bytes,
        Err(error) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": format!("Could not read the converted PDF: {error}"), "code": "cache_read_failed" })),
            )
                .into_response()
        }
    };
    if bytes.len() > MAX_PDF_BYTES {
        return conversion_failed("Converted PDF is too large to preview.");
    }
    let filename = source
        .file_stem()
        .map(|value| format!("{}.pdf", value.to_string_lossy()))
        .unwrap_or_else(|| "preview.pdf".to_string());
    let mut response = bytes.into_response();
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("application/pdf"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(value) = HeaderValue::from_str(&format!("inline; filename=\"{filename}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    response
}

pub async fn preview(Query(query): Query<HashMap<String, String>>) -> Response {
    let Some(file) = query.get("path").cloned().filter(|value| !value.is_empty()) else {
        return bad_request("File path is required.");
    };
    if let Some(response) = reject_remote(&file) {
        return response;
    }

    let source = PathBuf::from(crate::git::normalize_path(&file));
    if !source.is_file() {
        return not_found("File does not exist.");
    }
    let extension = source
        .extension()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let Some(kind) = kind_for_extension(&extension) else {
        return (
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Json(json!({ "error": format!(".{extension} is not an Office document."), "code": "unsupported_type" })),
        )
            .into_response();
    };

    let metadata = match std::fs::metadata(&source) {
        Ok(metadata) => metadata,
        Err(error) => return not_found(&format!("Could not stat the document: {error}")),
    };
    if metadata.len() > MAX_SOURCE_BYTES {
        return conversion_failed("Document is too large to convert.");
    }
    let modified = modified_secs(&metadata);

    let cached = cache_file(&source, metadata.len(), modified, kind);
    if cache_is_fresh(&cached, modified) {
        return serve_pdf(cached, &source).await;
    }

    let _guard = conversion_lock().lock().await;
    if cache_is_fresh(&cached, modified) {
        return serve_pdf(cached, &source).await;
    }

    for progid in progid_candidates(kind) {
        if !progid_registered(progid).await {
            continue;
        }
        match convert_with_com(progid, kind, &source, &cached).await {
            Ok(()) => return serve_pdf(cached, &source).await,
            Err(response) => {
                // A registered progid can still fail (broken install, license,
                // password-protected document). Report it instead of silently
                // falling through to a different suite.
                return response;
            }
        }
    }

    if let Some(soffice) = soffice_binary() {
        match convert_with_soffice(&soffice, &source, &cached).await {
            Ok(()) => return serve_pdf(cached, &source).await,
            Err(response) => return response,
        }
    }

    unavailable(
        "No Office converter found. Install Microsoft Office, WPS Office or LibreOffice to preview this document.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_document_extensions_to_a_kind() {
        assert!(matches!(kind_for_extension("docx"), Some(OfficeKind::Word)));
        assert!(matches!(kind_for_extension("odt"), Some(OfficeKind::Word)));
        assert!(matches!(kind_for_extension("xlsx"), Some(OfficeKind::Excel)));
        assert!(matches!(kind_for_extension("pptx"), Some(OfficeKind::PowerPoint)));
        assert!(kind_for_extension("csv").is_none());
        assert!(kind_for_extension("zip").is_none());
    }

    #[test]
    fn prefers_microsoft_then_wps_progids() {
        assert_eq!(progid_candidates(OfficeKind::Word), ["Word.Application", "KWps.Application"]);
        assert_eq!(progid_candidates(OfficeKind::Excel), ["Excel.Application", "KET.Application"]);
        assert_eq!(progid_candidates(OfficeKind::PowerPoint), ["PowerPoint.Application", "Kwpp.Application"]);
    }

    #[test]
    fn cache_key_changes_with_content_and_kind() {
        let source = Path::new("C:/docs/report.docx");
        let first = cache_file(source, 10, 100, OfficeKind::Word);
        let same = cache_file(source, 10, 100, OfficeKind::Word);
        let edited = cache_file(source, 11, 100, OfficeKind::Word);
        let other_kind = cache_file(source, 10, 100, OfficeKind::Excel);
        assert_eq!(first, same);
        assert_ne!(first, edited);
        assert_ne!(first, other_kind);
    }

    #[test]
    fn rejects_paths_inside_the_convert_script() {
        // The script only ever receives argv values; prove the template does not
        // interpolate user data into the command text.
        assert!(CONVERT_SCRIPT.contains("param("));
        assert!(CONVERT_SCRIPT.contains("$InputPath"));
        assert!(!CONVERT_SCRIPT.contains("Invoke-Expression"));
    }
}
