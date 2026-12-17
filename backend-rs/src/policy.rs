//! Rune-backed policy layer.
//!
//! The gateway has ~85 proxy call sites, and their *policy* (which bodies are
//! HTML error pages, which paths may stream) changes far more often than the
//! transport does. Keeping that policy in `.rn` scripts lets it change without
//! recompiling the binary, while the VM's instruction budget bounds the cost of
//! a bad script.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;

use rune::runtime::budget;
use rune::runtime::RuntimeContext;
use rune::{Context, Diagnostics, Source, Sources, Vm};

/// Hard ceiling on VM instructions per policy decision.
pub const INSTRUCTION_BUDGET: usize = 2_000_000;

#[derive(Debug, thiserror::Error)]
pub enum PolicyError {
    #[error("policy source could not be read: {0}")]
    Io(#[from] std::io::Error),
    #[error("policy compilation failed: {0}")]
    Compile(String),
    #[error("policy execution failed: {0}")]
    Runtime(String),
    #[error("policy returned an unexpected value type")]
    UnexpectedType,
}

pub struct PolicyEngine {
    runtime: Arc<RuntimeContext>,
    unit: Arc<rune::Unit>,
    source_path: PathBuf,
    modified_at: SystemTime,
}

impl PolicyEngine {
    pub fn load(path: impl AsRef<Path>) -> Result<Self, PolicyError> {
        let source_path = path.as_ref().to_path_buf();
        let source = fs::read_to_string(&source_path)?;
        let (runtime, unit) = compile(&source)?;
        let modified_at = modified(&source_path);

        Ok(Self {
            runtime,
            unit,
            source_path,
            modified_at,
        })
    }

    /// Recompile when the script changed on disk.
    fn reload_if_changed(&mut self) -> Result<(), PolicyError> {
        let current = modified(&self.source_path);
        if current <= self.modified_at {
            return Ok(());
        }

        let source = fs::read_to_string(&self.source_path)?;
        let (runtime, unit) = compile(&source)?;
        self.runtime = runtime;
        self.unit = unit;
        self.modified_at = current;
        Ok(())
    }

    /// Call a policy function with one string argument under an instruction budget.
    fn call_value(&mut self, function: &str, argument: &str) -> Result<rune::runtime::Value, PolicyError> {
        self.reload_if_changed()?;

        let mut vm = Vm::new(self.runtime.clone(), self.unit.clone());
        let argument = argument.to_string();

        budget::with(INSTRUCTION_BUDGET, || vm.call(&[function], (argument,)))
            .call()
            .map_err(|error| PolicyError::Runtime(error.to_string()))
    }

    fn call_str(&mut self, function: &str, argument: &str) -> Result<String, PolicyError> {
        let value = self.call_value(function, argument)?;

        rune::from_value::<String>(value).map_err(|_| PolicyError::UnexpectedType)
    }

    pub fn classify_body(&mut self, body: &str) -> Result<Classification, PolicyError> {
        match self.call_str("classify_body", body)?.as_str() {
            "html" => Ok(Classification::Html),
            "json" => Ok(Classification::Json),
            other => Err(PolicyError::Runtime(format!(
                "unknown classification: {other}"
            ))),
        }
    }

    pub fn is_stream_path(&mut self, path: &str) -> Result<bool, PolicyError> {
        let value = self.call_value("is_stream_path", path)?;
        rune::from_value::<bool>(value).map_err(|_| PolicyError::UnexpectedType)
    }

    /// Fallback payload the gateway must return when the Core is unreachable.
    pub fn superagent_fallback(&mut self, path: &str) -> Result<serde_json::Value, PolicyError> {
        let raw = self.call_str("superagent_fallback", path)?;
        serde_json::from_str(&raw).map_err(|_| PolicyError::UnexpectedType)
    }

    /// Per-family upstream timeout, clamped to a sane range by the host.
    pub fn superagent_timeout_ms(&mut self, path: &str) -> Result<u64, PolicyError> {
        let value = self.call_value("superagent_timeout_ms", path)?;
        let millis = rune::from_value::<i64>(value).map_err(|_| PolicyError::UnexpectedType)?;
        Ok(millis.clamp(1, 120_000) as u64)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Classification {
    Json,
    Html,
}

fn modified(path: &Path) -> SystemTime {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

fn compile(source: &str) -> Result<(Arc<RuntimeContext>, Arc<rune::Unit>), PolicyError> {
    let context =
        Context::with_default_modules().map_err(|error| PolicyError::Compile(format!("{error}")))?;

    let mut sources = Sources::new();
    let _ = sources.insert(
        Source::memory(source).map_err(|error| PolicyError::Compile(format!("{error:?}")))?,
    );

    let mut diagnostics = Diagnostics::new();
    let built = rune::prepare(&mut sources)
        .with_context(&context)
        .with_diagnostics(&mut diagnostics)
        .build();

    let unit = match built {
        Ok(unit) => unit,
        Err(error) => {
            return Err(PolicyError::Compile(format!(
                "{error}: {}",
                diagnostic_summary(&diagnostics)
            )))
        }
    };

    if diagnostics.has_error() {
        return Err(PolicyError::Compile(diagnostic_summary(&diagnostics)));
    }

    let runtime = context
        .runtime()
        .map_err(|error| PolicyError::Compile(format!("{error:?}")))?;

    Ok((Arc::new(runtime), Arc::new(unit)))
}

fn diagnostic_summary(diagnostics: &Diagnostics) -> String {
    diagnostics
        .diagnostics()
        .iter()
        .map(|diagnostic| format!("{diagnostic:?}"))
        .collect::<Vec<_>>()
        .join("; ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn engine() -> PolicyEngine {
        PolicyEngine::load(concat!(env!("CARGO_MANIFEST_DIR"), "/policies/gateway.rn"))
            .expect("bundled policy must compile")
    }

    #[test]
    fn classifies_html_error_pages() {
        let mut engine = engine();
        assert_eq!(
            engine
                .classify_body("<!DOCTYPE html><html><body>Bad Gateway</body></html>")
                .unwrap(),
            Classification::Html
        );
        assert_eq!(
            engine.classify_body("<html><body>oops</body></html>").unwrap(),
            Classification::Html
        );
    }

    #[test]
    fn classifies_json_payloads() {
        let mut engine = engine();
        assert_eq!(
            engine.classify_body(r#"{"ok":true}"#).unwrap(),
            Classification::Json
        );
    }

    #[test]
    fn detects_streaming_paths() {
        let mut engine = engine();
        assert!(engine.is_stream_path("/api/events?workspace=x").unwrap());
        assert!(engine
            .is_stream_path("/api/superagent/events")
            .unwrap());
        assert!(!engine.is_stream_path("/api/health").unwrap());
    }

    #[test]
    fn instruction_budget_stops_runaway_scripts() {
        let dir = std::env::temp_dir().join(format!("tline-policy-spin-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("spin.rn");
        fs::write(
            &path,
            "pub fn classify_body(body) {\n    while true {\n    }\n\n    \"json\"\n}\n",
        )
        .unwrap();

        let mut engine = PolicyEngine::load(&path).expect("runaway script must still compile");
        let result = engine.classify_body("{}");
        assert!(result.is_err(), "budget must halt the loop");
    }

    #[test]
    fn fallback_payloads_are_per_family() {
        let mut engine = engine();

        let config = engine.superagent_fallback("/api/config").unwrap();
        assert!(config.get("error").is_some());

        let history = engine.superagent_fallback("/api/history").unwrap();
        assert_eq!(history["history"], serde_json::json!([]));

        assert_eq!(
            engine.superagent_fallback("/api/unknown").unwrap(),
            serde_json::json!({})
        );
    }

    #[test]
    fn timeouts_are_per_family() {
        let mut engine = engine();
        assert_eq!(engine.superagent_timeout_ms("/api/chat").unwrap(), 30_000);
        assert_eq!(engine.superagent_timeout_ms("/api/abort").unwrap(), 2_000);
        assert_eq!(engine.superagent_timeout_ms("/api/other").unwrap(), 1_500);
    }
}
