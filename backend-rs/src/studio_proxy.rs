//! Studio / Motion proxy.
//!
//! Ports `studioProxy.ts`: a closed route and method allowlist, registered-local-
//! workspace enforcement, a SuperAgent trusted-directory handshake (cached per
//! process), documented query filters only, bounded upload sizes and streamed
//! responses including `/events` SSE and ranged artefacts.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, HeaderMap, Method, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::AppState;

fn hex(value: &str, len: usize) -> bool {
    value.len() == len && value.chars().all(|c| c.is_ascii_hexdigit())
}

fn slug(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (2..=64).contains(&value.len())
        && first.is_ascii_lowercase()
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn project_id(value: &str) -> bool {
    ["studio-", "motion-"]
        .iter()
        .any(|prefix| value.strip_prefix(prefix).map(|rest| hex(rest, 20)).unwrap_or(false))
}

fn job_id(value: &str) -> bool {
    ["studiojob-", "motionjob-"]
        .iter()
        .any(|prefix| value.strip_prefix(prefix).map(|rest| hex(rest, 24)).unwrap_or(false))
}

fn codejob_id(value: &str) -> bool {
    value.strip_prefix("codejob-").map(|rest| hex(rest, 24)).unwrap_or(false)
}

fn codevideo_name(value: &str) -> bool {
    value
        .strip_prefix("codevideo-")
        .and_then(|rest| rest.strip_suffix(".mp4"))
        .map(|rest| hex(rest, 24))
        .unwrap_or(false)
}

fn asset_name(value: &str) -> bool {
    value.strip_prefix("asset-").map(|rest| hex(rest, 64)).unwrap_or(false)
}

fn audio_name(value: &str) -> bool {
    value.strip_prefix("audio-").map(|rest| hex(rest, 64)).unwrap_or(false)
}

fn project_suffix(rest: &str) -> bool {
    matches!(
        rest,
        "edits" | "render" | "revise" | "presets" | "presets/preview" | "effects"
            | "effects/preview" | "effect-stack" | "effect-stack/preview" | "resize"
            | "resize/preview" | "upscale" | "upscale/preview" | "upscale/targets"
            | "history" | "history/restore" | "templates" | "templates/preview" | "variants"
            | "beat-sync" | "beat-sync/preview" | "particles" | "particles/preview"
            | "typography" | "typography/preview" | "bundle" | "vectorize" | "mockup"
            | "chart" | "player" | "preview" | "quality" | "vision-review" | "vision-repair"
            | "captions.srt" | "code.html" | "code.tsx" | "code.editable.tsx"
    )
}

fn frames_png(rest: &str) -> bool {
    let Some(name) = rest.strip_prefix("frames/") else {
        return false;
    };
    name.strip_suffix(".png")
        .map(|digits| (1..=6).contains(&digits.len()) && digits.chars().all(|c| c.is_ascii_digit()))
        .unwrap_or(false)
}

fn permitted(route: &str) -> bool {
    match route {
        "/" | "/projects" | "/scheduler" | "/generate" | "/supervisor" | "/storage"
        | "/queue-recovery" | "/presets" | "/templates" | "/brand-kit" | "/effects" | "/assets"
        | "/audio" | "/palettes" | "/mockups" | "/saas-promo" | "/trace-image" | "/events"
        | "/tline-bridge" | "/jobs" | "/code-to-video" | "/code-to-video/jobs" => return true,
        _ => {}
    }

    if let Some(rest) = route.strip_prefix("/presets/").or_else(|| route.strip_prefix("/effects/")) {
        return !rest.contains('/') && slug(rest);
    }
    if let Some(rest) = route.strip_prefix("/assets/") {
        return asset_name(rest);
    }
    if let Some(rest) = route.strip_prefix("/audio/") {
        return match rest.split_once('/') {
            Some((name, "waveform")) => audio_name(name),
            Some(_) => false,
            None => audio_name(rest),
        };
    }
    if matches!(route, "/storyboard/plan" | "/storyboard/preview" | "/storyboard/render") {
        return true;
    }
    if let Some(rest) = route.strip_prefix("/projects/") {
        if let Some((id, tail)) = rest.split_once('/') {
            return project_id(id) && (project_suffix(tail) || frames_png(tail));
        }
        return project_id(rest);
    }
    if let Some(rest) = route.strip_prefix("/jobs/") {
        if let Some((id, tail)) = rest.split_once('/') {
            if !job_id(id) {
                return false;
            }
            return matches!(tail, "cancel" | "recovery" | "artifact" | "upscale" | "exports/gif" | "exports/webm");
        }
        return job_id(rest);
    }
    if let Some(rest) = route.strip_prefix("/code-to-video/jobs/") {
        if let Some(id) = rest.strip_suffix("/cancel") {
            return codejob_id(id);
        }
        return codejob_id(rest);
    }
    if let Some(rest) = route.strip_prefix("/code-videos/") {
        return codevideo_name(rest);
    }
    false
}

fn project_code_route(route: &str) -> bool {
    let Some(rest) = route.strip_prefix("/projects/") else {
        return false;
    };
    let Some((id, tail)) = rest.split_once('/') else {
        return false;
    };
    project_id(id) && matches!(tail, "code.html" | "code.tsx" | "code.editable.tsx")
}

pub fn allowed_route(method: &str, route: &str) -> bool {
    if !permitted(route) {
        return false;
    }
    let project_tail_read_forbidden = route
        .strip_prefix("/projects/")
        .and_then(|rest| rest.split_once('/'))
        .map(|(_, tail)| {
            matches!(
                tail,
                "beat-sync" | "beat-sync/preview" | "particles" | "particles/preview"
                    | "typography" | "typography/preview" | "vectorize" | "mockup" | "chart"
                    | "variants" | "history/restore" | "vision-review" | "vision-repair"
                    | "edits" | "render" | "revise" | "presets" | "effects" | "effect-stack"
                    | "resize" | "templates" | "upscale"
            )
        })
        .unwrap_or(false);

    match method {
        "GET" => {
            !route.starts_with("/storyboard/")
                && !project_tail_read_forbidden
                && route != "/generate"
                && route != "/saas-promo"
                && route != "/trace-image"
                && route != "/code-to-video"
                && !route.ends_with("/cancel")
        }
        "HEAD" => {
            route.ends_with("/artifact")
                || route.strip_prefix("/assets/").map(asset_name).unwrap_or(false)
                || route.strip_prefix("/audio/").map(audio_name).unwrap_or(false)
                || route.strip_prefix("/code-videos/").map(codevideo_name).unwrap_or(false)
        }
        "POST" => {
            matches!(
                route,
                "/projects" | "/generate" | "/saas-promo" | "/trace-image" | "/code-to-video"
                    | "/code-to-video/jobs" | "/storyboard/plan" | "/storyboard/preview"
                    | "/storyboard/render" | "/assets" | "/audio" | "/brand-kit"
            ) || route.ends_with("/bundle")
                || route.ends_with("/variants")
                || route.ends_with("/history/restore")
                || route.ends_with("/vision-review")
                || route.ends_with("/vision-repair")
                || route.ends_with("/edits")
                || route.ends_with("/render")
                || route.ends_with("/revise")
                || route.ends_with("/cancel")
                || route.ends_with("/upscale")
                || project_tail_read_forbidden
        }
        _ => false,
    }
}

fn resolver_cache() -> &'static Mutex<HashSet<String>> {
    static CACHE: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashSet::new()))
}

fn normalized_local_path(input: &str) -> Option<String> {
    if input.is_empty() || input.to_lowercase().starts_with("ssh:") || input.to_lowercase().starts_with("chain:") {
        return None;
    }
    let path = PathBuf::from(input);
    let resolved = std::fs::canonicalize(&path).ok()?;
    if !resolved.is_dir() {
        return None;
    }
    let text = resolved.to_string_lossy().to_string();
    Some(if cfg!(windows) { text.to_lowercase() } else { text })
}

fn is_registered_workspace(app: &AppState, requested: &str) -> bool {
    let Some(wanted) = normalized_local_path(requested) else {
        return false;
    };
    crate::workspaces::load_registry(app)
        .iter()
        .filter_map(|config| normalized_local_path(&config.path))
        .any(|registered| registered == wanted)
}

async fn ensure_workspace_trusted(
    app: &Arc<AppState>,
    workspace: &str,
    resolved: &Path,
) -> Result<(), String> {
    let key = format!(
        "{}:{}",
        app.runtime.core_port,
        if cfg!(windows) {
            resolved.to_string_lossy().to_lowercase()
        } else {
            resolved.to_string_lossy().to_string()
        }
    );
    if resolver_cache().lock().expect("studio trust cache").contains(&key) {
        return Ok(());
    }
    let _ = workspace;
    let payload = json!({ "path": resolved.to_string_lossy() });
    let response = app
        .upstream
        .send_request(
            "POST",
            "/api/config/trusted-directory",
            Some(&resolved.to_string_lossy()),
            None,
            Some(&payload),
            5_000,
        )
        .await
        .map_err(|error| error.to_string())?;
    if response.status().as_u16() != 200 {
        return Err(format!("trust rejected ({})", response.status().as_u16()));
    }
    resolver_cache().lock().expect("studio trust cache").insert(key);
    Ok(())
}

fn query_value(uri: &Uri, name: &str) -> Option<String> {
    crate::query::param(uri.query(), name)
}

fn json_error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

pub async fn proxy(
    State(app): State<Arc<AppState>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let path = uri.path();
    let (route, base) = if let Some(rest) = path.strip_prefix("/api/superagent/studio") {
        (if rest.is_empty() { "/" } else { rest }, "/api/studio")
    } else if let Some(rest) = path.strip_prefix("/api/superagent/motion") {
        (if rest.is_empty() { "/" } else { rest }, "/api/motion")
    } else {
        return json_error(StatusCode::NOT_FOUND, "Studio route not found");
    };

    if !allowed_route(method.as_str(), route) {
        return json_error(StatusCode::NOT_FOUND, "Studio route not found");
    }

    let query_workspace = query_value(&uri, "workspace").unwrap_or_default();
    let header_workspace = headers
        .get("x-workspace-path")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    if query_workspace.is_empty() && header_workspace.is_empty() {
        return json_error(StatusCode::BAD_REQUEST, "Studio workspace is required");
    }
    if !query_workspace.is_empty()
        && !header_workspace.is_empty()
        && query_workspace != header_workspace
    {
        return json_error(StatusCode::BAD_REQUEST, "Conflicting Studio workspace identifiers");
    }
    let workspace = if query_workspace.is_empty() { header_workspace } else { query_workspace };

    if !is_registered_workspace(&app, &workspace) {
        return json_error(
            StatusCode::FORBIDDEN,
            "Workspace is not registered as a local T-Line workspace",
        );
    }
    let Some(resolved) = std::fs::canonicalize(&workspace).ok() else {
        return json_error(
            StatusCode::FORBIDDEN,
            "Workspace is not registered as a local T-Line workspace",
        );
    };
    if ensure_workspace_trusted(&app, &workspace, &resolved).await.is_err() {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Could not authorize the selected workspace in SuperAgent",
        );
    }

    let body_value = if matches!(method.as_str(), "POST" | "PUT" | "PATCH") {
        let limit = match route {
            "/audio" => 3_000_000,
            "/assets" => 1_600_000,
            "/code-to-video" | "/code-to-video/jobs" => 3_000_000,
            _ => 1_000_000,
        };
        if body.len() > limit {
            return json_error(StatusCode::PAYLOAD_TOO_LARGE, "Studio JSON payload too large");
        }
        match serde_json::from_slice::<Value>(&body) {
            Ok(value) => Some(value),
            Err(_) => return json_error(StatusCode::BAD_REQUEST, "Studio JSON body required"),
        }
    } else {
        None
    };

    let mut query = format!("workspace={}", crate::upstream::encode_component(&workspace));
    if method.as_str() == "GET" && route == "/effects" {
        for key in ["limit", "offset", "category", "q", "targetKind", "tag"] {
            if let Some(value) = query_value(&uri, key) {
                if value.len() > 120 {
                    return json_error(
                        StatusCode::BAD_REQUEST,
                        &format!("Invalid Studio effects filter: {key}"),
                    );
                }
                query.push('&');
                query.push_str(key);
                query.push('=');
                query.push_str(&crate::upstream::encode_component(&value));
            }
        }
    }
    if method.as_str() == "GET" && project_code_route(route) {
        if let Some(trigger) = query_value(&uri, "trigger") {
            if !["autoplay", "scroll", "click", "hover"].contains(&trigger.as_str()) {
                return json_error(StatusCode::BAD_REQUEST, "Invalid Studio code trigger");
            }
            query.push_str("&trigger=");
            query.push_str(&crate::upstream::encode_component(&trigger));
        }
    }

    let target = format!(
        "{base}{}{}?{query}",
        if route == "/" { "" } else { route },
        if route.contains('?') { "&" } else { "" }
    );
    let target = target.replace("?&", "?");

    let timeout_ms = if route == "/events" {
        0
    } else if matches!(
        route,
        "/generate" | "/saas-promo" | "/trace-image" | "/code-to-video"
    ) || route.ends_with("/bundle")
        || route.contains("/upscale")
        || matches!(route, "/storyboard/plan" | "/storyboard/render")
        || route.ends_with("/revise")
        || route.contains("/exports/")
        || route.ends_with("/vision-review")
        || route.ends_with("/vision-repair")
    {
        120_000
    } else {
        30_000
    };

    let mut extra: Vec<(&str, &str)> = Vec::new();
    let range_owned;
    if matches!(method.as_str(), "GET" | "HEAD")
        && (route.ends_with("/artifact") || route.strip_prefix("/code-videos/").map(codevideo_name).unwrap_or(false))
    {
        if let Some(range) = headers.get(header::RANGE).and_then(|value| value.to_str().ok()) {
            if range.len() <= 120 {
                range_owned = range.to_string();
                extra.push(("range", &range_owned));
            }
        }
    }

    let response = app
        .upstream
        .send_custom(
            method.as_str(),
            &target,
            Some(&workspace),
            None,
            body_value.as_ref(),
            timeout_ms,
            &extra,
        )
        .await;

    let response = match response {
        Ok(response) => response,
        Err(_) => {
            return json_error(
                StatusCode::BAD_GATEWAY,
                "SuperAgent Studio upstream unavailable",
            )
        }
    };

    let status =
        StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = response.headers().clone();
    let mut out = if method.as_str() == "HEAD" {
        Body::empty().into_response()
    } else {
        Body::from_stream(response.bytes_stream()).into_response()
    };
    *out.status_mut() = status;

    for name in [
        "content-type",
        "content-range",
        "accept-ranges",
        "etag",
        "cache-control",
        "x-content-type-options",
    ] {
        if let Some(value) = upstream_headers.get(name) {
            if let Ok(header_value) = axum::http::HeaderValue::from_bytes(value.as_bytes()) {
                out.headers_mut()
                    .insert(axum::http::HeaderName::from_bytes(name.as_bytes()).unwrap(), header_value);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_documented_studio_routes_only() {
        assert!(permitted("/"));
        assert!(permitted("/projects"));
        assert!(permitted("/events"));
        assert!(permitted("/projects/studio-0123456789abcdef0123"));
        assert!(permitted("/projects/studio-0123456789abcdef0123/render"));
        assert!(permitted("/projects/motion-0123456789abcdef0123/frames/12.png"));
        assert!(!permitted("/assets/asset-"));
        assert!(permitted(&format!("/assets/asset-{}", "a".repeat(64))));
        assert!(permitted("/jobs/studiojob-0123456789abcdef01234567/artifact"));
        assert!(permitted("/code-videos/codevideo-0123456789abcdef01234567.mp4"));
        assert!(!permitted("/shell"));
        assert!(!permitted("/projects/not-a-project"));
        assert!(!permitted(&format!("/assets/asset-{}", "z".repeat(64))));
    }

    #[test]
    fn method_rules_match_the_previous_contract() {
        assert!(allowed_route("GET", "/projects"));
        assert!(!allowed_route("GET", "/generate"));
        assert!(allowed_route("POST", "/generate"));
        assert!(!allowed_route("DELETE", "/projects"));
        assert!(allowed_route("POST", "/projects/studio-0123456789abcdef0123/render"));
        assert!(!allowed_route("GET", "/projects/studio-0123456789abcdef0123/render"));
        assert!(allowed_route("GET", "/projects/studio-0123456789abcdef0123/code.html"));
        assert!(allowed_route("HEAD", "/jobs/studiojob-0123456789abcdef01234567/artifact"));
    }
}
