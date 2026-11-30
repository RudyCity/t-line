//! One-shot CDP page commands used by the T-Line toolbar.
//!
//! Human input, scrolling, media, and rendering are handled by the real
//! browser window itself. T-Line only issues the explicit navigation commands
//! the user asks for, over the already verified loopback debugging port.
use serde_json::{json, Value};
use std::time::Duration;
use tungstenite::protocol::WebSocketConfig;
use tungstenite::Message;

const MAX_REPLY_BYTES: usize = 256 * 1024;
/// One JPEG frame is the only reply allowed to exceed the toolbar cap.
const MAX_SCREENSHOT_BYTES: usize = 6 * 1024 * 1024;
/// Quality used for the assistant's live-browser mirror.
pub const SCREENSHOT_QUALITY: u8 = 45;
const READ_TIMEOUT: Duration = Duration::from_secs(4);
const BASE64_CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageAction {
    Navigate,
    Reload,
    Back,
    Forward,
}

pub fn parse_action(raw: &str) -> Result<PageAction, String> {
    match raw {
        "navigate" => Ok(PageAction::Navigate),
        "reload" => Ok(PageAction::Reload),
        "back" => Ok(PageAction::Back),
        "forward" => Ok(PageAction::Forward),
        _ => Err("Unsupported browser action.".into()),
    }
}

fn page_socket_url(port: u16, target_id: &str) -> Result<String, String> {
    if port < 1024 {
        return Err("Invalid local debugging port.".into());
    }
    if target_id.is_empty()
        || target_id.len() > 128
        || !target_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Err("Invalid browser target identifier.".into());
    }
    Ok(format!("ws://127.0.0.1:{port}/devtools/page/{target_id}"))
}

/// Sends exactly one CDP command to exactly one verified page target.
pub fn page_command(
    port: u16,
    target_id: &str,
    method: &str,
    params: Value,
) -> Result<Value, String> {
    page_command_with_cap(port, target_id, method, params, MAX_REPLY_BYTES)
}

/// Same contract as `page_command` with an explicit reply ceiling, so one
/// allow-listed command (screenshots) may carry a larger payload.
pub fn page_command_with_cap(
    port: u16,
    target_id: &str,
    method: &str,
    params: Value,
    max_bytes: usize,
) -> Result<Value, String> {
    let url = page_socket_url(port, target_id)?;
    let (mut socket, _) = tungstenite::connect(url.as_str())
        .map_err(|_| "Browser debugging channel unavailable.".to_string())?;
    socket.set_config(|config: &mut WebSocketConfig| {
        config.max_message_size = Some(max_bytes);
        config.max_frame_size = Some(max_bytes);
    });
    if let tungstenite::stream::MaybeTlsStream::Plain(stream) = socket.get_mut() {
        let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
        let _ = stream.set_write_timeout(Some(READ_TIMEOUT));
    }
    let request = json!({ "id": 1, "method": method, "params": params }).to_string();
    socket
        .send(Message::Text(request.into()))
        .map_err(|_| "Browser rejected the command channel.".to_string())?;
    for _ in 0..12 {
        match socket.read() {
            Ok(Message::Text(reply)) => {
                if reply.len() > max_bytes {
                    return Err("Browser response was too large.".into());
                }
                let value: Value = serde_json::from_str(&reply)
                    .map_err(|_| "Invalid browser response.".to_string())?;
                if value["id"] != 1 {
                    continue;
                }
                if !value["error"].is_null() {
                    return Err("Browser rejected this action.".into());
                }
                let _ = socket.close(None);
                return Ok(value["result"].clone());
            }
            Ok(Message::Ping(payload)) => {
                let _ = socket.send(Message::Pong(payload));
            }
            Ok(_) => continue,
            Err(tungstenite::Error::Io(ref error))
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                return Err("Browser did not answer in time.".into());
            }
            Err(_) => return Err("Browser command channel closed.".into()),
        }
    }
    Err("Browser did not acknowledge this action.".into())
}

/// Page.captureScreenshot parameters, clamped to a predictable JPEG shape.
fn screenshot_params(quality: u8) -> Value {
    json!({
        "format": "jpeg",
        "quality": quality.clamp(20, 80),
        "fromSurface": true,
        "captureBeyondViewport": false,
    })
}

/// Accepts only a bounded base64 payload, so a tampered reply can never reach
/// an `<img src="data:...">` consumer as arbitrary markup.
fn validated_frame(data: &str) -> Result<String, String> {
    if data.len() < 128 || data.len() > MAX_SCREENSHOT_BYTES {
        return Err("Browser returned no usable frame.".into());
    }
    if !data.bytes().all(|byte| BASE64_CHARS.contains(&byte)) {
        return Err("Browser returned a malformed frame.".into());
    }
    Ok(data.to_string())
}

/// Captures one JPEG frame of the verified page target for the assistant's
/// live-browser mirror. Read-only: it never mutates page state.
pub fn capture_screenshot(port: u16, target_id: &str, quality: u8) -> Result<String, String> {
    let result = page_command_with_cap(
        port,
        target_id,
        "Page.captureScreenshot",
        screenshot_params(quality),
        MAX_SCREENSHOT_BYTES,
    )?;
    let data = result
        .get("data")
        .and_then(|value| value.as_str())
        .unwrap_or_default();
    validated_frame(data)
}

/// What a page is doing right now, for the assistant panel's activity chip.
///
/// Input dispatched through CDP and real human input carry the same
/// `isTrusted` flag in Chromium, so this deliberately reports *page activity*
/// and never claims which actor produced it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageActivity {
    pub url: String,
    pub title: String,
    pub ready_state: String,
    pub input_kind: String,
    pub input_age_ms: i64,
    pub mutations: u64,
}

const READY_STATES: [&str; 3] = ["loading", "interactive", "complete"];
const INPUT_KINDS: [&str; 4] = ["", "click", "typing", "scroll"];
const MAX_URL_LEN: usize = 2048;
const MAX_TITLE_LEN: usize = 256;
const MAX_INPUT_AGE_MS: i64 = 86_400_000;
const MAX_MUTATIONS: u64 = 1_000_000_000;

/// Installed once per document; every later call only reads the snapshot.
const ACTIVITY_PROBE: &str = r#"(() => {
  var w = window;
  if (!w.__tlineProbe) {
    w.__tlineProbe = { lastAt: 0, lastKind: '', mutations: 0 };
    var mark = function (kind) {
      return function () { w.__tlineProbe.lastAt = Date.now(); w.__tlineProbe.lastKind = kind; };
    };
    w.addEventListener('pointerdown', mark('click'), true);
    w.addEventListener('keydown', mark('typing'), true);
    w.addEventListener('wheel', mark('scroll'), true);
    if (w.MutationObserver) {
      new MutationObserver(function (records) { w.__tlineProbe.mutations += records.length; })
        .observe(document.documentElement || document, { childList: true, subtree: true, attributes: true });
    }
  }
  var p = w.__tlineProbe;
  return {
    url: String(location.href),
    title: String(document.title || ''),
    readyState: String(document.readyState || ''),
    inputKind: String(p.lastKind || ''),
    inputAgeMs: p.lastAt ? (Date.now() - p.lastAt) : -1,
    mutations: p.mutations | 0
  };
})()"#;

fn sanitized_activity(value: &Value) -> Result<PageActivity, String> {
    let text = |key: &str| -> Result<String, String> {
        value
            .get(key)
            .and_then(|field| field.as_str())
            .map(|field| field.to_string())
            .ok_or_else(|| "Browser returned an incomplete page activity snapshot.".to_string())
    };
    let url = text("url")?;
    if url.is_empty()
        || url.len() > MAX_URL_LEN
        || !(url.starts_with("http://") || url.starts_with("https://") || url.starts_with("about:"))
    {
        return Err("Browser returned an untrusted page address.".into());
    }
    let title = text("title")?;
    if title.len() > MAX_TITLE_LEN {
        return Err("Browser returned an oversized page title.".into());
    }
    let ready_state = text("readyState")?;
    if !READY_STATES.contains(&ready_state.as_str()) {
        return Err("Browser returned an unknown document state.".into());
    }
    let input_kind = text("inputKind")?;
    if !INPUT_KINDS.contains(&input_kind.as_str()) {
        return Err("Browser returned an unknown input kind.".into());
    }
    let input_age_ms = value
        .get("inputAgeMs")
        .and_then(|field| field.as_i64())
        .ok_or_else(|| "Browser returned an invalid input age.".to_string())?;
    if input_age_ms < -1 || input_age_ms > MAX_INPUT_AGE_MS {
        return Err("Browser returned an invalid input age.".into());
    }
    let mutations = value
        .get("mutations")
        .and_then(|field| field.as_u64())
        .ok_or_else(|| "Browser returned an invalid mutation counter.".to_string())?;
    if mutations > MAX_MUTATIONS {
        return Err("Browser returned an invalid mutation counter.".into());
    }
    Ok(PageActivity {
        url,
        title,
        ready_state,
        input_kind,
        input_age_ms,
        mutations,
    })
}

/// Reads the read-only activity snapshot from the verified page target.
pub fn page_activity(port: u16, target_id: &str) -> Result<PageActivity, String> {
    let result = page_command(
        port,
        target_id,
        "Runtime.evaluate",
        json!({
            "expression": ACTIVITY_PROBE,
            "returnByValue": true,
            "awaitPromise": false,
        }),
    )?;
    let value = result
        .get("result")
        .and_then(|node| node.get("value"))
        .ok_or_else(|| "Browser returned no page activity snapshot.".to_string())?;
    sanitized_activity(value)
}

/// Applies a toolbar action to the verified page target.
pub fn apply_action(
    port: u16,
    target_id: &str,
    action: PageAction,
    url: Option<&str>,
) -> Result<Value, String> {
    match action {
        PageAction::Navigate => {
            let address = crate::browser::engine::sanitized_url(url)?;
            page_command(port, target_id, "Page.navigate", json!({ "url": address }))
        }
        PageAction::Reload => page_command(port, target_id, "Page.reload", json!({})),
        PageAction::Back => page_command(
            port,
            target_id,
            "Runtime.evaluate",
            json!({ "expression": "history.back()", "awaitPromise": false }),
        ),
        PageAction::Forward => page_command(
            port,
            target_id,
            "Runtime.evaluate",
            json!({ "expression": "history.forward()", "awaitPromise": false }),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn socket_urls_are_loopback_and_bounded() {
        assert_eq!(
            page_socket_url(53331, "ABC-123_x").unwrap(),
            "ws://127.0.0.1:53331/devtools/page/ABC-123_x"
        );
        assert!(page_socket_url(80, "ABC").is_err());
        assert!(page_socket_url(53331, "../escape").is_err());
        assert!(page_socket_url(53331, "").is_err());
    }

    #[test]
    fn actions_are_allow_listed() {
        assert_eq!(parse_action("navigate").unwrap(), PageAction::Navigate);
        for invalid in ["Runtime.evaluate", "", "eval", "Page.navigate"] {
            assert!(parse_action(invalid).is_err());
        }
    }

    #[test]
    fn screenshot_requests_are_bounded_jpeg() {
        let payload = screenshot_params(SCREENSHOT_QUALITY);
        assert_eq!(payload["format"], "jpeg");
        assert_eq!(payload["quality"], SCREENSHOT_QUALITY);
        assert_eq!(payload["fromSurface"], true);
        assert_eq!(payload["captureBeyondViewport"], false);
        assert_eq!(screenshot_params(0)["quality"], 20);
        assert_eq!(screenshot_params(255)["quality"], 80);
        assert!(MAX_SCREENSHOT_BYTES > MAX_REPLY_BYTES);
    }

    #[test]
    fn frames_must_be_bounded_base64() {
        assert!(validated_frame("").is_err());
        assert!(validated_frame(&"A".repeat(200)).is_ok());
        assert!(validated_frame(&"<script>alert(1)</script>".repeat(20)).is_err());
        assert!(validated_frame(&"A".repeat(MAX_SCREENSHOT_BYTES + 1)).is_err());
    }

    fn activity(url: &str, state: &str, input: &str, age: i64, mutations: u64) -> Value {
        json!({
            "url": url,
            "title": "Example",
            "readyState": state,
            "inputKind": input,
            "inputAgeMs": age,
            "mutations": mutations,
        })
    }

    #[test]
    fn activity_snapshots_are_sanitized() {
        let parsed = sanitized_activity(&activity("https://example.com/app", "complete", "click", 1200, 42))
            .expect("valid snapshot");
        assert_eq!(parsed.url, "https://example.com/app");
        assert_eq!(parsed.input_kind, "click");
        assert_eq!(parsed.input_age_ms, 1200);
        assert_eq!(parsed.mutations, 42);

        assert!(sanitized_activity(&activity("https://example.com", "complete", "", -1, 0)).is_ok());
        assert!(sanitized_activity(&activity("about:blank", "complete", "", -1, 0)).is_ok());
        assert!(sanitized_activity(&activity("javascript:alert(1)", "complete", "", -1, 0)).is_err());
        assert!(sanitized_activity(&activity("file:///c:/secret", "complete", "", -1, 0)).is_err());
        assert!(sanitized_activity(&activity(&format!("https://{}", "a".repeat(MAX_URL_LEN)), "complete", "", -1, 0)).is_err());
        assert!(sanitized_activity(&activity("https://example.com", "bogus", "", -1, 0)).is_err());
        assert!(sanitized_activity(&activity("https://example.com", "complete", "paste", -1, 0)).is_err());
        assert!(sanitized_activity(&activity("https://example.com", "complete", "", -5, 0)).is_err());
        assert!(sanitized_activity(&json!({ "url": "https://example.com" })).is_err());
    }

    #[test]
    fn activity_probe_is_read_only() {
        assert!(ACTIVITY_PROBE.contains("__tlineProbe"));
        assert!(ACTIVITY_PROBE.contains("MutationObserver"));
        for forbidden in ["fetch(", "XMLHttpRequest", "location.href =", "Page.navigate", "document.write"] {
            assert!(!ACTIVITY_PROBE.contains(forbidden), "probe must not call {forbidden}");
        }
    }
}
