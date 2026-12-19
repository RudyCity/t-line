//! Rust replacement for the T-Line desktop backend.
//!
//! This is slice 1 of a strangler migration: it owns the process contract
//! (port, bind host, auth, health) and hosts the Rune policy layer that will
//! absorb the repetitive proxy glue. The TypeScript backend keeps serving until
//! route parity is reached; see docs/plans/2026-12-17-backend-rust-rewrite.md.

mod auth;
mod archive;
mod browser_handoff;
mod assistant;
mod acp_client;
mod acp_mcp_provisioner;
mod acp_registry;
mod brain;
mod brain_challenge;
mod brain_cleanup;
mod brain_credentials;
mod brain_browse_routes;
mod brain_delegation;
mod brain_index;
mod brain_index_routes;
mod brain_launch;
mod brain_lock;
mod brain_metrics;
mod brain_publish;
mod brain_routes;
mod brain_task_routes;
mod brain_tasks;
mod brain_transfer_routes;
mod brain_transfers;
mod checkpoints;
mod config;
mod crash_diagnostics;
mod fs;
mod git;
mod history_routes;
mod identity;
mod logging;
mod multimodal;
mod office_preview;
mod orchestration;
mod policy;
mod policy_routes;
mod plugin_routes;
mod preview_proxy;
mod prompt_history;
mod proxy;
mod query;
mod routes;
mod runtime;
mod security;
mod security_routes;
mod shell_open;
mod system;
mod superagent_ws;
mod superagent_start;
mod superagent_allowlist;
mod studio_proxy;
mod terminal;
mod terminal_ws;
mod text_util;
mod tline_routes;
mod tunnel;
mod upstream;
mod workspaces;
mod worktrees;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use axum::extract::{ConnectInfo, DefaultBodyLimit, FromRequestParts, WebSocketUpgrade};
use axum::http::header;
use axum::response::Response;
use axum::routing::{get, post};
use axum::{middleware, Router};
use tower_http::cors::CorsLayer;

use crate::auth::AuthState;
use crate::config::BackendConfig;
use crate::policy::PolicyEngine;

pub struct AppState {
    pub auth: AuthState,
    pub policy: Mutex<PolicyEngine>,
    pub upstream: upstream::UpstreamClient,
    pub workspace_info_cache: Mutex<HashMap<String, (Instant, git::WorkspaceInfo)>>,
    pub sync_store: system::SyncStore,
    pub terminals: Arc<terminal::TerminalManager>,
    pub tunnels: tunnel::TunnelManager,
    pub brain_challenges: brain_challenge::Store,
    pub security: security::SecurityState,
    pub preview: Arc<preview_proxy::PreviewState>,
    pub runtime: runtime::RuntimeTarget,
    pub runtime_ownership_verified: bool,
    pub core_child: tokio::sync::Mutex<Option<tokio::process::Child>>,
    pub core_watchdog: std::sync::atomic::AtomicBool,
}

pub fn build_router(state: Arc<AppState>) -> Router {
    let protected = Router::new()
        .route("/api/policy/normalize", post(routes::normalize))
        .route(
            "/api/auth/change-password",
            post(routes::change_password),
        )
        .route("/api/superagent/{*rest}", axum::routing::any(proxy::superagent))
        .route("/api/superagent", axum::routing::any(superagent_ws::entry))
        .route(
            "/api/superagent/runtime-target",
            get(runtime::runtime_target),
        )
        .route("/api/superagent/core/status", get(runtime::core_status))
        .route("/api/superagent/acp/status", get(acp_registry::status))
        .route("/api/superagent/acp/engines", get(acp_registry::engines))
        .route("/api/superagent/tasks/events", get(tline_routes::task_events))
        .route(
            "/api/superagent/tasks/cancel/{action}",
            post(tline_routes::task_cancel),
        )
        .route(
            "/api/superagent/tasks/retry/{stage}",
            post(tline_routes::task_retry),
        )
        .route("/api/superagent/parity/{action}", get(tline_routes::parity))
        .route("/api/superagent/log", post(tline_routes::log))
        .route(
            "/api/superagent/browser/managed/register",
            post(browser_handoff::register),
        )
        .route(
            "/api/superagent/browser/managed/control",
            post(browser_handoff::control),
        )
        .route(
            "/api/superagent/studio",
            axum::routing::any(studio_proxy::proxy),
        )
        .route(
            "/api/superagent/studio/{*rest}",
            axum::routing::any(studio_proxy::proxy),
        )
        .route(
            "/api/superagent/motion",
            axum::routing::any(studio_proxy::proxy),
        )
        .route(
            "/api/superagent/motion/{*rest}",
            axum::routing::any(studio_proxy::proxy),
        )
        .route("/api/superagent/plugins", get(plugin_routes::list))
        .route("/api/superagent/plugins/{id}", get(plugin_routes::detail))
        .route("/api/superagent/plugins/{id}/logs", get(plugin_routes::logs))
        .route("/api/superagent/plugins/{id}/ui", get(plugin_routes::ui))
        .route(
            "/api/superagent/plugins/{id}/action",
            post(plugin_routes::action),
        )
        .route("/api/superagent/sessions", get(history_routes::list_sessions).post(history_routes::create_session))
        .route(
            "/api/superagent/sessions/search",
            get(history_routes::search_sessions),
        )
        .route(
            "/api/superagent/sessions/import",
            post(history_routes::import_sessions),
        )
        .route(
            "/api/superagent/sessions/{id}/export",
            get(history_routes::export_session),
        )
        .route(
            "/api/superagent/sessions/{id}",
            get(history_routes::session_messages).delete(history_routes::delete_session),
        )
        .route(
            "/api/superagent/session/release",
            post(history_routes::release_session),
        )
        .route(
            "/api/workspaces",
            get(workspaces::list_workspaces)
                .post(workspaces::add_workspace)
                .put(workspaces::update_workspace)
                .delete(workspaces::remove_workspace),
        )
        .route("/api/workspaces/{id}/branches", get(workspaces::branches))
        .route("/api/workspaces/{id}/git/status", get(workspaces::git_status))
        .route("/api/workspaces/{id}/git/diff", get(workspaces::git_diff))
        .route("/api/workspaces/{id}/git/history", get(workspaces::git_history))
        .route("/api/workspaces/{id}/git/stage", post(workspaces::git_stage))
        .route("/api/workspaces/{id}/git/unstage", post(workspaces::git_unstage))
        .route("/api/workspaces/{id}/git/commit", post(workspaces::git_commit))
        .route("/api/workspaces/{id}/git/checkout", post(workspaces::git_checkout))
        .route(
            "/api/workspaces/{id}/git/branch/create",
            post(workspaces::git_branch_create),
        )
        .route(
            "/api/workspaces/{id}/git/branch/delete",
            post(workspaces::git_branch_delete),
        )
        .route("/api/workspaces/{id}/git/pull", post(workspaces::git_pull))
        .route("/api/workspaces/{id}/git/push", post(workspaces::git_push))
        .route("/api/workspaces/{id}/git/fetch", post(workspaces::git_fetch))
        .route("/api/workspaces/{id}/git/discard", post(workspaces::git_discard))
        .route(
            "/api/workspaces/{id}/git/commit-details",
            get(workspaces::git_commit_details),
        )
        .route(
            "/api/workspaces/{id}/git/commit-diff",
            get(workspaces::git_commit_diff),
        )
        .route("/api/fs/list", get(fs::list))
        .route("/api/fs/explore", get(fs::explore))
        .route("/api/fs/read", get(fs::read))
        .route("/api/fs/raw", get(fs::raw))
        .route("/api/fs/write", post(fs::write))
        .route("/api/fs/delete", axum::routing::delete(fs::delete))
        .route("/api/fs/create", post(fs::create))
        .route("/api/fs/rename", post(fs::rename))
        .route("/api/fs/open-explorer", post(fs::open_explorer))
        .route("/api/fs/office-preview", get(office_preview::preview))
        .route("/api/fs/archive/list", get(archive::list))
        .route("/api/fs/archive/read", get(archive::read_entry))
        .route(
            "/api/superagent/assistant/approvals",
            get(assistant::approvals),
        )
        .route(
            "/api/superagent/assistant/agent-timeline",
            get(assistant::agent_timeline),
        )
        .route(
            "/api/superagent/assistant/agent-stream",
            get(assistant::agent_stream),
        )
        .route(
            "/api/superagent/assistant/turns",
            get(assistant::assistant_turns),
        )
        .route("/api/worktrees/add", post(worktrees::add_worktree))
        .route("/api/worktrees/remove", post(worktrees::remove_worktree))
        .route(
            "/api/workspaces/{id}/checkpoints",
            get(checkpoints::list_checkpoints).post(checkpoints::create_checkpoint_route),
        )
        .route(
            "/api/workspaces/{id}/checkpoints/{checkpoint_id}/restore",
            post(checkpoints::restore_checkpoint_route),
        )
        .route(
            "/api/workspaces/{id}/checkpoints/{checkpoint_id}",
            axum::routing::delete(checkpoints::delete_checkpoint_route),
        )
        .route("/api/tunnel/status", get(tunnel::tunnel_status))
        .route("/api/tunnel/start", post(tunnel::tunnel_start))
        .route("/api/tunnel/stop", post(tunnel::tunnel_stop))
        .route("/api/orchestration/status", get(orchestration::status))
        .route("/api/orchestration/metrics", get(orchestration::metrics))
        .route("/api/orchestration/dags", get(orchestration::dags))
        .route("/api/orchestration/dag", post(orchestration::dag))
        .route("/api/orchestration/dag/cancel", post(orchestration::dag_cancel))
        .route("/api/superagent/orchestration/status", get(orchestration::status))
        .route("/api/superagent/orchestration/metrics", get(orchestration::metrics))
        .route("/api/superagent/orchestration/dags", get(orchestration::dags))
        .route("/api/superagent/orchestration/dag", post(orchestration::dag))
        .route(
            "/api/superagent/orchestration/dag/cancel",
            post(orchestration::dag_cancel),
        )
        .route(
            "/api/superagent/desktop/yolo",
            get(policy_routes::get_yolo).post(policy_routes::set_yolo),
        )
        .route("/api/superagent/context/compact", post(policy_routes::compact))
        .route(
            "/api/superagent/context/compaction",
            get(policy_routes::compaction_status),
        )
        .route("/api/superagent/brain/metrics", get(brain_routes::metrics))
        .route("/api/superagent/brain/sessions", get(brain_routes::sessions))
        .route(
            "/api/superagent/brain/sessions/{session_id}/files",
            get(brain_routes::files),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/storage",
            get(brain_routes::storage),
        )
        .route(
            "/api/superagent/brain/retention/preview",
            get(brain_routes::retention_preview),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/file",
            get(brain_routes::file),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/download",
            get(brain_routes::download),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks",
            get(brain_task_routes::list).post(brain_task_routes::create),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}",
            get(brain_task_routes::get),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/resume",
            get(brain_task_routes::resume),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/claim",
            post(brain_task_routes::claim),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/transfer",
            post(brain_task_routes::transfer),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/checkpoint",
            post(brain_task_routes::checkpoint),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/status",
            post(brain_task_routes::status),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/handoff",
            post(brain_task_routes::handoff),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/credentials",
            get(brain_task_routes::credentials),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/credentials/audit",
            get(brain_task_routes::credential_audit),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/credentials/{agent_id}/rotate",
            post(brain_task_routes::rotate),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/credentials/{agent_id}/revoke",
            post(brain_task_routes::revoke),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/transfers",
            post(brain_transfer_routes::begin),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/transfers/{transfer_id}",
            get(brain_transfer_routes::inspect).delete(brain_transfer_routes::abort),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/transfers/{transfer_id}/chunk",
            post(brain_transfer_routes::chunk),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/transfers/{transfer_id}/finish",
            post(brain_transfer_routes::finish),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/cleanup/prepare",
            post(brain_cleanup::prepare),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/cleanup/confirm",
            post(brain_cleanup::confirm),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/annotate",
            post(brain_index_routes::annotate),
        )
        .route(
            "/api/superagent/brain/search",
            get(brain_index_routes::search),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/resume",
            get(brain_index_routes::resume),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/memory-candidate",
            get(brain_index_routes::memory_candidate),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/artifacts/import",
            post(brain_index_routes::import),
        )
        .route("/api/superagent/brain/projects", get(brain_browse_routes::projects))
        .route(
            "/api/superagent/brain/sessions/{session_id}/jobs",
            get(brain_browse_routes::jobs),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/publish/prepare",
            post(brain_publish::prepare),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/publish/confirm",
            post(brain_publish::confirm),
        )
        .route(
            "/api/superagent/brain/sessions/{session_id}/tasks/{task_id}/launch-recovery",
            get(brain_launch::inspect_route).post(brain_launch::recover_route),
        )
        .route("/api/security/connections", get(security_routes::connections))
        .route("/api/security/rules", post(security_routes::set_rule))
        .route("/api/security/rules/reset", post(security_routes::reset))
        .route(
            "/api/preview-proxy/tline-helper.js",
            get(preview_proxy::helper),
        )
        .route("/api/preview-proxy/event", post(preview_proxy::event))
        .route(
            "/api/preview-proxy/purge-tab/{tab_id}",
            axum::routing::delete(preview_proxy::purge),
        )
        .route(
            "/api/preview-proxy",
            axum::routing::any(preview_proxy::proxy),
        )
        .route(
            "/api/preview-proxy/",
            axum::routing::any(preview_proxy::proxy),
        )
        .route(
            "/api/preview-proxy/{*rest}",
            axum::routing::any(preview_proxy::proxy),
        )
        .route("/api/system/stats", get(system::stats))
        .route("/api/sync/state", get(system::sync_read).post(system::sync_write))
        .route(
            "/api/terminal/shells/availability",
            get(system::shells_availability),
        )
        .route("/api/terminals/active", get(terminals_active))
        .route(
            "/api/superagent/assistant/turns/recover",
            post(assistant::assistant_turns_recover),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_admin,
        ));

    let public = Router::new()
        .route("/api/health", get(routes::health))
        .route("/api/browser/open", post(shell_open::open))
        .route("/tline-helper.js", get(preview_proxy::helper))
        .route("/api/auth/setup", post(routes::setup))
        .route("/api/auth/verify", get(routes::verify))
        .route("/api/system/version", get(system::version))
        .route("/terminal", get(terminal_ws::upgrade))
        .route("/", get(terminal_root))
        .route("/api/auth/setup-status", get(routes::setup_status))
        .route("/api/desktop/identity", get(identity::desktop_identity))
        .route("/api/auth/login", post(routes::login));

    public
        .merge(protected)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            security::log_access,
        ))
        .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
        .layer(CorsLayer::permissive())
        .fallback(shell_open::fallback)
        .with_state(state)
}

/// Root path handler.
///
/// The pre-rewrite Express backend accepted the terminal WebSocket upgrade on
/// every path except `/api/superagent`, so shipped renderer bundles connect to
/// `ws://host/`. Keep that legacy contract working by handing upgrades here,
/// while plain GETs still receive the SPA fallback.
async fn terminal_root(
    state: axum::extract::State<Arc<AppState>>,
    connect: ConnectInfo<SocketAddr>,
    req: axum::extract::Request,
) -> Response {
    let is_websocket = req
        .headers()
        .get(header::UPGRADE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.eq_ignore_ascii_case("websocket"))
        .unwrap_or(false);

    if !is_websocket {
        let (parts, body) = req.into_parts();
        let request = axum::extract::Request::from_parts(parts, body);
        return shell_open::fallback(state, request).await;
    }

    let (mut parts, body) = req.into_parts();
    let headers = parts.headers.clone();
    let state_inner = state.0.clone();
    let query = match parts
        .uri
        .path_and_query()
        .and_then(|value| value.query())
        .map(|raw| raw.to_string())
    {
        Some(raw) => axum::extract::Query::<HashMap<String, String>>::try_from_uri(
            &format!("/?{raw}").parse().expect("reconstructed uri"),
        )
        .map(|query| query.0)
        .unwrap_or_default(),
        None => HashMap::new(),
    };
    let ws = match WebSocketUpgrade::from_request_parts(&mut parts, &state).await {
        Ok(ws) => ws,
        Err(_) => {
            // Malformed upgrade request: serve the SPA rather than a bare error.
            return shell_open::fallback(state, axum::extract::Request::from_parts(parts, body))
                .await;
        }
    };

    terminal_ws::upgrade(
        axum::extract::State(state_inner),
        axum::extract::Query(query),
        headers,
        connect,
        ws,
    )
    .await
}

/// `GET /api/terminals/active` - session summaries for the desktop UI.
async fn terminals_active(
    axum::extract::State(state): axum::extract::State<Arc<AppState>>,
) -> axum::Json<serde_json::Value> {
    axum::Json(serde_json::json!(state.terminals.list()))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    use tracing_subscriber::fmt::writer::MakeWriterExt;

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "tline_backend_rs=info,tower_http=warn".into()),
        )
        .with_writer(
            std::io::stderr.and(logging::RotatingFile::new(
                auth::home_dir().join(".tline-backend.log"),
                logging::DEFAULT_MAX_BYTES,
            )),
        )
        .init();

    crash_diagnostics::install(auth::home_dir());

    let config = BackendConfig::from_env(|key| std::env::var(key).ok())?;
    let policy_path = std::env::var("TLINE_POLICY_DIR")
        .map(|dir| std::path::PathBuf::from(dir).join("gateway.rn"))
        .unwrap_or_else(|_| {
            std::path::PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/policies/gateway.rn"))
        });

    let auth = AuthState::from_home();
    let policy = PolicyEngine::load(&policy_path)?;
    auth.publish_bypass_token()?;

    // Selection is fixed for the lifetime of this backend process.
    let runtime_target = runtime::resolve_runtime_target(
        |key| std::env::var(key).ok(),
        &runtime::staging_root(),
    )
    .map_err(|error| format!("Invalid SuperAgent runtime target: {error}"))?;

    // A testing target must prove an authenticated external supervisor before any
    // Core traffic is attempted. Primary keeps its legacy behaviour.
    let runtime_ownership_verified = if runtime_target.selected == "testing" {
        let verified = runtime::verify_authenticated_external_core_owner(runtime_target.core_port).await;
        if !verified {
            eprintln!(
                "[tline] SuperAgent testing target ownership could not be verified on port {}; Core traffic will be refused.",
                runtime_target.core_port
            );
        }
        verified
    } else {
        true
    };

    let state = Arc::new(AppState {
        auth,
        policy: Mutex::new(policy),
        upstream: upstream::UpstreamClient::new(runtime_target.core_port),
        workspace_info_cache: Mutex::new(HashMap::new()),
        sync_store: system::SyncStore::new(auth::home_dir().join(".tline-sync.json")),
        terminals: Arc::new(terminal::TerminalManager::new()),
        tunnels: tunnel::TunnelManager::new(),
        brain_challenges: Mutex::new(HashMap::new()),
        security: security::SecurityState::load(&auth::home_dir()),
        preview: Arc::new(preview_proxy::PreviewState::new()),
        runtime: runtime_target,
        runtime_ownership_verified,
        core_child: tokio::sync::Mutex::new(None),
        core_watchdog: std::sync::atomic::AtomicBool::new(false),
    });

    let address = format!("{}:{}", config.bind_host, config.port);
    let listener = tokio::net::TcpListener::bind(&address).await?;
    tracing::info!(%address, "tline-backend-rs listening");

    let app = build_router(state.clone());
    let result = axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        // T-Line shutdown (Ctrl+C / SIGTERM) must also stop an owned Core.
        let _ = tokio::signal::ctrl_c().await;
    })
    .await;

    if let Some(mut child) = state.core_child.lock().await.take() {
        let _ = child.kill().await;
    }
    state.auth.cleanup_bypass_token();
    crash_diagnostics::record_exit(
        &auth::home_dir(),
        if result.is_ok() { 0 } else { 1 },
    );
    result?;
    Ok(())
}

#[cfg(test)]
mod root_ws_tests {
    use super::*;

    use futures_util::{SinkExt, StreamExt};

    /// A root-alias test state. Writes stay inside a per-test temp home, so
    /// the developer's real bypass token and config are never touched.
    fn test_state() -> Arc<AppState> {
        let home = std::env::temp_dir().join(format!(
            "tline-root-ws-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos()
        ));
        std::fs::create_dir_all(&home).expect("temp home");
        Arc::new(AppState {
            auth: AuthState::new(home.join("config.json"), home.join("bypass-token")),
            policy: Mutex::new(
                PolicyEngine::load(concat!(env!("CARGO_MANIFEST_DIR"), "/policies/gateway.rn"))
                    .expect("policy"),
            ),
            upstream: upstream::UpstreamClient::new(0),
            workspace_info_cache: Mutex::new(HashMap::new()),
            sync_store: system::SyncStore::new(home.join("sync.json")),
            terminals: Arc::new(terminal::TerminalManager::new()),
            tunnels: tunnel::TunnelManager::new(),
            brain_challenges: Mutex::new(HashMap::new()),
            security: security::SecurityState::load(&home),
            preview: Arc::new(preview_proxy::PreviewState::new()),
            runtime: runtime::RuntimeTarget {
                selected: "primary",
                core_port: 0,
                owner_mode: "legacy",
                auto_start_core_allowed: false,
                temporary: false,
            },
            runtime_ownership_verified: true,
            core_child: tokio::sync::Mutex::new(None),
            core_watchdog: std::sync::atomic::AtomicBool::new(false),
        })
    }

    /// Serve the router on an ephemeral loopback port and return its address.
    async fn spawn_test_server(state: Arc<AppState>) -> std::net::SocketAddr {
        let app = build_router(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("ephemeral bind");
        let address = listener.local_addr().expect("local addr");
        tokio::spawn(async move {
            let _ = axum::serve(
                listener,
                app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
            )
            .await;
        });
        address
    }

    /// Send a raw GET and return the whole response head, mimicking exactly
    /// what the browser's WebSocket handshake does on the wire. Tokio I/O is
    /// used so the single-threaded test runtime can poll the server task
    /// between the write and the read.
    async fn probe_response(
        address: std::net::SocketAddr,
        path: &str,
        upgrade: bool,
        subprotocol: Option<&str>,
    ) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let mut stream = tokio::net::TcpStream::connect((address.ip(), address.port()))
            .await
            .expect("connect");
        let request = if upgrade {
            let protocol_header = subprotocol
                .map(|value| format!("Sec-WebSocket-Protocol: {value}\r\n"))
                .unwrap_or_default();
            format!(
                "GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhpcyBpcyBhIHRlc3Qga2V5\r\nSec-WebSocket-Version: 13\r\n{protocol_header}\r\n",
                path = path,
                host = address,
            )
        } else {
            format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n", path = path, host = address)
        };
        stream.write_all(request.as_bytes()).await.expect("write");
        let mut buffer = [0u8; 2048];
        let read = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            stream.read(&mut buffer),
        )
        .await
        .expect("read within timeout")
        .unwrap_or(0);
        String::from_utf8_lossy(&buffer[..read]).to_string()
    }

    fn status_line(response: &str) -> String {
        response.lines().next().unwrap_or_default().to_string()
    }

    async fn probe_status(address: std::net::SocketAddr, path: &str, upgrade: bool) -> String {
        status_line(&probe_response(address, path, upgrade, None).await)
    }

    #[tokio::test]
    async fn plain_get_root_serves_spa_fallback() {
        let address = spawn_test_server(test_state()).await;
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let status = probe_status(address, "/", false).await;
        assert!(
            status.starts_with("HTTP/1.1 200"),
            "root GET must stay the SPA fallback, got: {status}"
        );
    }

    #[tokio::test]
    async fn websocket_upgrade_on_root_is_accepted() {
        let address = spawn_test_server(test_state()).await;
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let status = probe_status(address, "/", true).await;
        assert!(
            status.starts_with("HTTP/1.1 101"),
            "root upgrade must reach the PTY multiplexer, got: {status}"
        );
    }

    #[tokio::test]
    async fn websocket_upgrade_on_canonical_terminal_path_is_accepted() {
        let address = spawn_test_server(test_state()).await;
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let status = probe_status(address, "/terminal", true).await;
        assert!(
            status.starts_with("HTTP/1.1 101"),
            "/terminal must keep accepting upgrades, got: {status}"
        );
    }

    /// A browser aborts the upgrade when it offered subprotocols and the 101
    /// response carries none: "Sent non-empty 'Sec-WebSocket-Protocol' header
    /// but no response was received". Both mounts must echo the bearer name.
    #[tokio::test]
    async fn upgrade_echoes_the_bearer_subprotocol_on_both_mounts() {
        for path in ["/", "/terminal"] {
            let address = spawn_test_server(test_state()).await;
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            let response =
                probe_response(address, path, true, Some("tline-bearer, test-token")).await;
            let lower = response.to_lowercase();
            assert!(
                lower.starts_with("http/1.1 101"),
                "{path} must upgrade, got: {response}"
            );
            assert!(
                lower.contains("sec-websocket-protocol: tline-bearer"),
                "{path} must echo the offered subprotocol, got: {response}"
            );
        }
    }

    /// A client that offers no subprotocol must still upgrade cleanly; the
    /// echo only applies to protocols the client actually sent.
    #[tokio::test]
    async fn upgrade_without_subprotocol_stays_header_free() {
        let address = spawn_test_server(test_state()).await;
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        let response = probe_response(address, "/terminal", true, None).await;
        assert!(
            status_line(&response).starts_with("HTTP/1.1 101"),
            "token-less upgrade must succeed, got: {response}"
        );
        assert!(
            !response.to_lowercase().contains("sec-websocket-protocol:"),
            "no subprotocol must be invented, got: {response}"
        );
    }

    #[tokio::test]
    async fn root_alias_round_trips_init_and_pid() {
        let address = spawn_test_server(test_state()).await;
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;

        let url = format!("ws://{address}/");
        let (mut socket, _response) =
            tokio_tungstenite::connect_async(&url).await.expect("handshake");

        use tokio_tungstenite::tungstenite::Message;
        socket
            .send(Message::text(
                r#"{"type":"init","id":"root-alias-test","cwd":"","cols":80,"rows":24,"shellType":"powershell"}"#,
            ))
            .await
            .expect("send init");

        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut saw_pid = false;
        while std::time::Instant::now() < deadline {
            let message = match tokio::time::timeout(
                std::time::Duration::from_secs(1),
                socket.next(),
            )
            .await
            {
                Ok(Some(Ok(message))) => message,
                _ => break,
            };
            if let Message::Text(text) = message {
                let payload: serde_json::Value =
                    serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
                if payload.get("type").and_then(|value| value.as_str()) == Some("pid") {
                    saw_pid = true;
                    break;
                }
            }
        }
        assert!(saw_pid, "expected a pid frame through the root alias");

        let _ = socket.close(None).await;
    }
}
