//! Composer input-history parity.
//!
//! Mirrors `saveCliPromptHistory` from the removed bridge: the sanitized prompt
//! text (image payloads already replaced by `[image: …]` labels) is posted to
//! Core `/api/input-history` as the command. The write is best effort and
//! bounded by a short timeout, so a slow or offline Core can never fail the
//! chat turn that triggered it.

use serde_json::json;

use crate::upstream::UpstreamClient;

const INPUT_HISTORY_TIMEOUT_MS: u64 = 2_000;

fn history_command(clean_history: &str) -> Option<&str> {
    let command = clean_history.trim();
    (!command.is_empty()).then_some(command)
}

/// Record a submitted prompt so the composer's history can recall it.
pub async fn record(upstream: &UpstreamClient, workspace: &str, clean_history: &str) {
    let Some(command) = history_command(clean_history) else {
        return;
    };

    tracing::info!(workspace, chars = command.len(), "prompt received");

    let body = json!({ "command": command });
    let result = upstream
        .send_request(
            "POST",
            "/api/input-history",
            Some(workspace),
            None,
            Some(&body),
            INPUT_HISTORY_TIMEOUT_MS,
        )
        .await;

    match result {
        Ok(response) if response.status().is_success() => {}
        Ok(response) => {
            tracing::warn!(status = %response.status(), "input history write rejected")
        }
        Err(error) => tracing::warn!(%error, "input history write failed"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn blank_history_is_skipped() {
        assert_eq!(history_command(""), None);
        assert_eq!(history_command("   \n\t"), None);
    }

    #[test]
    fn command_is_trimmed_but_labels_survive() {
        assert_eq!(history_command("  hai  "), Some("hai"));
        assert_eq!(
            history_command("[image: shot.png] lihat ini"),
            Some("[image: shot.png] lihat ini")
        );
    }

    #[tokio::test]
    async fn posts_the_sanitized_command_to_core() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0u8; 4096];
            let read = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();
            let response = concat!(
                "HTTP/1.1 200 OK\r\n",
                "content-type: application/json\r\n",
                "content-length: 11\r\n",
                "connection: close\r\n\r\n",
                r#"{"ok":true}"#
            );
            let _ = stream.write_all(response.as_bytes());
            request
        });

        let client = UpstreamClient::with_token(port, "a".repeat(48));
        record(&client, "C:/dev/a b", "  [image: shot.png] lihat  ").await;

        let request = handle.join().unwrap();
        assert!(
            request.starts_with("POST /api/input-history?workspace=C%3A%2Fdev%2Fa%20b"),
            "unexpected request line: {request}"
        );
        assert!(request.contains(r#""command":"[image: shot.png] lihat""#));
        assert!(request.to_lowercase().contains("x-workspace-path: c:/dev/a b"));
    }
}
