//! Multimodal prompt validation.
//!
//! Mirrors `superAgentMultimodal.ts`: typed text/image parts, 10 MiB per image,
//! five images, PNG/JPEG/WEBP/GIF only, data-URL prefixes stripped before the
//! payload reaches Core, and image bytes replaced by labels in prompt history.

use serde_json::{json, Value};

pub const MAX_IMAGE_SIZE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_IMAGE_COUNT: usize = 5;
const SUPPORTED_MIME: [&str; 5] = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"];
const TEXT_ONLY_PATTERNS: [&str; 7] = [
    "gpt-3.5",
    "text-davinci",
    "claude-2",
    "claude-1",
    "deepseek-coder",
    "llama-2",
    "qwen-1.5-chat",
];

#[derive(Debug, Default)]
pub struct Validation {
    pub valid: bool,
    pub error: Option<String>,
    /// Text string or an array of typed parts, ready for `/api/chat`.
    pub message: Option<Value>,
    /// Prompt history text with images replaced by labels.
    ///
    /// Mirrors the legacy bridge's `cleanHistoryText`; only the tests read it
    /// until the CLI prompt-history writer is ported.
    #[allow(dead_code)]
    pub clean_history: Option<String>,
}

fn invalid(error: impl Into<String>) -> Validation {
    Validation {
        valid: false,
        error: Some(error.into()),
        ..Default::default()
    }
}

pub fn model_is_multimodal(model: Option<&str>) -> bool {
    let Some(model) = model else {
        return true;
    };
    let model = model.trim().to_lowercase();
    !TEXT_ONLY_PATTERNS.iter().any(|pattern| model.starts_with(pattern))
}

fn strip_data_url(raw: &str) -> Option<(String, String)> {
    let rest = raw.strip_prefix("data:")?;
    let (mime, body) = rest.split_once(";base64,")?;
    Some((mime.to_string(), body.to_string()))
}

pub fn validate_input(raw_text: &str, parts: Option<&[Value]>, model: Option<&str>) -> Validation {
    let text = raw_text.trim().to_string();
    let parts = parts.unwrap_or(&[]);

    if parts.is_empty() {
        if text.is_empty() {
            return invalid("Empty message. Please enter text or attach an image.");
        }
        return Validation {
            valid: true,
            error: None,
            message: Some(Value::String(text.clone())),
            clean_history: Some(text),
        };
    }

    if let Some(model) = model {
        if !model_is_multimodal(Some(model)) {
            return invalid(format!(
                "Model \"{model}\" does not support image attachments. Please select a vision-capable model (such as Claude 3.5 Sonnet, GPT-4o, or Gemini 1.5/2.0)."
            ));
        }
    }

    let mut sanitized: Vec<Value> = Vec::new();
    let mut history: Vec<String> = Vec::new();
    let mut image_count = 0usize;

    if !text.is_empty() {
        sanitized.push(json!({ "type": "text", "text": text }));
        history.push(text.clone());
    }

    for part in parts {
        let Some(object) = part.as_object() else {
            continue;
        };
        match object.get("type").and_then(|value| value.as_str()) {
            Some("text") => {
                let part_text = object
                    .get("text")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .trim()
                    .to_string();
                if !part_text.is_empty() && part_text != text {
                    sanitized.push(json!({ "type": "text", "text": part_text }));
                    history.push(part_text);
                }
            }
            Some("image") => {
                image_count += 1;
                if image_count > MAX_IMAGE_COUNT {
                    return invalid(format!(
                        "Too many images attached. Maximum allowed is {MAX_IMAGE_COUNT} images per prompt."
                    ));
                }

                let mut mime = object
                    .get("mimeType")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .to_lowercase()
                    .trim()
                    .to_string();
                let mut image = object
                    .get("image")
                    .and_then(|value| value.as_str())
                    .unwrap_or_default()
                    .trim()
                    .to_string();

                if image.starts_with("data:") {
                    if let Some((embedded_mime, body)) = strip_data_url(&image) {
                        if mime.is_empty() {
                            mime = embedded_mime.trim().to_lowercase();
                        }
                        image = body;
                    }
                }
                if mime == "image/jpg" {
                    mime = "image/jpeg".to_string();
                }
                if !SUPPORTED_MIME.contains(&mime.as_str()) {
                    return invalid(format!(
                        "Unsupported image format \"{}\". Supported formats: PNG, JPEG, WEBP, GIF.",
                        if mime.is_empty() { "unknown" } else { &mime }
                    ));
                }

                let padding = if image.ends_with("==") {
                    2
                } else if image.ends_with('=') {
                    1
                } else {
                    0
                };
                let estimated = (image.len() as i64 * 3 / 4 - padding).max(0) as u64;
                if estimated > MAX_IMAGE_SIZE_BYTES {
                    return invalid(format!(
                        "Image attachment is too large ({:.1} MiB). Maximum allowed size is 10 MiB per image.",
                        estimated as f64 / (1024.0 * 1024.0)
                    ));
                }
                if estimated < 16 {
                    return invalid("Image attachment data is empty or invalid.");
                }

                let mut part_json = json!({ "type": "image", "image": image, "mimeType": mime });
                if let Some(name) = object.get("name") {
                    if !name.is_null() {
                        part_json["name"] = Value::String(name.to_string());
                    }
                }
                sanitized.push(part_json);

                let label = match object.get("name").and_then(|value| value.as_str()) {
                    Some(name) if !name.is_empty() => format!("[image: {name}]"),
                    _ => format!("[image: {mime}]"),
                };
                history.push(label);
            }
            _ => {}
        }
    }

    if sanitized.is_empty() {
        return invalid("Empty message. Please enter text or attach an image.");
    }

    Validation {
        valid: true,
        error: None,
        message: Some(Value::Array(sanitized)),
        clean_history: Some(history.join(" ").trim().to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_text_passes_through() {
        let result = validate_input("  hello  ", None, None);
        assert!(result.valid);
        assert_eq!(result.message, Some(Value::String("hello".into())));
        assert_eq!(result.clean_history.as_deref(), Some("hello"));
    }

    #[test]
    fn empty_messages_are_rejected() {
        assert!(!validate_input("   ", None, None).valid);
        assert!(!validate_input("", Some(&[json!({"type":"text","text":"  "})]), None).valid);
    }

    #[test]
    fn data_url_prefix_is_stripped_and_jpg_normalised() {
        let payload = "A".repeat(64);
        let result = validate_input(
            "",
            Some(&[json!({
                "type": "image",
                "image": format!("data:image/jpg;base64,{payload}"),
                "name": "shot.jpg",
            })]),
            None,
        );
        assert!(result.valid, "{:?}", result.error);
        let parts = result.message.unwrap();
        assert_eq!(parts[0]["mimeType"], "image/jpeg");
        assert_eq!(parts[0]["image"], payload);
        assert_eq!(result.clean_history.as_deref(), Some("[image: shot.jpg]"));
    }

    #[test]
    fn unsupported_types_and_too_many_images_are_rejected() {
        let bad = validate_input(
            "",
            Some(&[json!({"type":"image","image":"AAAA","mimeType":"image/bmp"})]),
            None,
        );
        assert!(!bad.valid);
        assert!(bad.error.unwrap().contains("Unsupported image format"));

        let many: Vec<Value> = (0..6)
            .map(|_| json!({"type":"image","image":"A".repeat(64),"mimeType":"image/png"}))
            .collect();
        let too_many = validate_input("", Some(&many), None);
        assert!(!too_many.valid);
        assert!(too_many.error.unwrap().contains("Too many images"));
    }

    #[test]
    fn text_only_models_refuse_images() {
        let result = validate_input(
            "",
            Some(&[json!({"type":"image","image":"A".repeat(64),"mimeType":"image/png"})]),
            Some("gpt-3.5-turbo"),
        );
        assert!(!result.valid);
        assert!(result.error.unwrap().contains("does not support image"));
        assert!(model_is_multimodal(Some("claude-3-5-sonnet")));
    }

    #[test]
    fn tiny_image_payloads_are_rejected() {
        let result = validate_input(
            "",
            Some(&[json!({"type":"image","image":"AAAA","mimeType":"image/png"})]),
            None,
        );
        assert!(!result.valid);
        assert!(result.error.unwrap().contains("empty or invalid"));
    }
}
