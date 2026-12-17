//! Rust replacement for the T-Line desktop backend.
//!
//! This is slice 1 of a strangler migration: it owns the process contract
//! (port, bind host, auth, health) and hosts the Rune policy layer that will
//! absorb the repetitive proxy glue. The TypeScript backend keeps serving until
//! route parity is reached; see docs/plans/2026-12-17-backend-rust-rewrite.md.

mod auth;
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
mod orchestration;
mod policy;
mod policy_routes;
mod plugin_routes;
mod preview_proxy;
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
use std::sync::{Arc, Mutex};
use std::time::Instant;

use axum::extract::DefaultBodyLimit;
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
