//! Primary Core auto-start.
//!
//! Only a primary target on its own default port is allowed to start Core, only
//! after the authenticated probe says the port is free, and only from an explicit
//! `TLINE_SUPERAGENT_SOURCE_DIR` checkout with a built `dist/cli.js`. There is no
//! network package install and no process is ever killed or adopted here.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use std::sync::atomic::Ordering;

use serde_json::Value;

use crate::AppState;

const READY_TIMEOUT: Duration = Duration::from_secs(60);
const AUTO_RESTART_BASE_MS: u64 = 2_000;
const AUTO_RESTART_MAX_MS: u64 = 60_000;
const AUTO_RESTART_MAX_ATTEMPTS: u32 = 5;

fn log_path() -> PathBuf {
    crate::auth::home_dir().join(".tline-superagent.log")
}

fn append_log(line: &str) {
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path())
    {
        let _ = writeln!(file, "{line}");
    }
}

fn bun_path() -> String {
    std::env::var("TLINE_BUN_RUNTIME")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| {
            if cfg!(windows) {
                "bun.exe".to_string()
            } else {
                "bun".to_string()
            }
        })
}

/// Validate the configured checkout and return its built CLI entrypoint.
pub fn resolve_launch() -> Result<PathBuf, String> {
    resolve_launch_from(std::env::var("TLINE_SUPERAGENT_SOURCE_DIR")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty()))
}

pub fn resolve_launch_from(source: Option<String>) -> Result<PathBuf, String> {
    let Some(source) = source else {
        return Err(
            "The SuperAgent Core is not running and TLINE_SUPERAGENT_SOURCE_DIR is not configured; start the Core externally."
                .to_string(),
        );
    };

    let root = PathBuf::from(source);
    let manifest_path = root.join("package.json");
    let cli = root.join("dist").join("cli.js");
    if !manifest_path.is_file() || !cli.is_file() {
        return Err(
            "Configured TLINE_SUPERAGENT_SOURCE_DIR must contain package.json and built dist/cli.js. Build the SuperAgent checkout first."
                .to_string(),
        );
    }

    let raw = std::fs::read_to_string(&manifest_path)
        .map_err(|_| "Configured TLINE_SUPERAGENT_SOURCE_DIR package.json is unreadable".to_string())?;
    let manifest: Value = serde_json::from_str(&raw)
        .map_err(|_| "Configured TLINE_SUPERAGENT_SOURCE_DIR package.json is invalid".to_string())?;
    if manifest.get("name").and_then(|value| value.as_str()) != Some("superagent")
        || !manifest.get("version").and_then(|value| value.as_str()).is_some()
    {
        return Err("Configured TLINE_SUPERAGENT_SOURCE_DIR is not a valid SuperAgent package.".to_string());
    }

    Ok(cli)
}

fn spawn_core(cli: &Path) -> Result<tokio::process::Child, String> {
    let bun = bun_path();
    let mut command = tokio::process::Command::new(&bun);
    command
        .arg(cli)
        .args(["--server", "--client-mode", "tline"])
        .current_dir(cli.parent().and_then(|path| path.parent()).unwrap_or(Path::new(".")))
        .stdin(Stdio::null());

    // Keep Core output in the bridge log instead of inheriting the console.
    if let Ok(log) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path())
    {
        if let Ok(clone) = log.try_clone() {
            command.stdout(Stdio::from(log)).stderr(Stdio::from(clone));
        } else {
            command.stdout(Stdio::null()).stderr(Stdio::null());
        }
    } else {
        command.stdout(Stdio::null()).stderr(Stdio::null());
    }

    // If T-Line exits, its owned Core must not keep running unsupervised.
    command.kill_on_drop(true);

    command
        .spawn()
        .map_err(|error| format!("Failed to launch the SuperAgent Core: {error}"))
}

/// Start Core when allowed. Idempotent: a compatible Core is left untouched.
pub async fn ensure_core(app: &Arc<AppState>) -> Result<(), String> {
    if app.runtime.selected != "primary" || !app.runtime.auto_start_core_allowed {
        return Err(
            "This runtime profile expects an externally supervised Core. Start it outside T-Line."
                .to_string(),
        );
    }

    match crate::runtime::probe_core_port(app.runtime.core_port).await {
        "compatible" => return Ok(()),
        "occupied" => {
            return Err(
                "Core port is occupied by an unverified listener. Automatic start refused; no process will be terminated."
                    .to_string(),
            )
        }
        _ => {}
    }

    // Another prompt may have won the race while we probed.
    {
        let mut guard = app.core_child.lock().await;
        if let Some(child) = guard.as_mut() {
            if child.try_wait().ok().flatten().is_none() {
                // A live owned child exists; wait for it below instead of
                // spawning a second Core.
                drop(guard);
                return wait_ready(app).await;
            }
            *guard = None;
        }

        let cli = resolve_launch()?;
        append_log(&format!(
            "[{kind}] starting Core: {cli:?}",
            kind = "Core-AutoStart"
        ));
        let child = spawn_core(&cli)?;
        append_log(&format!(
            "[{kind}] Core spawned pid={pid}",
            kind = "Core-AutoStart",
            pid = child.id().unwrap_or(0)
        ));
        *guard = Some(child);
    }

    wait_ready(app).await?;
    spawn_watchdog(app);
    Ok(())
}

async fn wait_ready(app: &Arc<AppState>) -> Result<(), String> {
    let started = Instant::now();
    while started.elapsed() < READY_TIMEOUT {
        // An early exit means the Core could not start; surface it immediately.
        {
            let mut guard = app.core_child.lock().await;
            if let Some(child) = guard.as_mut() {
                if let Ok(Some(status)) = child.try_wait() {
                    *guard = None;
                    append_log(&format!("[Core-AutoStart] Core exited during startup: {status}"));
                    return Err(format!("The SuperAgent Core exited during startup ({status})."));
                }
            }
        }

        match crate::runtime::probe_core_port(app.runtime.core_port).await {
            "compatible" => {
                append_log("[Core-AutoStart] Core is ready.");
                return Ok(());
            }
            "occupied" => {
                return Err(
                    "Core port became occupied by an unverified listener during startup.".to_string(),
                )
            }
            _ => {}
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }

    append_log("[Core-AutoStart] Core did not become ready within 60s.");
    Err("The SuperAgent Core did not become ready within 60 seconds.".to_string())
}

fn watchdog_enabled() -> bool {
    if std::env::var("TLINE_SKIP_SUPERAGENT_AUTOSTART").ok().as_deref() == Some("1") {
        return false;
    }
    crate::runtime::resolve_runtime_target(
        |key| std::env::var(key).ok(),
        &crate::runtime::staging_root(),
    )
    .map(|target| target.auto_start_core_allowed)
    .unwrap_or(false)
}

/// Restart an owned Core that exited unexpectedly. Bounded to five attempts with
/// exponential backoff (2 s → 60 s); never touches a listener it does not own.
pub fn spawn_watchdog(app: &Arc<AppState>) {
    if !watchdog_enabled() {
        return;
    }
    if app
        .core_watchdog
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    let app = app.clone();
    tokio::spawn(async move {
        let mut attempt = 0u32;
        if let Some(id) = app.core_child.lock().await.as_ref().and_then(|child| child.id()) {
            append_log(&format!("[Core-Watchdog] observing owned Core pid={id}"));
        }

        loop {
            tokio::time::sleep(Duration::from_secs(10)).await;
            let exited = {
                let mut guard = app.core_child.lock().await;
                match guard.as_mut() {
                    Some(child) => match child.try_wait() {
                        Ok(Some(status)) => {
                            append_log(&format!("[Core-Watchdog] Core exited: {status}"));
                            *guard = None;
                            true
                        }
                        _ => false,
                    },
                    None => false,
                }
            };
            if !exited {
                if attempt > 0 {
                    attempt = 0;
                }
                continue;
            }

            if attempt >= AUTO_RESTART_MAX_ATTEMPTS {
                append_log("[Core-Watchdog] restart budget exhausted; leaving Core stopped.");
                app.core_watchdog.store(false, Ordering::SeqCst);
                return;
            }
            attempt += 1;
            let delay = AUTO_RESTART_MAX_MS.min(
                AUTO_RESTART_BASE_MS * 2u64.saturating_pow(attempt.saturating_sub(1)),
            );
            append_log(&format!(
                "[Core-Watchdog] restart attempt {attempt} in {delay}ms"
            ));
            tokio::time::sleep(Duration::from_millis(delay)).await;

            match ensure_core(&app).await {
                Ok(()) => {
                    append_log("[Core-Watchdog] Core restarted.");
                    attempt = 0;
                }
                Err(error) => {
                    append_log(&format!(
                        "[Core-Watchdog] restart failed: {error}"
                    ));
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_source_directory_is_a_clear_error() {
        let error = resolve_launch_from(None).unwrap_err();
        assert!(error.contains("TLINE_SUPERAGENT_SOURCE_DIR is not configured"));
    }

    #[test]
    fn invalid_checkout_is_refused() {
        let root = std::env::temp_dir().join(format!(
            "tline-launch-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(root.join("dist")).unwrap();
        std::fs::write(root.join("package.json"), r#"{"name":"not-superagent","version":"1.0.0"}"#).unwrap();
        std::fs::write(root.join("dist/cli.js"), "// cli").unwrap();

        let error = resolve_launch_from(Some(root.to_string_lossy().to_string())).unwrap_err();
        assert!(error.contains("not a valid SuperAgent package"));
        let _ = std::fs::remove_dir_all(root);
    }
}
