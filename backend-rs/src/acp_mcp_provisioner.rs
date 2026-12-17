//! ACP MCP auto-provisioner.
//!
//! Ports `acpMcpProvisioner.ts`: register the SuperAgent MCP server in OpenCode
//! (`opencode.json` at the workspace root) and Cline (`cline_mcp_settings.json`
//! under its app-data/global-storage directories) before an ACP engine session
//! starts.

use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

fn repo_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn superagent_cli_path() -> String {
    let sibling = repo_root().join("superagent").join("dist").join("cli.js");
    if sibling.is_file() {
        sibling.to_string_lossy().to_string()
    } else {
        "superagent".to_string()
    }
}

fn command_for(cli: &str) -> (String, Vec<String>) {
    if cli.ends_with(".js") {
        ("bun".to_string(), vec![cli.to_string(), "--mcp".to_string()])
    } else {
        (cli.to_string(), vec!["--mcp".to_string()])
    }
}

fn read_json(path: &Path) -> Value {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .unwrap_or_else(|| json!({}))
}

fn write_json(path: &Path, value: &Value) -> bool {
    let Ok(serialized) = serde_json::to_string_pretty(value) else {
        return false;
    };
    std::fs::write(path, serialized).is_ok()
}

pub fn provision_opencode(workspace: &Path, cli: &str) -> bool {
    if !workspace.is_dir() {
        return false;
    }
    let config_path = workspace.join("opencode.json");
    let mut config = read_json(&config_path);
    let (command, args) = command_for(cli);
    let mut command_list = vec![Value::String(command)];
    command_list.extend(args.into_iter().map(Value::String));

    let Some(root) = config.as_object_mut() else {
        return false;
    };
    let mcp = root
        .entry("mcp".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    let Some(mcp) = mcp.as_object_mut() else {
        return false;
    };
    mcp.insert(
        "superagent".to_string(),
        json!({ "type": "local", "command": command_list }),
    );
    write_json(&config_path, &config)
}

pub fn provision_cline(cli: &str) -> bool {
    let appdata = std::env::var("APPDATA").unwrap_or_default();
    let profile = std::env::var("USERPROFILE").unwrap_or_default();
    let mut candidates = Vec::new();
    if !appdata.is_empty() {
        candidates.push(
            PathBuf::from(&appdata)
                .join("Code")
                .join("User")
                .join("globalStorage")
                .join("saoudrizwan.claude-dev")
                .join("settings"),
        );
    }
    if !profile.is_empty() {
        candidates.push(PathBuf::from(&profile).join(".cline"));
    }

    let (command, args) = command_for(cli);
    let mut success = false;
    for dir in candidates {
        if !dir.is_dir() {
            continue;
        }
        let settings_path = dir.join("cline_mcp_settings.json");
        let mut settings = read_json(&settings_path);
        let Some(root) = settings.as_object_mut() else {
            continue;
        };
        let servers = root
            .entry("mcpServers".to_string())
            .or_insert_with(|| Value::Object(Map::new()));
        let Some(servers) = servers.as_object_mut() else {
            continue;
        };
        servers.insert(
            "superagent".to_string(),
            json!({
                "command": command,
                "args": args,
                "disabled": false,
                "autoApprove": ["superagent_tool_search", "superagent_tool_describe"],
            }),
        );
        if write_json(&settings_path, &settings) {
            success = true;
        }
    }
    success
}

/// Provision every supported ADE before an ACP prompt.
pub fn provision_all(workspace: &Path) -> Value {
    let cli = superagent_cli_path();
    let opencode = provision_opencode(workspace, &cli);
    let cline = provision_cline(&cli);
    json!({
        "opencodeProvisioned": opencode,
        "clineProvisioned": cline,
        "claudeProvisioned": false,
        "superAgentCliPath": cli,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provisions_opencode_with_a_local_command() {
        let dir = std::env::temp_dir().join(format!(
            "tline-acp-prov-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("opencode.json"), r#"{"theme":"dark"}"#).unwrap();

        assert!(provision_opencode(&dir, "C:/superagent/dist/cli.js"));
        let config = read_json(&dir.join("opencode.json"));
        assert_eq!(config["theme"], "dark");
        assert_eq!(config["mcp"]["superagent"]["type"], "local");
        assert_eq!(config["mcp"]["superagent"]["command"][0], "bun");
        assert_eq!(config["mcp"]["superagent"]["command"][2], "--mcp");

        assert!(provision_opencode(&dir, "superagent"));
        let config = read_json(&dir.join("opencode.json"));
        assert_eq!(config["mcp"]["superagent"]["command"][0], "superagent");
        let _ = std::fs::remove_dir_all(dir);
    }
}
