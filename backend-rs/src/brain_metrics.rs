//! Privacy-preserving Brain telemetry summary.
//!
//! Mirrors `summarizeBrainEvents` in `brainObservability.ts`: only allowlisted
//! event names, bounded durations and outcomes, a 7-day window, and a 2000-row
//! cap. No paths, prompts or artifact contents are ever stored or returned.

use std::fs;
use std::path::Path;

use serde_json::{json, Value};

use crate::brain::{owner_hash, BrainError};

const MAX_EVENTS: usize = 2000;
const MAX_BYTES: u64 = 256 * 1024;
const WINDOW_DAYS: i64 = 7;

pub const EVENT_TYPES: [&str; 16] = [
    "transfer.begin",
    "transfer.append",
    "transfer.resume",
    "transfer.finish",
    "transfer.abort",
    "transfer.gc",
    "artifact.import",
    "artifact.read",
    "artifact.search",
    "artifact.annotate",
    "delegate.start",
    "delegate.promote",
    "cleanup.prepare",
    "cleanup.confirm",
    "publish.prepare",
    "publish.confirm",
];

fn is_allowed(event: &str) -> bool {
    EVENT_TYPES.contains(&event)
}

fn bounded(duration: f64) -> f64 {
    if duration.is_finite() {
        duration.clamp(0.0, 600_000.0).round()
    } else {
        0.0
    }
}

pub fn summarize(root: &Path) -> Result<Value, BrainError> {
    let directory = root.join("brain-telemetry").join(owner_hash());
    let file = directory.join("events.jsonl");

    if !file.exists() {
        return Ok(json!({
            "events": 0, "failures": 0, "types": [],
            "windowDays": WINDOW_DAYS, "incomplete": false,
        }));
    }

    let metadata = fs::metadata(&file).map_err(|_| BrainError::Unavailable)?;
    let size = metadata.len();
    let raw = fs::read_to_string(&file).map_err(|_| BrainError::Unavailable)?;

    let cutoff = crate::brain::iso_days_ago(WINDOW_DAYS);
    let mut rows: Vec<&str> = raw.split('\n').filter(|line| !line.is_empty()).collect();
    if rows.len() > MAX_EVENTS {
        rows = rows[rows.len() - MAX_EVENTS..].to_vec();
    }

    let mut total = 0u64;
    let mut failures = 0u64;
    let mut groups: Vec<Value> = Vec::new();
    let mut index: std::collections::HashMap<String, usize> = std::collections::HashMap::new();

    for row in &rows {
        let Ok(parsed) = serde_json::from_str::<Value>(row) else {
            continue;
        };

        let event = parsed.get("event").and_then(|value| value.as_str()).unwrap_or_default();
        let outcome = parsed.get("outcome").and_then(|value| value.as_str()).unwrap_or_default();
        let at = parsed.get("at").and_then(|value| value.as_str()).unwrap_or_default();
        let duration = parsed
            .get("durationMs")
            .and_then(|value| value.as_f64())
            .unwrap_or(-1.0);

        if !is_allowed(event)
            || !matches!(outcome, "ok" | "error")
            || at < cutoff.as_str()
            || duration < 0.0
        {
            continue;
        }

        total += 1;
        let failed = outcome == "error";
        if failed {
            failures += 1;
        }

        let duration = bounded(duration);
        match index.get(event) {
            Some(position) => {
                let entry = &mut groups[*position];
                let count = entry["count"].as_u64().unwrap_or(0) + 1;
                let prior_avg = entry["avgDurationMs"].as_f64().unwrap_or(0.0);
                let prior_count = count - 1;
                entry["count"] = json!(count);
                entry["failures"] = json!(entry["failures"].as_u64().unwrap_or(0) + failed as u64);
                entry["avgDurationMs"] =
                    json!(((prior_avg * prior_count as f64 + duration) / count as f64).round());
                entry["maxDurationMs"] = json!(
                    entry["maxDurationMs"].as_f64().unwrap_or(0.0).max(duration)
                );
            }
            None => {
                index.insert(event.to_string(), groups.len());
                groups.push(json!({
                    "event": event,
                    "count": 1,
                    "failures": failed as u64,
                    "avgDurationMs": duration,
                    "maxDurationMs": duration,
                }));
            }
        }
    }

    groups.sort_by_key(|entry| std::cmp::Reverse(entry["count"].as_u64().unwrap_or(0)));

    Ok(json!({
        "events": total,
        "failures": failures,
        "windowDays": WINDOW_DAYS,
        "types": groups,
        "incomplete": size > MAX_BYTES || rows.len() >= MAX_EVENTS,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn summarizes_allowlisted_events_only() {
        let root = std::env::temp_dir().join(format!("tline-metrics-{}", std::process::id()));
        let dir = root.join("brain-telemetry").join(owner_hash());
        fs::create_dir_all(&dir).unwrap();

        let now = crate::brain::iso_days_ago(0);
        let rows = [
            json!({ "at": now, "event": "artifact.read", "outcome": "ok", "durationMs": 12 }),
            json!({ "at": now, "event": "artifact.read", "outcome": "error", "durationMs": 30 }),
            json!({ "at": now, "event": "unknown.event", "outcome": "ok", "durationMs": 5 }),
            json!({ "at": "2001-01-01T00:00:00.000Z", "event": "artifact.read", "outcome": "ok", "durationMs": 5 }),
        ];
        let body = rows
            .iter()
            .map(|row| row.to_string())
            .collect::<Vec<_>>()
            .join("\n");
        fs::write(dir.join("events.jsonl"), body).unwrap();

        let summary = summarize(&root).unwrap();
        assert_eq!(summary["events"], 2);
        assert_eq!(summary["failures"], 1);
        assert_eq!(summary["types"][0]["event"], "artifact.read");
        assert_eq!(summary["types"][0]["count"], 2);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn missing_store_reports_empty_summary() {
        let root = std::env::temp_dir().join(format!("tline-metrics-empty-{}", std::process::id()));
        let summary = summarize(&root).unwrap();
        assert_eq!(summary["events"], 0);
        assert_eq!(summary["incomplete"], false);
    }
}
