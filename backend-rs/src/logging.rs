//! Bounded backend log file.
//!
//! Mirrors `logRotation.ts`: the per-process log is capped at 5 MB by keeping the
//! newest half and prepending a rotation marker, so weeks of usage cannot fill the
//! home directory.

use std::fs::OpenOptions;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub const DEFAULT_MAX_BYTES: u64 = 5 * 1024 * 1024;

/// Truncate `path` in place when it exceeds `max_bytes`, keeping the newest half.
pub fn cap_log_file(path: &Path, max_bytes: u64) {
    let Ok(metadata) = std::fs::metadata(path) else {
        return;
    };
    if !metadata.is_file() || metadata.len() <= max_bytes {
        return;
    }

    let keep = (max_bytes / 2).min(metadata.len());
    let Ok(mut file) = OpenOptions::new().read(true).write(true).open(path) else {
        return;
    };
    let start = metadata.len() - keep;
    if file.seek(SeekFrom::Start(start)).is_err() {
        return;
    }
    let mut buffer = Vec::with_capacity(keep as usize);
    if file.read_to_end(&mut buffer).is_err() {
        return;
    }
    let slice_start = buffer
        .iter()
        .position(|byte| *byte == b'\n')
        .map(|index| index + 1)
        .unwrap_or(0);
    let kept = &buffer[slice_start..];
    let marker = format!(
        "[{}] [INFO] Log rotated (kept last {} bytes)\n",
        iso_now(),
        kept.len()
    );

    if file.set_len(0).is_err() || file.seek(SeekFrom::Start(0)).is_err() {
        return;
    }
    let _ = file.write_all(marker.as_bytes());
    let _ = file.write_all(kept);
    let _ = file.flush();
}

/// Append-only writer that caps the file before opening it for writing.
#[derive(Clone)]
pub struct RotatingFile {
    path: PathBuf,
    max_bytes: u64,
    writes: std::sync::Arc<AtomicU64>,
}

impl RotatingFile {
    pub fn new(path: PathBuf, max_bytes: u64) -> Self {
        Self {
            path,
            max_bytes,
            writes: std::sync::Arc::new(AtomicU64::new(0)),
        }
    }
}

impl Write for RotatingFile {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        let count = self.writes.fetch_add(1, Ordering::Relaxed);
        if count % 512 == 0 {
            cap_log_file(&self.path, self.max_bytes);
        }
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)?;
        file.write_all(buffer)?;
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl<'a> tracing_subscriber::fmt::writer::MakeWriter<'a> for RotatingFile {
    type Writer = RotatingFile;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

pub fn iso_now() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    let secs = now.as_secs() as i64;
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60,
        now.subsec_millis()
    )
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn caps_an_oversized_log_and_keeps_newest_half() {
        let dir = std::env::temp_dir().join(format!(
            "tline-log-{}-{}",
            std::process::id(),
            iso_now().len()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("backend.log");
        let mut content = String::new();
        for index in 0..2_000 {
            content.push_str(&format!("line-{index:04}-{}\n", "x".repeat(40)));
        }
        std::fs::write(&path, &content).unwrap();
        let original = content.len() as u64;
        cap_log_file(&path, 20_000);
        let after = std::fs::metadata(&path).unwrap().len();
        assert!(after < original);
        assert!(after <= 20_000);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("Log rotated"));
        assert!(text.contains("line-1999"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn timestamp_is_iso_shaped() {
        let value = iso_now();
        assert_eq!(value.len(), 24);
        assert!(value.ends_with('Z'));
        assert_eq!(&value[4..5], "-");
        assert_eq!(&value[10..11], "T");
    }
}
