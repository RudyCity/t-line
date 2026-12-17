//! Session history bridge.
//!
//! Ports the read side of `sessionManager.ts`: Core `/api/history*` responses are
//! normalised into the console's session and message shapes, including the title
//! cleaning heuristics, thought/tool extraction, result truncation and pagination.

use std::sync::Arc;

use axum::extract::{Path as AxumPath, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Map, Value};

use crate::AppState;

const NOISE_PREFIXES: [&str; 11] = [
    "[RMemory",
    "[TencentDB",
    "[Emergency",
    "[Context",
    "[System",
    "[memory]",
    "[memory",
    "- [memory]",
    "-[memory]",
    "<relevant-memories>",
    "[EMERGENCY",
];
const NOISE_SUBSTRINGS: [&str; 4] = [
    "Agent Memory Context",
    "Emergency Summary",
    "Context Restoration",
    "[memory]",
];
const GREETINGS: [&str; 12] = [
    "hallo", "hai", "hello", "hi", "hey", "p", "ping", "test", "halo", "bro", "gan", "min",
];
const STOPS: [&str; 14] = [
    "stop", "stop semua", "clear", "exit", "quit", "cancel", "batal", "selesai", "done", "ok",
    "sip", "mantap", "terima kasih", "thanks",
];

fn is_greeting(text: &str) -> bool {
    let lower = text.trim().to_lowercase();
    GREETINGS.contains(&lower.as_str())
        || ["selamat pagi", "selamat siang", "selamat sore", "selamat malam"].contains(&lower.as_str())
}

fn is_stop(text: &str) -> bool {
    let lower = text.trim().to_lowercase();
    STOPS.contains(&lower.as_str()) || lower == "thx"
}

fn is_noise_content(content: &str) -> bool {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return true;
    }
    NOISE_PREFIXES.iter().any(|prefix| trimmed.starts_with(prefix))
        || NOISE_SUBSTRINGS.iter().any(|needle| trimmed.contains(needle))
}

fn strip_xml_tags(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut depth = 0usize;
    for ch in text.chars() {
        match ch {
            '<' => depth += 1,
            '>' if depth > 0 => depth -= 1,
            _ if depth == 0 => out.push(ch),
            _ => {}
        }
    }
    out
}

fn find_ci(haystack: &str, needle: &str) -> Option<usize> {
    crate::text_util::find_ascii_ci(haystack, needle)
}

fn strip_bracket_tags(text: &str) -> String {
    let keywords = ["memory", "sys", "system", "context", "rmemory", "tencentdb", "emergency"];
    let mut out = String::with_capacity(text.len());
    let chars: Vec<char> = text.chars().collect();
    let mut index = 0usize;
    while index < chars.len() {
        if chars[index] == '[' {
            if let Some(close) = chars[index..].iter().position(|ch| *ch == ']') {
                let inner: String = chars[index + 1..index + close].iter().collect();
                let inner_lower = inner.to_lowercase();
                if keywords.iter().any(|keyword| inner_lower.starts_with(keyword)) {
                    index += close + 1;
                    continue;
                }
            }
        }
        out.push(chars[index]);
        index += 1;
    }
    out
}

fn trim_edges(text: &str) -> String {
    let edge = |ch: char| {
        ch.is_whitespace() || "[]-:_|→➔>".contains(ch)
    };
    text.trim_matches(edge).to_string()
}

fn clean_session_title(raw: &str) -> String {
    if raw.trim().is_empty() {
        return "New Chat".to_string();
    }
    let mut text = strip_xml_tags(raw.trim());

    if let Some(index) = find_ci(&text, "[last:") {
        text = text[index + "[last:".len()..].trim_start().to_string();
    }
    if let Some(index) = find_ci(&text, "[first:") {
        if let Some(close) = text[index..].find(']') {
            text = text[index + close + 1..]
                .trim_start_matches(|c: char| c.is_whitespace() || "→➔->".contains(c))
                .to_string();
        }
    }

    let arrow_split = text
        .split("→")
        .flat_map(|part| part.split('➔'))
        .flat_map(|part| part.split("->"))
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>();
    if arrow_split.len() > 1 {
        text = arrow_split
            .iter()
            .find(|part| !is_greeting(part) && !is_stop(part))
            .copied()
            .unwrap_or(arrow_split[0])
            .to_string();
    }

    text = strip_bracket_tags(&text);

    // CLI prompt headers and role prefixes.
    let mut rest = text.as_str();
    let ps_rest = rest.strip_prefix("PS ").or_else(|| rest.strip_prefix("ps "));
    let drive_rest = ps_rest
        .and_then(|value| value.split_once(":\\"))
        .map(|(_, tail)| tail)
        .or_else(|| {
            rest.split_once(":\\").map(|(_, tail)| tail)
        });
    if let Some(tail) = drive_rest {
        if let Some((_, after)) = tail.split_once('>') {
            rest = after.trim_start();
        }
    }
    text = rest.to_string();
    for prefix in ["User:", "Assistant:", "System:", "user:", "assistant:", "system:"] {
        if let Some(tail) = text.strip_prefix(prefix) {
            text = tail.trim_start().to_string();
            break;
        }
    }

    // Leading slash commands.
    while text.starts_with('/') {
        let end = text
            .find(char::is_whitespace)
            .unwrap_or(text.len());
        text = text[end..].trim_start().to_string();
    }

    text = trim_edges(&text);

    let is_path_key = {
        let lower = text.to_lowercase();
        (lower.len() > 2 && lower.starts_with(|c: char| c.is_ascii_alphabetic()) && lower[1..].starts_with(":__"))
            || text.contains("__Documents_Development_")
    };
    if is_path_key {
        let parts: Vec<&str> = text
            .split('_')
            .filter(|part| {
                !part.is_empty()
                    && !["d", "backup", "from", "pc", "asus", "documents", "development"]
                        .contains(&part.to_lowercase().as_str())
                    && !part.chars().all(|c| c.is_ascii_digit())
            })
            .collect();
        text = if parts.is_empty() {
            "Workspace Session".to_string()
        } else {
            parts.join("-")
        };
    }

    if let Some((first, second)) = text.split_once(" - ") {
        let first = first.trim();
        let second = second.trim();
        if !second.is_empty()
            && (first.to_lowercase().contains(&second.to_lowercase())
                || second.len() <= 3
                || (second.len() == 1 && second.chars().all(|c| c.is_ascii_alphanumeric())))
        {
            text = first.to_string();
        } else if !first.is_empty() {
            text = first.to_string();
        }
    }

    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() || collapsed.eq_ignore_ascii_case("new chat") {
        "New Chat".to_string()
    } else {
        collapsed
    }
}

fn extract_clean_user_text(content: &str) -> String {
    let lines: Vec<&str> = content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .filter(|line| {
            !NOISE_PREFIXES.iter().any(|prefix| line.starts_with(prefix))
                && !NOISE_SUBSTRINGS.iter().any(|needle| line.contains(needle))
        })
        .collect();
    let mut text = if lines.is_empty() {
        content.trim().to_string()
    } else {
        lines.join(" ")
    };
    if find_ci(&text, "<user_request>").is_some() {
        text = strip_xml_tags(&text);
    }
    clean_session_title(&text)
}

fn strip_role_prefix(value: &str) -> &str {
    let trimmed = value.trim_start();
    for prefix in ["User:", "Assistant:", "System:"] {
        if let Some(tail) = trimmed.strip_prefix(prefix) {
            return tail.trim_start();
        }
    }
    trimmed
}

fn timestamp_of(value: &Value) -> Option<u64> {
    match value {
        Value::Number(number) => number.as_u64(),
        Value::String(text) => {
            // Accept `YYYY-MM-DDTHH:MM:SS(.sss)?Z` and `YYYY-MM-DD HH:MM:SS` forms.
            let bytes = text.as_bytes();
            if bytes.len() < 19 {
                return None;
            }
            let parse = |range: std::ops::Range<usize>| -> Option<i64> {
                text.get(range)?.parse::<i64>().ok()
            };
            let year = parse(0..4)?;
            let month = parse(5..7)?;
            let day = parse(8..10)?;
            let hour = parse(11..13)?;
            let minute = parse(14..16)?;
            let second = parse(17..19)?;
            Some(civil_to_epoch_ms(year, month, day, hour, minute, second))
        }
        _ => None,
    }
}

/// Days-from-civil (Howard Hinnant) to epoch milliseconds.
fn civil_to_epoch_ms(year: i64, month: i64, day: i64, hour: i64, minute: i64, second: i64) -> u64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    let millis = days * 86_400_000 + hour * 3_600_000 + minute * 60_000 + second * 1_000;
    millis.max(0) as u64
}

fn truncate_result(result: &Value) -> Value {
    match result {
        Value::Null => Value::Null,
        Value::String(text) if text.len() > 10_000 => Value::String(format!(
            "{}\n\n[... Truncated for performance ...]",
                &crate::text_util::truncate_chars(text, 10_000)
        )),
        other => {
            let rendered = other.to_string();
            if rendered.len() > 10_000 {
                Value::String(format!(
                    "{}\n\n[... Truncated for performance ...]",
                    &crate::text_util::truncate_chars(&rendered, 10_000)
                ))
            } else {
                other.clone()
            }
        }
    }
}

fn sessions_for_workspace(payload: &Value) -> Option<(Vec<Value>, bool)> {
    if payload.get("success").and_then(|value| value.as_bool()) != Some(true) {
        return None;
    }
    let sessions = payload.get("sessions")?.as_array()?;
    let mut cleaned = Vec::with_capacity(sessions.len());

    for session in sessions {
        let id = session.get("id").and_then(|value| value.as_str()).unwrap_or_default();
        if id.is_empty() {
            continue;
        }
        let first = session.get("firstChat").and_then(|value| value.as_str()).unwrap_or_default();
        let last = session.get("lastChat").and_then(|value| value.as_str()).unwrap_or_default();
        let clean_first = extract_clean_user_text(strip_role_prefix(first));
        let clean_last = extract_clean_user_text(strip_role_prefix(last));
        let first_line = clean_first.lines().next().unwrap_or_default();
        let last_line = clean_last.lines().next().unwrap_or_default();
        let first_substantive = (!first_line.is_empty() && !is_greeting(first_line)).then_some(first_line);
        let last_substantive = (!last_line.is_empty() && !is_stop(last_line)).then_some(last_line);

        let display_name = session.get("displayName").and_then(|value| value.as_str()).unwrap_or_default();
        let title = session.get("title").and_then(|value| value.as_str()).unwrap_or_default();
        let valid = |candidate: &str| {
            !candidate.is_empty()
                && !is_noise_content(candidate)
                && candidate != id
                && candidate != "New Chat"
                && !candidate.starts_with("sess/")
                && !candidate.starts_with("sess_")
                && !candidate.starts_with("session_")
        };

        let candidate = if valid(display_name) {
            display_name
        } else if valid(title) {
            title
        } else {
            first_substantive
                .or(last_substantive)
                .unwrap_or(if !clean_first.is_empty() { &clean_first } else if !clean_last.is_empty() { &clean_last } else if !display_name.is_empty() { display_name } else { title })
        };

        let mut cleaned_title = clean_session_title(candidate);
        if cleaned_title.chars().count() > 45 {
            cleaned_title = format!("{}...", cleaned_title.chars().take(45).collect::<String>().trim());
        }
        cleaned_title = clean_session_title(&cleaned_title);

        let updated = timestamp_of(session.get("updatedAt").unwrap_or(&Value::Null))
            .or_else(|| timestamp_of(session.get("createdAt").unwrap_or(&Value::Null)))
            .or_else(|| timestamp_of(session.get("lastModified").unwrap_or(&Value::Null)))
            .or_else(|| {
                id.strip_prefix("sess_")
                    .and_then(|rest| rest.split('_').next())
                    .and_then(|digits| digits.parse::<u64>().ok())
            })
            .unwrap_or(0);
        let created = timestamp_of(session.get("createdAt").unwrap_or(&Value::Null)).unwrap_or(updated);

        cleaned.push(json!({
            "id": id,
            "title": cleaned_title,
            "createdAt": created,
            "updatedAt": updated,
        }));
    }

    cleaned.sort_by(|a, b| {
        b.get("updatedAt").and_then(|value| value.as_u64())
            .cmp(&a.get("updatedAt").and_then(|value| value.as_u64()))
    });
    Some((cleaned, payload.get("totalCount").is_some()))
}

fn messages_from_payload(payload: &Value) -> Option<Vec<Value>> {
    if payload.get("success").and_then(|value| value.as_bool()) != Some(true) {
        return None;
    }
    let raw_messages = payload.get("messages")?.as_array()?;
    let mut out = Vec::new();

    for raw in raw_messages {
        let role = raw.get("role").and_then(|value| value.as_str()).unwrap_or("assistant");
        let content = raw
            .get("content")
            .or_else(|| raw.get("text"))
            .and_then(|value| value.as_str())
            .unwrap_or_default();
        if role != "tool" && role != "thought" && is_noise_content(content) {
            continue;
        }
        let timestamp = timestamp_of(
            raw.get("timestamp")
                .or_else(|| raw.get("createdAt"))
                .or_else(|| raw.get("time"))
                .unwrap_or(&Value::Null),
        );
        let stamped = |mut value: Map<String, Value>| {
            if let Some(ts) = timestamp {
                value.insert("timestamp".into(), Value::Number(ts.into()));
            }
            Value::Object(value)
        };

        let thought = raw
            .get("reasoning")
            .or_else(|| raw.get("thought"))
            .or_else(|| raw.get("thinking"))
            .and_then(|value| value.as_str())
            .or(if role == "thought" { Some(content) } else { None });
        if let Some(thought) = thought {
            let mut map = Map::new();
            map.insert("role".into(), Value::String("thought".into()));
            map.insert("text".into(), Value::String(thought.into()));
            out.push(stamped(map));
        }

        if !content.is_empty() && role != "thought" {
            let mapped_role = match role {
                "user" => Some("user"),
                "assistant" => Some("assistant"),
                "system" => Some("system"),
                _ => None,
            };
            if let Some(mapped_role) = mapped_role {
                let mut map = Map::new();
                map.insert("role".into(), Value::String(mapped_role.into()));
                map.insert("text".into(), Value::String(content.into()));
                let value = if mapped_role == "system" {
                    Value::Object(map)
                } else {
                    stamped(map)
                };
                out.push(value);
            }
        }

        let mut tool_name = raw
            .get("toolName")
            .or_else(|| raw.get("name"))
            .or_else(|| raw.get("fn"))
            .and_then(|value| value.as_str())
            .map(str::to_string);
        let tool_calls = raw.get("tool_calls").or_else(|| raw.get("toolCalls"));
        if tool_name.is_none() {
            tool_name = tool_calls
                .and_then(|value| value.as_array())
                .and_then(|list| list.first())
                .and_then(|call| {
                    call.pointer("/function/name")
                        .or_else(|| call.get("name"))
                        .or_else(|| call.get("toolName"))
                })
                .and_then(|value| value.as_str())
                .map(str::to_string);
        }

        let mut args = raw
            .get("args")
            .or_else(|| raw.get("arguments"))
            .cloned()
            .or_else(|| tool_calls.and_then(|value| value.as_array()).and_then(|list| list.first()).and_then(|call| call.get("args").cloned()));
        if args.is_none() {
            if let Some(call) = tool_calls.and_then(|value| value.as_array()).and_then(|list| list.first()) {
                if let Some(raw_args) = call.pointer("/function/arguments").and_then(|value| value.as_str()) {
                    args = Some(serde_json::from_str(raw_args).unwrap_or_else(|_| Value::String(raw_args.into())));
                }
            }
        }
        if let Some(Value::String(text)) = &args {
            if let Ok(parsed) = serde_json::from_str::<Value>(text) {
                args = Some(parsed);
            }
        }

        let raw_result = raw
            .get("result")
            .or_else(|| raw.get("output"))
            .or_else(|| raw.get("toolResult"))
            .cloned()
            .or_else(|| {
                tool_calls
                    .and_then(|value| value.as_array())
                    .and_then(|list| list.first())
                    .and_then(|call| call.get("result").cloned())
            })
            .or_else(|| {
                raw.get("tool_results")
                    .and_then(|value| value.as_array())
                    .and_then(|list| list.first())
                    .map(|first| first.get("result").cloned().unwrap_or_else(|| first.clone()))
            })
            .or_else(|| (role == "tool").then(|| Value::String(content.into())));

        let call_id = raw
            .get("callId")
            .or_else(|| raw.get("id"))
            .or_else(|| raw.get("toolCallId"))
            .cloned()
            .or_else(|| {
                tool_calls
                    .and_then(|value| value.as_array())
                    .and_then(|list| list.first())
                    .and_then(|call| call.get("id").cloned())
            });

        if role == "tool" || tool_name.is_some() || tool_calls.is_some() {
            let resolved = tool_name.unwrap_or_else(|| "tool".to_string());
            let mut map = Map::new();
            map.insert("role".into(), Value::String("tool".into()));
            map.insert("text".into(), Value::String(format!("Tool '{resolved}' completed.")));
            map.insert("toolName".into(), Value::String(resolved));
            map.insert("args".into(), args.unwrap_or_else(|| json!({})));
            map.insert(
                "result".into(),
                raw_result.map(|value| truncate_result(&value)).unwrap_or(Value::Null),
            );
            if let Some(call_id) = call_id {
                map.insert("callId".into(), call_id);
            }
            out.push(Value::Object(map));
        }
    }
    Some(out)
}

fn workspace_of(uri: &axum::http::Uri, headers: &HeaderMap) -> String {
    crate::query::param(uri.query(), "workspace")
        .or_else(|| {
            headers
                .get("x-workspace-path")
                .and_then(|value| value.to_str().ok())
                .map(str::to_string)
        })
        .unwrap_or_default()
}

fn limit_param(uri: &axum::http::Uri, name: &str) -> Option<u32> {
    crate::query::param(uri.query(), name)
        .and_then(|value| value.parse::<i64>().ok())
        .map(|value| value.max(0) as u32)
}

async fn core_json(
    app: &Arc<AppState>,
    method: Method,
    path: &str,
    workspace: &str,
    body: Option<&Value>,
    timeout_ms: u64,
) -> Option<Value> {
    let response = app
        .upstream
        .send_request(
            method.as_str(),
            path,
            (!workspace.is_empty()).then_some(workspace),
            None,
            body,
            timeout_ms,
        )
        .await
        .ok()?;
    let text = response.text().await.ok()?;
    serde_json::from_str(&text).ok()
}

pub async fn list_sessions(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let limit = limit_param(&uri, "limit");
    let offset = limit_param(&uri, "offset");
    let mut path = "/api/history/sessions".to_string();
    let mut params = Vec::new();
    if let Some(limit) = limit {
        params.push(format!("limit={limit}"));
    }
    if let Some(offset) = offset {
        params.push(format!("offset={offset}"));
    }
    if !params.is_empty() {
        path.push('?');
        path.push_str(&params.join("&"));
    }

    let payload = core_json(&app, Method::GET, &path, &workspace, None, 3_000)
        .await
        .unwrap_or_else(|| json!({}));

    let Some((sessions, had_total)) = sessions_for_workspace(&payload) else {
        return Json(json!({ "sessions": [], "totalCount": 0, "hasMore": false })).into_response();
    };
    let total = payload
        .get("totalCount")
        .and_then(|value| value.as_u64())
        .unwrap_or(sessions.len() as u64);
    let safe_offset = offset.unwrap_or(0) as usize;
    let paginated = match (limit, had_total) {
        (Some(limit), false) if limit > 0 => {
            sessions
                .iter()
                .skip(safe_offset)
                .take(limit as usize)
                .cloned()
                .collect::<Vec<_>>()
        }
        _ => sessions.clone(),
    };
    let has_more = payload
        .get("hasMore")
        .and_then(|value| value.as_bool())
        .unwrap_or_else(|| {
            limit
                .map(|limit| (safe_offset as u64 + limit as u64) < total)
                .unwrap_or(false)
        });

    Json(json!({
        "sessions": paginated,
        "totalCount": total,
        "hasMore": has_more,
    }))
    .into_response()
}

pub async fn session_messages(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let limit = limit_param(&uri, "limit");
    let offset = limit_param(&uri, "offset");
    let actual_id = id.split_once("::").map(|(_, rest)| rest).unwrap_or(&id);
    let path = format!(
        "/api/history?sessionId={}",
        crate::upstream::encode_component(actual_id)
    );

    let payload = core_json(&app, Method::GET, &path, &workspace, None, 3_000)
        .await
        .unwrap_or_else(|| json!({}));
    let Some(messages) = messages_from_payload(&payload) else {
        return Json(json!({ "messages": [], "totalCount": 0, "hasMore": false })).into_response();
    };

    let total = messages.len();
    let safe_offset = offset.unwrap_or(0) as usize;
    let paginated = match limit {
        Some(limit) if limit > 0 => {
            let end = total.saturating_sub(safe_offset);
            let start = end.saturating_sub(limit as usize);
            messages[start..end].to_vec()
        }
        _ => messages,
    };
    let has_more = limit
        .map(|limit| total as i64 - safe_offset as i64 - limit as i64 > 0)
        .unwrap_or(false);

    Json(json!({
        "messages": paginated,
        "totalCount": total,
        "hasMore": has_more,
    }))
    .into_response()
}

fn passthrough(result: Option<Value>, fallback: Value, timeout_status: StatusCode) -> Response {
    match result {
        Some(payload) => Json(payload).into_response(),
        None => (timeout_status, Json(fallback)).into_response(),
    }
}

pub async fn create_session(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let result = core_json(&app, Method::POST, "/api/history/session", &workspace, Some(&body), 3_000).await;
    passthrough(result, json!({ "success": false }), StatusCode::OK)
}

pub async fn delete_session(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let path = format!(
        "/api/history/session/{}",
        crate::upstream::encode_component(&id)
    );
    let result = core_json(&app, Method::DELETE, &path, &workspace, None, 3_000).await;
    passthrough(result, json!({ "success": false }), StatusCode::OK)
}

pub async fn export_session(
    State(app): State<Arc<AppState>>,
    AxumPath(id): AxumPath<String>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let format = crate::query::param(uri.query(), "format").unwrap_or_else(|| "json".into());
    let path = format!(
        "/api/history/session/{}/export?format={}",
        crate::upstream::encode_component(&id),
        crate::upstream::encode_component(&format)
    );
    let result = core_json(&app, Method::GET, &path, &workspace, None, 5_000).await;
    passthrough(result, json!({ "error": "Export unavailable" }), StatusCode::OK)
}

pub async fn import_sessions(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let result = core_json(&app, Method::POST, "/api/history/import", &workspace, Some(&body), 5_000).await;
    passthrough(result, json!({ "success": false }), StatusCode::OK)
}

pub async fn search_sessions(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let query = crate::query::param(uri.query(), "q").unwrap_or_default();
    let limit = crate::query::param(uri.query(), "limit").unwrap_or_else(|| "50".into());
    let path = format!(
        "/api/history/search?q={}&limit={}",
        crate::upstream::encode_component(&query),
        crate::upstream::encode_component(&limit)
    );
    let result = core_json(&app, Method::GET, &path, &workspace, None, 3_000).await;
    passthrough(result, json!({ "success": true, "results": [] }), StatusCode::OK)
}

pub async fn release_session(
    State(app): State<Arc<AppState>>,
    uri: axum::http::Uri,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let workspace = workspace_of(&uri, &headers);
    let result = core_json(&app, Method::POST, "/api/session/release", &workspace, Some(&body), 3_000).await;
    passthrough(result, json!({ "success": false }), StatusCode::OK)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titles_drop_noise_prefixes_and_role_headers() {
        assert_eq!(clean_session_title("User: fix the build"), "fix the build");
        assert_eq!(
            clean_session_title("[memory] injected context"),
            "injected context"
        );
        assert_eq!(clean_session_title("<b>hello</b> world"), "hello world");
        assert_eq!(clean_session_title("somethings [memory]"), "somethings");
        assert_eq!(clean_session_title(""), "New Chat");
        assert_eq!(clean_session_title("new chat"), "New Chat");
    }

    #[test]
    fn greeting_and_stop_detection_is_exact() {
        assert!(is_greeting("Halo"));
        assert!(is_greeting("selamat pagi"));
        assert!(!is_greeting("halo dunia"));
        assert!(is_stop("thanks"));
        assert!(!is_stop("stop please now"));
    }

    #[test]
    fn user_text_extraction_filters_noise_lines() {
        let text = extract_clean_user_text(
            "[System] internal\nPlease fix login\n[memory] hidden\n",
        );
        assert_eq!(text, "Please fix login");
    }

    #[test]
    fn sessions_are_cleaned_sorted_and_paginated() {
        let payload = json!({
            "success": true,
            "sessions": [
                { "id": "sess_100_a", "firstChat": "User: hello", "lastChat": "Assistant: hi", "updatedAt": "2026-01-01T00:00:00Z" },
                { "id": "sess_200_b", "firstChat": "User: fix the parser bug now", "updatedAt": "2026-01-02T00:00:00Z" },
                { "id": "sess_300_c", "displayName": "Refactor storage layer", "updatedAt": "2026-01-03T00:00:00Z" }
            ]
        });
        let (sessions, _) = sessions_for_workspace(&payload).expect("sessions");
        assert_eq!(sessions.len(), 3);
        assert_eq!(sessions[0]["title"], "Refactor storage layer");
        assert_eq!(sessions[1]["title"], "fix the parser bug now");
    }

    #[test]
    fn messages_map_thoughts_tools_and_noise() {
        let payload = json!({
            "success": true,
            "messages": [
                { "role": "user", "content": "fix it" },
                { "role": "assistant", "reasoning": "thinking", "content": "done" },
                { "role": "tool", "name": "read_file", "args": "{\"path\":\"x\"}", "result": { "ok": true }, "timestamp": 1700000000000u64 },
                { "role": "system", "content": "[memory] noise" }
            ]
        });
        let messages = messages_from_payload(&payload).expect("messages");
        assert_eq!(messages[0]["role"], "user");
        assert_eq!(messages[1]["role"], "thought");
        assert_eq!(messages[2]["role"], "assistant");
        assert_eq!(messages[3]["role"], "tool");
        assert_eq!(messages[3]["args"]["path"], "x");
    }

    #[test]
    fn long_multibyte_results_truncate_without_panicking() {
        let payload = json!({
            "success": true,
            "messages": [{
                "role": "tool",
                "name": "big",
                "result": "ą".repeat(20_000)
            }]
        });
        let messages = messages_from_payload(&payload).expect("messages");
        let text = messages[0]["result"].as_str().expect("string result");
        assert!(text.chars().count() <= 10_040);
    }
}
