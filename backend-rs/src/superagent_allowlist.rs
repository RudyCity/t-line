//! Explicit allowlist for the generic SuperAgent REST bridge.
//!
//! The previous implementation declared every forwarded route individually, so an
//! unknown path was a 404. The Rust gateway must not become a generic Core proxy:
//! only the paths the desktop actually used are forwarded, and anything else is
//! rejected before a request is built.

/// `(method, path)` pairs with `:name` matching exactly one path segment.
pub const ALLOWED: &[(&str, &str)] = &[
    // Sessions and history
    ("GET", "/sessions"),
    ("POST", "/sessions"),
    ("GET", "/sessions/:id"),
    ("DELETE", "/sessions/:id"),
    ("GET", "/sessions/:id/export"),
    ("GET", "/sessions/search"),
    ("POST", "/sessions/import"),
    ("POST", "/session/release"),
    ("GET", "/history"),
    ("POST", "/history"),
    ("GET", "/input-history"),
    ("POST", "/input-history"),
    // Configuration and providers
    ("GET", "/config"),
    ("GET", "/config/mcp"),
    ("POST", "/config/mcp"),
    ("POST", "/config/mcp/reload"),
    ("DELETE", "/config/mcp/:name"),
    ("GET", "/config/provider-models"),
    ("POST", "/config/provider"),
    ("DELETE", "/config/provider/:id"),
    ("POST", "/config/preset"),
    ("DELETE", "/config/preset/:mode/:id"),
    ("POST", "/config/active-preset"),
    ("POST", "/config/active-provider"),
    ("POST", "/config/settings"),
    ("POST", "/config/trusted-directory"),
    ("DELETE", "/config/trusted-directory"),
    // Workspaces, files and chains
    ("GET", "/workspaces"),
    ("POST", "/switch-workspace"),
    ("GET", "/workspace/files"),
    ("GET", "/workspace/file/read"),
    ("POST", "/workspace/file/open"),
    ("GET", "/workspace/chains"),
    ("POST", "/workspace/chains"),
    ("DELETE", "/workspace/chains"),
    ("GET", "/workspace/chains/active"),
    ("POST", "/workspace/chains/active"),
    ("GET", "/workspace/chains/health"),
    ("GET", "/workspace/chains/status"),
    ("POST", "/workspace/chains/nodes"),
    ("DELETE", "/workspace/chains/nodes"),
    ("POST", "/workspace/chains/switch-node"),
    ("GET", "/git/changes"),
    // Memory, documents, skills and tasks
    ("GET", "/memory"),
    ("POST", "/memory"),
    ("POST", "/memory/save"),
    ("DELETE", "/memory/delete"),
    ("GET", "/memory/search"),
    ("GET", "/documents"),
    ("POST", "/documents"),
    ("DELETE", "/documents"),
    ("GET", "/skills"),
    ("GET", "/skills/detail"),
    ("GET", "/tasks"),
    ("GET", "/background-tasks"),
    ("POST", "/background-tasks/kill"),
    ("DELETE", "/background-tasks/:id"),
    // Browser helpers
    ("GET", "/browser/sessions"),
    ("GET", "/browser/macros"),
    ("POST", "/browser/macros"),
    ("DELETE", "/browser/macros"),
    ("POST", "/browser/detect-ui"),
    ("POST", "/browser/result"),
    ("POST", "/browser/shared-control"),
    ("POST", "/browser/update-instance"),
    ("GET", "/projects/browser"),
    ("DELETE", "/projects/browser/:projectId"),
    ("POST", "/projects/browser/disable"),
    ("POST", "/projects/browser/grant"),
    ("POST", "/projects/browser/import"),
    ("POST", "/projects/browser/revoke"),
    // Advisor, instances and lifecycle
    ("GET", "/advisor/events"),
    ("GET", "/advisor/status"),
    ("GET", "/instances"),
    ("GET", "/status"),
    ("POST", "/shutdown"),
];

fn segments_match(pattern: &str, path: &str) -> bool {
    let pattern: Vec<&str> = pattern.trim_matches('/').split('/').filter(|s| !s.is_empty()).collect();
    let path: Vec<&str> = path.trim_matches('/').split('/').filter(|s| !s.is_empty()).collect();
    if pattern.len() != path.len() {
        return false;
    }
    pattern.iter().zip(path.iter()).all(|(expected, actual)| {
        if let Some(name) = expected.strip_prefix(':') {
            !name.is_empty() && !actual.is_empty()
        } else {
            expected.eq_ignore_ascii_case(actual)
        }
    })
}

pub fn is_allowed(method: &str, path: &str) -> bool {
    ALLOWED
        .iter()
        .any(|(allowed_method, pattern)| allowed_method.eq_ignore_ascii_case(method) && segments_match(pattern, path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_paths_are_forwarded() {
        assert!(is_allowed("GET", "/config"));
        assert!(is_allowed("POST", "/config/settings"));
        assert!(is_allowed("GET", "/sessions/s-1"));
        assert!(is_allowed("GET", "/sessions/s-1/export"));
        assert!(is_allowed("DELETE", "/config/preset/single/p1"));
        assert!(is_allowed("POST", "/workspace/chains/switch-node"));
    }

    #[test]
    fn unknown_or_unsafe_paths_are_rejected() {
        assert!(!is_allowed("GET", "/shell/exec"));
        assert!(!is_allowed("POST", "/config"));
        assert!(!is_allowed("GET", "/sessions/s-1/../../../config"));
        assert!(!is_allowed("GET", "/sessions/s-1/export/extra"));
        assert!(!is_allowed("DELETE", "/config/preset/single"));
        assert!(!is_allowed("GET", "/"));
    }

    #[test]
    fn ported_routes_are_not_duplicated_here() {
        for handled in [
            "/runtime-target",
            "/core/status",
            "/acp/status",
            "/acp/engines",
            "/tasks/events",
            "/parity/:action",
        ] {
            assert!(!ALLOWED.iter().any(|(_, pattern)| *pattern == handled));
        }
    }
}
