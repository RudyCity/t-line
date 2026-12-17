//! Universal ACP engine client (stdio JSON-RPC 2.0).
//!
//! Mirrors `superAgentAcpClient.ts` + the event mapping of
//! `superAgentAcpBridgeAdapter.ts`: `initialize`, `session/new`,
//! `session/prompt`, `session/cancel`, `session/set_model`, reverse
//! `session/request_permission`, and `session/update` notifications translated to
//! the `agent_event` frames the console already understands.

use std::collections::HashMap;
use std::process::Stdio;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex as StdMutex;
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot, Mutex};

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, Value>>>>>;
type Permissions = Arc<Mutex<HashMap<String, Value>>>;

pub struct AcpSession {
    stdin: Mutex<tokio::process::ChildStdin>,
    pending: Pending,
    permissions: Permissions,
    next_id: AtomicU64,
    session_id: StdMutex<String>,
    frames: mpsc::UnboundedSender<String>,
    _child: Mutex<tokio::process::Child>,
}

fn profile_string(engine: &Value, key: &str) -> Option<String> {
    engine.get(key).and_then(|value| value.as_str()).map(str::to_string)
}

fn args_list(engine: &Value) -> Vec<String> {
    engine
        .get("args")
        .and_then(|value| value.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|value| value.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn running_session_id(workspace: &str, requested: &str) -> String {
    format!("acp:{requested}:{workspace}")
}

impl AcpSession {
    pub async fn connect(
        engine: &Value,
        workspace: &str,
        requested_session: &str,
        frames: mpsc::UnboundedSender<String>,
        permissions: Permissions,
    ) -> Result<Arc<Self>, String> {
        let command = profile_string(engine, "command")
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| "ACP engine has no command".to_string())?;
        if !crate::acp_registry::is_binary_installed(&command) {
            return Err(format!(
                "ACP engine '{}' is not installed ({command}).",
                profile_string(engine, "id").unwrap_or_default()
            ));
        }

        let mut child = tokio::process::Command::new(&command)
            .args(args_list(engine))
            .current_dir(workspace)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| format!("Failed to launch ACP engine: {error}"))?;

        let stdin = child.stdin.take().ok_or("ACP engine stdin unavailable")?;
        let stdout = child.stdout.take().ok_or("ACP engine stdout unavailable")?;

        let session = Arc::new(Self {
            stdin: Mutex::new(stdin),
            pending: Arc::new(Mutex::new(HashMap::new())),
            permissions,
            next_id: AtomicU64::new(1),
            session_id: StdMutex::new(running_session_id(workspace, requested_session)),
            frames: frames.clone(),
            _child: Mutex::new(child),
        });

        {
            let reader_session = session.clone();
            tokio::spawn(async move {
                let mut lines = BufReader::new(stdout).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if !reader_session.dispatch(&line).await {
                        break;
                    }
                }
                reader_session.on_exit();
            });
        }

        let init = session
            .request(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    "clientInfo": { "name": "tline-desktop", "version": env!("CARGO_PKG_VERSION") },
                    "capabilities": {
                        "streaming": true,
                        "diffInspection": true,
                        "interactivePermissions": true,
                    },
                    "workspace": { "workspacePath": workspace },
                }),
                30_000,
            )
            .await?;
        let _ = init;

        let mut params = json!({
            "cwd": workspace,
            "workspacePath": workspace,
            "clientMode": "tline",
        });
        if let Some(system_prompt) = profile_string(engine, "systemPromptAppend") {
            params["systemPrompt"] = Value::String(system_prompt);
        }
        let created = session.request("session/new", params, 30_000).await?;
        if let Some(id) = created.get("sessionId").and_then(|value| value.as_str()) {
            *session.session_id.lock().expect("acp session id") = id.to_string();
        }

        // The engine may rely on MCP being registered before the first prompt.
        let _ = crate::acp_mcp_provisioner::provision_all(Path::new(workspace));

        Ok(session)
    }

    async fn write(&self, payload: &Value) -> Result<(), String> {
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(format!("{payload}\n").as_bytes())
            .await
            .map_err(|error| format!("ACP write failed: {error}"))?;
        stdin
            .flush()
            .await
            .map_err(|error| format!("ACP flush failed: {error}"))
    }

    fn session_id(&self) -> String {
        self.session_id.lock().expect("acp session id").clone()
    }

    async fn request(&self, method: &str, params: Value, timeout_ms: u64) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);

        let payload = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        if let Err(error) = self.write(&payload).await {
            self.pending.lock().await.remove(&id);
            return Err(error);
        }

        match tokio::time::timeout(Duration::from_millis(timeout_ms), rx).await {
            Ok(Ok(Ok(result))) => Ok(result),
            Ok(Ok(Err(error))) => Err(format!(
                "ACP '{method}' failed: {}",
                error.get("message").and_then(|v| v.as_str()).unwrap_or("unknown error")
            )),
            Ok(Err(_)) => Err(format!("ACP '{method}' channel closed")),
            Err(_) => {
                self.pending.lock().await.remove(&id);
                Err(format!("ACP request '{method}' timed out after {timeout_ms}ms"))
            }
        }
    }

    pub async fn prompt(&self, text: &str) -> Result<(), String> {
        let session_id = self.session_id();
        self.request(
            "session/prompt",
            json!({
                "sessionId": session_id,
                "prompt": [{ "type": "text", "text": text }],
            }),
            180_000,
        )
        .await
        .map(|_| ())
    }

    pub async fn cancel(&self) {
        let session_id = self.session_id();
        let _ = self
            .request(
                "session/cancel",
                json!({ "sessionId": session_id }),
                5_000,
            )
            .await;
    }

    pub async fn set_model(&self, model_id: &str) -> Result<(), String> {
        let session_id = self.session_id();
        self.request(
            "session/set_model",
            json!({ "sessionId": session_id, "modelId": model_id }),
            15_000,
        )
        .await
        .map(|_| ())
    }

    pub async fn respond_permission(&self, permission_id: &str, decision: &str) -> bool {
        let rpc_id = self.permissions.lock().await.remove(permission_id);
        let Some(rpc_id) = rpc_id else {
            return false;
        };
        let payload = json!({
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": { "decision": decision, "decidedAt": now_ms() },
        });
        self.write(&payload).await.is_ok()
    }

    fn send_frame(&self, frame: Value) {
        let _ = self.frames.send(frame.to_string());
    }

    async fn dispatch(&self, line: &str) -> bool {
        let Ok(message) = serde_json::from_str::<Value>(line) else {
            return true;
        };

        if message.get("method").and_then(|v| v.as_str()) == Some("session/update") {
            if let Some(params) = message.get("params") {
                self.map_update(params);
            }
            return true;
        }

        if message.get("method").and_then(|v| v.as_str()) == Some("session/request_permission")
            && message.get("id").is_some()
        {
            let rpc_id = message.get("id").cloned().unwrap_or(Value::Null);
            let request = message.get("params").cloned().unwrap_or(Value::Null);
            let permission_id = request
                .get("permissionId")
                .or_else(|| request.get("id"))
                .or_else(|| request.get("callId"))
                .and_then(|value| value.as_str())
                .map(str::to_string)
                .unwrap_or_else(|| format!("perm_{}", rpc_id));
            self.permissions
                .lock()
                .await
                .insert(permission_id.clone(), rpc_id);

            let tool = request
                .get("toolCall")
                .cloned()
                .unwrap_or_else(|| {
                    json!({
                        "name": request.get("tool").or_else(|| request.get("name")).and_then(|v| v.as_str()).unwrap_or("system_tool"),
                        "args": request.get("args").cloned().unwrap_or(Value::Null),
                    })
                });
            let description = request
                .get("description")
                .and_then(|v| v.as_str())
                .map(str::to_string)
                .unwrap_or_else(|| "Authorize tool action".to_string());
            self.send_frame(json!({
                "type": "permission_required",
                "permissionId": permission_id,
                "description": description,
                "toolCall": tool,
                "sessionId": self.session_id(),
            }));
            return true;
        }

        if let Some(id) = message.get("id").and_then(|value| value.as_u64()) {
            if let Some(sender) = self.pending.lock().await.remove(&id) {
                if let Some(error) = message.get("error") {
                    let _ = sender.send(Err(error.clone()));
                } else {
                    let _ = sender.send(Ok(message.get("result").cloned().unwrap_or(Value::Null)));
                }
            }
        }
        true
    }

    fn map_update(&self, params: &Value) {
        let session_id = params
            .get("sessionId")
            .and_then(|value| value.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| self.session_id());
        let update = params.get("update").cloned().unwrap_or(Value::Null);
        let session_update = update.get("sessionUpdate").and_then(|v| v.as_str());
        let kind = update.get("kind").and_then(|v| v.as_str());

        if session_update == Some("agent_message_chunk") {
            if let Some(text) = update.pointer("/content/text").and_then(|v| v.as_str()) {
                self.send_frame(json!({
                    "type": "agent_event",
                    "event": { "type": "text", "content": text },
                    "sessionId": session_id,
                }));
            }
            return;
        }
        if kind == Some("text_chunk") {
            if let Some(delta) = update.get("delta").and_then(|v| v.as_str()) {
                self.send_frame(json!({
                    "type": "agent_event",
                    "event": { "type": "text", "content": delta },
                    "sessionId": session_id,
                }));
            }
            return;
        }
        if session_update == Some("agent_thought_chunk") {
            if let Some(text) = update.pointer("/content/text").and_then(|v| v.as_str()) {
                self.send_frame(json!({
                    "type": "agent_event",
                    "event": { "type": "thought", "content": text },
                    "sessionId": session_id,
                }));
            }
            return;
        }
        if kind == Some("thought_chunk") {
            if let Some(delta) = update.get("delta").and_then(|v| v.as_str()) {
                self.send_frame(json!({
                    "type": "agent_event",
                    "event": { "type": "thought", "content": delta },
                    "sessionId": session_id,
                }));
            }
            return;
        }
        if session_update == Some("tool_call") || kind == Some("tool_call_start") {
            let tool = update.get("tool").cloned().unwrap_or(Value::Null);
            let name = tool
                .get("name")
                .and_then(|v| v.as_str())
                .or_else(|| update.get("name").and_then(|v| v.as_str()))
                .or_else(|| update.get("title").and_then(|v| v.as_str()))
                .unwrap_or("tool");
            let call_id = tool
                .get("callId")
                .or_else(|| tool.get("id"))
                .or_else(|| update.get("callId"))
                .or_else(|| update.get("toolCallId"))
                .or_else(|| update.get("id"))
                .cloned()
                .unwrap_or(Value::String(format!("call_{}", now_ms())));
            let args = tool
                .get("args")
                .or_else(|| update.get("description"))
                .or_else(|| update.get("args"))
                .cloned()
                .unwrap_or(Value::Null);
            self.send_frame(json!({
                "type": "agent_event",
                "event": {
                    "type": "tool_start",
                    "toolCall": { "id": call_id, "name": name, "args": args },
                    "description": args,
                },
                "sessionId": session_id,
            }));
            return;
        }
        if session_update == Some("tool_result") || kind == Some("tool_call_end") {
            let tool = update.get("tool").cloned().unwrap_or(Value::Null);
            let name = tool
                .get("name")
                .and_then(|v| v.as_str())
                .or_else(|| update.get("name").and_then(|v| v.as_str()))
                .unwrap_or("tool");
            let call_id = tool
                .get("callId")
                .or_else(|| tool.get("id"))
                .or_else(|| update.get("callId"))
                .cloned();
            let status = tool
                .get("status")
                .and_then(|v| v.as_str())
                .or_else(|| update.get("status").and_then(|v| v.as_str()))
                .unwrap_or(if update.get("isError").and_then(|v| v.as_bool()) == Some(true) {
                    "failed"
                } else {
                    "completed"
                });
            self.send_frame(json!({
                "type": "agent_event",
                "event": {
                    "type": "tool_end",
                    "toolResult": { "id": call_id, "name": name, "isError": status == "failed" },
                },
                "sessionId": session_id,
            }));
            return;
        }
        if session_update == Some("usage_update") {
            self.send_frame(json!({
                "type": "token_usage",
                "promptTokens": update.get("used").and_then(|v| v.as_u64()).unwrap_or(0),
                "completionTokens": 0,
                "contextSize": update.get("size").and_then(|v| v.as_u64()).unwrap_or(1_048_576),
                "totalCostUsd": 0,
                "sessionId": session_id,
            }));
            return;
        }
        if kind == Some("status_change") {
            let status = update.get("status").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let terminal = ["done", "completed", "idle", "success", "finished"]
                .contains(&status.to_lowercase().as_str());
            self.send_frame(json!({
                "type": "agent_event",
                "event": {
                    "type": if terminal { "done" } else { "status" },
                    "status": update.get("status").cloned().unwrap_or(Value::Null),
                    "summary": update.get("summary").cloned().unwrap_or(Value::Null),
                },
                "sessionId": session_id,
            }));
            if terminal {
                self.send_frame(json!({
                    "type": "chat_response",
                    "success": true,
                    "sessionId": session_id,
                }));
            }
        }
    }

    fn on_exit(&self) {
        self.send_frame(json!({
            "type": "agent_event",
            "event": { "type": "done", "status": "done", "summary": "ACP process completed" },
            "sessionId": self.session_id(),
        }));
        self.send_frame(json!({
            "type": "chat_response",
            "success": true,
            "sessionId": self.session_id(),
        }));
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}
