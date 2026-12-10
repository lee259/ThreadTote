use crate::hooks::{self, HookContext, HookEvent, HookRunRecord};
use crate::migration::{self, Agent, Roots};
use age::secrecy::ExposeSecret;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    process::Command,
    str::FromStr,
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;
use walkdir::WalkDir;

const DEFAULT_BRANCH: &str = "main";
const DEFAULT_INTERVAL_MINUTES: u64 = 15;
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const STALE_LOCK_SECS: u64 = 30 * 60;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SyncTransport {
    Folder {
        path: PathBuf,
    },
    Git {
        repo_url: String,
        #[serde(default = "default_branch")]
        branch: String,
        local_clone: PathBuf,
    },
}

fn default_branch() -> String {
    DEFAULT_BRANCH.into()
}

fn default_interval() -> u64 {
    DEFAULT_INTERVAL_MINUTES
}

fn default_true() -> bool {
    true
}

fn default_agents() -> Vec<Agent> {
    vec![Agent::Codex, Agent::ClaudeCode]
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum SyncSchedule {
    Interval {
        minutes: u64,
    },
    Hourly {
        minute: u8,
    },
    Daily {
        hour: u8,
        minute: u8,
    },
    Weekly {
        /// ISO weekday numbers: 1 = Monday .. 7 = Sunday.
        days: Vec<u8>,
        hour: u8,
        minute: u8,
    },
}

impl SyncSchedule {
    pub fn validate(&self) -> Result<(), String> {
        match self {
            Self::Interval { minutes } => {
                if *minutes == 0 || *minutes > 1440 {
                    return Err("Sync interval must be between 1 and 1440 minutes.".into());
                }
            }
            Self::Hourly { minute } => {
                if *minute > 59 {
                    return Err("Minute must be between 0 and 59.".into());
                }
            }
            Self::Daily { hour, minute } => {
                if *hour > 23 || *minute > 59 {
                    return Err("Daily schedule time must be a valid 24-hour HH:MM.".into());
                }
            }
            Self::Weekly { days, hour, minute } => {
                if days.is_empty() || days.iter().any(|day| *day < 1 || *day > 7) {
                    return Err("Weekly schedule must select at least one weekday (1-7).".into());
                }
                if *hour > 23 || *minute > 59 {
                    return Err("Weekly schedule time must be a valid 24-hour HH:MM.".into());
                }
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PathMapping {
    pub remote_prefix: String,
    pub local_prefix: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutoSyncConfig {
    #[serde(default)]
    pub enabled: bool,
    pub transport: SyncTransport,
    pub device_id: String,
    #[serde(default = "default_agents")]
    pub agents: Vec<Agent>,
    #[serde(default)]
    pub recipient: Option<String>,
    #[serde(default)]
    pub identity: Option<PathBuf>,
    #[serde(default = "default_interval")]
    pub interval_minutes: u64,
    #[serde(default)]
    pub schedule: Option<SyncSchedule>,
    #[serde(default = "default_true")]
    pub auto_merge: bool,
    #[serde(default)]
    pub path_mappings: Vec<PathMapping>,
    #[serde(default = "default_true")]
    pub keep_running_in_background: bool,
}

impl AutoSyncConfig {
    pub fn default_for_home(home: &Path) -> Self {
        Self {
            enabled: false,
            transport: SyncTransport::Git {
                repo_url: String::new(),
                branch: default_branch(),
                local_clone: default_clone_dir(home),
            },
            device_id: default_device_id(),
            agents: default_agents(),
            recipient: None,
            identity: None,
            interval_minutes: DEFAULT_INTERVAL_MINUTES,
            schedule: Some(SyncSchedule::Interval {
                minutes: DEFAULT_INTERVAL_MINUTES,
            }),
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        }
    }

    pub fn has_destination(&self) -> bool {
        match &self.transport {
            SyncTransport::Git { repo_url, .. } => !repo_url.trim().is_empty(),
            SyncTransport::Folder { path } => !path.as_os_str().is_empty(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncDirection {
    Both,
    Push,
    Pull,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct SyncFileEntry {
    agent: Agent,
    category: String,
    relative_path: String,
    stored_path: String,
    source_sha256: String,
    bytes: u64,
    encrypted: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct DeviceIndex {
    format_version: u32,
    device_id: String,
    #[serde(default)]
    home_dir: Option<String>,
    updated_at: u64,
    files: BTreeMap<String, SyncFileEntry>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct LocalSyncState {
    /// Map of `<remote_device_id>:<logical_key>` -> last applied source sha256.
    applied: BTreeMap<String, String>,
    /// Map of `<remote_device_id>:<logical_key>` -> sha256 of the local bytes actually written
    /// (may differ from source_sha256 when cross-device path remapping rewrote session paths).
    #[serde(default)]
    applied_local_hashes: BTreeMap<String, String>,
    #[serde(default)]
    pending_conflicts: Vec<SyncConflict>,
    last_sync_at: Option<u64>,
    last_error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncConflict {
    pub device_id: String,
    pub agent: Agent,
    pub category: String,
    pub relative_path: String,
    pub reason: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoSyncHistoryEntry {
    pub timestamp: u64,
    pub direction: SyncDirection,
    pub device_id: String,
    pub pushed_added: usize,
    pub pushed_updated: usize,
    pub pushed_removed: usize,
    pub pushed_unchanged: usize,
    pub pulled_new: usize,
    pub pulled_updated: usize,
    pub pulled_skipped: usize,
    pub conflicts: Vec<SyncConflict>,
    pub backup_directory: Option<PathBuf>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub transport: String,
    pub detail: String,
    pub remote_devices: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictResolution {
    KeepLocal,
    UseRemote,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ConflictResolveResult {
    pub resolved: bool,
    pub resolution: ConflictResolution,
    pub local_path: PathBuf,
    pub backup_path: Option<PathBuf>,
    pub remaining_conflicts: Vec<SyncConflict>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SchedulerStatus {
    pub supported: bool,
    pub installed: bool,
    pub backend: String,
    pub target_path: Option<PathBuf>,
    pub cli_path: Option<PathBuf>,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutostartStatus {
    pub supported: bool,
    pub enabled: bool,
    pub backend: String,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoSyncReport {
    pub timestamp: u64,
    pub direction: SyncDirection,
    pub device_id: String,
    pub pushed_added: usize,
    pub pushed_updated: usize,
    pub pushed_removed: usize,
    pub pushed_unchanged: usize,
    pub pulled_new: usize,
    pub pulled_updated: usize,
    pub pulled_skipped: usize,
    pub conflicts: Vec<SyncConflict>,
    pub backup_directory: Option<PathBuf>,
    pub hooks_ran: Vec<HookRunRecord>,
}

pub fn config_path(home: &Path) -> PathBuf {
    std::env::var_os("THREADTOTE_SYNC_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| hooks::default_config_dir(home).join("sync.toml"))
}

pub fn state_path(config_file: &Path) -> PathBuf {
    config_file
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("sync-state.json")
}

pub fn history_path(config_file: &Path) -> PathBuf {
    config_file
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join("sync-history.jsonl")
}

pub fn load_history(home: &Path, limit: usize) -> Vec<AutoSyncHistoryEntry> {
    let path = history_path(&config_path(home));
    let Ok(text) = fs::read_to_string(&path) else {
        return Vec::new();
    };
    let mut entries: Vec<AutoSyncHistoryEntry> = text
        .lines()
        .filter(|line| !line.trim().is_empty())
        .filter_map(|line| serde_json::from_str::<AutoSyncHistoryEntry>(line).ok())
        .collect();
    entries.reverse();
    if limit > 0 && entries.len() > limit {
        entries.truncate(limit);
    }
    entries
}

pub fn pending_conflicts(home: &Path) -> Vec<SyncConflict> {
    let state_file = state_path(&config_path(home));
    load_state(&state_file).pending_conflicts
}

fn append_history(history_file: &Path, entry: &AutoSyncHistoryEntry) {
    if let Some(parent) = history_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(line) = serde_json::to_string(entry) {
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(history_file)
        {
            let _ = writeln!(file, "{line}");
        }
    }
}

pub fn default_clone_dir(home: &Path) -> PathBuf {
    home.join(".local")
        .join("share")
        .join("threadtote")
        .join("git-sync-repo")
}

fn default_backup_root(home: &Path) -> PathBuf {
    home.join(".local")
        .join("share")
        .join("threadtote")
        .join("sync-backups")
}

pub fn default_device_id() -> String {
    let raw = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .or_else(|| {
            Command::new("hostname")
                .output()
                .ok()
                .and_then(|out| String::from_utf8(out.stdout).ok())
        })
        .unwrap_or_else(|| "device".into());
    sanitize_device_id(&raw)
}

pub fn sanitize_device_id(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('-');
    if trimmed.is_empty() {
        "device".into()
    } else {
        trimmed.chars().take(48).collect()
    }
}

pub fn load_config(home: &Path) -> Result<AutoSyncConfig, String> {
    let path = config_path(home);
    if !path.exists() {
        return Ok(AutoSyncConfig::default_for_home(home));
    }
    let text = fs::read_to_string(&path)
        .map_err(|error| format!("Could not read sync config: {error}"))?;
    toml::from_str(&text).map_err(|error| format!("Invalid sync config: {error}"))
}

pub fn save_config(home: &Path, config: &AutoSyncConfig) -> Result<(), String> {
    let device = sanitize_device_id(&config.device_id);
    if device.is_empty() {
        return Err("Device ID cannot be empty.".into());
    }
    if let Some(recipient) = config.recipient.as_deref().filter(|s| !s.trim().is_empty()) {
        age::x25519::Recipient::from_str(recipient.trim())
            .map_err(|_| "Invalid age recipient public key.".to_owned())?;
    }
    if let Some(schedule) = &config.schedule {
        schedule.validate()?;
    }
    let path = config_path(home);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create sync config directory: {error}"))?;
    }
    let mut normalized = config.clone();
    normalized.device_id = device;
    if let SyncTransport::Git { local_clone, .. } = &mut normalized.transport {
        if local_clone.as_os_str().is_empty() {
            *local_clone = default_clone_dir(home);
        }
    }
    if let Some(SyncSchedule::Interval { minutes }) = normalized.schedule {
        normalized.interval_minutes = minutes;
    } else if normalized.interval_minutes == 0 {
        normalized.interval_minutes = DEFAULT_INTERVAL_MINUTES;
    }
    normalized.path_mappings = normalized
        .path_mappings
        .into_iter()
        .filter_map(|mapping| {
            let remote = trim_trailing_separator(&mapping.remote_prefix);
            let local = trim_trailing_separator(&mapping.local_prefix);
            if remote.is_empty() || local.is_empty() {
                None
            } else {
                Some(PathMapping {
                    remote_prefix: remote,
                    local_prefix: local,
                })
            }
        })
        .collect();
    let text = toml::to_string_pretty(&normalized)
        .map_err(|error| format!("Could not serialize sync config: {error}"))?;
    fs::write(&path, text).map_err(|error| format!("Could not write sync config: {error}"))
}

fn load_state(path: &Path) -> LocalSyncState {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save_state(path: &Path, state: &LocalSyncState) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string_pretty(state) {
        let _ = fs::write(path, text);
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut out = String::with_capacity(digest.len() * 2);
    for byte in digest {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

fn safe_relative_path(relative: &str) -> Result<PathBuf, String> {
    let path = Path::new(relative);
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            _ => return Err(format!("Unsafe relative path in sync index: {relative}")),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Empty relative path in sync index".into());
    }
    Ok(clean)
}

fn encrypt_bytes(plain: &[u8], recipient_str: &str) -> Result<Vec<u8>, String> {
    let recipient = age::x25519::Recipient::from_str(recipient_str.trim())
        .map_err(|_| "Invalid age recipient public key.".to_owned())?;
    let encryptor =
        age::Encryptor::with_recipients(std::iter::once(&recipient as &dyn age::Recipient))
            .map_err(|error| format!("Could not initialize age encryption: {error}"))?;
    let mut out = Vec::new();
    let mut writer = encryptor
        .wrap_output(&mut out)
        .map_err(|error| format!("Could not encrypt sync file: {error}"))?;
    writer
        .write_all(plain)
        .map_err(|error| format!("Could not write encrypted sync data: {error}"))?;
    writer
        .finish()
        .map_err(|error| format!("Could not finalize encrypted sync file: {error}"))?;
    Ok(out)
}

fn decrypt_bytes(cipher: &[u8], identity_path: &Path) -> Result<Vec<u8>, String> {
    let key_text = fs::read_to_string(identity_path)
        .map_err(|error| format!("Could not read private key: {error}"))?;
    let identity = key_text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .ok_or_else(|| "Private key file is empty".to_owned())
        .and_then(|line| {
            age::x25519::Identity::from_str(line)
                .map_err(|_| "Invalid age private key file".to_owned())
        })?;
    // Ensure key secret stays scoped.
    let _ = identity.to_string().expose_secret();
    let decryptor = age::Decryptor::new(cipher)
        .map_err(|error| format!("Could not open encrypted sync file: {error}"))?;
    let mut reader = decryptor
        .decrypt(std::iter::once(&identity as &dyn age::Identity))
        .map_err(|error| format!("Could not decrypt sync file with private key: {error}"))?;
    let mut plain = Vec::new();
    reader
        .read_to_end(&mut plain)
        .map_err(|error| format!("Could not read decrypted sync file: {error}"))?;
    Ok(plain)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct LockMetadata {
    pid: u32,
    host: String,
    created_at: u64,
}

fn is_local_process_alive(pid: u32) -> Option<bool> {
    if pid == 0 {
        return Some(false);
    }
    #[cfg(unix)]
    {
        let status = Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .ok()?;
        Some(status.success())
    }
    #[cfg(not(unix))]
    {
        let _ = pid;
        None
    }
}

fn is_stale_lock(lock: &Path) -> bool {
    let now = unix_now();
    if let Ok(text) = fs::read_to_string(lock) {
        if let Ok(meta) = serde_json::from_str::<LockMetadata>(&text) {
            if now.saturating_sub(meta.created_at) >= STALE_LOCK_SECS {
                return true;
            }
            if meta.host == default_device_id() && is_local_process_alive(meta.pid) == Some(false) {
                return true;
            }
            return false;
        }
    }
    fs::metadata(lock)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|modified| SystemTime::now().duration_since(modified).ok())
        .is_some_and(|age| age.as_secs() >= STALE_LOCK_SECS)
}

struct DirLock(PathBuf);

impl DirLock {
    fn create_lock_file(lock: &Path) -> std::io::Result<()> {
        let mut file = OpenOptions::new().create_new(true).write(true).open(lock)?;
        let meta = LockMetadata {
            pid: std::process::id(),
            host: default_device_id(),
            created_at: unix_now(),
        };
        if let Ok(bytes) = serde_json::to_vec(&meta) {
            let _ = file.write_all(&bytes);
        }
        Ok(())
    }

    fn acquire(root: &Path) -> Result<Self, String> {
        fs::create_dir_all(root)
            .map_err(|error| format!("Could not create sync directory: {error}"))?;
        let lock = root.join(".threadtote.lock");
        match Self::create_lock_file(&lock) {
            Ok(()) => Ok(Self(lock)),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                if is_stale_lock(&lock) {
                    let _ = fs::remove_file(&lock);
                    Self::create_lock_file(&lock).map_err(|_| {
                        "Another ThreadTote sync is already running for this destination."
                            .to_owned()
                    })?;
                    return Ok(Self(lock));
                }
                Err("Another ThreadTote sync is already running for this destination.".to_owned())
            }
            Err(_) => {
                Err("Another ThreadTote sync is already running for this destination.".to_owned())
            }
        }
    }
}

impl Drop for DirLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn run_git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .args(["-c", "core.autocrlf=false"])
        .args(args)
        .current_dir(dir)
        .output()
        .map_err(|error| format!("Failed to run git {}: {error}", args.join(" ")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("git {} failed: {detail}", args.join(" ")));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

fn prepare_git_workspace(repo_url: &str, branch: &str, local_clone: &Path) -> Result<(), String> {
    if repo_url.trim().is_empty() {
        return Err("Git sync repository URL is not configured.".into());
    }
    if !local_clone.join(".git").exists() {
        if let Some(parent) = local_clone.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create clone parent directory: {error}"))?;
        }
        let clone = Command::new("git")
            .args([
                "clone",
                "-c",
                "core.autocrlf=false",
                repo_url,
                &local_clone.to_string_lossy(),
            ])
            .output()
            .map_err(|error| format!("Failed to clone sync repository: {error}"))?;
        if !clone.status.success() {
            let detail = String::from_utf8_lossy(&clone.stderr).trim().to_owned();
            return Err(format!("Could not clone sync repository: {detail}"));
        }
        // Checkout or create target branch.
        if run_git(local_clone, &["rev-parse", "--verify", branch]).is_ok() {
            let _ = run_git(local_clone, &["checkout", branch]);
        } else if run_git(
            local_clone,
            &["rev-parse", "--verify", &format!("origin/{branch}")],
        )
        .is_ok()
        {
            let _ = run_git(
                local_clone,
                &["checkout", "-b", branch, &format!("origin/{branch}")],
            );
        } else {
            let _ = run_git(local_clone, &["checkout", "-B", branch]);
        }
        return Ok(());
    }

    let _ = run_git(local_clone, &["config", "core.autocrlf", "false"]);
    let _ = run_git(local_clone, &["remote", "set-url", "origin", repo_url]);
    let _ = run_git(local_clone, &["fetch", "origin"]);
    if run_git(
        local_clone,
        &["rev-parse", "--verify", &format!("origin/{branch}")],
    )
    .is_ok()
    {
        if run_git(local_clone, &["rev-parse", "--verify", "HEAD"]).is_ok() {
            run_git(
                local_clone,
                &["pull", "--rebase", "--autostash", "origin", branch],
            )?;
        } else {
            run_git(
                local_clone,
                &["checkout", "-B", branch, &format!("origin/{branch}")],
            )?;
        }
    }
    Ok(())
}

fn trim_trailing_separator(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let stripped = trimmed.trim_end_matches(['/', '\\']);
    if stripped.is_empty() {
        // Keep root `/` or `\`.
        trimmed.chars().take(1).collect()
    } else if stripped.len() == 2 && stripped.as_bytes()[1] == b':' {
        // Keep Windows drive root like `C:\`.
        format!("{stripped}\\")
    } else {
        stripped.to_owned()
    }
}

fn claude_project_key(cwd: &str) -> String {
    // Matches Claude Code 2.1 UTF-16 path key encoding (see migration/claude.rs).
    let mut key: String = cwd
        .encode_utf16()
        .map(|unit| {
            let ascii = (unit <= 127)
                .then_some(unit as u8)
                .filter(u8::is_ascii_alphanumeric);
            ascii.map_or('-', char::from)
        })
        .collect();
    if key.len() > 200 {
        let hash = cwd.encode_utf16().fold(0i32, |hash, unit| {
            hash.wrapping_mul(31).wrapping_add(i32::from(unit))
        });
        let mut number = hash.unsigned_abs();
        let mut digits = Vec::new();
        loop {
            digits.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(number % 36) as usize] as char);
            number /= 36;
            if number == 0 {
                break;
            }
        }
        key.truncate(200);
        key.push('-');
        key.extend(digits.into_iter().rev());
    }
    key
}

fn build_path_mappings(
    config: &AutoSyncConfig,
    remote_home: Option<&str>,
    local_home: &Path,
) -> Vec<(String, String)> {
    let mut mappings: Vec<(String, String)> = config
        .path_mappings
        .iter()
        .filter_map(|m| {
            let remote = trim_trailing_separator(&m.remote_prefix);
            let local = trim_trailing_separator(&m.local_prefix);
            if remote.is_empty() || local.is_empty() || remote == local {
                None
            } else {
                Some((remote, local))
            }
        })
        .collect();

    if let Some(remote_home_raw) = remote_home {
        let remote = trim_trailing_separator(remote_home_raw);
        let local = trim_trailing_separator(&local_home.to_string_lossy());
        if !remote.is_empty()
            && !local.is_empty()
            && remote != local
            && !mappings.iter().any(|(r, _)| r == &remote)
        {
            mappings.push((remote, local));
        }
    }

    // Prefer longer (more specific) prefixes first.
    mappings.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
    mappings
}

fn remap_path_string(value: &str, mappings: &[(String, String)]) -> Option<String> {
    for (remote_prefix, local_prefix) in mappings {
        if value == remote_prefix {
            return Some(local_prefix.clone());
        }
        if let Some(rest) = value.strip_prefix(remote_prefix.as_str()) {
            let next_char = rest.chars().next();
            if matches!(next_char, Some('/') | Some('\\')) {
                let local_is_windows = local_prefix.contains('\\');
                let adjusted_rest = if local_is_windows {
                    rest.replace('/', "\\")
                } else {
                    rest.replace('\\', "/")
                };
                return Some(format!("{local_prefix}{adjusted_rest}"));
            }
        }
    }
    None
}

fn remap_claude_relative_path(relative_path: &str, mappings: &[(String, String)]) -> String {
    if mappings.is_empty() {
        return relative_path.to_owned();
    }
    let Some(after_projects) = relative_path.strip_prefix("projects/") else {
        return relative_path.to_owned();
    };
    let Some((project_dir, rest)) = after_projects.split_once('/') else {
        return relative_path.to_owned();
    };
    for (remote_prefix, local_prefix) in mappings {
        let encoded_remote = claude_project_key(remote_prefix);
        let encoded_local = claude_project_key(local_prefix);
        if encoded_remote.is_empty() || encoded_local.is_empty() || encoded_remote == encoded_local
        {
            continue;
        }
        if project_dir == encoded_remote {
            return format!("projects/{encoded_local}/{rest}");
        }
        if let Some(suffix) = project_dir.strip_prefix(&encoded_remote) {
            if suffix.starts_with('-') {
                return format!("projects/{encoded_local}{suffix}/{rest}");
            }
        }
    }
    relative_path.to_owned()
}

fn is_remappable_path_key(key: &str) -> bool {
    matches!(
        key,
        "cwd" | "projectPath" | "project_path" | "workdir" | "workspaceRoot" | "workspace_root"
    )
}

fn collect_remapped_path_pairs(
    value: &Value,
    mappings: &[(String, String)],
    pairs: &mut Vec<(String, String)>,
) {
    match value {
        Value::Object(map) => {
            for (key, val) in map {
                if is_remappable_path_key(key) {
                    if let Some(text) = val.as_str() {
                        if let Some(rewritten) = remap_path_string(text, mappings) {
                            if rewritten != text && !pairs.iter().any(|(old, _)| old == text) {
                                pairs.push((text.to_owned(), rewritten));
                            }
                            continue;
                        }
                    }
                }
                collect_remapped_path_pairs(val, mappings, pairs);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_remapped_path_pairs(item, mappings, pairs);
            }
        }
        _ => {}
    }
}

/// Remap path fields (`cwd`, `projectPath`, etc.) inside JSONL session content.
/// Replaces the JSON-escaped string literals in place on the original line so key order
/// and formatting stay byte-for-byte stable across round-trips and prefix comparisons.
fn remap_session_jsonl(plain_bytes: &[u8], mappings: &[(String, String)]) -> (Vec<u8>, bool) {
    if mappings.is_empty() {
        return (plain_bytes.to_vec(), false);
    }
    let Ok(text) = std::str::from_utf8(plain_bytes) else {
        return (plain_bytes.to_vec(), false);
    };
    let mut out = String::with_capacity(text.len());
    let mut any_changed = false;
    let mut pairs = Vec::new();
    for chunk in text.split_inclusive('\n') {
        let (line, newline) = if let Some(stripped) = chunk.strip_suffix("\r\n") {
            (stripped, "\r\n")
        } else if let Some(stripped) = chunk.strip_suffix('\n') {
            (stripped, "\n")
        } else {
            (chunk, "")
        };
        pairs.clear();
        if let Ok(parsed) = serde_json::from_str::<Value>(line) {
            collect_remapped_path_pairs(&parsed, mappings, &mut pairs);
            if !pairs.is_empty() {
                let mut rewritten_line = line.to_owned();
                let mut line_changed = false;
                for (old_path, new_path) in &pairs {
                    if let (Ok(old_lit), Ok(new_lit)) = (
                        serde_json::to_string(old_path),
                        serde_json::to_string(new_path),
                    ) {
                        if rewritten_line.contains(&old_lit) {
                            rewritten_line = rewritten_line.replace(&old_lit, &new_lit);
                            line_changed = true;
                        }
                    }
                }
                if line_changed {
                    out.push_str(&rewritten_line);
                    out.push_str(newline);
                    any_changed = true;
                    continue;
                }
            }
        }
        out.push_str(chunk);
    }
    if any_changed {
        (out.into_bytes(), true)
    } else {
        (plain_bytes.to_vec(), false)
    }
}

fn decode_session_bytes(relative_path: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    if relative_path.ends_with(".zst") {
        zstd::stream::decode_all(bytes).ok()
    } else {
        Some(bytes.to_vec())
    }
}

fn encode_session_bytes(relative_path: &str, plain: &[u8]) -> Result<Vec<u8>, String> {
    if relative_path.ends_with(".zst") {
        zstd::stream::encode_all(plain, 3)
            .map_err(|error| format!("Could not compress zstd session: {error}"))
    } else {
        Ok(plain.to_vec())
    }
}

fn is_skipped_skill_entry(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "target" | "__pycache__" | ".DS_Store"
    )
}

fn collect_skill_files(
    skill_root: &Path,
    skill_name: &str,
    agent: Agent,
    out: &mut Vec<(Agent, String, String, PathBuf)>,
) {
    let dir = skill_root.join(skill_name);
    if !dir.is_dir() {
        return;
    }
    let mut entries: Vec<(String, PathBuf)> = Vec::new();
    for entry in WalkDir::new(&dir)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            e.depth() == 0
                || e.file_name()
                    .to_str()
                    .is_some_and(|name| !is_skipped_skill_entry(name))
        })
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.len() > MAX_FILE_BYTES {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(&dir) else {
            continue;
        };
        let rel_str = rel
            .components()
            .filter_map(|c| match c {
                Component::Normal(part) => part.to_str(),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("/");
        if rel_str.is_empty() {
            continue;
        }
        entries.push((
            format!("{skill_name}/{rel_str}"),
            entry.path().to_path_buf(),
        ));
    }
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    for (relative_path, disk_path) in entries {
        out.push((agent, "skills".into(), relative_path, disk_path));
    }
}

fn agent_prefix(agent: Agent) -> &'static str {
    match agent {
        Agent::Codex => "codex",
        Agent::ClaudeCode => "claude",
    }
}

fn logical_key(agent: Agent, category: &str, relative_path: &str) -> String {
    format!("{}/{category}/{relative_path}", agent_prefix(agent))
}

fn collect_local_files(
    roots: &Roots,
    agents: &[Agent],
) -> Result<Vec<(Agent, String, String, PathBuf)>, String> {
    let mut collected = Vec::new();
    for &agent in agents {
        let inv = migration::inventory_for(roots.clone(), agent)
            .map_err(|error| format!("Could not inventory {agent:?}: {error}"))?;
        let base_dir = match agent {
            Agent::Codex => &roots.codex,
            Agent::ClaudeCode => &roots.claude,
        };

        let categories: &[(&str, &str)] = match agent {
            Agent::Codex => &[
                ("sessions", "sessions"),
                ("memories", "memories"),
                ("guidance", "guidance"),
                ("configuration", "configuration"),
            ],
            Agent::ClaudeCode => &[
                ("sessions", "sessions"),
                ("memories", "memories"),
                ("guidance", "guidance"),
                ("configuration", "configuration"),
                ("artifacts", "artifacts"),
            ],
        };

        for (inv_field, category) in categories {
            if let Some(items) = inv[inv_field].as_array() {
                for item in items.iter().filter_map(Value::as_str) {
                    // For Claude Code artifacts in auto-sync, only sync plans/ (skip noisy paste-cache).
                    if agent == Agent::ClaudeCode
                        && *category == "artifacts"
                        && !item.starts_with("plans/")
                    {
                        continue;
                    }
                    let disk = if agent == Agent::ClaudeCode && item == ".claude.json" {
                        roots.claude_user_config.clone()
                    } else {
                        base_dir.join(item)
                    };
                    if disk.is_file() {
                        if let Ok(meta) = fs::metadata(&disk) {
                            if meta.len() <= MAX_FILE_BYTES {
                                collected.push((agent, (*category).into(), item.into(), disk));
                            }
                        }
                    }
                }
            }
        }

        // Collect user-installed skills (Codex: ~/.agents/skills + legacy ~/.codex/skills; Claude: ~/.claude/skills).
        if let Some(skill_names) = inv["skills"].as_array() {
            for skill_name in skill_names.iter().filter_map(Value::as_str) {
                match agent {
                    Agent::Codex => {
                        let shared_dir = roots.skills.join(skill_name);
                        if shared_dir.join("SKILL.md").is_file() {
                            collect_skill_files(&roots.skills, skill_name, agent, &mut collected);
                        } else {
                            let legacy_root = roots.codex.join("skills");
                            if legacy_root.join(skill_name).join("SKILL.md").is_file() {
                                collect_skill_files(
                                    &legacy_root,
                                    skill_name,
                                    agent,
                                    &mut collected,
                                );
                            }
                        }
                    }
                    Agent::ClaudeCode => {
                        let claude_skills = roots.claude.join("skills");
                        if claude_skills.join(skill_name).join("SKILL.md").is_file() {
                            collect_skill_files(&claude_skills, skill_name, agent, &mut collected);
                        }
                    }
                }
            }
        }
    }
    Ok(collected)
}

fn local_destination_path(
    roots: &Roots,
    agent: Agent,
    category: &str,
    relative_path: &str,
    mappings: &[(String, String)],
) -> Result<PathBuf, String> {
    if category == "skills" {
        let clean = safe_relative_path(relative_path)?;
        return match agent {
            Agent::Codex => Ok(roots.skills.join(clean)),
            Agent::ClaudeCode => Ok(roots.claude.join("skills").join(clean)),
        };
    }
    let effective_rel = if agent == Agent::ClaudeCode {
        remap_claude_relative_path(relative_path, mappings)
    } else {
        relative_path.to_owned()
    };
    let clean = safe_relative_path(&effective_rel)?;
    if agent == Agent::ClaudeCode && category == "configuration" && effective_rel == ".claude.json"
    {
        return Ok(roots.claude_user_config.clone());
    }
    let base = match agent {
        Agent::Codex => &roots.codex,
        Agent::ClaudeCode => &roots.claude,
    };
    Ok(base.join(clean))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Invalid target path: {}", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Could not create directory {}: {error}", parent.display()))?;
    let mut temp = NamedTempFile::new_in(parent)
        .map_err(|error| format!("Could not create temp file: {error}"))?;
    temp.write_all(bytes)
        .map_err(|error| format!("Could not write temp file: {error}"))?;
    temp.as_file()
        .sync_all()
        .map_err(|error| format!("Could not flush temp file: {error}"))?;
    temp.persist(path)
        .map_err(|error| format!("Could not persist {}: {error}", path.display()))?;
    Ok(())
}

fn backup_file(backup_dir: &Path, logical: &str, original: &Path) -> Result<(), String> {
    let target = backup_dir.join(safe_relative_path(logical)?);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create backup directory: {error}"))?;
    }
    fs::copy(original, &target)
        .map_err(|error| format!("Could not back up {}: {error}", original.display()))?;
    Ok(())
}

pub fn run_auto_sync(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    direction: SyncDirection,
) -> Result<AutoSyncReport, String> {
    let timestamp = unix_now();
    let hooks_cfg = hooks::config_path(home);
    let sync_cfg_path = config_path(home);
    let state_file = state_path(&sync_cfg_path);
    let mut state = load_state(&state_file);
    let mut hooks_ran = Vec::new();
    let device_id = sanitize_device_id(&config.device_id);

    let sync_root = match &config.transport {
        SyncTransport::Folder { path } => {
            fs::create_dir_all(path)
                .map_err(|error| format!("Could not open sync folder: {error}"))?;
            path.clone()
        }
        SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } => {
            prepare_git_workspace(repo_url, branch, local_clone)?;
            local_clone.clone()
        }
    };

    let _lock = DirLock::acquire(&sync_root)?;
    let devices_dir = sync_root.join("devices");
    fs::create_dir_all(&devices_dir)
        .map_err(|error| format!("Could not initialize devices directory: {error}"))?;

    let mut report = AutoSyncReport {
        timestamp,
        direction,
        device_id: device_id.clone(),
        pushed_added: 0,
        pushed_updated: 0,
        pushed_removed: 0,
        pushed_unchanged: 0,
        pulled_new: 0,
        pulled_updated: 0,
        pulled_skipped: 0,
        conflicts: Vec::new(),
        backup_directory: None,
        hooks_ran: Vec::new(),
    };

    // 1. Push local changes into devices/<self>/ (file-level incremental)
    if matches!(direction, SyncDirection::Both | SyncDirection::Push) {
        let pre_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({ "direction": "push" }),
            ..Default::default()
        };
        hooks_ran.extend(hooks::run_hooks(
            &hooks_cfg,
            HookEvent::PreExport,
            &pre_ctx,
        )?);

        let self_dir = devices_dir.join(&device_id);
        let index_path = self_dir.join("index.json");
        let previous_index: DeviceIndex = fs::read_to_string(&index_path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();

        let local_files = collect_local_files(&roots, &config.agents)?;
        let encrypt_recipient = config
            .recipient
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let encrypted = encrypt_recipient.is_some();

        let mut next_files = BTreeMap::new();
        let mut live_keys = BTreeSet::new();

        for (agent, category, relative_path, disk_path) in local_files {
            let Ok(plain) = fs::read(&disk_path) else {
                continue;
            };
            let hash = sha256_hex(&plain);
            let key = logical_key(agent, &category, &relative_path);
            let stored_rel = if encrypted {
                format!("{key}.age")
            } else {
                key.clone()
            };
            let stored_abs = self_dir.join(safe_relative_path(&stored_rel)?);
            live_keys.insert(key.clone());

            let unchanged = previous_index.files.get(&key).is_some_and(|prev| {
                prev.source_sha256 == hash
                    && prev.encrypted == encrypted
                    && prev.stored_path == stored_rel
                    && stored_abs.is_file()
            });

            if unchanged {
                report.pushed_unchanged += 1;
            } else {
                let bytes_to_write = if let Some(recipient) = encrypt_recipient {
                    encrypt_bytes(&plain, recipient)?
                } else {
                    plain
                };
                atomic_write(&stored_abs, &bytes_to_write)?;
                if previous_index.files.contains_key(&key) {
                    report.pushed_updated += 1;
                } else {
                    report.pushed_added += 1;
                }
            }

            next_files.insert(
                key,
                SyncFileEntry {
                    agent,
                    category,
                    relative_path,
                    stored_path: stored_rel,
                    source_sha256: hash,
                    bytes: fs::metadata(&disk_path).map(|m| m.len()).unwrap_or(0),
                    encrypted,
                },
            );
        }

        // Remove stale files that no longer exist locally.
        for (old_key, old_entry) in &previous_index.files {
            if !live_keys.contains(old_key) {
                if let Ok(clean) = safe_relative_path(&old_entry.stored_path) {
                    let _ = fs::remove_file(self_dir.join(clean));
                }
                report.pushed_removed += 1;
            }
        }

        let changed = report.pushed_added + report.pushed_updated + report.pushed_removed > 0;
        let current_home = Some(home.to_string_lossy().into_owned());
        if changed || !index_path.exists() || previous_index.home_dir != current_home {
            let next_index = DeviceIndex {
                format_version: 1,
                device_id: device_id.clone(),
                home_dir: current_home,
                updated_at: timestamp,
                files: next_files,
            };
            let index_bytes = serde_json::to_vec_pretty(&next_index)
                .map_err(|error| format!("Could not serialize device index: {error}"))?;
            atomic_write(&index_path, &index_bytes)?;

            if let SyncTransport::Git { branch, .. } = &config.transport {
                let rel_device = format!("devices/{device_id}");
                run_git(&sync_root, &["add", "--", &rel_device])?;
                let status = run_git(&sync_root, &["status", "--porcelain", "--", &rel_device])?;
                if !status.is_empty() {
                    let message = format!(
                        "sync({device_id}): +{} ~{} -{}",
                        report.pushed_added, report.pushed_updated, report.pushed_removed
                    );
                    if run_git(&sync_root, &["config", "user.name"]).is_err() {
                        run_git(
                            &sync_root,
                            &[
                                "-c",
                                "user.name=ThreadTote",
                                "-c",
                                "user.email=threadtote@local",
                                "commit",
                                "-m",
                                &message,
                            ],
                        )?;
                    } else {
                        run_git(&sync_root, &["commit", "-m", &message])?;
                    }
                    run_git(&sync_root, &["push", "-u", "origin", branch])?;
                }
            }
        }

        let post_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({
                "direction": "push",
                "added": report.pushed_added,
                "updated": report.pushed_updated,
                "removed": report.pushed_removed,
                "unchanged": report.pushed_unchanged,
            }),
            ..Default::default()
        };
        hooks_ran.extend(hooks::run_hooks(
            &hooks_cfg,
            HookEvent::PostExport,
            &post_ctx,
        )?);
    }

    // 2. Pull changes from other devices
    if matches!(direction, SyncDirection::Both | SyncDirection::Pull) {
        let pre_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({ "direction": "pull" }),
            ..Default::default()
        };
        hooks_ran.extend(hooks::run_hooks(&hooks_cfg, HookEvent::PreSync, &pre_ctx)?);

        let backup_dir = default_backup_root(home).join(format!("auto-sync-{timestamp}"));
        let mut created_backup = false;

        for entry in fs::read_dir(&devices_dir)
            .map_err(|error| format!("Could not read devices directory: {error}"))?
        {
            let entry = entry.map_err(|error| error.to_string())?;
            if !entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                continue;
            }
            let remote_device = entry.file_name().to_string_lossy().into_owned();
            if remote_device == device_id {
                continue;
            }
            let index_file = entry.path().join("index.json");
            let Ok(index_text) = fs::read_to_string(&index_file) else {
                continue;
            };
            let Ok(remote_index) = serde_json::from_str::<DeviceIndex>(&index_text) else {
                continue;
            };
            let mappings = build_path_mappings(config, remote_index.home_dir.as_deref(), home);

            for (key, file_entry) in remote_index.files {
                if !config.agents.contains(&file_entry.agent) {
                    continue;
                }
                let state_key = format!("{remote_device}:{key}");
                if state.applied.get(&state_key).map(String::as_str)
                    == Some(file_entry.source_sha256.as_str())
                {
                    report.pulled_skipped += 1;
                    continue;
                }

                let stored_path = entry
                    .path()
                    .join(safe_relative_path(&file_entry.stored_path)?);
                let Ok(raw_bytes) = fs::read(&stored_path) else {
                    continue;
                };
                let plain_bytes = if file_entry.encrypted {
                    let identity = config.identity.as_deref().ok_or_else(|| {
                        "Remote sync files are encrypted. Configure your private key path first."
                            .to_owned()
                    })?;
                    decrypt_bytes(&raw_bytes, identity)?
                } else {
                    raw_bytes
                };

                let is_session = file_entry.category == "sessions";
                let (remote_decoded_session, bytes_to_write) = if is_session {
                    if let Some(decoded) =
                        decode_session_bytes(&file_entry.relative_path, &plain_bytes)
                    {
                        let (remapped, changed) = remap_session_jsonl(&decoded, &mappings);
                        let encoded = if changed {
                            encode_session_bytes(&file_entry.relative_path, &remapped)?
                        } else {
                            plain_bytes
                        };
                        (Some(remapped), encoded)
                    } else {
                        (None, plain_bytes)
                    }
                } else {
                    (None, plain_bytes)
                };

                let dest_path = local_destination_path(
                    &roots,
                    file_entry.agent,
                    &file_entry.category,
                    &file_entry.relative_path,
                    &mappings,
                )?;

                if !dest_path.exists() {
                    if config.auto_merge {
                        atomic_write(&dest_path, &bytes_to_write)?;
                        state
                            .applied_local_hashes
                            .insert(state_key.clone(), sha256_hex(&bytes_to_write));
                        state.applied.insert(state_key, file_entry.source_sha256);
                        report.pulled_new += 1;
                    } else {
                        report.pulled_skipped += 1;
                    }
                    continue;
                }

                let local_bytes = fs::read(&dest_path).map_err(|error| {
                    format!("Could not read local file {}: {error}", dest_path.display())
                })?;
                if local_bytes == bytes_to_write {
                    state
                        .applied_local_hashes
                        .insert(state_key.clone(), sha256_hex(&local_bytes));
                    state.applied.insert(state_key, file_entry.source_sha256);
                    report.pulled_skipped += 1;
                    continue;
                }

                let local_hash = sha256_hex(&local_bytes);
                let (same_decoded, fast_forward, target_ahead) =
                    if let Some(remote_plain) = remote_decoded_session.as_deref() {
                        if let Some(local_plain) =
                            decode_session_bytes(&file_entry.relative_path, &local_bytes)
                        {
                            (
                                local_plain == remote_plain,
                                remote_plain.starts_with(&local_plain),
                                local_plain.starts_with(remote_plain),
                            )
                        } else {
                            (false, false, false)
                        }
                    } else {
                        (false, false, false)
                    };

                if same_decoded || target_ahead {
                    // Local session matches decoded content or already has strictly more turns; keep local safely.
                    state
                        .applied_local_hashes
                        .insert(state_key.clone(), local_hash);
                    state.applied.insert(state_key, file_entry.source_sha256);
                    report.pulled_skipped += 1;
                    continue;
                }

                let clean_base = state.applied.get(&state_key).map(String::as_str)
                    == Some(local_hash.as_str())
                    || state
                        .applied_local_hashes
                        .get(&state_key)
                        .map(String::as_str)
                        == Some(local_hash.as_str());

                if (fast_forward || clean_base) && config.auto_merge {
                    backup_file(&backup_dir, &key, &dest_path)?;
                    created_backup = true;
                    atomic_write(&dest_path, &bytes_to_write)?;
                    state
                        .applied_local_hashes
                        .insert(state_key.clone(), sha256_hex(&bytes_to_write));
                    state.applied.insert(state_key, file_entry.source_sha256);
                    report.pulled_updated += 1;
                } else {
                    report.conflicts.push(SyncConflict {
                        device_id: remote_device.clone(),
                        agent: file_entry.agent,
                        category: file_entry.category,
                        relative_path: file_entry.relative_path,
                        reason: if is_session {
                            "Session diverged on both devices; local copy was preserved.".into()
                        } else {
                            "File changed on both devices; local copy was preserved.".into()
                        },
                    });
                }
            }
        }

        if created_backup {
            report.backup_directory = Some(backup_dir);
        }

        if !report.conflicts.is_empty() {
            let conflict_ctx = HookContext {
                device_id: Some(device_id.clone()),
                dest: Some(sync_root.clone()),
                detail: json!({ "conflicts": report.conflicts }),
                ..Default::default()
            };
            hooks_ran.extend(hooks::run_hooks(
                &hooks_cfg,
                HookEvent::OnConflict,
                &conflict_ctx,
            )?);
        }

        let post_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({
                "direction": "pull",
                "new": report.pulled_new,
                "updated": report.pulled_updated,
                "skipped": report.pulled_skipped,
                "conflicts": report.conflicts.len(),
            }),
            ..Default::default()
        };
        hooks_ran.extend(hooks::run_hooks(
            &hooks_cfg,
            HookEvent::PostSync,
            &post_ctx,
        )?);
    }

    if direction == SyncDirection::Both || direction == SyncDirection::Pull {
        state.pending_conflicts = report.conflicts.clone();
    }
    state.last_sync_at = Some(timestamp);
    state.last_error = None;
    save_state(&state_file, &state);
    append_history(
        &history_path(&sync_cfg_path),
        &AutoSyncHistoryEntry {
            timestamp: report.timestamp,
            direction: report.direction,
            device_id: report.device_id.clone(),
            pushed_added: report.pushed_added,
            pushed_updated: report.pushed_updated,
            pushed_removed: report.pushed_removed,
            pushed_unchanged: report.pushed_unchanged,
            pulled_new: report.pulled_new,
            pulled_updated: report.pulled_updated,
            pulled_skipped: report.pulled_skipped,
            conflicts: report.conflicts.clone(),
            backup_directory: report.backup_directory.clone(),
            error: None,
        },
    );
    report.hooks_ran = hooks_ran;
    Ok(report)
}

fn list_remote_devices(sync_root: &Path, self_device_id: &str) -> Vec<String> {
    let devices_dir = sync_root.join("devices");
    let Ok(entries) = fs::read_dir(&devices_dir) else {
        return Vec::new();
    };
    let mut devices = Vec::new();
    for entry in entries.flatten() {
        if entry.path().is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name != self_device_id && entry.path().join("index.json").is_file() {
                devices.push(name);
            }
        }
    }
    devices.sort();
    devices
}

pub fn test_connection(
    home: &Path,
    config: &AutoSyncConfig,
) -> Result<ConnectionTestResult, String> {
    let self_id = sanitize_device_id(&config.device_id);
    match &config.transport {
        SyncTransport::Folder { path } => {
            if path.as_os_str().is_empty() {
                return Err("Shared folder path is empty.".into());
            }
            fs::create_dir_all(path).map_err(|error| {
                format!("Cannot access shared folder {}: {error}", path.display())
            })?;
            let probe = path.join(format!(".threadtote-probe-{}", std::process::id()));
            fs::write(&probe, b"ok")
                .map_err(|error| format!("Shared folder is not writable: {error}"))?;
            let _ = fs::remove_file(&probe);
            let remote_devices = list_remote_devices(path, &self_id);
            let detail = if remote_devices.is_empty() {
                format!("Folder is readable and writable ({}).", path.display())
            } else {
                format!(
                    "Folder is readable and writable; found {} other device(s): {}.",
                    remote_devices.len(),
                    remote_devices.join(", ")
                )
            };
            Ok(ConnectionTestResult {
                ok: true,
                transport: "folder".into(),
                detail,
                remote_devices,
            })
        }
        SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } => {
            let url = repo_url.trim();
            if url.is_empty() {
                return Err("Git repository URL is empty.".into());
            }
            let output = Command::new("git")
                .args(["ls-remote", "--heads", url])
                .output()
                .map_err(|error| format!("Failed to run git ls-remote: {error}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                return Err(if stderr.is_empty() {
                    "Could not reach Git repository (check URL, SSH key, or credentials).".into()
                } else {
                    format!("Could not reach Git repository: {stderr}")
                });
            }
            let stdout = String::from_utf8_lossy(&output.stdout);
            let target_ref = format!("refs/heads/{}", branch.trim());
            let branch_exists = stdout.lines().any(|line| line.ends_with(&target_ref));
            let clone_dir = if local_clone.as_os_str().is_empty() {
                default_clone_dir(home)
            } else {
                local_clone.clone()
            };
            let remote_devices = list_remote_devices(&clone_dir, &self_id);
            let detail = if branch_exists {
                format!(
                    "Connected to Git repository; branch '{}' exists.",
                    branch.trim()
                )
            } else {
                format!(
                    "Connected to Git repository; branch '{}' will be created on first push.",
                    branch.trim()
                )
            };
            Ok(ConnectionTestResult {
                ok: true,
                transport: "git".into(),
                detail,
                remote_devices,
            })
        }
    }
}

pub fn resolve_conflict(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    remote_device_id: &str,
    agent: Agent,
    category: &str,
    relative_path: &str,
    resolution: ConflictResolution,
) -> Result<ConflictResolveResult, String> {
    let sync_cfg_path = config_path(home);
    let state_file = state_path(&sync_cfg_path);
    let mut state = load_state(&state_file);

    let sync_root = match &config.transport {
        SyncTransport::Folder { path } => path.clone(),
        SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } => {
            let clone_dir = if local_clone.as_os_str().is_empty() {
                default_clone_dir(home)
            } else {
                local_clone.clone()
            };
            prepare_git_workspace(repo_url, branch, &clone_dir)?;
            clone_dir
        }
    };

    let _lock = DirLock::acquire(&sync_root)?;
    let remote_device_dir = sync_root
        .join("devices")
        .join(sanitize_device_id(remote_device_id));
    let remote_index_path = remote_device_dir.join("index.json");
    let raw_index = fs::read_to_string(&remote_index_path)
        .map_err(|error| format!("Could not read remote device index: {error}"))?;
    let remote_index: DeviceIndex = serde_json::from_str(&raw_index)
        .map_err(|error| format!("Invalid remote device index: {error}"))?;

    let key = logical_key(agent, category, relative_path);
    let entry = remote_index.files.get(&key).ok_or_else(|| {
        format!("Remote file '{key}' is no longer present in device '{remote_device_id}'.")
    })?;
    let mappings = build_path_mappings(config, remote_index.home_dir.as_deref(), home);
    let dest_path = local_destination_path(&roots, agent, category, relative_path, &mappings)?;
    let state_key = format!("{remote_device_id}:{key}");

    let mut backup_path = None;
    let mut written_hash = None;
    if resolution == ConflictResolution::UseRemote {
        let stored_full = remote_device_dir.join(safe_relative_path(&entry.stored_path)?);
        let raw_stored = fs::read(&stored_full).map_err(|error| {
            format!(
                "Could not read remote file {}: {error}",
                stored_full.display()
            )
        })?;
        let plain_bytes = if entry.encrypted {
            let identity = config.identity.as_deref().ok_or_else(|| {
                "Conflict file is encrypted; configure a decryption identity key first.".to_owned()
            })?;
            decrypt_bytes(&raw_stored, identity)?
        } else {
            raw_stored
        };
        let bytes_to_write = if category == "sessions" {
            if let Some(decoded) = decode_session_bytes(relative_path, &plain_bytes) {
                let (remapped, changed) = remap_session_jsonl(&decoded, &mappings);
                if changed {
                    encode_session_bytes(relative_path, &remapped)?
                } else {
                    plain_bytes
                }
            } else {
                plain_bytes
            }
        } else {
            plain_bytes
        };
        if dest_path.is_file() {
            let backup_dir =
                default_backup_root(home).join(format!("conflict-resolve-{}", unix_now()));
            backup_file(&backup_dir, &key, &dest_path)?;
            backup_path = Some(backup_dir.join(safe_relative_path(&key)?));
        }
        atomic_write(&dest_path, &bytes_to_write)?;
        written_hash = Some(sha256_hex(&bytes_to_write));
    }

    if let Some(hash) = written_hash {
        state.applied_local_hashes.insert(state_key.clone(), hash);
    } else if let Ok(local_bytes) = fs::read(&dest_path) {
        state
            .applied_local_hashes
            .insert(state_key.clone(), sha256_hex(&local_bytes));
    }
    state.applied.insert(state_key, entry.source_sha256.clone());
    state.pending_conflicts.retain(|item| {
        !(item.device_id == remote_device_id
            && item.agent == agent
            && item.category == category
            && item.relative_path == relative_path)
    });
    let remaining = state.pending_conflicts.clone();
    save_state(&state_file, &state);

    Ok(ConflictResolveResult {
        resolved: true,
        resolution,
        local_path: dest_path,
        backup_path,
        remaining_conflicts: remaining,
    })
}

pub fn resolve_cli_binary(home: &Path) -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("THREADTOTE_CLI_BIN") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(current) = std::env::current_exe() {
        let stem = current
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        if stem.eq_ignore_ascii_case("threadtote") {
            return Some(current);
        }
        if let Some(dir) = current.parent() {
            let sibling = dir.join(if cfg!(windows) {
                "threadtote.exe"
            } else {
                "threadtote"
            });
            if sibling.is_file() {
                return Some(sibling);
            }
        }
    }
    let candidates: Vec<PathBuf> = if cfg!(windows) {
        let mut list = Vec::new();
        if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
            list.push(PathBuf::from(local_app).join("ThreadTote/bin/threadtote.exe"));
        }
        list.push(home.join(".local/bin/threadtote.exe"));
        list
    } else {
        vec![
            home.join(".local/bin/threadtote"),
            PathBuf::from("/opt/homebrew/bin/threadtote"),
            PathBuf::from("/usr/local/bin/threadtote"),
        ]
    };
    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn effective_schedule(config: &AutoSyncConfig) -> SyncSchedule {
    config.schedule.clone().unwrap_or(SyncSchedule::Interval {
        minutes: config.interval_minutes.max(1),
    })
}

fn xml_escape(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn render_launchd_plist(cli_path: &Path, schedule: &SyncSchedule, log_path: &Path) -> String {
    let schedule_xml = match schedule {
        SyncSchedule::Interval { minutes } => format!(
            "  <key>StartInterval</key>\n  <integer>{}</integer>",
            (*minutes).max(1) * 60
        ),
        SyncSchedule::Hourly { minute } => format!(
            "  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Minute</key>\n    <integer>{minute}</integer>\n  </dict>"
        ),
        SyncSchedule::Daily { hour, minute } => format!(
            "  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Hour</key>\n    <integer>{hour}</integer>\n    <key>Minute</key>\n    <integer>{minute}</integer>\n  </dict>"
        ),
        SyncSchedule::Weekly { days, hour, minute } => {
            let dicts: Vec<String> = days
                .iter()
                .map(|day| {
                    let launchd_day = day % 7;
                    format!(
                        "    <dict>\n      <key>Weekday</key>\n      <integer>{launchd_day}</integer>\n      <key>Hour</key>\n      <integer>{hour}</integer>\n      <key>Minute</key>\n      <integer>{minute}</integer>\n    </dict>"
                    )
                })
                .collect();
            format!(
                "  <key>StartCalendarInterval</key>\n  <array>\n{}\n  </array>",
                dicts.join("\n")
            )
        }
    };
    let bin = xml_escape(&cli_path.to_string_lossy());
    let log = xml_escape(&log_path.to_string_lossy());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.agentmigration.threadtote.autosync</string>
  <key>ProgramArguments</key>
  <array>
    <string>{bin}</string>
    <string>auto-sync</string>
    <string>run</string>
  </array>
{schedule_xml}
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
</dict>
</plist>
"#
    )
}

pub fn render_systemd_units(cli_path: &Path, schedule: &SyncSchedule) -> (String, String) {
    let service = format!(
        "[Unit]\nDescription=ThreadTote automatic incremental sync\n\n[Service]\nType=oneshot\nExecStart=\"{}\" auto-sync run\n",
        cli_path.to_string_lossy()
    );
    let trigger = match schedule {
        SyncSchedule::Interval { minutes } => {
            format!("OnBootSec=2min\nOnUnitActiveSec={}min", (*minutes).max(1))
        }
        SyncSchedule::Hourly { minute } => format!("OnCalendar=*-*-* *:{minute:02}:00"),
        SyncSchedule::Daily { hour, minute } => {
            format!("OnCalendar=*-*-* {hour:02}:{minute:02}:00")
        }
        SyncSchedule::Weekly { days, hour, minute } => {
            let names: Vec<&str> = days
                .iter()
                .filter_map(|d| match d {
                    1 => Some("Mon"),
                    2 => Some("Tue"),
                    3 => Some("Wed"),
                    4 => Some("Thu"),
                    5 => Some("Fri"),
                    6 => Some("Sat"),
                    7 => Some("Sun"),
                    _ => None,
                })
                .collect();
            format!(
                "OnCalendar={} *-*-* {hour:02}:{minute:02}:00",
                names.join(",")
            )
        }
    };
    let timer = format!(
        "[Unit]\nDescription=ThreadTote automatic sync timer\n\n[Timer]\n{trigger}\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n"
    );
    (service, timer)
}

pub fn scheduler_status(home: &Path) -> SchedulerStatus {
    let cli_path = resolve_cli_binary(home);
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.threadtote.autosync.plist");
        let installed = plist.is_file();
        return SchedulerStatus {
            supported: true,
            installed,
            backend: "launchd".into(),
            target_path: Some(plist),
            cli_path,
            detail: if installed {
                "macOS LaunchAgent is installed and runs even when ThreadTote is closed.".into()
            } else {
                "macOS LaunchAgent is not installed.".into()
            },
        };
    }
    #[cfg(target_os = "windows")]
    {
        let installed = Command::new("schtasks")
            .args(["/Query", "/TN", "ThreadTote AutoSync"])
            .output()
            .is_ok_and(|out| out.status.success());
        return SchedulerStatus {
            supported: true,
            installed,
            backend: "schtasks".into(),
            target_path: None,
            cli_path,
            detail: if installed {
                "Windows Scheduled Task 'ThreadTote AutoSync' is installed.".into()
            } else {
                "Windows Scheduled Task is not installed.".into()
            },
        };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let timer = home.join(".config/systemd/user/threadtote-autosync.timer");
        let installed = timer.is_file();
        return SchedulerStatus {
            supported: true,
            installed,
            backend: "systemd".into(),
            target_path: Some(timer),
            cli_path,
            detail: if installed {
                "systemd user timer is installed.".into()
            } else {
                "systemd user timer is not installed.".into()
            },
        };
    }
}

pub fn install_scheduler(
    home: &Path,
    config: &AutoSyncConfig,
    cli_override: Option<&Path>,
) -> Result<SchedulerStatus, String> {
    let schedule = effective_schedule(config);
    schedule.validate()?;
    let cli_path = cli_override
        .map(PathBuf::from)
        .or_else(|| resolve_cli_binary(home))
        .ok_or_else(|| {
            "Could not find the 'threadtote' CLI binary. Install the CLI first (see README) so background sync can run when the app is closed.".to_owned()
        })?;

    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.threadtote.autosync.plist");
        let log_path = home.join("Library/Logs/ThreadTote-autosync.log");
        let content = render_launchd_plist(&cli_path, &schedule, &log_path);
        atomic_write(&plist, content.as_bytes())?;
        let _ = Command::new("launchctl")
            .args(["unload", &plist.to_string_lossy()])
            .output();
        let load = Command::new("launchctl")
            .args(["load", "-w", &plist.to_string_lossy()])
            .output();
        if let Ok(out) = load {
            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_owned();
                if !err.is_empty() {
                    return Err(format!(
                        "LaunchAgent written, but launchctl load failed: {err}"
                    ));
                }
            }
        }
        return Ok(scheduler_status(home));
    }

    #[cfg(target_os = "windows")]
    {
        let task_cmd = format!("\"{}\" auto-sync run", cli_path.to_string_lossy());
        let mut args: Vec<String> = vec![
            "/Create".into(),
            "/F".into(),
            "/TN".into(),
            "ThreadTote AutoSync".into(),
            "/TR".into(),
            task_cmd,
        ];
        match schedule {
            SyncSchedule::Interval { minutes } => {
                args.extend([
                    "/SC".into(),
                    "MINUTE".into(),
                    "/MO".into(),
                    minutes.max(1).to_string(),
                ]);
            }
            SyncSchedule::Hourly { minute } => {
                args.extend([
                    "/SC".into(),
                    "HOURLY".into(),
                    "/ST".into(),
                    format!("00:{minute:02}"),
                ]);
            }
            SyncSchedule::Daily { hour, minute } => {
                args.extend([
                    "/SC".into(),
                    "DAILY".into(),
                    "/ST".into(),
                    format!("{hour:02}:{minute:02}"),
                ]);
            }
            SyncSchedule::Weekly { days, hour, minute } => {
                let day_names: Vec<&str> = days
                    .iter()
                    .filter_map(|d| match d {
                        1 => Some("MON"),
                        2 => Some("TUE"),
                        3 => Some("WED"),
                        4 => Some("THU"),
                        5 => Some("FRI"),
                        6 => Some("SAT"),
                        7 => Some("SUN"),
                        _ => None,
                    })
                    .collect();
                args.extend([
                    "/SC".into(),
                    "WEEKLY".into(),
                    "/D".into(),
                    day_names.join(","),
                    "/ST".into(),
                    format!("{hour:02}:{minute:02}"),
                ]);
            }
        }
        let output = Command::new("schtasks")
            .args(&args)
            .output()
            .map_err(|error| format!("Failed to run schtasks: {error}"))?;
        if !output.status.success() {
            let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
            return Err(format!("Could not create Windows Scheduled Task: {detail}"));
        }
        return Ok(scheduler_status(home));
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let unit_dir = home.join(".config/systemd/user");
        let (service, timer) = render_systemd_units(&cli_path, &schedule);
        atomic_write(
            &unit_dir.join("threadtote-autosync.service"),
            service.as_bytes(),
        )?;
        atomic_write(
            &unit_dir.join("threadtote-autosync.timer"),
            timer.as_bytes(),
        )?;
        let _ = Command::new("systemctl")
            .args(["--user", "daemon-reload"])
            .output();
        let _ = Command::new("systemctl")
            .args(["--user", "enable", "--now", "threadtote-autosync.timer"])
            .output();
        return Ok(scheduler_status(home));
    }
}

pub fn uninstall_scheduler(home: &Path) -> Result<SchedulerStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.threadtote.autosync.plist");
        if plist.is_file() {
            let _ = Command::new("launchctl")
                .args(["unload", "-w", &plist.to_string_lossy()])
                .output();
            fs::remove_file(&plist)
                .map_err(|error| format!("Could not remove LaunchAgent plist: {error}"))?;
        }
        return Ok(scheduler_status(home));
    }

    #[cfg(target_os = "windows")]
    {
        let _ = Command::new("schtasks")
            .args(["/Delete", "/F", "/TN", "ThreadTote AutoSync"])
            .output();
        return Ok(scheduler_status(home));
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let unit_dir = home.join(".config/systemd/user");
        let _ = Command::new("systemctl")
            .args(["--user", "disable", "--now", "threadtote-autosync.timer"])
            .output();
        let _ = fs::remove_file(unit_dir.join("threadtote-autosync.timer"));
        let _ = fs::remove_file(unit_dir.join("threadtote-autosync.service"));
        let _ = Command::new("systemctl")
            .args(["--user", "daemon-reload"])
            .output();
        return Ok(scheduler_status(home));
    }
}

pub fn default_agent_hook_command(threadtote_bin: &str) -> String {
    format!("{threadtote_bin} auto-sync run --push-only >/dev/null 2>&1 &")
}

fn install_agent_hook_in_json(
    settings_path: &Path,
    label: &str,
    event: &str,
    command: &str,
) -> Result<PathBuf, String> {
    let event = event.trim();
    if event.is_empty() {
        return Err("Agent hook event name cannot be empty.".into());
    }
    let command = command.trim();
    if command.is_empty() {
        return Err("Agent hook command cannot be empty.".into());
    }
    if let Some(parent) = settings_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create {label} directory: {error}"))?;
    }
    let mut settings: Value = if settings_path.exists() {
        let text = fs::read_to_string(settings_path)
            .map_err(|error| format!("Could not read {label}: {error}"))?;
        serde_json::from_str(&text).map_err(|error| format!("Invalid {label}: {error}"))?
    } else {
        json!({})
    };

    let obj = settings
        .as_object_mut()
        .ok_or_else(|| format!("{label} root must be a JSON object"))?;
    let hooks_obj = obj
        .entry("hooks")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| format!("{label} 'hooks' must be an object"))?;
    let event_list = hooks_obj
        .entry(event.to_owned())
        .or_insert_with(|| json!([]))
        .as_array_mut()
        .ok_or_else(|| format!("{label} 'hooks.{event}' must be an array"))?;

    let mut updated = false;
    for entry in event_list.iter_mut() {
        if let Some(hooks) = entry.get_mut("hooks").and_then(Value::as_array_mut) {
            for hook in hooks.iter_mut() {
                if hook["command"]
                    .as_str()
                    .is_some_and(|cmd| cmd.contains("threadtote") && cmd.contains("auto-sync"))
                {
                    hook["command"] = Value::String(command.to_owned());
                    updated = true;
                }
            }
        }
    }

    if !updated {
        event_list.push(json!({
            "hooks": [
                {
                    "type": "command",
                    "command": command,
                }
            ]
        }));
    }
    let formatted = serde_json::to_vec_pretty(&settings)
        .map_err(|error| format!("Could not serialize {label}: {error}"))?;
    atomic_write(settings_path, &formatted)?;
    Ok(settings_path.to_path_buf())
}

pub fn install_claude_stop_hook(
    claude_home: &Path,
    threadtote_bin: &str,
    event: Option<&str>,
    command: Option<&str>,
) -> Result<PathBuf, String> {
    let default_cmd = default_agent_hook_command(threadtote_bin);
    install_agent_hook_in_json(
        &claude_home.join("settings.json"),
        "Claude settings.json",
        event.unwrap_or("Stop"),
        command.unwrap_or(&default_cmd),
    )
}

pub fn install_codex_stop_hook(
    codex_home: &Path,
    threadtote_bin: &str,
    event: Option<&str>,
    command: Option<&str>,
) -> Result<PathBuf, String> {
    let default_cmd = default_agent_hook_command(threadtote_bin);
    install_agent_hook_in_json(
        &codex_home.join("hooks.json"),
        "Codex hooks.json",
        event.unwrap_or("Stop"),
        command.unwrap_or(&default_cmd),
    )
}

pub fn render_autostart_plist(app_exe: &Path) -> String {
    let bin = xml_escape(&app_exe.to_string_lossy());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>dev.agentmigration.desktop.autostart</string>
  <key>ProgramArguments</key>
  <array>
    <string>{bin}</string>
    <string>--background</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
"#
    )
}

pub fn render_autostart_desktop_entry(app_exe: &Path) -> String {
    format!(
        "[Desktop Entry]\nType=Application\nName=ThreadTote\nExec=\"{}\" --background\nX-GNOME-Autostart-enabled=true\n",
        app_exe.to_string_lossy()
    )
}

pub fn autostart_status(home: &Path) -> AutostartStatus {
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.desktop.autostart.plist");
        let enabled = plist.is_file();
        return AutostartStatus {
            supported: true,
            enabled,
            backend: "launchd".into(),
            detail: if enabled {
                "ThreadTote launches silently in the menu bar at login.".into()
            } else {
                "Launch at login is disabled.".into()
            },
        };
    }
    #[cfg(target_os = "windows")]
    {
        let _ = home;
        let enabled = Command::new("reg")
            .args([
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "ThreadTote",
            ])
            .output()
            .is_ok_and(|out| out.status.success());
        return AutostartStatus {
            supported: true,
            enabled,
            backend: "registry".into(),
            detail: if enabled {
                "ThreadTote launches silently in the system tray at login.".into()
            } else {
                "Launch at login is disabled.".into()
            },
        };
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let desktop_file = home.join(".config/autostart/threadtote.desktop");
        let enabled = desktop_file.is_file();
        return AutostartStatus {
            supported: true,
            enabled,
            backend: "xdg-autostart".into(),
            detail: if enabled {
                "ThreadTote launches silently in the background at login.".into()
            } else {
                "Launch at login is disabled.".into()
            },
        };
    }
}

pub fn set_autostart(
    home: &Path,
    app_exe: &Path,
    enabled: bool,
) -> Result<AutostartStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let plist = home.join("Library/LaunchAgents/dev.agentmigration.desktop.autostart.plist");
        if enabled {
            let content = render_autostart_plist(app_exe);
            atomic_write(&plist, content.as_bytes())?;
        } else if plist.is_file() {
            fs::remove_file(&plist)
                .map_err(|error| format!("Could not remove autostart LaunchAgent: {error}"))?;
        }
        return Ok(autostart_status(home));
    }
    #[cfg(target_os = "windows")]
    {
        let _ = home;
        if enabled {
            let cmd = format!("\"{}\" --background", app_exe.to_string_lossy());
            let output = Command::new("reg")
                .args([
                    "add",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "ThreadTote",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &cmd,
                    "/f",
                ])
                .output()
                .map_err(|error| format!("Failed to update Windows startup entry: {error}"))?;
            if !output.status.success() {
                let detail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                return Err(format!("Could not enable launch at login: {detail}"));
            }
        } else {
            let _ = Command::new("reg")
                .args([
                    "delete",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "ThreadTote",
                    "/f",
                ])
                .output();
        }
        return Ok(autostart_status(home));
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let desktop_file = home.join(".config/autostart/threadtote.desktop");
        if enabled {
            let content = render_autostart_desktop_entry(app_exe);
            atomic_write(&desktop_file, content.as_bytes())?;
        } else if desktop_file.is_file() {
            fs::remove_file(&desktop_file)
                .map_err(|error| format!("Could not remove autostart entry: {error}"))?;
        }
        return Ok(autostart_status(home));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn incremental_folder_sync_encrypts_fast_forwards_and_preserves_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home_a = dir.path().join("home-a");
        let home_b = dir.path().join("home-b");
        fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
        fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

        let key_path = dir.path().join("sync.key");
        let key_info = migration::generate_key(key_path.clone()).unwrap();
        let recipient = key_info["recipient"].as_str().unwrap().to_owned();

        let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-11111111-1111-4111-8111-111111111111.jsonl";
        let turn1 = "{\"type\":\"session_meta\",\"payload\":{\"id\":\"11111111-1111-4111-8111-111111111111\",\"cwd\":\"/tmp/demo\"}}\n";
        let turn2 =
            "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 2\"}}\n";
        fs::write(home_a.join(".codex").join(session_rel), turn1).unwrap();

        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "mac-a".into(),
            agents: vec![Agent::Codex],
            recipient: Some(recipient.clone()),
            identity: Some(key_path.clone()),
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        let cfg_b = AutoSyncConfig {
            device_id: "mac-b".into(),
            ..cfg_a.clone()
        };

        // Push from A (encrypted)
        let r1 = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(r1.pushed_added, 1);
        assert!(sync_dir
            .join("devices/mac-a/codex/sessions")
            .join(format!("{session_rel}.age"))
            .is_file());

        // Second push with no changes does zero re-encryption/writes
        let r2 = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(r2.pushed_added, 0);
        assert_eq!(r2.pushed_updated, 0);
        assert_eq!(r2.pushed_unchanged, 1);

        // Pull into B creates the decrypted session
        let p1 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(p1.pulled_new, 1);
        assert_eq!(
            fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap(),
            turn1
        );

        // Append turn 2 on A -> fast-forwards cleanly on B with backup
        fs::write(
            home_a.join(".codex").join(session_rel),
            format!("{turn1}{turn2}"),
        )
        .unwrap();
        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let p2 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(p2.pulled_updated, 1);
        assert!(p2.backup_directory.is_some());
        assert_eq!(
            fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap(),
            format!("{turn1}{turn2}")
        );

        // Diverge on both A and B -> conflict preserved, B is NOT overwritten
        fs::write(
            home_a.join(".codex").join(session_rel),
            format!("{turn1}{turn2}{{\"turn\":\"A\"}}\n"),
        )
        .unwrap();
        let b_diverged = format!("{turn1}{turn2}{{\"turn\":\"B\"}}\n");
        fs::write(home_b.join(".codex").join(session_rel), &b_diverged).unwrap();
        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let p3 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(p3.conflicts.len(), 1);
        assert_eq!(
            fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap(),
            b_diverged
        );
    }

    #[test]
    fn incremental_git_sync_pushes_and_pulls_between_two_devices() {
        let dir = tempfile::tempdir().unwrap();
        let bare = dir.path().join("remote.git");
        let init = Command::new("git")
            .args(["init", "--bare", "-q", &bare.to_string_lossy()])
            .status()
            .unwrap();
        assert!(init.success());

        let home_a = dir.path().join("home-a");
        let home_b = dir.path().join("home-b");
        fs::create_dir_all(home_a.join(".codex")).unwrap();
        fs::create_dir_all(home_b.join(".codex")).unwrap();
        fs::write(home_a.join(".codex/AGENTS.md"), "# Team rules\n").unwrap();

        let clone_a = dir.path().join("clone-a");
        let clone_b = dir.path().join("clone-b");
        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Git {
                repo_url: bare.to_string_lossy().into_owned(),
                branch: "main".into(),
                local_clone: clone_a.clone(),
            },
            device_id: "dev-a".into(),
            agents: vec![Agent::Codex],
            recipient: None,
            identity: None,
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        // Seed git identity in clone after first init if global git config is absent.
        let cfg_b = AutoSyncConfig {
            transport: SyncTransport::Git {
                repo_url: bare.to_string_lossy().into_owned(),
                branch: "main".into(),
                local_clone: clone_b,
            },
            device_id: "dev-b".into(),
            ..cfg_a.clone()
        };

        let pushed =
            run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(pushed.pushed_added, 1);

        let pulled =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pulled.pulled_new, 1);
        assert_eq!(
            fs::read_to_string(home_b.join(".codex/AGENTS.md")).unwrap(),
            "# Team rules\n"
        );
    }

    #[test]
    fn installs_codex_and_claude_stop_hooks_idempotently() {
        let dir = tempfile::tempdir().unwrap();
        let codex = dir.path().join(".codex");
        let claude = dir.path().join(".claude");

        let codex_path = install_codex_stop_hook(&codex, "threadtote", None, None).unwrap();
        install_codex_stop_hook(
            &codex,
            "threadtote",
            Some("Stop"),
            Some("threadtote auto-sync run"),
        )
        .unwrap();
        let codex_json: Value =
            serde_json::from_str(&fs::read_to_string(&codex_path).unwrap()).unwrap();
        assert_eq!(codex_json["hooks"]["Stop"].as_array().unwrap().len(), 1);
        assert_eq!(
            codex_json["hooks"]["Stop"][0]["hooks"][0]["command"].as_str(),
            Some("threadtote auto-sync run")
        );

        let claude_path =
            install_claude_stop_hook(&claude, "threadtote", Some("SessionEnd"), None).unwrap();
        install_claude_stop_hook(&claude, "threadtote", Some("SessionEnd"), None).unwrap();
        let claude_json: Value =
            serde_json::from_str(&fs::read_to_string(&claude_path).unwrap()).unwrap();
        assert_eq!(
            claude_json["hooks"]["SessionEnd"].as_array().unwrap().len(),
            1
        );
    }

    #[test]
    fn tests_connection_records_history_and_resolves_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared");
        let home_a = dir.path().join("home-a");
        let home_b = dir.path().join("home-b");
        fs::create_dir_all(home_a.join(".codex")).unwrap();
        fs::create_dir_all(home_b.join(".codex")).unwrap();
        fs::write(home_a.join(".codex/AGENTS.md"), "# From A\n").unwrap();
        fs::write(home_b.join(".codex/AGENTS.md"), "# From B\n").unwrap();

        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "mac-a".into(),
            agents: vec![Agent::Codex],
            recipient: None,
            identity: None,
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        let cfg_b = AutoSyncConfig {
            device_id: "mac-b".into(),
            ..cfg_a.clone()
        };

        let probe = test_connection(&home_a, &cfg_a).unwrap();
        assert!(probe.ok);
        assert_eq!(probe.transport, "folder");

        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let pull =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pull.conflicts.len(), 1);
        assert_eq!(pending_conflicts(&home_b).len(), 1);
        assert_eq!(load_history(&home_b, 10).len(), 1);

        // Resolve by taking remote: backs up local and overwrites with A's file.
        let resolved = resolve_conflict(
            &home_b,
            Roots::new(&home_b),
            &cfg_b,
            "mac-a",
            Agent::Codex,
            "guidance",
            "AGENTS.md",
            ConflictResolution::UseRemote,
        )
        .unwrap();
        assert!(resolved.resolved);
        assert!(resolved.backup_path.is_some());
        assert!(resolved.remaining_conflicts.is_empty());
        assert_eq!(
            fs::read_to_string(home_b.join(".codex/AGENTS.md")).unwrap(),
            "# From A\n"
        );
    }

    #[test]
    fn renders_launchd_and_systemd_schedules() {
        let bin = Path::new("/usr/local/bin/threadtote");
        let log = Path::new("/tmp/autosync.log");

        let plist = render_launchd_plist(
            bin,
            &SyncSchedule::Weekly {
                days: vec![1, 7],
                hour: 22,
                minute: 30,
            },
            log,
        );
        assert!(plist.contains("<integer>1</integer>"));
        assert!(plist.contains("<integer>0</integer>")); // ISO Sunday (7) -> launchd 0
        assert!(plist.contains("<integer>22</integer>"));
        assert!(plist.contains("<integer>30</integer>"));

        let (service, timer) =
            render_systemd_units(bin, &SyncSchedule::Daily { hour: 9, minute: 5 });
        assert!(service.contains("auto-sync run"));
        assert!(timer.contains("OnCalendar=*-*-* 09:05:00"));
    }

    #[test]
    fn syncs_codex_and_claude_skills_incrementally() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home_a = dir.path().join("home-a");
        let home_b = dir.path().join("home-b");

        fs::create_dir_all(home_a.join(".agents/skills/my-skill/scripts")).unwrap();
        fs::create_dir_all(home_a.join(".agents/skills/my-skill/node_modules/pkg")).unwrap();
        fs::write(
            home_a.join(".agents/skills/my-skill/SKILL.md"),
            "# Codex Skill\n",
        )
        .unwrap();
        fs::write(
            home_a.join(".agents/skills/my-skill/scripts/run.sh"),
            "echo ok\n",
        )
        .unwrap();
        fs::write(
            home_a.join(".agents/skills/my-skill/node_modules/pkg/index.js"),
            "ignored",
        )
        .unwrap();

        fs::create_dir_all(home_a.join(".claude/skills/claude-skill")).unwrap();
        fs::write(
            home_a.join(".claude/skills/claude-skill/SKILL.md"),
            "# Claude Skill\n",
        )
        .unwrap();

        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "mac-a".into(),
            agents: vec![Agent::Codex, Agent::ClaudeCode],
            recipient: None,
            identity: None,
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        let cfg_b = AutoSyncConfig {
            device_id: "mac-b".into(),
            ..cfg_a.clone()
        };

        let pushed =
            run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(pushed.pushed_added, 3);

        let pulled =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pulled.pulled_new, 3);
        assert_eq!(
            fs::read_to_string(home_b.join(".agents/skills/my-skill/SKILL.md")).unwrap(),
            "# Codex Skill\n"
        );
        assert_eq!(
            fs::read_to_string(home_b.join(".agents/skills/my-skill/scripts/run.sh")).unwrap(),
            "echo ok\n"
        );
        assert!(!home_b
            .join(".agents/skills/my-skill/node_modules/pkg/index.js")
            .exists());
        assert_eq!(
            fs::read_to_string(home_b.join(".claude/skills/claude-skill/SKILL.md")).unwrap(),
            "# Claude Skill\n"
        );
    }

    #[test]
    fn remaps_paths_across_devices_without_ping_pong() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home_a = dir.path().join("alice");
        let home_b = dir.path().join("bob");
        fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
        fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

        let repo_a = home_a
            .join("work")
            .join("demo")
            .to_string_lossy()
            .into_owned();
        let repo_b = home_b
            .join("work")
            .join("demo")
            .to_string_lossy()
            .into_owned();
        let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-22222222-2222-4222-8222-222222222222.jsonl";
        let turn1_a = format!(
            "{}\n",
            json!({
                "type": "session_meta",
                "payload": {
                    "id": "22222222-2222-4222-8222-222222222222",
                    "cwd": repo_a,
                }
            })
        );
        let turn2 =
            "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"next\"}}\n";
        fs::write(home_a.join(".codex").join(session_rel), &turn1_a).unwrap();

        // Also seed a Claude Code session and memory under alice's encoded project directory.
        let key_a = claude_project_key(&repo_a);
        let key_b = claude_project_key(&repo_b);
        let claude_sid = "44444444-4444-4444-8444-444444444444";
        fs::create_dir_all(home_a.join(".claude/projects").join(&key_a).join("memory")).unwrap();
        let claude_session_rel = format!("projects/{key_a}/{claude_sid}.jsonl");
        let claude_turn = format!(
            "{}\n",
            json!({
                "type": "user",
                "sessionId": claude_sid,
                "cwd": repo_a,
                "message": { "role": "user", "content": "hi" }
            })
        );
        fs::write(
            home_a.join(".claude").join(&claude_session_rel),
            &claude_turn,
        )
        .unwrap();
        fs::write(
            home_a
                .join(".claude/projects")
                .join(&key_a)
                .join("memory/MEMORY.md"),
            "# Notes\n",
        )
        .unwrap();

        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "mac-alice".into(),
            agents: vec![Agent::Codex, Agent::ClaudeCode],
            recipient: None,
            identity: None,
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        let cfg_b = AutoSyncConfig {
            device_id: "mac-bob".into(),
            ..cfg_a.clone()
        };

        // Alice pushes -> Bob pulls (auto home remapping)
        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let pull_b =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pull_b.pulled_new, 3);
        assert!(pull_b.conflicts.is_empty());

        // Codex session on Bob has Bob's cwd
        let bob_codex = fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap();
        let bob_codex_json: Value =
            serde_json::from_str(bob_codex.lines().next().unwrap()).unwrap();
        assert_eq!(
            bob_codex_json["payload"]["cwd"].as_str(),
            Some(repo_b.as_str())
        );

        // Claude session and memory landed under Bob's encoded project directory with Bob's cwd
        let bob_claude_session = home_b
            .join(".claude/projects")
            .join(&key_b)
            .join(format!("{claude_sid}.jsonl"));
        assert!(bob_claude_session.is_file());
        let bob_claude_text = fs::read_to_string(&bob_claude_session).unwrap();
        let bob_claude_json: Value =
            serde_json::from_str(bob_claude_text.lines().next().unwrap()).unwrap();
        assert_eq!(bob_claude_json["cwd"].as_str(), Some(repo_b.as_str()));
        assert!(home_b
            .join(".claude/projects")
            .join(&key_b)
            .join("memory/MEMORY.md")
            .is_file());

        // Bob pushes his remapped files -> Alice pulls -> zero conflicts, zero overwrites (no ping-pong)
        run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Push).unwrap();
        let pull_a =
            run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Pull).unwrap();
        assert!(pull_a.conflicts.is_empty());
        assert_eq!(pull_a.pulled_updated, 0);
        assert_eq!(pull_a.pulled_new, 0);

        // Alice appends turn 2 -> Bob pulls -> fast-forwards cleanly and preserves Bob's cwd
        fs::write(
            home_a.join(".codex").join(session_rel),
            format!("{turn1_a}{turn2}"),
        )
        .unwrap();
        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let pull_b2 =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pull_b2.pulled_updated, 1);
        assert!(pull_b2.conflicts.is_empty());
        let bob_codex2 = fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap();
        let bob_codex2_json: Value =
            serde_json::from_str(bob_codex2.lines().next().unwrap()).unwrap();
        assert_eq!(
            bob_codex2_json["payload"]["cwd"].as_str(),
            Some(repo_b.as_str())
        );
        assert!(bob_codex2.contains("next"));
    }

    #[test]
    fn fast_forwards_and_preserves_ahead_zstd_sessions() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home_a = dir.path().join("home-a");
        let home_b = dir.path().join("home-b");
        fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
        fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

        let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-33333333-3333-4333-8333-333333333333.jsonl.zst";
        let turn1 = "{\"type\":\"session_meta\",\"payload\":{\"id\":\"33333333-3333-4333-8333-333333333333\",\"cwd\":\"/tmp/demo\"}}\n";
        let turn2 =
            "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 2\"}}\n";
        let turn3 =
            "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 3\"}}\n";

        fs::write(
            home_a.join(".codex").join(session_rel),
            zstd::stream::encode_all(turn1.as_bytes(), 3).unwrap(),
        )
        .unwrap();

        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "mac-a".into(),
            agents: vec![Agent::Codex],
            recipient: None,
            identity: None,
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        let cfg_b = AutoSyncConfig {
            device_id: "mac-b".into(),
            ..cfg_a.clone()
        };

        // Initial push/pull of .jsonl.zst
        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let p1 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(p1.pulled_new, 1);

        // Append turn 2 on A and re-compress -> B fast-forwards cleanly with zero conflict
        fs::write(
            home_a.join(".codex").join(session_rel),
            zstd::stream::encode_all(format!("{turn1}{turn2}").as_bytes(), 3).unwrap(),
        )
        .unwrap();
        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let p2 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(p2.pulled_updated, 1);
        assert!(p2.conflicts.is_empty());

        // B moves ahead to turn 3 while A is still at turn 2 -> B keeps turn 3 safely
        let b_ahead = format!("{turn1}{turn2}{turn3}");
        fs::write(
            home_b.join(".codex").join(session_rel),
            zstd::stream::encode_all(b_ahead.as_bytes(), 3).unwrap(),
        )
        .unwrap();
        let p3 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert!(p3.conflicts.is_empty());
        let decoded_b = zstd::stream::decode_all(
            fs::read(home_b.join(".codex").join(session_rel))
                .unwrap()
                .as_slice(),
        )
        .unwrap();
        assert_eq!(String::from_utf8(decoded_b).unwrap(), b_ahead);
    }

    #[test]
    fn custom_path_mapping_overrides_home_dir_mapping() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home_a = dir.path().join("work-user");
        let home_b = dir.path().join("home-user");
        fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
        fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

        let remote_root = home_a
            .join("company-monorepo")
            .to_string_lossy()
            .into_owned();
        let local_root = home_b
            .join("personal")
            .join("code")
            .to_string_lossy()
            .into_owned();
        let remote_app = home_a
            .join("company-monorepo")
            .join("app")
            .to_string_lossy()
            .into_owned();
        let local_app = home_b
            .join("personal")
            .join("code")
            .join("app")
            .to_string_lossy()
            .into_owned();
        let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-55555555-5555-4555-8555-555555555555.jsonl";
        let turn = format!(
            "{}\n",
            json!({
                "type": "session_meta",
                "payload": {
                    "id": "55555555-5555-4555-8555-555555555555",
                    "cwd": remote_app,
                }
            })
        );
        fs::write(home_a.join(".codex").join(session_rel), &turn).unwrap();

        let cfg_a = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "work-mac".into(),
            agents: vec![Agent::Codex],
            recipient: None,
            identity: None,
            interval_minutes: 15,
            schedule: None,
            auto_merge: true,
            path_mappings: Vec::new(),
            keep_running_in_background: true,
        };
        let cfg_b = AutoSyncConfig {
            device_id: "home-mac".into(),
            path_mappings: vec![PathMapping {
                remote_prefix: remote_root,
                local_prefix: local_root,
            }],
            ..cfg_a.clone()
        };

        run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        let pull =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pull.pulled_new, 1);
        let content = fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap();
        let parsed: Value = serde_json::from_str(content.lines().next().unwrap()).unwrap();
        assert_eq!(parsed["payload"]["cwd"].as_str(), Some(local_app.as_str()));
    }

    #[test]
    fn recovers_stale_lock_files_while_blocking_active_locks() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("sync-root");
        fs::create_dir_all(&sync_dir).unwrap();

        // Active lock held by current live process must block concurrent acquisition.
        let active = DirLock::acquire(&sync_dir).unwrap();
        assert!(DirLock::acquire(&sync_dir).is_err());
        drop(active);

        // Stale lock older than STALE_LOCK_SECS is cleaned up automatically.
        let lock_file = sync_dir.join(".threadtote.lock");
        let stale_meta = LockMetadata {
            pid: std::process::id(),
            host: "other-host".into(),
            created_at: unix_now().saturating_sub(STALE_LOCK_SECS + 60),
        };
        fs::write(&lock_file, serde_json::to_vec(&stale_meta).unwrap()).unwrap();
        let recovered = DirLock::acquire(&sync_dir).unwrap();
        drop(recovered);

        // Dead local PID (pid 0) is also recovered immediately.
        let dead_meta = LockMetadata {
            pid: 0,
            host: default_device_id(),
            created_at: unix_now(),
        };
        fs::write(&lock_file, serde_json::to_vec(&dead_meta).unwrap()).unwrap();
        let recovered_dead = DirLock::acquire(&sync_dir).unwrap();
        drop(recovered_dead);
    }

    #[test]
    fn renders_autostart_entries_with_background_flag() {
        let exe = Path::new("/Applications/ThreadTote.app/Contents/MacOS/threadtote-desktop");
        let plist = render_autostart_plist(exe);
        assert!(plist.contains("<string>--background</string>"));
        assert!(plist.contains("<key>RunAtLoad</key>"));

        let desktop = render_autostart_desktop_entry(exe);
        assert!(desktop.contains("--background"));
        assert!(desktop.contains("X-GNOME-Autostart-enabled=true"));
    }
}
