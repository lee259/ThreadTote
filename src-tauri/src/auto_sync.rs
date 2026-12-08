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

const DEFAULT_BRANCH: &str = "main";
const DEFAULT_INTERVAL_MINUTES: u64 = 15;
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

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
    updated_at: u64,
    files: BTreeMap<String, SyncFileEntry>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct LocalSyncState {
    /// Map of `<remote_device_id>:<logical_key>` -> last applied source sha256.
    applied: BTreeMap<String, String>,
    last_sync_at: Option<u64>,
    last_error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SyncConflict {
    pub device_id: String,
    pub agent: Agent,
    pub category: String,
    pub relative_path: String,
    pub reason: String,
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
    let text =
        fs::read_to_string(&path).map_err(|error| format!("Could not read sync config: {error}"))?;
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

struct DirLock(PathBuf);

impl DirLock {
    fn acquire(root: &Path) -> Result<Self, String> {
        fs::create_dir_all(root)
            .map_err(|error| format!("Could not create sync directory: {error}"))?;
        let lock = root.join(".threadtote.lock");
        OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&lock)
            .map_err(|_| "Another ThreadTote sync is already running for this destination.".to_owned())?;
        Ok(Self(lock))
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
            run_git(local_clone, &["pull", "--rebase", "--autostash", "origin", branch])?;
        } else {
            run_git(
                local_clone,
                &["checkout", "-B", branch, &format!("origin/{branch}")],
            )?;
        }
    }
    Ok(())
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

fn collect_local_files(roots: &Roots, agents: &[Agent]) -> Result<Vec<(Agent, String, String, PathBuf)>, String> {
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
    }
    Ok(collected)
}

fn local_destination_path(roots: &Roots, agent: Agent, category: &str, relative_path: &str) -> Result<PathBuf, String> {
    let clean = safe_relative_path(relative_path)?;
    if agent == Agent::ClaudeCode && category == "configuration" && relative_path == ".claude.json" {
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
        hooks_ran.extend(hooks::run_hooks(&hooks_cfg, HookEvent::PreExport, &pre_ctx)?);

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
        if changed || !index_path.exists() {
            let next_index = DeviceIndex {
                format_version: 1,
                device_id: device_id.clone(),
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
        hooks_ran.extend(hooks::run_hooks(&hooks_cfg, HookEvent::PostExport, &post_ctx)?);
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

                let stored_path = entry.path().join(safe_relative_path(&file_entry.stored_path)?);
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

                let dest_path = local_destination_path(
                    &roots,
                    file_entry.agent,
                    &file_entry.category,
                    &file_entry.relative_path,
                )?;

                if !dest_path.exists() {
                    if config.auto_merge {
                        atomic_write(&dest_path, &plain_bytes)?;
                        state.applied.insert(state_key, file_entry.source_sha256);
                        report.pulled_new += 1;
                    } else {
                        report.pulled_skipped += 1;
                    }
                    continue;
                }

                let local_bytes = fs::read(&dest_path)
                    .map_err(|error| format!("Could not read local file {}: {error}", dest_path.display()))?;
                if local_bytes == plain_bytes {
                    state.applied.insert(state_key, file_entry.source_sha256);
                    report.pulled_skipped += 1;
                    continue;
                }

                let local_hash = sha256_hex(&local_bytes);
                let is_session = file_entry.category == "sessions";
                let fast_forward = is_session && plain_bytes.starts_with(&local_bytes);
                let target_ahead = is_session && local_bytes.starts_with(&plain_bytes);
                let clean_base = state.applied.get(&state_key).map(String::as_str) == Some(local_hash.as_str());

                if target_ahead {
                    // Local session already has strictly more turns; keep local safely.
                    state.applied.insert(state_key, file_entry.source_sha256);
                    report.pulled_skipped += 1;
                    continue;
                }

                if (fast_forward || clean_base) && config.auto_merge {
                    backup_file(&backup_dir, &key, &dest_path)?;
                    created_backup = true;
                    atomic_write(&dest_path, &plain_bytes)?;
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
        hooks_ran.extend(hooks::run_hooks(&hooks_cfg, HookEvent::PostSync, &post_ctx)?);
    }

    state.last_sync_at = Some(timestamp);
    state.last_error = None;
    save_state(&state_file, &state);
    report.hooks_ran = hooks_ran;
    Ok(report)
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
        serde_json::from_str(&text)
            .map_err(|error| format!("Invalid {label}: {error}"))?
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
        let turn2 = "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 2\"}}\n";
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

        let pushed = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(pushed.pushed_added, 1);

        let pulled = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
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
        assert_eq!(claude_json["hooks"]["SessionEnd"].as_array().unwrap().len(), 1);
    }
}
