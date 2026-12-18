//! WebSocket PTY multiplexer.
//!
//! Mirrors the message protocol handled by `server.ts` (`init`, `data`,
//! `resize`, `close`, `suspend`, `prewarm`) and the frames it emits (`pid`,
//! `data`, `exit`, `replay`, `re-attached`, `resize_broadcast`).

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};

use crate::terminal::{Session, TerminalManager, DEFAULT_COLS, DEFAULT_ROWS};
use crate::AppState;

pub async fn upgrade(
    State(app): State<Arc<AppState>>,
    Query(query): Query<HashMap<String, String>>,
    headers: axum::http::HeaderMap,
    connect: ConnectInfo<SocketAddr>,
    ws: WebSocketUpgrade,
) -> Response {
    let is_local = connect.0.ip().is_loopback();

    if !is_local {
        let token = query
            .get("token")
            .cloned()
            .or_else(|| subprotocol_token(&headers));

        let authorized = match token {
            Some(token) if token == app.auth.local_bypass_token => false,
            Some(token) => app.auth.verify_token(&token).is_some(),
            None => false,
        };

        if !authorized {
            return (
                StatusCode::UNAUTHORIZED,
                axum::Json(json!({ "error": "Invalid or missing socket token" })),
            )
                .into_response();
        }
    }

    let terminals = app.terminals.clone();
    let preview = app.preview.clone();
    // The renderer offers `tline-bearer` as the first subprotocol. RFC 6455
    // requires the server to echo one of the offered protocols, and browsers
    // fail the handshake outright when a non-empty
    // `Sec-WebSocket-Protocol` request gets no matching response header.
    // `protocols` only selects a name the client actually offered, so a
    // token-less client still gets a clean upgrade without the header.
    let ws = ws.protocols(["tline-bearer"]);
    ws.on_upgrade(move |socket| drive_socket(socket, terminals, preview))
}

/// Accept the `tline-bearer, <token>` subprotocol the renderer sends.
fn subprotocol_token(headers: &axum::http::HeaderMap) -> Option<String> {
    let raw = headers.get("sec-websocket-protocol")?.to_str().ok()?;
    let mut parts = raw.split(',');
    loop {
        let part = parts.next()?.trim();
        if part.eq_ignore_ascii_case("tline-bearer") {
            return parts.next().map(|value| value.trim().to_string());
        }
    }
}

async fn drive_socket(
    mut socket: WebSocket,
    terminals: Arc<TerminalManager>,
    preview: Arc<crate::preview_proxy::PreviewState>,
) {
    let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    let mut subscriptions: HashMap<String, UnboundedSender<String>> = HashMap::new();
    let mut preview_events = preview.subscribe();

    loop {
        tokio::select! {
            event = preview_events.recv() => {
                if let Ok(payload) = event {
                    if socket.send(Message::Text(payload.into())).await.is_err() {
                        break;
                    }
                }
            }
            outbound = out_rx.recv() => {
                let Some(payload) = outbound else { break };
                if socket.send(Message::Text(payload.into())).await.is_err() {
                    break;
                }
            }
            inbound = socket.recv() => {
                let Some(Ok(message)) = inbound else { break };
                let text = match message {
                    Message::Text(text) => text,
                    Message::Close(_) => break,
                    _ => continue,
                };

                let payload: Value = match serde_json::from_str(&text) {
                    Ok(value) => value,
                    Err(_) => continue,
                };

                let kind = payload.get("type").and_then(|value| value.as_str()).unwrap_or_default();
                let id = payload.get("id").and_then(|value| value.as_str()).unwrap_or_default().to_string();
                if id.is_empty() && kind != "ping" {
                    continue;
                }

                match kind {
                    "init" => {
                        handle_init(&payload, &id, &terminals, &out_tx, &mut subscriptions).await;
                    }
                    "data" => {
                        if let (Some(session), Some(data)) = (
                            terminals.get(&id),
                            payload.get("data").and_then(|value| value.as_str()),
                        ) {
                            session.write(data);
                        }
                    }
                    "resize" => {
                        let cols = payload.get("cols").and_then(|value| value.as_u64()).unwrap_or(0) as u16;
                        let rows = payload.get("rows").and_then(|value| value.as_u64()).unwrap_or(0) as u16;
                        if let Some(session) = terminals.get(&id) {
                            if session.resize(cols, rows) {
                                let _ = out_tx.send(
                                    json!({ "type": "resize_broadcast", "id": id, "cols": cols, "rows": rows })
                                        .to_string(),
                                );
                            }
                        }
                    }
                    "close" => {
                        terminals.remove(&id);
                        subscriptions.remove(&id);
                    }
                    "suspend" => {
                        if let Some(sender) = subscriptions.remove(&id) {
                            if let Some(session) = terminals.get(&id) {
                                session.unsubscribe(&sender);
                            }
                        }
                    }
                    "prewarm" => {
                        if let Some(session) = terminals.get(&id) {
                            let _ = out_tx.send(
                                json!({ "type": "pid", "id": id, "pid": session.pid }).to_string(),
                            );
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}

async fn handle_init(
    payload: &Value,
    id: &str,
    terminals: &Arc<TerminalManager>,
    out_tx: &UnboundedSender<String>,
    subscriptions: &mut HashMap<String, UnboundedSender<String>>,
) {
    let cwd = payload.get("cwd").and_then(|value| value.as_str()).unwrap_or_default();
    let cols = payload.get("cols").and_then(|value| value.as_u64()).unwrap_or(DEFAULT_COLS as u64) as u16;
    let rows = payload.get("rows").and_then(|value| value.as_u64()).unwrap_or(DEFAULT_ROWS as u64) as u16;
    let shell_type = payload
        .get("shellType")
        .and_then(|value| value.as_str())
        .unwrap_or("powershell");

    let existing = terminals.get(id).filter(|session| session.is_alive());
    let reattached = existing.is_some();
    let session = match existing {
        Some(session) => {
            session.resize(cols, rows);
            session
        }
        None => match terminals.create(id, cwd, cols, rows, shell_type) {
            Ok(session) => session,
            Err(error) => {
                let _ = out_tx.send(
                    json!({ "type": "error", "id": id, "error": error }).to_string(),
                );
                return;
            }
        },
    };

    // The sender must be the one `subscribe` registered. Storing the socket's
    // own outbound sender here made `unsubscribe` a silent no-op (it compares
    // channels), so every `init` left its predecessor fanning out too and each
    // PTY byte reached the renderer once per accumulated init.
    let (sender, receiver) = session.subscribe();
    if let Some(previous) = subscriptions.insert(id.to_string(), sender) {
        session.unsubscribe(&previous);
    }

    spawn_forwarder(receiver, out_tx.clone());
    attach_replay(&session, id, out_tx.clone(), reattached).await;
}

fn spawn_forwarder(mut receiver: UnboundedReceiver<String>, out_tx: UnboundedSender<String>) {
    tokio::spawn(async move {
        while let Some(payload) = receiver.recv().await {
            if out_tx.send(payload).is_err() {
                break;
            }
        }
    });
}

/// Emit `pid`, then a viewport-first replay and the re-attach marker.
async fn attach_replay(
    session: &Arc<Session>,
    id: &str,
    out_tx: UnboundedSender<String>,
    reattached: bool,
) {
    let _ = out_tx.send(
        json!({ "type": "pid", "id": id, "pid": session.pid }).to_string(),
    );

    if !reattached {
        return;
    }

    let buffer = session.output_buffer();
    if buffer.is_empty() {
        let _ = out_tx.send(json!({ "type": "re-attached", "id": id }).to_string());
        return;
    }

    let mut split = buffer.len().saturating_sub(4000);
    if let Some(offset) = buffer[split..].find('\n') {
        let candidate = split + offset + 1;
        if candidate < buffer.len().saturating_sub(100) {
            split = candidate;
        }
    }

    let (scrollback, viewport) = buffer.split_at(split);
    let _ = out_tx.send(
        json!({ "type": "replay", "id": id, "data": viewport, "isViewport": true }).to_string(),
    );

    if !scrollback.is_empty() {
        let scrollback = scrollback.to_string();
        let id = id.to_string();
        let delayed = out_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let _ = delayed.send(
                json!({ "type": "replay", "id": id, "data": scrollback, "isScrollback": true })
                    .to_string(),
            );
        });
    }

    let _ = out_tx.send(json!({ "type": "re-attached", "id": id }).to_string());
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init_payload(id: &str) -> Value {
        json!({
            "type": "init",
            "id": id,
            "cwd": "",
            "cols": 80,
            "rows": 24,
            "shellType": if cfg!(windows) { "cmd" } else { "bash" },
        })
    }

    /// The renderer sends `init` again on resume, refresh and every reconnect.
    /// Each repeat must replace the subscription; leaving the old one attached
    /// delivered every PTY byte once per init (visible as doubled keystrokes).
    #[tokio::test]
    async fn repeated_init_keeps_a_single_subscription() {
        let terminals = Arc::new(TerminalManager::new());
        let (out_tx, _out_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        let mut subscriptions = HashMap::new();

        for _ in 0..3 {
            handle_init(&init_payload("dup"), "dup", &terminals, &out_tx, &mut subscriptions).await;
        }

        let session = terminals.get("dup").expect("session must exist");
        assert_eq!(
            session.subscriber_count(),
            1,
            "three inits must leave one fan-out target, not three"
        );
        assert_eq!(subscriptions.len(), 1, "one bookkeeping entry per socket");

        terminals.remove("dup");
    }

    /// A second socket re-attaching to a live session is the case that needs a
    /// replay, so the session must be able to fan out to it as well.
    #[tokio::test]
    async fn a_second_socket_still_subscribes() {
        let terminals = Arc::new(TerminalManager::new());
        let (tx_a, _rx_a) = tokio::sync::mpsc::unbounded_channel::<String>();
        let (tx_b, _rx_b) = tokio::sync::mpsc::unbounded_channel::<String>();
        let mut subs_a = HashMap::new();
        let mut subs_b = HashMap::new();

        handle_init(&init_payload("shared"), "shared", &terminals, &tx_a, &mut subs_a).await;
        handle_init(&init_payload("shared"), "shared", &terminals, &tx_b, &mut subs_b).await;

        let session = terminals.get("shared").expect("session must exist");
        assert_eq!(
            session.subscriber_count(),
            2,
            "each socket keeps its own subscription"
        );

        terminals.remove("shared");
    }
}
