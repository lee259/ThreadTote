use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

pub const DEFAULT_TIMEOUT_SECS: u64 = 30;
const MAX_TIMEOUT_SECS: u64 = 600;
const MAX_OUTPUT_BYTES: usize = 8 * 1024;
const MAX_LOG_ENTRIES: usize = 200;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HookEvent {
    PreExport,
    PostExport,
    PreRestore,
    PostRestore,
    PreSync,
    PostSync,
    OnConflict,
    OnError,
}

impl HookEvent {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::PreExport => "pre_export",
            Self::PostExport => "post_export",
            Self::PreRestore => "pre_restore",
            Self::PostRestore => "post_restore",
            Self::PreSync => "pre_sync",
            Self::PostSync => "post_sync",
            Self::OnConflict => "on_conflict",
            Self::OnError => "on_error",
        }
    }

    pub fn default_blocking(self) -> bool {
        matches!(self, Self::PreExport | Self::PreRestore | Self::PreSync)
    }
}

fn default_true() -> bool {
    true
}

fn default_timeout() -> u64 {
    DEFAULT_TIMEOUT_SECS
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HookRule {
    pub id: String,
    pub event: HookEvent,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub blocking: Option<bool>,
    #[serde(default = "default_timeout")]
    pub timeout_secs: u64,
    #[serde(default)]
    pub agents: Vec<String>,
    #[serde(default)]
    pub cwd: Option<PathBuf>,
}

impl HookRule {
    pub fn is_blocking(&self) -> bool {
        self.blocking
            .unwrap_or_else(|| self.event.default_blocking())
    }

    pub fn matches_agent(&self, agent: Option<&str>) -> bool {
        if self.agents.is_empty() {
            return true;
        }
        agent.is_some_and(|current| self.agents.iter().any(|allowed| allowed == current))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HooksConfig {
    #[serde(default)]
    pub hooks: Vec<HookRule>,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct HookContext {
    pub agent: Option<String>,
    pub device_id: Option<String>,
    pub bundle: Option<PathBuf>,
    pub dest: Option<PathBuf>,
    pub plan_id: Option<String>,
    pub detail: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct HookRunRecord {
    pub timestamp: u64,
    pub hook_id: String,
    pub event: HookEvent,
    pub blocking: bool,
    pub success: bool,
    pub exit_code: Option<i32>,
    pub timed_out: bool,
    pub duration_ms: u64,
    pub stdout: String,
    pub stderr: String,
    pub error: Option<String>,
}

pub fn default_config_dir(home: &Path) -> PathBuf {
    home.join(".config").join("threadtote")
}

pub fn config_path(home: &Path) -> PathBuf {
    std::env::var_os("THREADTOTE_HOOKS_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| default_config_dir(home).join("hooks.toml"))
}

pub fn log_path(config: &Path) -> PathBuf {
    config
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("hook-runs.jsonl")
}

pub fn load_config(path: &Path) -> Result<HooksConfig, String> {
    if !path.exists() {
        return Ok(HooksConfig::default());
    }
    let text = fs::read_to_string(path)
        .map_err(|error| format!("Could not read hooks config: {error}"))?;
    toml::from_str(&text).map_err(|error| format!("Invalid hooks config: {error}"))
}

pub fn save_config(path: &Path, config: &HooksConfig) -> Result<(), String> {
    for rule in &config.hooks {
        if rule.id.trim().is_empty() {
            return Err("Every hook must have a non-empty id.".into());
        }
        if rule.command.trim().is_empty() {
            return Err(format!("Hook '{}' must specify a command.", rule.id));
        }
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create hooks directory: {error}"))?;
    }
    let text = toml::to_string_pretty(config)
        .map_err(|error| format!("Could not serialize hooks config: {error}"))?;
    fs::write(path, text).map_err(|error| format!("Could not write hooks config: {error}"))
}

pub fn init_sample_config(path: &Path) -> Result<bool, String> {
    if path.exists() {
        return Ok(false);
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create hooks directory: {error}"))?;
    }
    let sample = r#"# ThreadTote lifecycle hooks configuration
# Events: pre_export, post_export, pre_restore, post_restore, pre_sync, post_sync, on_conflict, on_error
# Each hook receives a JSON payload on stdin and THREADTOTE_* environment variables.
#
# [[hooks]]
# id = "notify-post-sync"
# event = "post_sync"
# command = "echo \"Synced to $THREADTOTE_DEST\""
# enabled = true
# blocking = false
# timeout_secs = 30
# agents = []
"#;
    fs::write(path, sample)
        .map_err(|error| format!("Could not write sample hooks config: {error}"))?;
    Ok(true)
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn truncate_utf8(bytes: Vec<u8>) -> String {
    let slice = if bytes.len() > MAX_OUTPUT_BYTES {
        &bytes[..MAX_OUTPUT_BYTES]
    } else {
        &bytes
    };
    String::from_utf8_lossy(slice).trim().to_owned()
}

fn append_log(path: &Path, record: &HookRunRecord) {
    let Ok(line) = serde_json::to_string(record) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(file, "{line}");
    }
    // Keep the log bounded so long-running auto-sync stays lightweight.
    if let Ok(text) = fs::read_to_string(path) {
        let lines: Vec<&str> = text.lines().collect();
        if lines.len() > MAX_LOG_ENTRIES {
            let trimmed = lines[lines.len() - MAX_LOG_ENTRIES..].join("\n") + "\n";
            let _ = fs::write(path, trimmed);
        }
    }
}

pub fn recent_runs(config_file: &Path, limit: usize) -> Result<Vec<HookRunRecord>, String> {
    let path = log_path(config_file);
    if !path.exists() {
        return Ok(Vec::new());
    }
    let text =
        fs::read_to_string(&path).map_err(|error| format!("Could not read hook log: {error}"))?;
    let mut records: Vec<HookRunRecord> = text
        .lines()
        .filter_map(|line| serde_json::from_str::<HookRunRecord>(line).ok())
        .collect();
    records.reverse();
    if limit > 0 && records.len() > limit {
        records.truncate(limit);
    }
    Ok(records)
}

pub fn execute_rule(rule: &HookRule, context: &HookContext) -> HookRunRecord {
    let started = Instant::now();
    let timestamp = unix_now();
    let blocking = rule.is_blocking();
    let timeout = Duration::from_secs(rule.timeout_secs.clamp(1, MAX_TIMEOUT_SECS));

    let payload = json!({
        "event": rule.event.as_str(),
        "hook_id": rule.id,
        "timestamp": timestamp,
        "agent": context.agent,
        "device_id": context.device_id,
        "bundle": context.bundle,
        "dest": context.dest,
        "plan_id": context.plan_id,
        "detail": context.detail,
    });
    let payload_bytes = serde_json::to_vec(&payload).unwrap_or_default();

    let mut cmd = if rule.args.is_empty() {
        #[cfg(target_os = "windows")]
        {
            let mut c = crate::background_command("cmd");
            c.args(["/C", &rule.command]);
            c
        }
        #[cfg(not(target_os = "windows"))]
        {
            let mut c = crate::background_command("/bin/sh");
            c.args(["-c", &rule.command]);
            c
        }
    } else {
        let mut c = crate::background_command(&rule.command);
        c.args(&rule.args);
        c
    };

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("THREADTOTE_EVENT", rule.event.as_str())
        .env("THREADTOTE_HOOK_ID", &rule.id);

    if let Some(agent) = &context.agent {
        cmd.env("THREADTOTE_AGENT", agent);
    }
    if let Some(device_id) = &context.device_id {
        cmd.env("THREADTOTE_DEVICE_ID", device_id);
    }
    if let Some(bundle) = &context.bundle {
        cmd.env("THREADTOTE_BUNDLE", bundle);
    }
    if let Some(dest) = &context.dest {
        cmd.env("THREADTOTE_DEST", dest);
    }
    if let Some(plan_id) = &context.plan_id {
        cmd.env("THREADTOTE_PLAN_ID", plan_id);
    }
    if let Some(cwd) = &rule.cwd {
        cmd.current_dir(cwd);
    }

    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(error) => {
            return HookRunRecord {
                timestamp,
                hook_id: rule.id.clone(),
                event: rule.event,
                blocking,
                success: false,
                exit_code: None,
                timed_out: false,
                duration_ms: started.elapsed().as_millis() as u64,
                stdout: String::new(),
                stderr: String::new(),
                error: Some(format!("Failed to start hook '{}': {error}", rule.id)),
            };
        }
    };

    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(&payload_bytes);
    }

    let stdout_handle = child.stdout.take().map(|pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe
                .take((MAX_OUTPUT_BYTES + 1) as u64)
                .read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = child.stderr.take().map(|pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe
                .take((MAX_OUTPUT_BYTES + 1) as u64)
                .read_to_end(&mut buf);
            buf
        })
    });

    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {
                if started.elapsed() >= timeout {
                    timed_out = true;
                    let _ = child.kill();
                    let _ = child.wait();
                    break Err(format!(
                        "Hook '{}' timed out after {}s",
                        rule.id,
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(error) => {
                break Err(format!(
                    "Failed while waiting for hook '{}': {error}",
                    rule.id
                ));
            }
        }
    };

    let stdout = stdout_handle
        .and_then(|handle| handle.join().ok())
        .map(truncate_utf8)
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|handle| handle.join().ok())
        .map(truncate_utf8)
        .unwrap_or_default();

    match status {
        Ok(exit) => {
            let success = exit.success();
            let error = (!success).then(|| {
                let code = exit
                    .code()
                    .map(|value| value.to_string())
                    .unwrap_or_else(|| "signal".into());
                if stderr.is_empty() {
                    format!("Hook '{}' exited with status {code}", rule.id)
                } else {
                    format!("Hook '{}' exited with status {code}: {stderr}", rule.id)
                }
            });
            HookRunRecord {
                timestamp,
                hook_id: rule.id.clone(),
                event: rule.event,
                blocking,
                success,
                exit_code: exit.code(),
                timed_out: false,
                duration_ms: started.elapsed().as_millis() as u64,
                stdout,
                stderr,
                error,
            }
        }
        Err(message) => HookRunRecord {
            timestamp,
            hook_id: rule.id.clone(),
            event: rule.event,
            blocking,
            success: false,
            exit_code: None,
            timed_out,
            duration_ms: started.elapsed().as_millis() as u64,
            stdout,
            stderr,
            error: Some(message),
        },
    }
}

pub fn run_hooks(
    config_file: &Path,
    event: HookEvent,
    context: &HookContext,
) -> Result<Vec<HookRunRecord>, String> {
    let config = load_config(config_file)?;
    let log = log_path(config_file);
    let mut records = Vec::new();

    for rule in config.hooks.iter().filter(|rule| {
        rule.enabled && rule.event == event && rule.matches_agent(context.agent.as_deref())
    }) {
        let record = execute_rule(rule, context);
        append_log(&log, &record);
        let failed_blocking = !record.success && record.blocking;
        let err_msg = record.error.clone();
        records.push(record);
        if failed_blocking {
            return Err(err_msg.unwrap_or_else(|| format!("Blocking hook '{}' failed", rule.id)));
        }
    }
    Ok(records)
}

pub fn test_hook(config_file: &Path, hook_id: &str) -> Result<HookRunRecord, String> {
    let config = load_config(config_file)?;
    let rule = config
        .hooks
        .iter()
        .find(|rule| rule.id == hook_id)
        .ok_or_else(|| format!("Hook '{hook_id}' was not found"))?;
    let context = HookContext {
        agent: rule.agents.first().cloned(),
        detail: json!({ "dry_run": true, "test": true }),
        ..Default::default()
    };
    let record = execute_rule(rule, &context);
    append_log(&log_path(config_file), &record);
    Ok(record)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_hooks_with_json_stdin_env_and_blocking_semantics() {
        let dir = tempfile::tempdir().unwrap();
        let cfg_path = dir.path().join("hooks.toml");
        let config = HooksConfig {
            hooks: vec![
                HookRule {
                    id: "capture-env".into(),
                    event: HookEvent::PostSync,
                    command: "cat".into(),
                    args: vec![],
                    enabled: true,
                    blocking: Some(false),
                    timeout_secs: 10,
                    agents: vec!["codex".into()],
                    cwd: None,
                },
                HookRule {
                    id: "block-export".into(),
                    event: HookEvent::PreExport,
                    command: "exit 2".into(),
                    args: vec![],
                    enabled: true,
                    blocking: None, // pre_export defaults to blocking = true
                    timeout_secs: 10,
                    agents: vec![],
                    cwd: None,
                },
            ],
        };
        save_config(&cfg_path, &config).unwrap();

        let ctx = HookContext {
            agent: Some("codex".into()),
            plan_id: Some("plan-123".into()),
            detail: json!({ "applied": 2 }),
            ..Default::default()
        };
        let post_runs = run_hooks(&cfg_path, HookEvent::PostSync, &ctx).unwrap();
        assert_eq!(post_runs.len(), 1);
        assert!(post_runs[0].success);
        assert!(post_runs[0].stdout.contains("\"plan-123\""));

        let err = run_hooks(&cfg_path, HookEvent::PreExport, &ctx).unwrap_err();
        assert!(err.contains("block-export"));

        let logs = recent_runs(&cfg_path, 10).unwrap();
        assert_eq!(logs.len(), 2);
        assert_eq!(logs[0].hook_id, "block-export");
    }

    #[test]
    fn enforces_hook_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let cfg_path = dir.path().join("hooks.toml");
        let config = HooksConfig {
            hooks: vec![HookRule {
                id: "slow".into(),
                event: HookEvent::PostExport,
                command: "sleep 3".into(),
                args: vec![],
                enabled: true,
                blocking: Some(false),
                timeout_secs: 1,
                agents: vec![],
                cwd: None,
            }],
        };
        save_config(&cfg_path, &config).unwrap();
        let runs = run_hooks(&cfg_path, HookEvent::PostExport, &HookContext::default()).unwrap();
        assert_eq!(runs.len(), 1);
        assert!(runs[0].timed_out);
        assert!(!runs[0].success);
    }
}
