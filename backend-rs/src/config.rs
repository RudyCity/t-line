//! Backend process configuration.
//!
//! Mirrors `backend/src/bindHost.ts` and the `PORT` handling in
//! `backend/src/server.ts`, because the desktop shell launches this binary with
//! the same environment it uses for the TypeScript backend.

pub const DEFAULT_PORT: u16 = 5779;

/// Hosts that are safe to bind without an explicit opt-in.
const LOOPBACK_HOSTS: [&str; 3] = ["localhost", "127.0.0.1", "::1"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackendConfig {
    pub port: u16,
    pub bind_host: String,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum ConfigError {
    #[error("Invalid backend PORT: expected an integer TCP port from 1 to 65535")]
    InvalidPort,
    #[error(
        "Refusing non-loopback T-Line bind host; explicitly set TLINE_ALLOW_REMOTE_BIND=1"
    )]
    NonLoopbackBindHost,
}

impl BackendConfig {
    /// Resolve configuration from an environment accessor.
    ///
    /// The accessor is injected so the resolution rules are testable without
    /// mutating the real process environment (which is global and racy).
    pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let port = match get("PORT") {
            None => DEFAULT_PORT,
            Some(raw) => raw
                .trim()
                .parse::<u16>()
                .map_err(|_| ConfigError::InvalidPort)?,
        };

        if port == 0 {
            return Err(ConfigError::InvalidPort);
        }

        let bind_host = get("TLINE_BIND_HOST")
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "127.0.0.1".to_string());

        let remote_allowed = get("TLINE_ALLOW_REMOTE_BIND").as_deref() == Some("1");
        if !remote_allowed && !LOOPBACK_HOSTS.contains(&bind_host.as_str()) {
            return Err(ConfigError::NonLoopbackBindHost);
        }

        Ok(Self { port, bind_host })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |key| map.get(key).cloned()
    }

    #[test]
    fn defaults_to_loopback_and_contract_port() {
        let config = BackendConfig::from_env(env(&[])).expect("defaults must resolve");
        assert_eq!(config.port, 5779);
        assert_eq!(config.bind_host, "127.0.0.1");
    }

    #[test]
    fn honours_port_override() {
        let config = BackendConfig::from_env(env(&[("PORT", "5780")])).expect("override");
        assert_eq!(config.port, 5780);
    }

    #[test]
    fn rejects_out_of_range_ports() {
        for raw in ["0", "65536", "abc", "-1"] {
            let result = BackendConfig::from_env(env(&[("PORT", raw)]));
            assert_eq!(result, Err(ConfigError::InvalidPort), "PORT={raw}");
        }
    }

    #[test]
    fn refuses_remote_bind_without_opt_in() {
        let result = BackendConfig::from_env(env(&[("TLINE_BIND_HOST", "0.0.0.0")]));
        assert_eq!(result, Err(ConfigError::NonLoopbackBindHost));
    }

    #[test]
    fn allows_remote_bind_with_opt_in() {
        let config = BackendConfig::from_env(env(&[
            ("TLINE_BIND_HOST", "0.0.0.0"),
            ("TLINE_ALLOW_REMOTE_BIND", "1"),
        ]))
        .expect("explicit opt-in must be honoured");
        assert_eq!(config.bind_host, "0.0.0.0");
    }
}
