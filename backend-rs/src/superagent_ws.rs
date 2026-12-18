//! Agent chat WebSocket bridge.
//!
//! Mirrors the SuperAgent path of `superAgentBridge.ts`: one session-bound socket
//! per console, a single Core SSE subscription relayed to it, and typed client
//! actions (prompt, abort, approvals, answers, explicit resume). Core lifecycle
//! ownership and ACP engines are not implemented here and are reported instead
//! of being faked.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{FromRequestParts, Request, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use crate::AppState;

/// Lifecycle: WS connected, init in progress/acked, SSE connecting/subscribed, ready.
const LIFECYCLE_CONNECTED: u8 = 1;
const LIFECYCLE_INIT: u8 = 2;
const LIFECYCLE_INIT_ACK: u8 = 3;
const LIFECYCLE_SSE_CONNECTING: u8 = 4;
const LIFECYCLE_READY: u8 = 6;

pub async fn entry(State(app): State<Arc<AppState>>, req: Request) -> Response {
    let (mut parts, body) = req.into_parts();
    let is_websocket = parts
        .headers
        .get(axum::http::header::UPGRADE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);

    if !is_websocket {
        let bytes = axum::body::to_bytes(body, 4 * 1024 * 1024)
            .await
            .unwrap_or_default();
        return crate::proxy::superagent_forward(
            app,
            parts.method,
            parts.uri,
            parts.headers,
            bytes,
        )
        .await;
    }

    drop(body);
    let Ok(upgrade) = WebSocketUpgrade::from_request_parts(&mut parts, &()).await else {
        return (StatusCode::BAD_REQUEST, "Invalid WebSocket upgrade").into_response();
    };

    let uri = parts.uri.clone();
    let state = app.clone();
    // Echo the `tline-bearer` subprotocol the renderer offers; a browser
    // rejects an upgrade whose non-empty `Sec-WebSocket-Protocol` request is
    // answered without a matching protocol header.
    let upgrade = upgrade.protocols(["tline-bearer"]);
    upgrade.on_upgrade(move |socket| drive(socket, state, uri))
}

fn query_map(uri: &axum::http::Uri) -> HashMap<String, String> {
    let mut map = HashMap::new();
    if let Some(query) = uri.query() {
        for pair in query.split('&') {
            let mut parts = pair.splitn(2, '=');
            let key = parts.next().unwrap_or_default();
            let value = parts.next().unwrap_or_default();
            map.insert(key.to_string(), crate::query::decode(value));
        }
    }
    map
}

fn valid_session(value: &str) -> bool {
    let mut chars = value.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    first.is_ascii_alphanumeric()
        && value.len() <= 128
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}

fn studio_session(value: &str) -> bool {
    let Some(rest) = value.strip_prefix("studio-") else {
        return false;
    };
    let mut chars = rest.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (7..=121).contains(&rest.len())
        && first.is_ascii_alphanumeric()
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '-'))
}

async fn post_core(
    app: &Arc<AppState>,
    path: &str,
    workspace: &str,
    session: &str,
    body: &Value,
    timeout_ms: u64,
) -> Result<(u16, Value), String> {
    let response = app
        .upstream
        .send_request("POST", path, Some(workspace), Some(session), Some(body), timeout_ms)
        .await
        .map_err(|error| error.to_string())?;

    let status = response.status().as_u16();
    let text = response.text().await.map_err(|error| error.to_string())?;
    let payload = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
    Ok((status, payload))
}

/// `Ok(Some(model))` when an active preset exists, `Ok(None)` when the mode has
/// no configured active preset, `Err` when Core config cannot be read.
async fn active_preset_model(
    app: &Arc<AppState>,
    workspace: &str,
    session: &str,
) -> Result<Option<String>, String> {
    let response = app
        .upstream
        .send_request("GET", "/api/config", Some(workspace), Some(session), None, 3_000)
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err("Core config unavailable".to_string());
    }
    let text = response.text().await.map_err(|error| error.to_string())?;
    let value = serde_json::from_str::<Value>(&text)
        .map_err(|_| "Core config is not JSON".to_string())?;

    let active = value
        .get("activePresetId")
        .and_then(|ids| ids.get("single"))
        .and_then(|id| id.as_str())
        .unwrap_or_default();
    if active.is_empty() {
        return Ok(None);
    }
    let presets = value
        .get("presets")
        .and_then(|presets| presets.get("single"))
        .and_then(|list| list.as_array())
        .cloned()
        .unwrap_or_default();

    let matched = presets.iter().find(|preset| {
        ["id", "name"].iter().any(|key| {
            preset
                .get(key)
                .and_then(|value| value.as_str())
                .map(|value| value.to_lowercase() == active.to_lowercase())
                .unwrap_or(false)
        })
    });

    Ok(matched.map(|preset| {
        preset
            .get("model")
            .and_then(|value| value.as_str())
            .or_else(|| preset.get("modelName").and_then(|value| value.as_str()))
            .unwrap_or_default()
            .to_string()
    }))
}

async fn init_session(app: &Arc<AppState>, workspace: &str, session: &str, resume: bool) -> Result<(), String> {
    let mut body = json!({
        "workspace": workspace,
        "mode": "single",
        "clientMode": "tline",
        "sessionId": session,
    });
    if resume {
        if let Value::Object(map) = &mut body {
            map.insert("resume".to_string(), json!(session));
        }
    }

    let (status, payload) = post_core(app, "/api/init", workspace, session, &body, 30_000).await?;
    if status < 300 && payload.get("success").and_then(|value| value.as_bool()) != Some(false) {
        return Ok(());
    }

    Err(payload
        .get("error")
        .and_then(|value| value.as_str())
        .unwrap_or("Core session initialization failed")
        .to_string())
}

async fn drive(mut socket: WebSocket, app: Arc<AppState>, uri: axum::http::Uri) {
    let query = query_map(&uri);
    let workspace = query
        .get("workspace")
        .cloned()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| {
            std::env::current_dir()
                .map(|dir| dir.to_string_lossy().to_string())
                .unwrap_or_default()
        });
    let session = query.get("sessionId").cloned().unwrap_or_default();
    let studio_profile = query
        .get("agentProfile")
        .map(|value| value.trim().to_lowercase())
        .filter(|value| value == "studio")
        .is_some();

    // A Studio socket must never adopt or abort a normal chat session.
    if studio_profile && !studio_session(&session) {
        let _ = socket
            .send(Message::Text(
                json!({
                    "type": "status",
                    "text": "Studio agent connections require a sessionId starting with 'studio-'.",
                })
                .to_string()
                .into(),
            ))
            .await;
        let _ = socket.send(Message::Close(None)).await;
        return;
    }

    if !valid_session(&session) {
        let _ = socket
            .send(Message::Text(
                json!({ "type": "status", "text": "Open a valid assistant session before using this channel." })
                    .to_string()
                    .into(),
            ))
            .await;
        let _ = socket.send(Message::Close(None)).await;
        return;
    }

    let closed = Arc::new(AtomicBool::new(false));
    let (sse_tx, mut sse_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let frames = sse_tx.clone();
    let permissions: Arc<tokio::sync::Mutex<std::collections::HashMap<String, Value>>> =
        Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::new()));
    let mut acp: Option<Arc<crate::acp_client::AcpSession>> = None;
    let lifecycle = Arc::new(AtomicU8::new(LIFECYCLE_CONNECTED));

    if app.runtime.selected == "testing" && !app.runtime_ownership_verified {
        let _ = socket
            .send(Message::Text(
                json!({
                    "type": "status",
                    "text": "SuperAgent Core ownership could not be verified; refusing to connect this testing session.",
                })
                .to_string()
                .into(),
            ))
            .await;
        let _ = socket.send(Message::Close(None)).await;
        return;
    }

    // Initialize, then keep a single SSE subscription alive.
    {
        let app = app.clone();
        let workspace = workspace.clone();
        let session = session.clone();
        let closed = closed.clone();
        let lifecycle = lifecycle.clone();
        tokio::spawn(async move {
            let mut attempt = 0u32;
            lifecycle.store(LIFECYCLE_INIT, Ordering::Relaxed);
            // Last Core event id per connection: resume instead of replaying the
            // whole journal after an SSE reconnect.
            let last_event: Arc<std::sync::Mutex<Option<String>>> =
                Arc::new(std::sync::Mutex::new(None));

            // Primary only: start Core after the probe proved the port free.
            if app.runtime.selected == "primary" && app.runtime.auto_start_core_allowed {
                if crate::runtime::probe_core_port(app.runtime.core_port).await == "free" {
                    let _ = sse_tx.send(
                        json!({ "type": "status", "text": "Starting the SuperAgent Core..." })
                            .to_string(),
                    );
                    if let Err(error) = crate::superagent_start::ensure_core(&app).await {
                        let _ = sse_tx.send(
                            json!({ "type": "status", "text": format!("Core auto-start failed: {error}") })
                                .to_string(),
                        );
                    }
                }
            }

            loop {
                if closed.load(Ordering::Relaxed) {
                    return;
                }
                match init_session(&app, &workspace, &session, false).await {
                    Ok(()) => break,
                    Err(error) => {
                        attempt += 1;
                        let _ = sse_tx.send(
                            json!({ "type": "status", "text": format!("Core session not ready: {error}") })
                                .to_string(),
                        );
                        if attempt >= 5 {
                            if let Ok(notice) = crate::runtime::classify_reconnect(
                                &session,
                                None,
                                Some(503),
                                false,
                                None,
                            ) {
                                let _ = sse_tx.send(notice.to_string());
                            }
                            break;
                        }
                        tokio::time::sleep(Duration::from_secs(2)).await;
                    }
                }
            }
            lifecycle.store(LIFECYCLE_INIT_ACK, Ordering::Relaxed);

            let mut backoff = 1u32;
            loop {
                if closed.load(Ordering::Relaxed) {
                    return;
                }
                let path = format!(
                    "/api/events?workspace={}&sessionId={}",
                    crate::upstream::encode_component(&workspace),
                    crate::upstream::encode_component(&session)
                );
                let path = match last_event.lock().expect("last event id").clone() {
                    Some(id) => format!(
                        "{path}&lastEventId={}",
                        crate::upstream::encode_component(&id)
                    ),
                    None => path,
                };
                let response = app
                    .upstream
                    .send_request("GET", &path, Some(&workspace), Some(&session), None, 0)
                    .await;
                let probe_status = response.as_ref().ok().map(|response| response.status().as_u16());
                lifecycle.store(
                    if probe_status == Some(200) {
                        LIFECYCLE_READY
                    } else {
                        LIFECYCLE_SSE_CONNECTING
                    },
                    Ordering::Relaxed,
                );

                match response {
                    Ok(response) if response.status().as_u16() == 200 => {
                        backoff = 1;
                        let _ = sse_tx.send(
                            json!({ "type": "status", "text": "Core event stream connected." })
                                .to_string(),
                        );
                        stream_events(response, &sse_tx, &closed, &last_event).await;
                        lifecycle.store(LIFECYCLE_SSE_CONNECTING, Ordering::Relaxed);
                        let _ = sse_tx.send(
                            json!({ "type": "status", "text": "SSE connection ended. Reconnecting..." })
                                .to_string(),
                        );
                    }
                    Ok(response) => {
                        let _ = sse_tx.send(
                            json!({
                                "type": "status",
                                "text": format!("Core event stream refused (HTTP {}).", response.status().as_u16()),
                            })
                            .to_string(),
                        );
                    }
                    Err(error) => {
                        let _ = sse_tx.send(
                            json!({ "type": "status", "text": format!("Core event stream unavailable: {error}") })
                                .to_string(),
                        );
                    }
                }

                if closed.load(Ordering::Relaxed) {
                    return;
                }
                let delay = Duration::from_millis(u64::from(500 * 2u32.pow(backoff.min(6))));
                tokio::time::sleep(delay.min(Duration::from_secs(30))).await;
                backoff = (backoff + 1).min(6);
            }
        });
    }

    loop {
        tokio::select! {
            frame = sse_rx.recv() => {
                let Some(frame) = frame else { break };
                if socket.send(Message::Text(frame.into())).await.is_err() { break }
            }
            inbound = socket.recv() => {
                let Some(Ok(message)) = inbound else { break };
                let text = match message {
                    Message::Text(text) => text.as_str().to_string(),
                    Message::Close(_) => break,
                    _ => continue,
                };
                let Ok(parsed) = serde_json::from_str::<Value>(&text) else { continue };
                handle_action(
                    &mut socket,
                    &app,
                    &workspace,
                    &session,
                    &parsed,
                    &mut acp,
                    &frames,
                    &permissions,
                    &lifecycle,
                )
                .await;
            }
        }
    }

    closed.store(true, Ordering::Relaxed);
    let _ = socket.send(Message::Close(None)).await;
}

#[cfg(test)]
mod tests {
    use super::{find_frame_end, parse_sse_frame, studio_session};

    #[test]
    fn sse_frames_carry_the_authoritative_event_id() {
        let frame = b"id: evt-7\ndata: {\"type\":\"text\",\"content\":\"hi\"}\n\n";
        let (id, payload) = parse_sse_frame(frame).expect("frame");
        assert_eq!(id.as_deref(), Some("evt-7"));
        let value: serde_json::Value = serde_json::from_str(&payload).expect("json payload");
        assert_eq!(value["coreEventId"], "evt-7");
        assert_eq!(value["content"], "hi");
    }

    #[test]
    fn non_json_payloads_keep_their_event_id() {
        let (id, payload) = parse_sse_frame(b"id: 3\ndata: plain text\n\n").expect("frame");
        assert_eq!(id.as_deref(), Some("3"));
        assert_eq!(payload, "plain text");
    }

    #[test]
    fn empty_or_done_frames_are_skipped() {
        assert!(parse_sse_frame(b"id: 9\ndata: [DONE]\n\n").is_none());
        assert!(parse_sse_frame(b"id: 9\ndata:\n\n").is_none());
        assert!(parse_sse_frame(b"id: 4\n\n").is_none());
    }

    #[test]
    fn ids_are_optional_but_payloads_are_not() {
        let (id, payload) = parse_sse_frame(b"data: {\"type\":\"status\"}\n\n").expect("frame");
        assert!(id.is_none());
        assert!(payload.contains("\"status\""));
    }

    #[test]
    fn find_frame_end_splits_at_the_blank_line() {
        assert_eq!(find_frame_end(b"data: one\n\ndata: two\n\n"), Some(11));
        assert_eq!(find_frame_end(b"data: incomplete"), None);
    }

    #[test]
    fn studio_sessions_require_the_prefix_and_shape() {
        assert!(studio_session("studio-abc1234"));
        assert!(studio_session("studio-1abcdef"));
        assert!(!studio_session("studio-"));
        assert!(!studio_session("studio-abc"));
        assert!(!studio_session("studio- abc1234"));
        assert!(!studio_session("session-abc1234"));
        assert!(!studio_session(&format!("studio-{}", "a".repeat(122))));
    }
}

async fn stream_events(
    response: reqwest::Response,
    sink: &tokio::sync::mpsc::UnboundedSender<String>,
    closed: &Arc<AtomicBool>,
    last_event: &Arc<std::sync::Mutex<Option<String>>>,
) {
    use futures_util::StreamExt;

    let mut stream = response.bytes_stream();
    let mut buffer: Vec<u8> = Vec::new();

    while let Some(chunk) = stream.next().await {
        if closed.load(Ordering::Relaxed) {
            return;
        }
        let Ok(chunk) = chunk else { return };
        buffer.extend_from_slice(&chunk);

        while let Some(end) = find_frame_end(&buffer) {
            let frame: Vec<u8> = buffer.drain(..end).collect();
            if let Some((id, payload)) = parse_sse_frame(&frame) {
                if let Some(id) = id {
                    *last_event.lock().expect("last event id") = Some(id);
                }
                if sink.send(payload).is_err() {
                    return;
                }
            }
        }
    }
}

fn find_frame_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(2).position(|pair| pair == b"\n\n").map(|index| index + 2)
}

fn parse_sse_frame(frame: &[u8]) -> Option<(Option<String>, String)> {
    let text = String::from_utf8_lossy(frame);
    let mut id: Option<String> = None;
    let mut data: Option<String> = None;

    for line in text.lines() {
        if let Some(value) = line.strip_prefix("id:") {
            id = Some(value.trim().to_string());
        } else if let Some(value) = line.strip_prefix("data:") {
            data = Some(value.trim().to_string());
        }
    }

    let data = data?;
    if data.is_empty() || data == "[DONE]" {
        return None;
    }

    let id = id.filter(|value| !value.is_empty());
    match id.clone() {
        Some(id) => match serde_json::from_str::<Value>(&data) {
            Ok(mut value) => {
                if let Value::Object(map) = &mut value {
                    map.insert("coreEventId".to_string(), Value::String(id.clone()));
                }
                Some((Some(id), value.to_string()))
            }
            Err(_) => Some((Some(id), data)),
        },
        None => Some((None, data)),
    }
}

async fn send_text(socket: &mut WebSocket, value: Value) {
    let _ = socket.send(Message::Text(value.to_string().into())).await;
}

async fn handle_action(
    socket: &mut WebSocket,
    app: &Arc<AppState>,
    workspace: &str,
    session: &str,
    parsed: &Value,
    acp: &mut Option<Arc<crate::acp_client::AcpSession>>,
    frames: &tokio::sync::mpsc::UnboundedSender<String>,
    permissions: &Arc<tokio::sync::Mutex<std::collections::HashMap<String, Value>>>,
    lifecycle: &Arc<AtomicU8>,
) {
    let action = parsed.get("type").and_then(|value| value.as_str()).unwrap_or_default();

    match action {
        "prompt" => {
            let engine = parsed
                .get("engine")
                .and_then(|value| value.as_str())
                .unwrap_or("superagent");
            if engine != "superagent" {
                let text = parsed.get("text").and_then(|value| value.as_str()).unwrap_or_default();
                if text.trim().is_empty() {
                    send_text(
                        socket,
                        json!({
                            "type": "chat_response",
                            "sessionId": session,
                            "success": false,
                            "result": { "error": "Empty message. Please enter text or attach an image." },
                        }),
                    )
                    .await;
                    return;
                }

                let Some(profile) = crate::acp_registry::get_engine(Some(engine)) else {
                    send_text(
                        socket,
                        json!({
                            "type": "chat_response",
                            "sessionId": session,
                            "success": false,
                            "result": { "error": format!("ACP engine '{engine}' is not registered.") },
                        }),
                    )
                    .await;
                    return;
                };
                if acp.is_none() {
                    match crate::acp_client::AcpSession::connect(
                        &profile,
                        workspace,
                        session,
                        frames.clone(),
                        permissions.clone(),
                    )
                    .await
                    {
                        Ok(connected) => *acp = Some(connected),
                        Err(error) => {
                            send_text(
                                socket,
                                json!({
                                    "type": "chat_response",
                                    "sessionId": session,
                                    "success": false,
                                    "result": { "error": format!("ACP engine '{engine}' error: {error}") },
                                }),
                            )
                            .await;
                            return;
                        }
                    }
                }

                let client = acp.as_ref().expect("acp session");
                match client.prompt(text).await {
                    Ok(()) => {
                        send_text(
                            socket,
                            json!({ "type": "chat_response", "sessionId": session, "success": true }),
                        )
                        .await;
                    }
                    Err(error) => {
                        send_text(
                            socket,
                            json!({
                                "type": "chat_response",
                                "sessionId": session,
                                "success": false,
                                "result": { "error": format!("ACP engine '{engine}' error: {error}") },
                            }),
                        )
                        .await;
                    }
                }
                return;
            }

            // Active preset must exist before the prompt reaches Core, and the
            // model it names decides whether image parts are acceptable.
            if lifecycle.load(Ordering::Relaxed) != LIFECYCLE_READY {
                send_text(
                    socket,
                    json!({
                        "type": "chat_response",
                        "sessionId": session,
                        "success": false,
                        "result": { "error": "Assistant session is not ready yet. Please wait for initialization and stream subscription." },
                    }),
                )
                .await;
                return;
            }
            // Active preset must exist before the prompt reaches Core, and the
            // model it names decides whether image parts are acceptable.
            let model = match active_preset_model(app, workspace, session).await {
                Ok(Some(model)) => Some(model),
                Ok(None) => {
                    send_text(
                        socket,
                        json!({
                            "type": "chat_response",
                            "sessionId": session,
                            "success": false,
                            "result": { "error": "No active model preset selected for single mode. Please select an active preset." },
                        }),
                    )
                    .await;
                    return;
                }
                // Config unreachable: match the warning-only path instead of
                // blocking chat on an auxiliary read.
                Err(_) => None,
            };

            let text = parsed.get("text").and_then(|value| value.as_str()).unwrap_or_default();
            let parts = parsed.get("parts").and_then(|value| value.as_array()).cloned();
            let validation =
                crate::multimodal::validate_input(text, parts.as_deref(), model.as_deref());
            if !validation.valid {
                send_text(
                    socket,
                    json!({
                        "type": "chat_response",
                        "sessionId": session,
                        "success": false,
                        "result": { "error": validation.error.unwrap_or_else(|| "Invalid prompt.".to_string()) },
                    }),
                )
                .await;
                return;
            }

            crate::prompt_history::record(
                &app.upstream,
                workspace,
                validation.clean_history.as_deref().unwrap_or_default(),
            )
            .await;

            let mut body = json!({
                "message": validation.message.unwrap_or_else(|| Value::String(String::new())),
                "sessionId": session,
            });
            if let Value::Object(map) = &mut body {
                for key in ["clientMessageId", "engine", "browserTimeZone"] {
                    if let Some(value) = parsed.get(key) {
                        if !value.is_null() {
                            map.insert(key.to_string(), value.clone());
                        }
                    }
                }
            }

            match post_core(app, "/api/chat", workspace, session, &body, 30_000).await {
                Ok((status, payload)) => {
                    let error = payload.get("error").and_then(|value| value.as_str());
                    if status >= 300 || error.is_some() {
                        send_text(
                            socket,
                            json!({
                                "type": "chat_response",
                                "sessionId": session,
                                "success": false,
                                "result": { "error": error.unwrap_or("Core rejected the prompt.") },
                            }),
                        )
                        .await;
                    } else {
                        send_text(
                            socket,
                            json!({
                                "type": "chat_response",
                                "sessionId": session,
                                "success": true,
                                "result": payload,
                            }),
                        )
                        .await;
                    }
                }
                Err(_) => {
                    // Unknown outcome: never retry the write automatically.
                    if let Ok(notice) =
                        crate::runtime::classify_reconnect(session, None, None, true, None)
                    {
                        send_text(socket, notice).await;
                    }
                    send_text(
                        socket,
                        json!({
                            "type": "chat_response",
                            "sessionId": session,
                            "success": false,
                            "result": { "error": "Prompt write outcome is unknown; do not resend blindly." },
                        }),
                    )
                    .await;
                }
            }
        }
        "abort" => {
            if let Some(client) = acp.as_ref() {
                client.cancel().await;
                send_text(
                    socket,
                    json!({ "type": "status", "text": "Agent execution aborted by user." }),
                )
                .await;
                return;
            }
            let body = json!({ "sessionId": session });
            let _ = post_core(app, "/api/abort", workspace, session, &body, 2_000).await;
            send_text(socket, json!({ "type": "status", "text": "Agent execution aborted by user." })).await;
        }
        "approve_permission" => {
            let permission_id = parsed
                .get("permissionId")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            let approval = parsed.get("approval").cloned().unwrap_or(Value::Bool(false));
            let normalized = if approval.as_str() == Some("always") {
                Value::Bool(true)
            } else {
                approval
            };

            let is_valid_id = !permission_id.is_empty()
                && permission_id.len() <= 128
                && permission_id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-'));
            let valid_decision = normalized.is_boolean() || normalized.as_str() == Some("session");

            if !is_valid_id || !valid_decision {
                send_text(
                    socket,
                    json!({
                        "type": "permission_decision_ack",
                        "sessionId": session,
                        "permissionId": permission_id,
                        "accepted": false,
                        "code": "INVALID_DECISION",
                    }),
                )
                .await;
                return;
            }

            let body = json!({
                "permissionId": permission_id,
                "approval": normalized,
                "sessionId": session,
            });

            // ACP reverse permission requests are answered on the engine's stdio
            // channel before Core is involved.
            if let Some(client) = acp.as_ref() {
                let decision = match &normalized {
                    Value::Bool(true) => "approved",
                    Value::String(value) if value == "session" => "approved_session",
                    _ => "denied",
                };
                if client.respond_permission(permission_id, decision).await {
                    send_text(
                        socket,
                        json!({
                            "type": "permission_decision_ack",
                            "sessionId": session,
                            "permissionId": permission_id,
                            "accepted": true,
                            "code": "ACCEPTED",
                        }),
                    )
                    .await;
                    return;
                }
            }

            let code = match post_core(app, "/api/approve", workspace, session, &body, 10_000).await {
                Ok((200, payload)) if payload.get("success").and_then(|value| value.as_bool()) == Some(true) => "ACCEPTED",
                Ok((404, _)) => "NOT_FOUND",
                Ok((409, _)) => "ALREADY_DECIDED",
                Ok(_) => "CORE_REJECTED",
                Err(_) => "OUTCOME_UNKNOWN",
            };

            send_text(
                socket,
                json!({
                    "type": "permission_decision_ack",
                    "sessionId": session,
                    "permissionId": permission_id,
                    "accepted": code == "ACCEPTED",
                    "code": code,
                }),
            )
            .await;
        }
        "answer_question" => {
            let body = json!({
                "questionId": parsed.get("questionId").cloned().unwrap_or(Value::Null),
                "answer": parsed.get("answer").cloned().unwrap_or(Value::Null),
                "sessionId": session,
            });
            let _ = post_core(app, "/api/answer", workspace, session, &body, 30_000).await;
        }
        "approve_plan" => {
            let decision = if parsed.get("action").and_then(|value| value.as_str()) == Some("approve") {
                "approve"
            } else {
                "reject"
            };
            let body = json!({
                "planId": parsed.get("planId").cloned().unwrap_or(Value::Null),
                "decision": decision,
                "feedback": parsed.get("feedback").cloned().unwrap_or(Value::Null),
                "sessionId": session,
            });
            let _ = post_core(app, "/api/plan/respond", workspace, session, &body, 30_000).await;
        }
        "resume_session" => {
            let approved = parsed.get("approved").and_then(|value| value.as_bool()) == Some(true);
            let requested = parsed.get("sessionId").and_then(|value| value.as_str());
            if !approved || requested != Some(session) {
                if let Ok(notice) =
                    crate::runtime::classify_reconnect(session, None, Some(409), false, None)
                {
                    send_text(socket, notice).await;
                }
                send_text(
                    socket,
                    json!({ "type": "status", "text": "Explicit resume approval is required." }),
                )
                .await;
                return;
            }
            match init_session(app, workspace, session, true).await {
                Ok(()) => {
                    send_text(socket, json!({ "type": "status", "text": "Session resumed." })).await;
                }
                Err(error) => {
                    send_text(
                        socket,
                        json!({ "type": "status", "text": format!("Resume refused: {error}") }),
                    )
                    .await;
                }
            }
        }
        "core_health_probe" => {
            let state = crate::runtime::probe_core_port(app.runtime.core_port).await;
            let status_code = match state {
                "compatible" => Some(200),
                "free" => Some(503),
                _ => Some(409),
            };
            if let Ok(notice) =
                crate::runtime::classify_reconnect(session, None, status_code, false, None)
            {
                send_text(socket, notice).await;
            }
        }
        "acp_switch_model" => {
            let model_id = parsed
                .get("modelId")
                .and_then(|value| value.as_str())
                .unwrap_or_default();
            let text = match acp.as_ref() {
                Some(client) if !model_id.is_empty() => match client.set_model(model_id).await {
                    Ok(()) => format!("Model switched to {model_id}."),
                    Err(error) => format!("Model switch failed: {error}"),
                },
                Some(_) => "No model id was provided.".to_string(),
                None => "No ACP engine session is open.".to_string(),
            };
            send_text(socket, json!({ "type": "status", "text": text })).await;
        }
        "core_start" => {
            let text = match crate::superagent_start::ensure_core(app).await {
                Ok(()) => "The SuperAgent Core is running.".to_string(),
                Err(error) => format!("Core start refused: {error}"),
            };
            send_text(socket, json!({ "type": "status", "text": text })).await;
        }
        _ => {}
    }
}
