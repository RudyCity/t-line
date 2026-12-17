//! Small text helpers that never break UTF-8 boundaries.

/// ASCII-case-insensitive search that returns a byte index into `haystack`.
///
/// Unlike `haystack.to_lowercase().find(..)`, the returned index is valid for the
/// original string even when it contains characters whose lowercase form changes
/// byte length (for example `İ`).
pub fn find_ascii_ci(haystack: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() {
        return Some(0);
    }
    let needle = needle.as_bytes();
    if needle.len() > haystack.len() {
        return None;
    }
    haystack
        .as_bytes()
        .windows(needle.len())
        .position(|window| {
            window
                .iter()
                .zip(needle)
                .all(|(left, right)| left.eq_ignore_ascii_case(right))
        })
        .filter(|index| haystack.is_char_boundary(*index))
}

/// Truncate by characters (not bytes), so multi-byte text can never panic.
pub fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    text.chars().take(max_chars).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_indexes_the_original_string() {
        let text = "İstanbul <HEAD> body";
        let index = find_ascii_ci(text, "<head").expect("found");
        assert!(text.is_char_boundary(index));
        assert_eq!(&text[index..index + 6], "<HEAD>");
    }

    #[test]
    fn truncation_respects_characters() {
        let text = "ą".repeat(20_000);
        let truncated = truncate_chars(&text, 10_000);
        assert_eq!(truncated.chars().count(), 10_000);
        assert_eq!(truncate_chars("short", 10), "short");
    }
}
