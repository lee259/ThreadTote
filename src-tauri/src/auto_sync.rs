mod mirror_file;
mod source_cache;

use crate::background_command;
use crate::hooks::{self, HookContext, HookEvent, HookRunRecord};
use crate::migration::{self, Agent, Roots, Selection};
use age::secrecy::ExposeSecret;
use mirror_file::{MAX_SOURCE_BYTES, SINGLE_FILE_BYTES};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use source_cache::SourceCache;
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    process::Command,
    str::FromStr,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;
use walkdir::WalkDir;

const DEFAULT_BRANCH: &str = "main";
const DEFAULT_INTERVAL_MINUTES: u64 = 15;
const STALE_LOCK_SECS: u64 = 30 * 60;
const GIT_PUSH_BATCH_FILES: usize = 150;
const GIT_PUSH_BATCH_BYTES: u64 = 10 * 1024 * 1024;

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
    #[serde(default)]
    kept_local_deletions: BTreeMap<String, String>,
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
    #[serde(default)]
    pub local_missing: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SyncPullIssue {
    pub device_id: String,
    pub relative_path: Option<String>,
    pub reason: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncTrigger {
    Manual,
    Automatic,
    CommandLine,
    #[default]
    #[serde(other)]
    Unknown,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoSyncHistoryEntry {
    pub timestamp: u64,
    #[serde(default)]
    pub trigger: SyncTrigger,
    pub direction: SyncDirection,
    pub device_id: String,
    pub pushed_added: usize,
    pub pushed_updated: usize,
    pub pushed_removed: usize,
    #[serde(default)]
    pub pending_removals: usize,
    pub pushed_unchanged: usize,
    pub pulled_new: usize,
    pub pulled_updated: usize,
    pub pulled_skipped: usize,
    #[serde(default)]
    pub pull_issues: Vec<SyncPullIssue>,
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

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProgressCount {
    pub done: usize,
    pub total: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct AutoSyncProgress {
    pub stage: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub report: Option<AutoSyncReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub completed: Option<usize>,
    pub total: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_agent: Option<Agent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_category: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub current_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uploaded_files: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub batch_index: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_progress: Option<BTreeMap<String, ProgressCount>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category_progress: Option<BTreeMap<String, ProgressCount>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub synced_keys: Option<Vec<String>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoSyncItemStatus {
    Synced,
    PendingNew,
    PendingUpdate,
    PendingChunked,
    ExcludedSize,
    PendingRemoval,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoSyncStatusItem {
    pub key: String,
    pub agent: Agent,
    pub category: String,
    pub relative_path: String,
    pub bytes: u64,
    pub status: AutoSyncItemStatus,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoSyncStatusSnapshot {
    pub configured: bool,
    pub total: usize,
    pub synced: usize,
    pub pending_new: usize,
    pub pending_update: usize,
    #[serde(default)]
    pub pending_removal: usize,
    #[serde(default)]
    pub excluded_size: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_config: Option<AutoSyncConfig>,
    pub last_sync_at: Option<u64>,
    pub items: Vec<AutoSyncStatusItem>,
}

pub fn inspect_auto_sync_status(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
) -> Result<AutoSyncStatusSnapshot, String> {
    inspect_auto_sync_snapshot(home, roots, config, false)
}

pub fn preview_auto_sync(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
) -> Result<AutoSyncStatusSnapshot, String> {
    inspect_auto_sync_snapshot(home, roots, config, true)
}

type LocalSyncFile = (Agent, String, String, PathBuf);

pub const SYNC_REMOVAL_REVIEW_REQUIRED: &str = "Review remote removals before syncing.";

const STALE_SYNC_PREVIEW: &str = "The sync preview is stale. Preview sync again.";

fn source_is_missing(roots: &Roots, entry: &SyncFileEntry) -> Result<bool, String> {
    fn missing(path: &Path) -> bool {
        fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
    }

    let base = match entry.agent {
        Agent::Codex => &roots.codex,
        Agent::ClaudeCode => &roots.claude,
    };
    if !base.is_dir() {
        return Ok(false);
    }
    let path = local_destination_path(
        roots,
        entry.agent,
        &entry.category,
        &entry.relative_path,
        &[],
    )?;
    if entry.agent == Agent::Codex && entry.category == "skills" {
        let legacy_path = roots
            .codex
            .join("skills")
            .join(safe_relative_path(&entry.relative_path)?);
        return Ok(missing(&path) && missing(&legacy_path));
    }
    if entry.agent == Agent::Codex
        && entry.category == "sessions"
        && entry.relative_path.ends_with(".jsonl")
    {
        return Ok(missing(&path) && missing(&path.with_extension("jsonl.zst")));
    }
    Ok(missing(&path))
}

fn confirmed_plain_session<'a>(
    previous: &'a DeviceIndex,
    key: &str,
    encrypted: bool,
) -> Option<&'a SyncFileEntry> {
    if encrypted || !key.ends_with(".jsonl.zst") {
        return None;
    }
    let plain_key = key.strip_suffix(".zst")?;
    let plain_path = plain_key.strip_prefix("codex/sessions/")?;
    previous.files.get(plain_key).filter(|entry| {
        entry.agent == Agent::Codex
            && entry.category == "sessions"
            && !entry.encrypted
            && entry.relative_path == plain_path
            && entry.stored_path
                == mirror_file::stored_path(plain_key, &entry.source_sha256, entry.bytes, None)
    })
}

fn sync_removals(
    roots: &Roots,
    config: &AutoSyncConfig,
    previous: &DeviceIndex,
    local_files: &[LocalSyncFile],
) -> Result<BTreeSet<String>, String> {
    let seen: BTreeSet<_> = local_files
        .iter()
        .map(|(agent, category, relative_path, _)| logical_key(*agent, category, relative_path))
        .collect();
    let mut removals = BTreeSet::new();
    for (key, entry) in &previous.files {
        if !seen.contains(key)
            && config.agents.contains(&entry.agent)
            && source_is_missing(roots, entry)?
        {
            removals.insert(key.clone());
        }
    }
    Ok(removals)
}

fn hash_sync_sources(
    local_files: &[LocalSyncFile],
    cancel: &AtomicBool,
) -> Result<BTreeMap<String, String>, String> {
    local_files
        .iter()
        .map(|(agent, category, relative_path, path)| {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            let bytes = mirror_file::read_limited(path, MAX_SOURCE_BYTES).map_err(|error| {
                format!("Could not read sync source {}: {error}", path.display())
            })?;
            Ok((
                logical_key(*agent, category, relative_path),
                sha256_hex(&bytes),
            ))
        })
        .collect()
}

fn sync_plan_id(
    config: &AutoSyncConfig,
    previous: &DeviceIndex,
    hashes: &BTreeMap<String, String>,
    removals: &BTreeSet<String>,
) -> Result<String, String> {
    serde_json::to_vec(&(config, previous, hashes, removals))
        .map(|bytes| sha256_hex(&bytes))
        .map_err(|error| format!("Could not build sync preview: {error}"))
}

fn read_sync_index(config: &AutoSyncConfig, device_id: &str) -> DeviceIndex {
    let configured = config.has_destination();
    let index_path = format!("devices/{device_id}/index.json");
    let index = match &config.transport {
        _ if !configured => None,
        SyncTransport::Folder { path } => fs::read_to_string(path.join(&index_path)).ok(),
        SyncTransport::Git {
            branch,
            local_clone,
            repo_url,
        } if local_clone.join(".git").exists() => {
            // A cancelled push can leave a newer index in the working tree.
            let origin = run_git(local_clone, &["config", "--get", "remote.origin.url"]).ok();
            let remote_index = format!("refs/remotes/origin/{branch}:{index_path}");
            origin
                .filter(|origin| origin == repo_url.trim())
                .and_then(|_| run_git(local_clone, &["show", &remote_index]).ok())
        }
        SyncTransport::Git { .. } => None,
    };
    index
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn removal_plan_id(
    config: &AutoSyncConfig,
    previous: &DeviceIndex,
    removals: &BTreeSet<String>,
) -> Result<String, String> {
    serde_json::to_vec(&(config, previous, removals))
        .map(|bytes| sha256_hex(&bytes))
        .map_err(|error| format!("Could not build removal review: {error}"))
}

pub fn preview_sync_removals(
    roots: Roots,
    config: &AutoSyncConfig,
) -> Result<AutoSyncStatusSnapshot, String> {
    let previous = read_sync_index(config, &sanitize_device_id(&config.device_id));
    let local_files = collect_local_files(&roots, &config.agents, &previous, None)?;
    let removals = sync_removals(&roots, config, &previous, &local_files)?;
    let items = removals
        .iter()
        .filter_map(|key| {
            previous.files.get(key).map(|entry| AutoSyncStatusItem {
                key: key.clone(),
                agent: entry.agent,
                category: entry.category.clone(),
                relative_path: entry.relative_path.clone(),
                bytes: entry.bytes,
                status: AutoSyncItemStatus::PendingRemoval,
            })
        })
        .collect();
    Ok(AutoSyncStatusSnapshot {
        configured: config.has_destination(),
        total: local_files.len(),
        synced: 0,
        pending_new: 0,
        pending_update: 0,
        pending_removal: removals.len(),
        excluded_size: 0,
        plan_id: Some(removal_plan_id(config, &previous, &removals)?),
        preview_config: Some(config.clone()),
        last_sync_at: None,
        items,
    })
}

fn inspect_auto_sync_snapshot(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    preview: bool,
) -> Result<AutoSyncStatusSnapshot, String> {
    let configured = config.has_destination();
    let sync_cfg_path = config_path(home);
    let state = read_state(&state_path(&sync_cfg_path))?;
    let mut source_cache = SourceCache::load(&sync_cfg_path);
    let device_id = sanitize_device_id(&config.device_id);
    let encrypt_recipient = config
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let encrypted = encrypt_recipient.is_some();

    let previous_index = read_sync_index(config, &device_id);

    let local_files =
        collect_local_files(&roots, &config.agents, &previous_index, Some(&source_cache))?;
    let removals = sync_removals(&roots, config, &previous_index, &local_files)?;
    let hashes = if preview {
        Some(hash_sync_sources(
            &local_files
                .iter()
                .filter(|(_, _, _, path)| within_sync_limit(path))
                .cloned()
                .collect::<Vec<_>>(),
            &AtomicBool::new(false),
        )?)
    } else {
        None
    };
    let plan_id = hashes
        .as_ref()
        .map(|hashes| sync_plan_id(config, &previous_index, hashes, &removals))
        .transpose()?;
    let mut items = Vec::with_capacity(local_files.len() + removals.len());
    let mut synced = 0usize;
    let mut pending_new = 0usize;
    let mut pending_update = 0usize;
    let mut excluded_size = 0usize;

    for (agent, category, relative_path, disk_path) in local_files {
        let Ok(meta) = fs::metadata(&disk_path) else {
            continue;
        };
        let bytes = meta.len();
        let key = logical_key(agent, &category, &relative_path);
        let pending_status = |status| {
            if bytes > SINGLE_FILE_BYTES {
                AutoSyncItemStatus::PendingChunked
            } else {
                status
            }
        };
        let status = if bytes > MAX_SOURCE_BYTES {
            excluded_size += 1;
            AutoSyncItemStatus::ExcludedSize
        } else {
            match previous_index.files.get(&key) {
                None => {
                    if confirmed_plain_session(&previous_index, &key, encrypted).is_some_and(
                        |entry| {
                            source_cache.matches_compressed_session(
                                &disk_path,
                                entry.bytes,
                                &entry.source_sha256,
                            )
                        },
                    ) {
                        synced += 1;
                        AutoSyncItemStatus::Synced
                    } else {
                        pending_new += 1;
                        pending_status(AutoSyncItemStatus::PendingNew)
                    }
                }
                Some(prev) => {
                    let mtime_secs = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs());
                    let expected_path = mirror_file::stored_path(
                        &key,
                        &prev.source_sha256,
                        bytes,
                        encrypt_recipient,
                    );
                    let matches = if prev.encrypted != encrypted
                        || prev.bytes != bytes
                        || prev.stored_path != expected_path
                    {
                        false
                    } else if let Some(hashes) = hashes.as_ref() {
                        hashes.get(&key) == Some(&prev.source_sha256)
                    } else if source_cache.matches(&disk_path, &meta, &prev.source_sha256) {
                        true
                    } else if previous_index.updated_at > 0
                        && mtime_secs.is_some_and(|m| m < previous_index.updated_at)
                    {
                        true
                    } else if let Ok(plain) = fs::read(&disk_path) {
                        sha256_hex(&plain) == prev.source_sha256
                    } else {
                        false
                    };
                    if matches {
                        synced += 1;
                        AutoSyncItemStatus::Synced
                    } else {
                        pending_update += 1;
                        pending_status(AutoSyncItemStatus::PendingUpdate)
                    }
                }
            }
        };
        items.push(AutoSyncStatusItem {
            key,
            agent,
            category,
            relative_path,
            bytes,
            status,
        });
    }

    let total = items.len();
    items.extend(removals.iter().filter_map(|key| {
        previous_index
            .files
            .get(key)
            .map(|entry| AutoSyncStatusItem {
                key: key.clone(),
                agent: entry.agent,
                category: entry.category.clone(),
                relative_path: entry.relative_path.clone(),
                bytes: entry.bytes,
                status: AutoSyncItemStatus::PendingRemoval,
            })
    }));
    items.sort_by(|a, b| {
        let rank = |s: AutoSyncItemStatus| match s {
            AutoSyncItemStatus::PendingUpdate => 0u8,
            AutoSyncItemStatus::PendingNew | AutoSyncItemStatus::PendingChunked => 1u8,
            AutoSyncItemStatus::PendingRemoval => 2u8,
            AutoSyncItemStatus::ExcludedSize => 3u8,
            AutoSyncItemStatus::Synced => 4u8,
        };
        rank(a.status)
            .cmp(&rank(b.status))
            .then_with(|| a.key.cmp(&b.key))
    });

    Ok(AutoSyncStatusSnapshot {
        configured,
        total,
        synced,
        pending_new,
        pending_update,
        pending_removal: removals.len(),
        excluded_size,
        plan_id,
        preview_config: preview.then(|| config.clone()),
        last_sync_at: state.last_sync_at,
        items,
    })
}

fn agent_id_str(agent: Agent) -> &'static str {
    match agent {
        Agent::Codex => "codex",
        Agent::ClaudeCode => "claude-code",
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AutoSyncReport {
    pub timestamp: u64,
    pub direction: SyncDirection,
    pub device_id: String,
    pub pushed_added: usize,
    pub pushed_updated: usize,
    pub pushed_removed: usize,
    #[serde(default)]
    pub pending_removals: usize,
    pub pushed_unchanged: usize,
    pub pulled_new: usize,
    pub pulled_updated: usize,
    pub pulled_skipped: usize,
    #[serde(default)]
    pub pull_issues: Vec<SyncPullIssue>,
    pub conflicts: Vec<SyncConflict>,
    pub backup_directory: Option<PathBuf>,
    pub hooks_ran: Vec<HookRunRecord>,
    #[serde(default)]
    pub recording_error: Option<String>,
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

pub fn pending_conflicts(home: &Path) -> Result<Vec<SyncConflict>, String> {
    let state_file = state_path(&config_path(home));
    Ok(read_state(&state_file)?.pending_conflicts)
}

fn append_history(history_file: &Path, entry: &AutoSyncHistoryEntry) -> Result<(), String> {
    let write = || -> Result<(), Box<dyn std::error::Error>> {
        if let Some(parent) = history_file.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut line = serde_json::to_vec(entry)?;
        line.push(b'\n');
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(history_file)?;
        file.write_all(&line)?;
        file.sync_data()?;
        Ok(())
    };
    write().map_err(|error| format!("Could not record sync history: {error}"))
}

fn finish_sync_report(
    config_file: &Path,
    state: &mut LocalSyncState,
    report: &mut AutoSyncReport,
    trigger: SyncTrigger,
) {
    state.last_sync_at = Some(report.timestamp);
    state.last_error = None;
    report.recording_error = save_state(&state_path(config_file), state).err();
    let history = AutoSyncHistoryEntry {
        timestamp: report.timestamp,
        trigger,
        direction: report.direction,
        device_id: report.device_id.clone(),
        pushed_added: report.pushed_added,
        pushed_updated: report.pushed_updated,
        pushed_removed: report.pushed_removed,
        pending_removals: report.pending_removals,
        pushed_unchanged: report.pushed_unchanged,
        pulled_new: report.pulled_new,
        pulled_updated: report.pulled_updated,
        pulled_skipped: report.pulled_skipped,
        pull_issues: report.pull_issues.clone(),
        conflicts: report.conflicts.clone(),
        backup_directory: report.backup_directory.clone(),
        error: report.recording_error.clone(),
    };
    if let Err(error) = append_history(&history_path(config_file), &history) {
        report.recording_error = Some(match &report.recording_error {
            Some(prior) => format!("{prior}\n{error}"),
            None => error,
        });
    }
}

pub fn default_clone_dir(home: &Path) -> PathBuf {
    home.join(".local")
        .join("share")
        .join("threadtote")
        .join("git-sync-repo")
}

/// Returns the default iCloud Drive ThreadTote sync folder on macOS when iCloud Drive is present.
pub fn detect_icloud_sync_folder(home: &Path) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let icloud_root = home
            .join("Library")
            .join("Mobile Documents")
            .join("com~apple~CloudDocs");
        if icloud_root.is_dir() {
            return Some(icloud_root.join("ThreadTote"));
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = home;
    }
    None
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
            background_command("hostname")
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

fn read_state(path: &Path) -> Result<LocalSyncState, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Could not read sync state: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(LocalSyncState::default()),
        Err(error) => Err(format!("Could not read sync state: {error}")),
    }
}

fn save_state(path: &Path, state: &LocalSyncState) -> Result<(), String> {
    serde_json::to_vec_pretty(state)
        .map_err(|error| error.to_string())
        .and_then(|bytes| atomic_write(path, &bytes))
        .map_err(|error| format!("Could not save sync state: {error}"))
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

fn sync_git_command() -> Command {
    let mut git = background_command("git");
    git.env("GIT_TERMINAL_PROMPT", "0")
        .stdin(std::process::Stdio::null());
    git
}

fn run_git_cancellable(dir: &Path, args: &[&str], cancel: &AtomicBool) -> Result<String, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let mut child = sync_git_command()
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        // Each sync batch can invoke Git maintenance. Keep those background jobs
        // out of sync and limit the delta search used by the foreground push.
        .args([
            "-c",
            "core.autocrlf=false",
            "-c",
            "maintenance.auto=false",
            "-c",
            "gc.auto=0",
            "-c",
            "pack.threads=1",
            "-c",
            "pack.windowMemory=32m",
            "-c",
            "pack.deltaCacheSize=16m",
            "-c",
            "core.bigFileThreshold=16m",
        ])
        .args(args)
        .current_dir(dir)
        .spawn()
        .map_err(|error| format!("Failed to run git {}: {error}", args.join(" ")))?;

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let status = loop {
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            if let Some(h) = stdout_handle {
                let _ = h.join();
            }
            if let Some(h) = stderr_handle {
                let _ = h.join();
            }
            return Err("Sync cancelled.".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "Failed while waiting for git {}: {error}",
                    args.join(" ")
                ));
            }
        }
    };

    let stdout_bytes = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr_bytes = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if !status.success() {
        let stderr = String::from_utf8_lossy(&stderr_bytes).trim().to_owned();
        let stdout = String::from_utf8_lossy(&stdout_bytes).trim().to_owned();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("git {} failed: {detail}", args.join(" ")));
    }
    Ok(String::from_utf8_lossy(&stdout_bytes).trim().to_owned())
}

fn run_git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let never = AtomicBool::new(false);
    run_git_cancellable(dir, args, &never)
}

fn prepare_git_workspace(
    repo_url: &str,
    branch: &str,
    local_clone: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    if repo_url.trim().is_empty() {
        return Err("Git sync repository URL is not configured.".into());
    }
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    if !local_clone.join(".git").exists() {
        if let Some(parent) = local_clone.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create clone parent directory: {error}"))?;
        }
        let parent = local_clone.parent().unwrap_or_else(|| Path::new("."));
        run_git_cancellable(
            parent,
            &["clone", repo_url, &local_clone.to_string_lossy()],
            cancel,
        )
        .map_err(|error| format!("Could not clone sync repository: {error}"))?;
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
    // Clean any uncommitted leftovers from an earlier interrupted run so they never bloat the next batch.
    if run_git(local_clone, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        let _ = run_git(local_clone, &["reset", "--hard", "HEAD"]);
    }
    let _ = run_git(local_clone, &["clean", "-fd", "--", "devices"]);

    run_git_cancellable(local_clone, &["fetch", "--prune", "origin"], cancel)?;
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    if run_git(
        local_clone,
        &["rev-parse", "--verify", &format!("origin/{branch}")],
    )
    .is_ok()
    {
        // Always align the mirror clone to origin/<branch> so an unpushed commit left behind
        // by an abrupt app restart/crash never blocks future small-batch pushes.
        run_git(
            local_clone,
            &["checkout", "-B", branch, &format!("origin/{branch}")],
        )?;
        let _ = run_git(local_clone, &["clean", "-fd", "--", "devices"]);
    } else if run_git(local_clone, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        // Remote branch does not exist yet, so any local HEAD is from a failed/aborted initial push.
        // Drop the stale local branch and leftover files so the next push starts cleanly in small batches.
        let _ = run_git(local_clone, &["update-ref", "-d", "HEAD"]);
        let _ = run_git(local_clone, &["rm", "-rf", "--cached", "."]);
        let _ = run_git(local_clone, &["clean", "-fd", "--", "devices"]);
    }
    Ok(())
}

fn open_sync_transport(
    home: &Path,
    transport: &SyncTransport,
    cancel: &AtomicBool,
) -> Result<(PathBuf, DirLock), String> {
    match transport {
        SyncTransport::Folder { path } => {
            if path.as_os_str().is_empty() {
                return Err("Shared folder path is empty.".into());
            }
            Ok((path.clone(), DirLock::acquire(path)?))
        }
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
            // Existing mirrors need protection before fetch, checkout and reset.
            // A first clone needs an empty destination, so acquire its lock after cloning.
            let existing_lock = if clone_dir.join(".git").exists() {
                Some(DirLock::acquire(&clone_dir)?)
            } else {
                None
            };
            prepare_git_workspace(repo_url, branch, &clone_dir, cancel)?;
            let lock = match existing_lock {
                Some(lock) => lock,
                None => DirLock::acquire(&clone_dir)?,
            };
            Ok((clone_dir, lock))
        }
    }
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
        ".git"
            | "node_modules"
            | "target"
            | "__pycache__"
            | ".DS_Store"
            | ".venv"
            | "venv"
            | "dist"
            | "build"
            | ".cache"
            | ".pytest_cache"
            | ".mypy_cache"
            | ".next"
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
    previous: &DeviceIndex,
    source_cache: Option<&SourceCache>,
) -> Result<Vec<LocalSyncFile>, String> {
    let mut collected = Vec::new();
    for &agent in agents {
        let base_dir = match agent {
            Agent::Codex => &roots.codex,
            Agent::ClaudeCode => &roots.claude,
        };
        let paths = migration::sync_source_paths(roots, agent, |name, path| {
            source_cache.is_some_and(|cache| {
                let key = logical_key(Agent::ClaudeCode, "sessions", name);
                previous.files.get(&key).is_some_and(|entry| {
                    // Use the same path as SourceCache::read, including for a symlinked profile root.
                    fs::metadata(path).is_ok_and(|meta| {
                        cache.matches(&base_dir.join(name), &meta, &entry.source_sha256)
                    })
                })
            })
        })
        .map_err(|error| format!("Could not inventory {agent:?}: {error}"))?;

        for (category, items) in paths.files {
            for item in items {
                let disk = if agent == Agent::ClaudeCode && item == ".claude.json" {
                    roots.claude_user_config.clone()
                } else {
                    base_dir.join(&item)
                };
                if disk.is_file() {
                    collected.push((agent, category.into(), item, disk));
                }
            }
        }

        // Codex prefers shared skills over legacy skills of the same name.
        for skill_name in &paths.skills {
            match agent {
                Agent::Codex => {
                    let shared_dir = roots.skills.join(skill_name);
                    if shared_dir.join("SKILL.md").is_file() {
                        collect_skill_files(&roots.skills, skill_name, agent, &mut collected);
                    } else {
                        let legacy_root = roots.codex.join("skills");
                        if legacy_root.join(skill_name).join("SKILL.md").is_file() {
                            collect_skill_files(&legacy_root, skill_name, agent, &mut collected);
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
    Ok(collected)
}

fn collect_selected_files(
    roots: &Roots,
    selections: &[Selection],
) -> Result<Vec<LocalSyncFile>, String> {
    let mut collected = Vec::new();
    let mut seen = BTreeSet::new();

    for selection in selections {
        let inventory = migration::inventory_for(roots.clone(), selection.agent)
            .map_err(|error| format!("Could not inventory selected files: {error}"))?;
        let categories = [
            ("sessions", &selection.sessions),
            ("memories", &selection.memories),
            ("configuration", &selection.configuration),
            ("artifacts", &selection.artifacts),
            ("skills", &selection.skills),
        ];
        for (category, paths) in categories {
            if paths.is_empty() {
                continue;
            }
            let available = inventory[category]
                .as_array()
                .ok_or_else(|| format!("Could not read sync inventory for {category}"))?;
            let available: BTreeSet<_> = available.iter().filter_map(Value::as_str).collect();
            for path in paths {
                safe_relative_path(path)?;
                if !available.contains(path.as_str()) {
                    return Err(format!(
                        "Selected {category} item is unavailable for sync: {path}"
                    ));
                }
            }
        }
        let agent = selection.agent;
        let base_dir = match agent {
            Agent::Codex => &roots.codex,
            Agent::ClaudeCode => &roots.claude,
        };

        let mut push_single = |category: &str, item: &str, disk: PathBuf| {
            let key = logical_key(agent, category, item);
            if !seen.insert(key) {
                return;
            }
            if disk.is_file() {
                collected.push((agent, category.to_owned(), item.to_owned(), disk));
            }
        };

        for item in &selection.sessions {
            push_single("sessions", item, base_dir.join(item));
        }
        for item in &selection.memories {
            push_single("memories", item, base_dir.join(item));
        }
        for item in &selection.configuration {
            let disk = if agent == Agent::ClaudeCode && item == ".claude.json" {
                roots.claude_user_config.clone()
            } else {
                base_dir.join(item)
            };
            push_single("configuration", item, disk);
        }
        for item in &selection.artifacts {
            push_single("artifacts", item, base_dir.join(item));
        }
        if selection.guidance {
            let file_name = match agent {
                Agent::Codex => "AGENTS.md",
                Agent::ClaudeCode => "CLAUDE.md",
            };
            push_single("guidance", file_name, base_dir.join(file_name));
        }
        for skill_name in &selection.skills {
            let mut skill_files = Vec::new();
            match agent {
                Agent::Codex => {
                    let shared_dir = roots.skills.join(skill_name);
                    if shared_dir.join("SKILL.md").is_file() {
                        collect_skill_files(&roots.skills, skill_name, agent, &mut skill_files);
                    } else {
                        let legacy_root = roots.codex.join("skills");
                        if legacy_root.join(skill_name).join("SKILL.md").is_file() {
                            collect_skill_files(&legacy_root, skill_name, agent, &mut skill_files);
                        }
                    }
                }
                Agent::ClaudeCode => {
                    let claude_skills = roots.claude.join("skills");
                    if claude_skills.join(skill_name).join("SKILL.md").is_file() {
                        collect_skill_files(&claude_skills, skill_name, agent, &mut skill_files);
                    }
                }
            }
            for (sk_agent, sk_cat, sk_rel, sk_disk) in skill_files {
                let key = logical_key(sk_agent, &sk_cat, &sk_rel);
                if seen.insert(key) {
                    collected.push((sk_agent, sk_cat, sk_rel, sk_disk));
                }
            }
        }
    }

    Ok(collected)
}

/// Push only the files explicitly chosen in an export preview (`Selection`s) to the configured
/// remote sync destination. Existing remote files outside this selection are preserved.
pub fn push_selection_with_controls(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    selections: &[Selection],
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(AutoSyncProgress),
) -> Result<AutoSyncReport, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let timestamp = unix_now();
    let sync_cfg_path = config_path(home);
    let state_file = state_path(&sync_cfg_path);
    let device_id = sanitize_device_id(&config.device_id);

    on_progress(AutoSyncProgress {
        stage: "scanning".into(),
        ..Default::default()
    });
    let selected_files = collect_selected_files(&roots, selections)?;
    if selected_files
        .iter()
        .any(|(_, _, _, path)| !within_sync_limit(path))
    {
        return Err("A selected file exceeds the 256 MiB sync limit.".into());
    }
    if selected_files.is_empty() {
        return Err(
            "No syncable sessions, memories, skills, or settings were selected.".to_owned(),
        );
    }

    on_progress(AutoSyncProgress {
        stage: "connecting".into(),
        ..Default::default()
    });
    let (sync_root, _lock) = open_sync_transport(home, &config.transport, cancel)?;
    let mut state = read_state(&state_file)?;
    let devices_dir = sync_root.join("devices");
    fs::create_dir_all(&devices_dir)
        .map_err(|error| format!("Could not initialize devices directory: {error}"))?;

    let mut source_cache = SourceCache::load(&sync_cfg_path);
    let self_dir = devices_dir.join(&device_id);
    let index_path = self_dir.join("index.json");
    let previous_index: DeviceIndex = fs::read_to_string(&index_path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();

    let mut report = AutoSyncReport {
        timestamp,
        direction: SyncDirection::Push,
        device_id: device_id.clone(),
        pushed_added: 0,
        pushed_updated: 0,
        pushed_removed: 0,
        pending_removals: 0,
        pushed_unchanged: 0,
        pulled_new: 0,
        pulled_updated: 0,
        pulled_skipped: 0,
        pull_issues: Vec::new(),
        conflicts: Vec::new(),
        backup_directory: None,
        hooks_ran: Vec::new(),
        recording_error: None,
    };

    let total_local = selected_files.len();
    let mut agent_progress: BTreeMap<String, ProgressCount> = BTreeMap::new();
    let mut category_progress: BTreeMap<String, ProgressCount> = BTreeMap::new();
    for (agent, category, _, _) in &selected_files {
        let a_key = agent_id_str(*agent).to_owned();
        agent_progress.entry(a_key.clone()).or_default().total += 1;
        let c_key = format!("{a_key}/{category}");
        category_progress.entry(c_key).or_default().total += 1;
    }

    on_progress(AutoSyncProgress {
        stage: "pushing".into(),
        completed: Some(0),
        total: Some(total_local),
        uploaded_files: Some(0),
        agent_progress: Some(agent_progress.clone()),
        category_progress: Some(category_progress.clone()),
        ..Default::default()
    });

    let encrypt_recipient = config
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let encrypted = encrypt_recipient.is_some();
    let current_home = Some(home.to_string_lossy().into_owned());

    // Preserve previously synced files outside this selection.
    let mut merged_files = previous_index.files.clone();
    let mut batch_files = 0usize;
    let mut batch_bytes = 0u64;
    let mut batch_keys: Vec<String> = Vec::new();
    let mut uploaded_files = 0usize;
    let mut batch_index = 0usize;
    let is_git_transport = matches!(config.transport, SyncTransport::Git { .. });

    for (index, (agent, category, relative_path, disk_path)) in
        selected_files.into_iter().enumerate()
    {
        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        let a_key = agent_id_str(agent).to_owned();
        let c_key = format!("{a_key}/{category}");
        if let Some(entry) = agent_progress.get_mut(&a_key) {
            entry.done += 1;
        }
        if let Some(entry) = category_progress.get_mut(&c_key) {
            entry.done += 1;
        }
        let current_rel = relative_path.clone();

        let key = logical_key(agent, &category, &relative_path);
        let confirmed = previous_index.files.get(&key).filter(|prev| {
            prev.encrypted == encrypted
                && prev.stored_path
                    == mirror_file::stored_path(
                        &key,
                        &prev.source_sha256,
                        prev.bytes,
                        encrypt_recipient,
                    )
                && mirror_file::exists(&self_dir, prev)
        });
        let Ok(source) = source_cache.read(
            &disk_path,
            confirmed.map(|entry| entry.source_sha256.as_str()),
        ) else {
            continue;
        };
        let hash = source.hash;
        let plain_len = source.len;
        let stored_rel = mirror_file::stored_path(&key, &hash, plain_len, encrypt_recipient);
        let unchanged = confirmed.is_some_and(|entry| entry.source_sha256 == hash);

        if unchanged {
            report.pushed_unchanged += 1;
        } else {
            let plain = source
                .bytes
                .ok_or_else(|| format!("Missing sync content for {current_rel}"))?;
            let written =
                mirror_file::write(&self_dir, &stored_rel, &plain, encrypt_recipient, cancel)?;
            if previous_index.files.contains_key(&key) {
                report.pushed_updated += 1;
            } else {
                report.pushed_added += 1;
            }
            batch_files += 1;
            batch_bytes = batch_bytes.saturating_add(written);
            batch_keys.push(key.clone());
            if !is_git_transport {
                uploaded_files += 1;
            }
        }

        if index % 10 == 0 || index + 1 == total_local {
            let flushed_keys = if !is_git_transport && !batch_keys.is_empty() {
                Some(std::mem::take(&mut batch_keys))
            } else {
                None
            };
            on_progress(AutoSyncProgress {
                stage: "pushing".into(),
                completed: Some(index + 1),
                total: Some(total_local),
                current_agent: Some(agent),
                current_category: Some(category.clone()),
                current_file: Some(current_rel.clone()),
                uploaded_files: Some(uploaded_files),
                batch_index: if batch_index > 0 {
                    Some(batch_index)
                } else {
                    None
                },
                agent_progress: Some(agent_progress.clone()),
                category_progress: Some(category_progress.clone()),
                synced_keys: flushed_keys,
                ..Default::default()
            });
        }

        merged_files.insert(
            key,
            SyncFileEntry {
                agent,
                category: category.clone(),
                relative_path,
                stored_path: stored_rel,
                source_sha256: hash,
                bytes: plain_len,
                encrypted,
            },
        );

        if let SyncTransport::Git { branch, .. } = &config.transport {
            if (batch_files >= GIT_PUSH_BATCH_FILES || batch_bytes >= GIT_PUSH_BATCH_BYTES)
                && index + 1 < total_local
            {
                let checkpoint_index = DeviceIndex {
                    format_version: 1,
                    device_id: device_id.clone(),
                    home_dir: current_home.clone(),
                    updated_at: timestamp,
                    files: merged_files.clone(),
                };
                let index_bytes = serde_json::to_vec_pretty(&checkpoint_index)
                    .map_err(|error| format!("Could not serialize device index: {error}"))?;
                atomic_write(&index_path, &index_bytes)?;

                batch_index += 1;
                on_progress(AutoSyncProgress {
                    stage: "uploading".into(),
                    completed: Some(index + 1),
                    total: Some(total_local),
                    current_agent: Some(agent),
                    current_category: Some(category.clone()),
                    current_file: Some(current_rel.clone()),
                    uploaded_files: Some(uploaded_files),
                    batch_index: Some(batch_index),
                    agent_progress: Some(agent_progress.clone()),
                    category_progress: Some(category_progress.clone()),
                    synced_keys: None,
                    ..Default::default()
                });
                let message = format!("sync({device_id}): batch {}/{}", index + 1, total_local);
                commit_and_push_device(&sync_root, &device_id, branch, &message, cancel)?;
                source_cache.save();
                let committed = std::mem::take(&mut batch_keys);
                uploaded_files += committed.len();
                on_progress(AutoSyncProgress {
                    stage: "pushing".into(),
                    completed: Some(index + 1),
                    total: Some(total_local),
                    current_agent: Some(agent),
                    current_category: Some(category.clone()),
                    current_file: Some(current_rel),
                    uploaded_files: Some(uploaded_files),
                    batch_index: Some(batch_index),
                    agent_progress: Some(agent_progress.clone()),
                    category_progress: Some(category_progress.clone()),
                    synced_keys: Some(committed),
                    ..Default::default()
                });
                batch_files = 0;
                batch_bytes = 0;
            }
        }
    }

    let changed = report.pushed_added + report.pushed_updated > 0;
    if changed || !index_path.exists() || previous_index.home_dir != current_home {
        let next_index = DeviceIndex {
            format_version: 1,
            device_id: device_id.clone(),
            home_dir: current_home,
            updated_at: timestamp,
            files: merged_files,
        };
        let index_bytes = serde_json::to_vec_pretty(&next_index)
            .map_err(|error| format!("Could not serialize device index: {error}"))?;
        atomic_write(&index_path, &index_bytes)?;
        remove_superseded_storage(&self_dir, &previous_index, &next_index)?;

        if let SyncTransport::Git { branch, .. } = &config.transport {
            batch_index += 1;
            on_progress(AutoSyncProgress {
                stage: "uploading".into(),
                completed: Some(total_local),
                total: Some(total_local),
                uploaded_files: Some(uploaded_files),
                batch_index: Some(batch_index),
                agent_progress: Some(agent_progress),
                category_progress: Some(category_progress),
                ..Default::default()
            });
            let message = format!(
                "sync({device_id}): +{} ~{} (selected)",
                report.pushed_added, report.pushed_updated
            );
            commit_and_push_device(&sync_root, &device_id, branch, &message, cancel)?;
            on_progress(AutoSyncProgress {
                stage: "pushed".into(),
                uploaded_files: Some(uploaded_files + batch_keys.len()),
                synced_keys: Some(batch_keys),
                ..Default::default()
            });
        }
    }

    finish_sync_report(&sync_cfg_path, &mut state, &mut report, SyncTrigger::Manual);
    Ok(report)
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

fn within_sync_limit(path: &Path) -> bool {
    fs::metadata(path).map_or(true, |meta| meta.len() <= MAX_SOURCE_BYTES)
}

fn remove_superseded_storage(
    root: &Path,
    previous: &DeviceIndex,
    current: &DeviceIndex,
) -> Result<(), String> {
    for (key, old) in &previous.files {
        let replacement = current.files.get(key);
        if replacement.is_some_and(|entry| entry.stored_path == old.stored_path) {
            continue;
        }
        if mirror_file::is_chunked(&old.stored_path) {
            mirror_file::remove_parts(root, &old.stored_path, old.bytes)?;
        } else if replacement.is_some_and(|entry| mirror_file::is_chunked(&entry.stored_path))
            && (old.stored_path == *key || old.stored_path == format!("{key}.age"))
        {
            let path = root.join(safe_relative_path(&old.stored_path)?);
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    return Err(format!("Could not remove superseded sync file: {error}"))
                }
            }
        }
    }
    Ok(())
}

fn commit_and_push_device(
    sync_root: &Path,
    device_id: &str,
    branch: &str,
    message: &str,
    cancel: &AtomicBool,
) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let rel_device = format!("devices/{device_id}");
    run_git_cancellable(sync_root, &["add", "--", &rel_device], cancel)?;
    let status = run_git(sync_root, &["status", "--porcelain", "--", &rel_device])?;
    if !status.is_empty() {
        let prev_head = run_git(sync_root, &["rev-parse", "--verify", "HEAD"]).ok();
        if run_git(sync_root, &["config", "user.name"]).is_err() {
            run_git(
                sync_root,
                &[
                    "-c",
                    "user.name=ThreadTote",
                    "-c",
                    "user.email=threadtote@local",
                    "commit",
                    "-m",
                    message,
                ],
            )?;
        } else {
            run_git(sync_root, &["commit", "-m", message])?;
        }
        if let Err(err) = run_git_cancellable(sync_root, &["push", "-u", "origin", branch], cancel)
        {
            // Roll back the unpushed batch commit so a cancelled or failed push never leaves a bloated commit behind.
            if let Some(head) = prev_head {
                let _ = run_git(sync_root, &["reset", "--hard", &head]);
            } else {
                let _ = run_git(sync_root, &["update-ref", "-d", "HEAD"]);
                let _ = run_git(sync_root, &["rm", "-rf", "--cached", "."]);
                let _ = run_git(sync_root, &["clean", "-fd", "--", "devices"]);
            }
            return Err(err);
        }
    }
    Ok(())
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
    let never_cancel = AtomicBool::new(false);
    run_auto_sync_with_controls(home, roots, config, direction, &never_cancel, &mut |_| {})
}

pub fn run_auto_sync_with_controls(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    direction: SyncDirection,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(AutoSyncProgress),
) -> Result<AutoSyncReport, String> {
    run_auto_sync_with_trigger(
        home,
        roots,
        config,
        direction,
        SyncTrigger::CommandLine,
        cancel,
        on_progress,
    )
}

pub fn run_auto_sync_with_trigger(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    direction: SyncDirection,
    trigger: SyncTrigger,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(AutoSyncProgress),
) -> Result<AutoSyncReport, String> {
    run_sync(
        home,
        roots,
        config,
        SyncRun {
            direction,
            approval: SyncApproval::DeferRemovals,
            trigger,
        },
        cancel,
        on_progress,
    )
}

pub fn run_auto_sync_with_plan(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    direction: SyncDirection,
    approved_plan: Option<&str>,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(AutoSyncProgress),
) -> Result<AutoSyncReport, String> {
    run_sync(
        home,
        roots,
        config,
        SyncRun {
            direction,
            approval: approved_plan.map_or(SyncApproval::DeferRemovals, SyncApproval::FullPlan),
            trigger: SyncTrigger::Manual,
        },
        cancel,
        on_progress,
    )
}

enum SyncApproval<'a> {
    DeferRemovals,
    FullPlan(&'a str),
    Removals(Option<&'a str>),
}

struct SyncRun<'a> {
    direction: SyncDirection,
    approval: SyncApproval<'a>,
    trigger: SyncTrigger,
}

pub fn run_workbench_sync(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    approved_removals: Option<&str>,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(AutoSyncProgress),
) -> Result<AutoSyncReport, String> {
    run_sync(
        home,
        roots,
        config,
        SyncRun {
            direction: SyncDirection::Both,
            approval: SyncApproval::Removals(approved_removals),
            trigger: SyncTrigger::Manual,
        },
        cancel,
        on_progress,
    )
}

pub fn run_auto_sync_with_removal_plan(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    direction: SyncDirection,
    approved_removals: &str,
) -> Result<AutoSyncReport, String> {
    run_sync(
        home,
        roots,
        config,
        SyncRun {
            direction,
            approval: SyncApproval::Removals(Some(approved_removals)),
            trigger: SyncTrigger::CommandLine,
        },
        &AtomicBool::new(false),
        &mut |_| {},
    )
}

fn run_sync(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    run: SyncRun<'_>,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(AutoSyncProgress),
) -> Result<AutoSyncReport, String> {
    let SyncRun {
        direction,
        approval,
        trigger,
    } = run;
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let timestamp = unix_now();
    let hooks_cfg = hooks::config_path(home);
    let sync_cfg_path = config_path(home);
    let state_file = state_path(&sync_cfg_path);
    let mut hooks_ran = Vec::new();
    let device_id = sanitize_device_id(&config.device_id);

    on_progress(AutoSyncProgress {
        stage: "connecting".into(),
        ..Default::default()
    });

    let (sync_root, _lock) = open_sync_transport(home, &config.transport, cancel)?;
    let mut state = read_state(&state_file)?;
    let mut source_cache = SourceCache::load(&sync_cfg_path);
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
        pending_removals: 0,
        pushed_unchanged: 0,
        pulled_new: 0,
        pulled_updated: 0,
        pulled_skipped: 0,
        pull_issues: Vec::new(),
        conflicts: Vec::new(),
        backup_directory: None,
        hooks_ran: Vec::new(),
        recording_error: None,
    };

    // 1. Push local changes into devices/<self>/ (file-level incremental)
    if matches!(direction, SyncDirection::Both | SyncDirection::Push) {
        let pre_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({ "direction": "push" }),
            ..Default::default()
        };
        let unattended = matches!(approval, SyncApproval::DeferRemovals);
        if unattended {
            hooks_ran.extend(hooks::run_hooks(
                &hooks_cfg,
                HookEvent::PreExport,
                &pre_ctx,
            )?);
        }

        let self_dir = devices_dir.join(&device_id);
        let index_path = self_dir.join("index.json");
        let previous_index: DeviceIndex = fs::read_to_string(&index_path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();

        on_progress(AutoSyncProgress {
            stage: "scanning".into(),
            ..Default::default()
        });
        let mut local_files =
            collect_local_files(&roots, &config.agents, &previous_index, Some(&source_cache))?;
        let mut removals = sync_removals(&roots, config, &previous_index, &local_files)?;
        local_files.retain(|(_, _, _, path)| within_sync_limit(path));
        let approved_hashes = match approval {
            SyncApproval::FullPlan(approved) => {
                let hashes = hash_sync_sources(&local_files, cancel)?;
                if sync_plan_id(config, &previous_index, &hashes, &removals)? != approved {
                    return Err(STALE_SYNC_PREVIEW.into());
                }
                Some(hashes)
            }
            SyncApproval::Removals(Some(approved)) => {
                if removal_plan_id(config, &previous_index, &removals)? != approved {
                    return Err(STALE_SYNC_PREVIEW.into());
                }
                None
            }
            SyncApproval::Removals(None) if !removals.is_empty() => {
                return Err(SYNC_REMOVAL_REVIEW_REQUIRED.into());
            }
            SyncApproval::DeferRemovals => {
                report.pending_removals = removals.len();
                removals.clear();
                None
            }
            SyncApproval::Removals(None) => None,
        };
        if !unattended {
            hooks_ran.extend(hooks::run_hooks(
                &hooks_cfg,
                HookEvent::PreExport,
                &pre_ctx,
            )?);
        }
        let total_local = local_files.len();
        let mut agent_progress: BTreeMap<String, ProgressCount> = BTreeMap::new();
        let mut category_progress: BTreeMap<String, ProgressCount> = BTreeMap::new();
        for (agent, category, _, _) in &local_files {
            let a_key = agent_id_str(*agent).to_owned();
            agent_progress.entry(a_key.clone()).or_default().total += 1;
            let c_key = format!("{a_key}/{category}");
            category_progress.entry(c_key).or_default().total += 1;
        }
        on_progress(AutoSyncProgress {
            stage: "pushing".into(),
            completed: Some(0),
            total: Some(total_local),
            uploaded_files: Some(0),
            agent_progress: Some(agent_progress.clone()),
            category_progress: Some(category_progress.clone()),
            ..Default::default()
        });
        let encrypt_recipient = config
            .recipient
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let encrypted = encrypt_recipient.is_some();

        let mut next_files = BTreeMap::new();
        let mut batch_files = 0usize;
        let mut batch_bytes = 0u64;
        let mut batch_keys: Vec<String> = Vec::new();
        let mut uploaded_files = 0usize;
        let mut batch_index = 0usize;
        let is_git_transport = matches!(config.transport, SyncTransport::Git { .. });
        let current_home = Some(home.to_string_lossy().into_owned());

        for (index, (agent, category, relative_path, disk_path)) in
            local_files.into_iter().enumerate()
        {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            let a_key = agent_id_str(agent).to_owned();
            let c_key = format!("{a_key}/{category}");
            if let Some(entry) = agent_progress.get_mut(&a_key) {
                entry.done += 1;
            }
            if let Some(entry) = category_progress.get_mut(&c_key) {
                entry.done += 1;
            }
            let current_rel = relative_path.clone();
            let key = logical_key(agent, &category, &relative_path);
            let unchanged_compressed_copy = !previous_index.files.contains_key(&key)
                && confirmed_plain_session(&previous_index, &key, encrypted).is_some_and(|entry| {
                    mirror_file::exists(&self_dir, entry)
                        && source_cache.matches_compressed_session(
                            &disk_path,
                            entry.bytes,
                            &entry.source_sha256,
                        )
                });
            if unchanged_compressed_copy {
                if let Some(approved) = approved_hashes.as_ref() {
                    let source = source_cache.read(&disk_path, None).map_err(|error| {
                        format!(
                            "Could not read sync source {}: {error}",
                            disk_path.display()
                        )
                    })?;
                    if approved.get(&key) != Some(&source.hash) {
                        return Err(STALE_SYNC_PREVIEW.into());
                    }
                }
                // Keep the already-confirmed plain entry in the destination index.
                report.pushed_unchanged += 1;
            } else {
                let existing = previous_index.files.get(&key).filter(|prev| {
                    prev.encrypted == encrypted
                        && prev.stored_path
                            == mirror_file::stored_path(
                                &key,
                                &prev.source_sha256,
                                prev.bytes,
                                encrypt_recipient,
                            )
                });
                let stored_exists =
                    existing.is_some_and(|entry| mirror_file::exists(&self_dir, entry));
                let confirmed_hash = existing
                    .filter(|_| stored_exists && approved_hashes.is_none())
                    .map(|entry| entry.source_sha256.as_str());
                let source = source_cache
                    .read(&disk_path, confirmed_hash)
                    .map_err(|error| {
                        format!(
                            "Could not read sync source {}: {error}",
                            disk_path.display()
                        )
                    })?;
                let hash = source.hash;
                let plain_len = source.len;
                if let Some(approved) = approved_hashes.as_ref() {
                    if approved.get(&key) != Some(&hash) {
                        return Err(STALE_SYNC_PREVIEW.into());
                    }
                }

                let stored_rel =
                    mirror_file::stored_path(&key, &hash, plain_len, encrypt_recipient);
                let matches_index = existing.is_some_and(|entry| entry.source_sha256 == hash);
                let unchanged = matches_index && stored_exists;
                if approved_hashes.is_some() && matches_index && !unchanged {
                    return Err(format!(
                        "The synced copy of {relative_path} is missing from the destination."
                    ));
                }

                if unchanged {
                    report.pushed_unchanged += 1;
                } else {
                    let plain = source
                        .bytes
                        .ok_or_else(|| format!("Missing sync content for {current_rel}"))?;
                    let written = mirror_file::write(
                        &self_dir,
                        &stored_rel,
                        &plain,
                        encrypt_recipient,
                        cancel,
                    )?;
                    if previous_index.files.contains_key(&key) {
                        report.pushed_updated += 1;
                    } else {
                        report.pushed_added += 1;
                    }
                    batch_files += 1;
                    batch_bytes = batch_bytes.saturating_add(written);
                    batch_keys.push(key.clone());
                    if !is_git_transport {
                        uploaded_files += 1;
                    }
                }

                next_files.insert(
                    key,
                    SyncFileEntry {
                        agent,
                        category: category.clone(),
                        relative_path,
                        stored_path: stored_rel,
                        source_sha256: hash,
                        bytes: plain_len,
                        encrypted,
                    },
                );
            }

            if index % 10 == 0 || index + 1 == total_local {
                let flushed_keys = if !is_git_transport && !batch_keys.is_empty() {
                    Some(std::mem::take(&mut batch_keys))
                } else {
                    None
                };
                on_progress(AutoSyncProgress {
                    stage: "pushing".into(),
                    completed: Some(index + 1),
                    total: Some(total_local),
                    current_agent: Some(agent),
                    current_category: Some(category.clone()),
                    current_file: Some(current_rel.clone()),
                    uploaded_files: Some(uploaded_files),
                    batch_index: if batch_index > 0 {
                        Some(batch_index)
                    } else {
                        None
                    },
                    agent_progress: Some(agent_progress.clone()),
                    category_progress: Some(category_progress.clone()),
                    synced_keys: flushed_keys,
                    ..Default::default()
                });
            }

            // Progressive batch commit & push for large initial Git syncs so progress
            // appears on remote promptly and survives interruption.
            if let SyncTransport::Git { branch, .. } = &config.transport {
                if (batch_files >= GIT_PUSH_BATCH_FILES || batch_bytes >= GIT_PUSH_BATCH_BYTES)
                    && index + 1 < total_local
                {
                    let mut checkpoint_files = previous_index.files.clone();
                    for (k, v) in &next_files {
                        checkpoint_files.insert(k.clone(), v.clone());
                    }
                    let checkpoint_index = DeviceIndex {
                        format_version: 1,
                        device_id: device_id.clone(),
                        home_dir: current_home.clone(),
                        updated_at: timestamp,
                        files: checkpoint_files,
                    };
                    let index_bytes = serde_json::to_vec_pretty(&checkpoint_index)
                        .map_err(|error| format!("Could not serialize device index: {error}"))?;
                    atomic_write(&index_path, &index_bytes)?;

                    batch_index += 1;
                    on_progress(AutoSyncProgress {
                        stage: "uploading".into(),
                        completed: Some(index + 1),
                        total: Some(total_local),
                        current_agent: Some(agent),
                        current_category: Some(category.clone()),
                        current_file: Some(current_rel.clone()),
                        uploaded_files: Some(uploaded_files),
                        batch_index: Some(batch_index),
                        agent_progress: Some(agent_progress.clone()),
                        category_progress: Some(category_progress.clone()),
                        synced_keys: None,
                        ..Default::default()
                    });
                    let message = format!("sync({device_id}): batch {}/{}", index + 1, total_local);
                    commit_and_push_device(&sync_root, &device_id, branch, &message, cancel)?;
                    source_cache.save();
                    let committed = std::mem::take(&mut batch_keys);
                    uploaded_files += committed.len();
                    on_progress(AutoSyncProgress {
                        stage: "pushing".into(),
                        completed: Some(index + 1),
                        total: Some(total_local),
                        current_agent: Some(agent),
                        current_category: Some(category),
                        current_file: Some(current_rel),
                        uploaded_files: Some(uploaded_files),
                        batch_index: Some(batch_index),
                        agent_progress: Some(agent_progress.clone()),
                        category_progress: Some(category_progress.clone()),
                        synced_keys: Some(committed),
                        ..Default::default()
                    });
                    batch_files = 0;
                    batch_bytes = 0;
                }
            }
        }

        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        for (key, entry) in &previous_index.files {
            if next_files.contains_key(key) {
                continue;
            }
            if removals.contains(key) && source_is_missing(&roots, entry)? {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Sync cancelled.".into());
                }
                if !mirror_file::is_chunked(&entry.stored_path) {
                    let stored = self_dir.join(safe_relative_path(&entry.stored_path)?);
                    match fs::remove_file(&stored) {
                        Ok(()) => {}
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        Err(error) => {
                            return Err(format!(
                                "Could not remove synced file {}: {error}",
                                stored.display()
                            ))
                        }
                    }
                }
                report.pushed_removed += 1;
            } else {
                next_files.insert(key.clone(), entry.clone());
            }
        }

        let changed = report.pushed_added + report.pushed_updated + report.pushed_removed > 0;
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
            remove_superseded_storage(&self_dir, &previous_index, &next_index)?;

            if let SyncTransport::Git { branch, .. } = &config.transport {
                on_progress(AutoSyncProgress {
                    stage: "uploading".into(),
                    completed: Some(total_local),
                    total: Some(total_local),
                    ..Default::default()
                });
                let message = format!(
                    "sync({device_id}): +{} ~{} -{}",
                    report.pushed_added, report.pushed_updated, report.pushed_removed
                );
                commit_and_push_device(&sync_root, &device_id, branch, &message, cancel)?;
                on_progress(AutoSyncProgress {
                    stage: "pushed".into(),
                    uploaded_files: Some(uploaded_files + batch_keys.len()),
                    synced_keys: Some(batch_keys),
                    ..Default::default()
                });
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
                "pending_removals": report.pending_removals,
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
        on_progress(AutoSyncProgress {
            stage: "pulling".into(),
            ..Default::default()
        });
        let pre_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({ "direction": "pull" }),
            ..Default::default()
        };
        hooks_ran.extend(hooks::run_hooks(&hooks_cfg, HookEvent::PreSync, &pre_ctx)?);

        let backup_dir = default_backup_root(home).join(format!("auto-sync-{timestamp}"));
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
            let remote_index = fs::read(&index_file)
                .map_err(|error| format!("Could not read remote sync index: {error}"))
                .and_then(|bytes| {
                    serde_json::from_slice::<DeviceIndex>(&bytes)
                        .map_err(|error| format!("Could not read remote sync index: {error}"))
                });
            let remote_index = match remote_index {
                Ok(index) => index,
                Err(reason) => {
                    report.pull_issues.push(SyncPullIssue {
                        device_id: remote_device,
                        relative_path: None,
                        reason,
                    });
                    continue;
                }
            };
            let mappings = build_path_mappings(config, remote_index.home_dir.as_deref(), home);

            for (key, file_entry) in remote_index.files {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Sync cancelled.".into());
                }
                if !config.agents.contains(&file_entry.agent) {
                    continue;
                }
                let receive = (|| -> Result<(), String> {
                    let state_key = format!("{remote_device}:{key}");
                    let dest_path = local_destination_path(
                        &roots,
                        file_entry.agent,
                        &file_entry.category,
                        &file_entry.relative_path,
                        &mappings,
                    )?;
                    let exists = dest_path.try_exists().map_err(|error| {
                        format!(
                            "Could not inspect local file {}: {error}",
                            dest_path.display()
                        )
                    })?;
                    if !exists && state.applied.contains_key(&state_key) {
                        if state.kept_local_deletions.get(&state_key)
                            == Some(&file_entry.source_sha256)
                        {
                            report.pulled_skipped += 1;
                        } else {
                            report.conflicts.push(SyncConflict {
                            device_id: remote_device.clone(),
                            agent: file_entry.agent,
                            category: file_entry.category.clone(),
                            relative_path: file_entry.relative_path.clone(),
                            reason: "The local copy is missing. Choose whether to restore it from the remote copy.".into(),
                            local_missing: true,
                        });
                        }
                        return Ok(());
                    }
                    state.kept_local_deletions.remove(&state_key);
                    if state.applied.get(&state_key) == Some(&file_entry.source_sha256) {
                        report.pulled_skipped += 1;
                        return Ok(());
                    }

                    let plain_bytes = mirror_file::read(
                        &entry.path(),
                        &file_entry,
                        config.identity.as_deref(),
                        cancel,
                    )?
                    .ok_or("The remote copy has not arrived. Try syncing again.")?;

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

                    if !exists {
                        if config.auto_merge {
                            atomic_write(&dest_path, &bytes_to_write)?;
                            state
                                .applied_local_hashes
                                .insert(state_key.clone(), sha256_hex(&bytes_to_write));
                            state
                                .applied
                                .insert(state_key, file_entry.source_sha256.clone());
                            report.pulled_new += 1;
                        } else {
                            report.pulled_skipped += 1;
                        }
                        return Ok(());
                    }

                    let local_bytes = fs::read(&dest_path).map_err(|error| {
                        format!("Could not read local file {}: {error}", dest_path.display())
                    })?;
                    if local_bytes == bytes_to_write {
                        state
                            .applied_local_hashes
                            .insert(state_key.clone(), sha256_hex(&local_bytes));
                        state
                            .applied
                            .insert(state_key, file_entry.source_sha256.clone());
                        report.pulled_skipped += 1;
                        return Ok(());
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
                        state
                            .applied
                            .insert(state_key, file_entry.source_sha256.clone());
                        report.pulled_skipped += 1;
                        return Ok(());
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
                        report.backup_directory = Some(backup_dir.clone());
                        atomic_write(&dest_path, &bytes_to_write)?;
                        state
                            .applied_local_hashes
                            .insert(state_key.clone(), sha256_hex(&bytes_to_write));
                        state
                            .applied
                            .insert(state_key, file_entry.source_sha256.clone());
                        report.pulled_updated += 1;
                    } else {
                        report.conflicts.push(SyncConflict {
                            device_id: remote_device.clone(),
                            agent: file_entry.agent,
                            category: file_entry.category.clone(),
                            relative_path: file_entry.relative_path.clone(),
                            local_missing: false,
                            reason: if is_session {
                                "Session diverged on both devices; local copy was preserved.".into()
                            } else {
                                "File changed on both devices; local copy was preserved.".into()
                            },
                        });
                    }
                    Ok(())
                })();
                if let Err(reason) = receive {
                    if cancel.load(Ordering::Relaxed) {
                        return Err(reason);
                    }
                    report.pull_issues.push(SyncPullIssue {
                        device_id: remote_device.clone(),
                        relative_path: Some(file_entry.relative_path),
                        reason,
                    });
                }
            }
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
        report.conflicts.extend(
            state
                .pending_conflicts
                .iter()
                .filter(|conflict| {
                    report.pull_issues.iter().any(|issue| {
                        issue.device_id == conflict.device_id
                            && issue
                                .relative_path
                                .as_ref()
                                .is_none_or(|path| path == &conflict.relative_path)
                    })
                })
                .cloned(),
        );
        state.pending_conflicts = report.conflicts.clone();
    }
    finish_sync_report(&sync_cfg_path, &mut state, &mut report, trigger);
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
            let output = sync_git_command()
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

    let (sync_root, _lock) = open_sync_transport(home, &config.transport, &AtomicBool::new(false))?;
    let mut state = read_state(&state_file)?;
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
        let plain_bytes = mirror_file::read(
            &remote_device_dir,
            entry,
            config.identity.as_deref(),
            &AtomicBool::new(false),
        )?
        .ok_or_else(|| format!("Could not read remote file {}.", entry.relative_path))?;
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
        state.kept_local_deletions.remove(&state_key);
    } else {
        match fs::read(&dest_path) {
            Ok(local_bytes) => {
                state.kept_local_deletions.remove(&state_key);
                state
                    .applied_local_hashes
                    .insert(state_key.clone(), sha256_hex(&local_bytes));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                state.applied_local_hashes.remove(&state_key);
                state
                    .kept_local_deletions
                    .insert(state_key.clone(), entry.source_sha256.clone());
            }
            Err(error) => {
                return Err(format!(
                    "Could not read local file {}: {error}",
                    dest_path.display()
                ))
            }
        }
    }
    state.applied.insert(state_key, entry.source_sha256.clone());
    state.pending_conflicts.retain(|item| {
        !(item.device_id == remote_device_id
            && item.agent == agent
            && item.category == category
            && item.relative_path == relative_path)
    });
    let remaining = state.pending_conflicts.clone();
    save_state(&state_file, &state)?;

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
        let installed = background_command("schtasks")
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
        let output = background_command("schtasks")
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
        let _ = background_command("schtasks")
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
        let enabled = background_command("reg")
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
            let output = background_command("reg")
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
            let _ = background_command("reg")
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
    fn reports_state_save_failure_after_receiving_a_file() {
        let temp = tempfile::tempdir().unwrap();
        let sender = temp.path().join("sender");
        let receiver = temp.path().join("receiver");
        let source = sender.join(".codex/AGENTS.md");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, "synthetic guidance").unwrap();
        let sender_config = AutoSyncConfig {
            transport: SyncTransport::Folder {
                path: temp.path().join("shared"),
            },
            device_id: "sender".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&sender)
        };
        run_auto_sync(
            &sender,
            Roots::new(&sender),
            &sender_config,
            SyncDirection::Push,
        )
        .unwrap();
        let receiver_config = AutoSyncConfig {
            device_id: "receiver".into(),
            ..sender_config
        };
        let state_file = state_path(&config_path(&receiver));
        let report = run_auto_sync_with_controls(
            &receiver,
            Roots::new(&receiver),
            &receiver_config,
            SyncDirection::Pull,
            &AtomicBool::new(false),
            &mut |progress| {
                if progress.stage == "pulling" {
                    fs::create_dir_all(&state_file).unwrap();
                }
            },
        )
        .unwrap();
        assert_eq!(report.pulled_new, 1);
        assert!(receiver.join(".codex/AGENTS.md").is_file());
        let error = report.recording_error.unwrap();
        assert!(error.contains("Could not save sync state"));
        assert_eq!(
            load_history(&receiver, 1)[0].error.as_deref(),
            Some(error.as_str())
        );
        assert!(state_file.is_dir());
    }

    #[test]
    fn large_encrypted_sync_file_round_trips_through_git_parts() {
        let dir = tempfile::tempdir().unwrap();
        let bare = dir.path().join("remote.git");
        assert!(Command::new("git")
            .args(["init", "--bare", "-q"])
            .arg(&bare)
            .status()
            .unwrap()
            .success());
        let home_a = dir.path().join("a");
        let home_b = dir.path().join("b");
        let source = home_a.join(".codex/AGENTS.md");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        let key_path = dir.path().join("identity.agekey");
        let key_info = migration::generate_key(key_path.clone()).unwrap();
        let recipient = key_info["recipient"].as_str().unwrap().to_owned();

        fs::File::create(&source)
            .unwrap()
            .set_len(SINGLE_FILE_BYTES + 1)
            .unwrap();
        let clone_a = dir.path().join("clone-a");
        let cfg_a = AutoSyncConfig {
            transport: SyncTransport::Git {
                repo_url: bare.to_string_lossy().into_owned(),
                branch: "main".into(),
                local_clone: clone_a.clone(),
            },
            device_id: "dev-a".into(),
            recipient: Some(recipient),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home_a)
        };
        let status = inspect_auto_sync_status(&home_a, Roots::new(&home_a), &cfg_a).unwrap();
        assert_eq!(status.items[0].status, AutoSyncItemStatus::PendingChunked);

        let report =
            run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(report.pushed_added, 1);
        let remote_dir = clone_a.join("devices/dev-a");
        let committed = read_sync_index(&cfg_a, "dev-a");
        let entry = committed.files.get("codex/guidance/AGENTS.md").unwrap();
        assert!(entry.encrypted);
        let parts_dir = remote_dir.join(&entry.stored_path);
        assert!(parts_dir.is_dir());
        let parts: Vec<_> = fs::read_dir(&parts_dir)
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(parts.len(), 9);
        assert!(parts
            .iter()
            .all(|p| fs::metadata(p).unwrap().len() < SINGLE_FILE_BYTES));
        // Older readers attempt to read stored_path as a regular file and therefore skip this entry.
        assert!(fs::read(&parts_dir).is_err());

        let cfg_b = AutoSyncConfig {
            transport: SyncTransport::Git {
                repo_url: bare.to_string_lossy().into_owned(),
                branch: "main".into(),
                local_clone: dir.path().join("clone-b"),
            },
            device_id: "dev-b".into(),
            identity: Some(key_path.clone()),
            ..cfg_a.clone()
        };
        let report =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(report.pulled_new, 1);
        let received = home_b.join(".codex/AGENTS.md");
        assert_eq!(
            sha256_hex(&fs::read(received).unwrap()),
            entry.source_sha256
        );

        fs::write(parts_dir.join("0000.part"), b"corrupted").unwrap();
        assert!(
            mirror_file::read(&remote_dir, entry, Some(&key_path), &AtomicBool::new(false))
                .is_err()
        );
        // The next Git run restores the committed mirror and replaces the old parts with the short file.
        fs::write(&source, "short update").unwrap();
        let report =
            run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
        assert_eq!(report.pushed_updated, 1);
        assert!(!parts_dir.exists());
    }

    #[test]
    fn sync_excludes_files_above_the_supported_size_without_reporting_pending_upload() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let source = home.join(".codex/AGENTS.md");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::File::create(&source)
            .unwrap()
            .set_len(MAX_SOURCE_BYTES + 1)
            .unwrap();
        let cfg = AutoSyncConfig {
            transport: SyncTransport::Folder {
                path: dir.path().join("remote"),
            },
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };
        let status = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
        assert_eq!(status.excluded_size, 1);
        assert_eq!(status.items[0].status, AutoSyncItemStatus::ExcludedSize);
        assert_eq!(status.pending_new, 0);
        let report = run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Push).unwrap();
        assert_eq!(report.pushed_added, 0);
    }

    #[test]
    fn sync_git_overrides_expensive_mirror_pack_settings_without_persisting_them() {
        let dir = tempfile::tempdir().unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .current_dir(dir.path())
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        };
        git(&["init", "--quiet"]);
        git(&["config", "--local", "maintenance.auto", "true"]);
        git(&["config", "--local", "pack.threads", "8"]);

        for (key, expected) in [
            ("maintenance.auto", "false"),
            ("gc.auto", "0"),
            ("pack.threads", "1"),
            ("pack.windowMemory", "32m"),
            ("pack.deltaCacheSize", "16m"),
            ("core.bigFileThreshold", "16m"),
        ] {
            assert_eq!(
                run_git(dir.path(), &["config", "--get", key]).unwrap(),
                expected,
                "{key}"
            );
        }
        assert_eq!(
            git(&["config", "--local", "--get", "maintenance.auto"]),
            "true"
        );
        assert_eq!(git(&["config", "--local", "--get", "pack.threads"]), "8");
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

        assert!(test_connection(&home_a, &cfg_a).unwrap().ok);
        assert!(!clone_a.exists());
        let mut confirmed = Vec::new();
        let pushed = run_auto_sync_with_controls(
            &home_a,
            Roots::new(&home_a),
            &cfg_a,
            SyncDirection::Push,
            &AtomicBool::new(false),
            &mut |progress| {
                if progress.stage == "pushed" {
                    confirmed.extend(progress.synced_keys.unwrap_or_default());
                }
            },
        )
        .unwrap();
        assert_eq!(pushed.pushed_added, 1);
        assert_eq!(confirmed, ["codex/guidance/AGENTS.md"]);

        // The worktree can change independently of the most recent confirmed push.
        fs::write(clone_a.join("devices/dev-a/index.json"), "{}").unwrap();
        let snapshot = inspect_auto_sync_status(&home_a, Roots::new(&home_a), &cfg_a).unwrap();
        assert_eq!(snapshot.synced, 1);
        assert_eq!(snapshot.pending_new, 0);

        let pulled =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pulled.pulled_new, 1);
        assert_eq!(
            fs::read_to_string(home_b.join(".codex/AGENTS.md")).unwrap(),
            "# Team rules\n"
        );

        fs::rename(&bare, dir.path().join("offline.git")).unwrap();
        let result = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Pull);
        assert!(result.unwrap_err().starts_with("git fetch"));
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
        assert_eq!(pending_conflicts(&home_b).unwrap().len(), 1);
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
    fn compression_only_does_not_reupload_or_remove_a_confirmed_codex_session() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let mirror = dir.path().join("mirror");
        let relative =
            "sessions/rollout-2026-12-11T10-00-00-33333333-3333-4333-8333-333333333333.jsonl";
        let source = home.join(".codex").join(relative);
        let compressed = source.with_extension("jsonl.zst");
        let content = b"{\"type\":\"session_meta\",\"payload\":{\"id\":\"33333333-3333-4333-8333-333333333333\",\"cwd\":\"/tmp/demo\"}}\n";
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, content).unwrap();
        let config = AutoSyncConfig {
            transport: SyncTransport::Folder {
                path: mirror.clone(),
            },
            device_id: "test".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };
        let sync = || {
            run_workbench_sync(
                &home,
                Roots::new(&home),
                &config,
                None,
                &AtomicBool::new(false),
                &mut |_| {},
            )
            .unwrap()
        };
        assert_eq!(sync().pushed_added, 1);
        fs::write(
            &compressed,
            zstd::stream::encode_all(content.as_slice(), 3).unwrap(),
        )
        .unwrap();
        fs::remove_file(&source).unwrap();

        let status = inspect_auto_sync_status(&home, Roots::new(&home), &config).unwrap();
        assert_eq!(
            (status.synced, status.pending_new, status.pending_removal),
            (1, 0, 0)
        );
        let repeat = sync();
        assert_eq!(
            (
                repeat.pushed_added,
                repeat.pushed_unchanged,
                repeat.pushed_removed
            ),
            (0, 1, 0)
        );
        let remote = mirror.join("devices/test/codex/sessions");
        assert_eq!(fs::read(remote.join(relative)).unwrap(), content);
        assert!(!remote.join(format!("{relative}.zst")).exists());

        let extended = [content.as_slice(), b"{}\n"].concat();
        fs::write(
            &compressed,
            zstd::stream::encode_all(extended.as_slice(), 3).unwrap(),
        )
        .unwrap();
        let changed = inspect_auto_sync_status(&home, Roots::new(&home), &config).unwrap();
        assert_eq!(
            (changed.synced, changed.pending_new, changed.pending_removal),
            (0, 1, 0)
        );
        assert_eq!(sync().pushed_added, 1);
        assert_eq!(
            zstd::stream::decode_all(
                fs::File::open(remote.join(format!("{relative}.zst"))).unwrap()
            )
            .unwrap(),
            extended
        );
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

    #[test]
    fn cancels_auto_sync_cleanly_when_cancel_token_is_set() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home = dir.path().join("home");
        fs::create_dir_all(home.join(".codex")).unwrap();
        fs::write(home.join(".codex/AGENTS.md"), "# rules\n").unwrap();

        let cfg = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder { path: sync_dir },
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
        let cancel = AtomicBool::new(true);
        let err = run_auto_sync_with_controls(
            &home,
            Roots::new(&home),
            &cfg,
            SyncDirection::Both,
            &cancel,
            &mut |_| {},
        )
        .unwrap_err();
        assert_eq!(err, "Sync cancelled.");
    }

    #[test]
    fn pushes_selected_items_without_deleting_existing_remote_files() {
        let dir = tempfile::tempdir().unwrap();
        let sync_dir = dir.path().join("shared-sync");
        let home_a = dir.path().join("home-a");
        let home_b = dir.path().join("home-b");
        fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
        fs::create_dir_all(home_a.join(".agents/skills/keep-skill")).unwrap();
        fs::write(home_a.join(".codex/AGENTS.md"), "# Team rules\n").unwrap();
        fs::write(
            home_a.join(".agents/skills/keep-skill/SKILL.md"),
            "# Keep skill\n",
        )
        .unwrap();
        let session_a = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-66666666-6666-4666-8666-666666666666.jsonl";
        fs::write(
            home_a.join(".codex").join(session_a),
            "{\"type\":\"session_meta\",\"payload\":{\"id\":\"66666666-6666-4666-8666-666666666666\",\"cwd\":\"/tmp/demo\"}}\n",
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

        // First push only guidance
        let sel1 = vec![Selection {
            agent: Agent::Codex,
            guidance: true,
            ..Default::default()
        }];
        let cancel = AtomicBool::new(false);
        let r1 = push_selection_with_controls(
            &home_a,
            Roots::new(&home_a),
            &cfg_a,
            &sel1,
            &cancel,
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(r1.pushed_added, 1);

        // Second push only one session + one skill; guidance must remain in remote index
        let sel2 = vec![Selection {
            agent: Agent::Codex,
            sessions: vec![session_a.into()],
            skills: vec!["keep-skill".into()],
            ..Default::default()
        }];
        let r2 = push_selection_with_controls(
            &home_a,
            Roots::new(&home_a),
            &cfg_a,
            &sel2,
            &cancel,
            &mut |_| {},
        )
        .unwrap();
        assert_eq!(r2.pushed_added, 2);

        // Device B pulls all 3 files seamlessly
        let pull_b =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
        assert_eq!(pull_b.pulled_new, 3);
        assert!(home_b.join(".codex/AGENTS.md").is_file());
        assert!(home_b.join(".codex").join(session_a).is_file());
        assert!(home_b.join(".agents/skills/keep-skill/SKILL.md").is_file());
    }

    #[test]
    fn approved_sync_rejects_changes_and_lists_confirmed_removals() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let sync = dir.path().join("sync");
        let source = home.join(".codex/AGENTS.md");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, "seed").unwrap();
        let cfg = AutoSyncConfig {
            transport: SyncTransport::Folder { path: sync.clone() },
            device_id: "test".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };
        let apply = |id: &str| {
            run_auto_sync_with_plan(
                &home,
                Roots::new(&home),
                &cfg,
                SyncDirection::Both,
                Some(id),
                &AtomicBool::new(false),
                &mut |_| {},
            )
        };
        let preview = || preview_auto_sync(&home, Roots::new(&home), &cfg).unwrap();
        let before = preview();
        fs::write(&source, "edit").unwrap();
        assert_eq!(
            apply(before.plan_id.as_deref().unwrap()).unwrap_err(),
            STALE_SYNC_PREVIEW
        );
        let remote = sync.join("devices/test/codex/guidance/AGENTS.md");
        assert!(!remote.exists());
        apply(preview().plan_id.as_deref().unwrap()).unwrap();
        assert_eq!(fs::read(&remote).unwrap(), b"edit");

        fs::remove_file(&source).unwrap();
        let deletion = preview();
        assert_eq!(deletion.pending_removal, 1);
        assert_eq!(deletion.items[0].status, AutoSyncItemStatus::PendingRemoval);
        assert!(remote.exists());
        let report = apply(deletion.plan_id.as_deref().unwrap()).unwrap();
        assert_eq!(report.pushed_removed, 1);
        assert!(!remote.exists());
    }

    #[test]
    fn history_persists_the_sync_trigger_and_reads_legacy_entries() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let codex = home.join(".codex");
        fs::create_dir_all(&codex).unwrap();
        fs::write(codex.join("AGENTS.md"), "local guidance\n").unwrap();
        let config = AutoSyncConfig {
            transport: SyncTransport::Folder {
                path: dir.path().join("remote"),
            },
            device_id: "test".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };
        let roots = Roots::new(&home);
        let cancel = AtomicBool::new(false);
        run_workbench_sync(&home, roots.clone(), &config, None, &cancel, &mut |_| {}).unwrap();
        run_auto_sync_with_trigger(
            &home,
            roots.clone(),
            &config,
            SyncDirection::Both,
            SyncTrigger::Automatic,
            &cancel,
            &mut |_| {},
        )
        .unwrap();
        run_auto_sync(&home, roots, &config, SyncDirection::Push).unwrap();

        let history = load_history(&home, 10);
        assert_eq!(history.len(), 3);
        for trigger in [
            SyncTrigger::Manual,
            SyncTrigger::Automatic,
            SyncTrigger::CommandLine,
        ] {
            assert!(history.iter().any(|entry| entry.trigger == trigger));
        }
        let mut legacy = serde_json::to_value(&history[0]).unwrap();
        legacy.as_object_mut().unwrap().remove("trigger");
        fs::write(history_path(&config_path(&home)), format!("{legacy}\n")).unwrap();
        assert_eq!(load_history(&home, 10)[0].trigger, SyncTrigger::Unknown);
    }

    #[test]
    fn workbench_sync_only_requires_approval_for_remote_removals() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let sync = dir.path().join("sync");
        let source = home.join(".codex/AGENTS.md");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, "initial").unwrap();
        let config = AutoSyncConfig {
            transport: SyncTransport::Folder { path: sync.clone() },
            device_id: "test".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };
        let run = |approved| {
            run_workbench_sync(
                &home,
                Roots::new(&home),
                &config,
                approved,
                &AtomicBool::new(false),
                &mut |_| {},
            )
        };
        assert_eq!(run(None).unwrap().pushed_added, 1);
        fs::write(&source, "updated").unwrap();
        assert_eq!(run(None).unwrap().pushed_updated, 1);

        fs::remove_file(&source).unwrap();
        assert_eq!(run(None).unwrap_err(), SYNC_REMOVAL_REVIEW_REQUIRED);
        let remote = sync.join("devices/test/codex/guidance/AGENTS.md");
        assert_eq!(fs::read(&remote).unwrap(), b"updated");
        let review = preview_sync_removals(Roots::new(&home), &config).unwrap();
        assert_eq!(review.pending_removal, 1);
        assert_eq!(review.items[0].status, AutoSyncItemStatus::PendingRemoval);
        assert_eq!(run(review.plan_id.as_deref()).unwrap().pushed_removed, 1);
        assert!(!remote.exists());
    }

    #[test]
    fn source_read_failure_preserves_remote_file_and_index() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let sync = dir.path().join("sync");
        let source = home.join(".codex/AGENTS.md");
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, "keep me").unwrap();
        let cfg = AutoSyncConfig {
            transport: SyncTransport::Folder { path: sync.clone() },
            device_id: "test".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };
        run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Push).unwrap();
        let remote = sync.join("devices/test");
        let original_index = fs::read(remote.join("index.json")).unwrap();
        let result = run_auto_sync_with_controls(
            &home,
            Roots::new(&home),
            &cfg,
            SyncDirection::Push,
            &AtomicBool::new(false),
            &mut |event| {
                if event.stage == "pushing" && event.completed == Some(0) {
                    fs::remove_file(&source).unwrap();
                    fs::create_dir(&source).unwrap();
                }
            },
        );
        assert!(result.unwrap_err().contains("Could not read sync source"));
        assert_eq!(fs::read(remote.join("index.json")).unwrap(), original_index);
        assert_eq!(
            fs::read(remote.join("codex/guidance/AGENTS.md")).unwrap(),
            b"keep me"
        );
    }

    #[test]
    fn inspect_auto_sync_status_distinguishes_synced_new_and_updated_files() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().join("home");
        let sync_dir = dir.path().join("sync");
        fs::create_dir_all(home.join(".codex")).unwrap();
        fs::write(home.join(".codex/AGENTS.md"), "v1 guidance").unwrap();
        fs::write(home.join(".codex/config.toml"), "model = \"o3\"\n").unwrap();

        let cfg = AutoSyncConfig {
            enabled: true,
            transport: SyncTransport::Folder {
                path: sync_dir.clone(),
            },
            device_id: "mac-a".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&home)
        };

        let before = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
        assert!(before.configured);
        assert_eq!(before.synced, 0);
        assert_eq!(before.pending_new, 2);
        assert_eq!(before.pending_update, 0);

        run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Push).unwrap();
        let after = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
        assert_eq!(after.synced, 2);
        assert_eq!(after.pending_new, 0);
        assert_eq!(after.pending_update, 0);

        fs::write(home.join(".codex/AGENTS.md"), "v2 guidance updated").unwrap();
        fs::create_dir_all(home.join(".agents/skills/demo")).unwrap();
        fs::write(home.join(".agents/skills/demo/SKILL.md"), "# demo").unwrap();

        let mixed = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
        assert_eq!(mixed.synced, 1);
        assert_eq!(mixed.pending_update, 1);
        assert_eq!(mixed.pending_new, 1);
        assert_eq!(mixed.items[0].status, AutoSyncItemStatus::PendingUpdate);
        assert_eq!(mixed.items[1].status, AutoSyncItemStatus::PendingNew);
        assert_eq!(mixed.items[2].status, AutoSyncItemStatus::Synced);
    }
}
