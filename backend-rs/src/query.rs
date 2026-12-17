//! Minimal query-string handling.
//!
//! The gateway only ever reads scalar query parameters, so a full URL crate
//! dependency would be weight without benefit; this decoder mirrors
//! `URLSearchParams` closely enough for `workspace`, `sessionId` and `token`.

/// Return the first value for `key`, percent-decoded.
pub fn param(query: Option<&str>, key: &str) -> Option<String> {
    let query = query?;

    for pair in query.split('&') {
        let mut parts = pair.splitn(2, '=');
        if parts.next() == Some(key) {
            let value = parts.next().unwrap_or_default();
            return Some(decode(value));
        }
    }

    None
}

pub fn decode(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let mut index = 0;

    while index < bytes.len() {
        match bytes[index] {
            b'+' => {
                out.push(' ');
                index += 1;
            }
            b'%' if index + 2 < bytes.len() => {
                match u8::from_str_radix(&raw[index + 1..index + 3], 16) {
                    Ok(byte) => {
                        out.push(byte as char);
                        index += 3;
                    }
                    Err(_) => {
                        out.push('%');
                        index += 1;
                    }
                }
            }
            byte => {
                out.push(byte as char);
                index += 1;
            }
        }
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_scalar_parameters() {
        let query = Some("workspace=C%3A%2Fdev%2Fa%20b&sessionId=s-1&token=t%2B1");
        assert_eq!(param(query, "workspace").as_deref(), Some("C:/dev/a b"));
        assert_eq!(param(query, "sessionId").as_deref(), Some("s-1"));
        assert_eq!(param(query, "token").as_deref(), Some("t+1"));
        assert_eq!(param(query, "missing"), None);
        assert_eq!(param(None, "workspace"), None);
    }

    #[test]
    fn handles_bare_and_malformed_values() {
        assert_eq!(param(Some("flag"), "flag").as_deref(), Some(""));
        assert_eq!(param(Some("broken=%zz"), "broken").as_deref(), Some("%zz"));
    }
}
