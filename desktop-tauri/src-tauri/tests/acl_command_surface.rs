//! Guards the Tauri application ACL surface against command drift.
//!
//! `build.rs` declares the application command list that Tauri's runtime ACL
//! enforces, and `capabilities/default.json` grants each of those commands.
//! When the registered handler in `lib.rs` changes without updating both, every
//! omitted command is rejected at runtime with
//! "<command> not allowed. Command not found" — which is exactly how the
//! embedded-browser commands silently stopped working after the browser rebuild.
//! These tests fail at build time instead of after a native acceptance run.

const HANDLER: &str = include_str!("../src/lib.rs");
const BUILD_MANIFEST: &str = include_str!("../build.rs");
const CAPABILITIES: &str = include_str!("../capabilities/default.json");

fn section<'a>(source: &'a str, open: &str, close: &str) -> &'a str {
    let start = source
        .find(open)
        .unwrap_or_else(|| panic!("missing {open} in source"));
    let rest = &source[start + open.len()..];
    let end = rest
        .find(close)
        .unwrap_or_else(|| panic!("missing {close} after {open}"));
    &rest[..end]
}

/// Commands registered with `tauri::generate_handler![...]`, as bare names.
fn registered_commands() -> Vec<String> {
    section(HANDLER, "generate_handler![", "]")
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| line.trim_end_matches(','))
        .map(|path| path.rsplit("::").next().unwrap_or(path).to_string())
        .collect()
}

/// Commands that deliberately stay out of the default capability: the WebView
/// JS evaluator is unused by the UI and only exists for opt-in diagnostics, so
/// no shipped capability grants it.
const INTENTIONALLY_UNGRANTED: &[&str] = &["eval_webview_js"];

/// Commands declared to `tauri_build::AppManifest::commands(&[...])`.
fn declared_commands() -> Vec<String> {
    section(BUILD_MANIFEST, "commands(&[", "])")
        .lines()
        .map(str::trim)
        .map(|line| line.trim_end_matches(',').trim())
        .filter(|line| line.starts_with('"'))
        .map(|line| line.trim_matches('"').to_string())
        .collect()
}

#[test]
fn registered_commands_are_declared_in_the_acl_manifest() {
    let declared = declared_commands();
    for command in registered_commands() {
        assert!(
            declared.contains(&command),
            "`{command}` is registered in lib.rs but missing from build.rs's AppManifest command list; \
             Tauri will reject it with \"{command} not allowed. Command not found\""
        );
    }
}

#[test]
fn acl_manifest_declares_only_registered_commands() {
    let registered = registered_commands();
    for command in declared_commands() {
        assert!(
            registered.contains(&command),
            "`{command}` is declared in build.rs but not registered in lib.rs"
        );
    }
}

#[test]
fn every_declared_command_is_granted_by_the_default_capability() {
    let capabilities: serde_json::Value =
        serde_json::from_str(CAPABILITIES).expect("capabilities/default.json is valid JSON");
    let permissions = capabilities["permissions"]
        .as_array()
        .expect("default capability lists permissions")
        .iter()
        .filter_map(|value| value.as_str())
        .collect::<Vec<_>>();
    for command in declared_commands() {
        if INTENTIONALLY_UNGRANTED.contains(&command.as_str()) {
            continue;
        }
        let permission = format!("allow-{}", command.replace('_', "-"));
        assert!(
            permissions.contains(&permission.as_str()),
            "`{command}` is declared in build.rs but `{permission}` is absent from capabilities/default.json"
        );
    }
}
