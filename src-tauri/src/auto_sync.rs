mod cas;
pub mod compact;
pub mod dedup;
mod git_progress;
mod incoming;
mod mirror_file;
mod paths;
mod publish;
mod receipts;
mod receive;
mod repair;
mod scheduler;
mod source_cache;
mod state;
#[cfg(test)]
mod tests;
mod transport;
pub mod workspaces;

pub use incoming::{inspect_after_sync, inspect_incoming, inspect_overview, IncomingStatus};
use paths::{local_destination_path, trim_trailing_separator};
use publish::{Publication, Scope};
pub use repair::{repair_git_cache, repair_git_cache_with_progress, RepairProgress};
pub use scheduler::{
    autostart_status, default_agent_hook_command, install_claude_stop_hook,
    install_codex_stop_hook, install_scheduler, render_autostart_desktop_entry,
    render_autostart_plist, render_launchd_plist, render_systemd_units, resolve_cli_binary,
    scheduler_status, set_autostart, uninstall_scheduler,
};
pub use transport::{can_repair_git_cache, test_connection};
use transport::{open_with_progress, read_sync_index};

use crate::agents::{self, Agent, Discovery, Roots};
use crate::background_command;
use crate::hooks::{self, HookContext, HookEvent, HookRunRecord};
use crate::migration::Selection;
use mirror_file::{MAX_SOURCE_BYTES, SINGLE_FILE_BYTES};
pub use receive::{
    pending_conflict, preview_conflict, resolve_conflict, resolve_pending_conflicts,
    ConflictPreview,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use source_cache::SourceCache;
use state::{finish_sync_report, lock_state, read_state};
pub use state::{
    history_path, load_history, pending_conflicts, state_path, AutoSyncHistoryEntry, SyncTrigger,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    str::FromStr,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;
use walkdir::WalkDir;

const DEFAULT_BRANCH: &str = "main";
const DEFAULT_INTERVAL_MINUTES: u64 = 15;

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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub share_workspaces: Option<bool>,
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
            share_workspaces: None,
            keep_running_in_background: true,
        }
    }

    pub fn shares_workspaces(&self) -> bool {
        self.share_workspaces
            .unwrap_or(matches!(self.transport, SyncTransport::Git { .. }))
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cas: Option<cas::Reference>,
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
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    deduplicated: BTreeMap<String, dedup::Alias>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    workspaces: Option<workspaces::Catalog>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    changes: BTreeMap<String, workspaces::ChangeRef>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub review_hash: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct SyncPullIssue {
    pub device_id: String,
    pub relative_path: Option<String>,
    pub reason: String,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transfer: Option<String>,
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
    #[serde(default)]
    pub pending_conflicts: Vec<SyncConflict>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shared_origins: Option<BTreeMap<String, bool>>,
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

const STALE_SYNC_PREVIEW: &str = "The sync preview is stale. Preview sync again.";

// Codex may replace an applied transcript with its compressed sibling.
// Treat this as an existing local file only for an already applied version.
fn has_compressed_session(entry: &SyncFileEntry, path: &Path) -> bool {
    entry.agent == Agent::Codex
        && entry.category == "sessions"
        && entry.relative_path.ends_with(".jsonl")
        && path.with_extension("jsonl.zst").is_file()
}

fn source_is_missing(roots: &Roots, entry: &SyncFileEntry) -> Result<bool, String> {
    fn missing(path: &Path) -> bool {
        fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
    }

    let base = roots.profile(entry.agent);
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
            && cas::compatible(entry, plain_key, None)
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
        pending_conflicts: Vec::new(),
        shared_origins: None,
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
    let mut state = read_state(&state_path(&sync_cfg_path))?;

    let mut source_cache = SourceCache::load(&sync_cfg_path);
    let device_id = sanitize_device_id(&config.device_id);
    let encrypt_recipient = config
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let encrypted = encrypt_recipient.is_some();

    let previous_index = read_sync_index(config, &device_id);
    let receipts = receipts::Receipts::load(
        home,
        &roots,
        config,
        &mut state,
        &previous_index,
        &AtomicBool::new(false),
    )?;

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
        } else if receipts.matches(
            &disk_path,
            &mut source_cache,
            hashes.as_ref().and_then(|h| h.get(&key)),
        ) {
            synced += 1;
            AutoSyncItemStatus::Synced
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
                    let compatible = prev.encrypted == encrypted
                        && cas::compatible(prev, &key, encrypt_recipient);
                    let matches = if !compatible || prev.bytes != bytes {
                        false
                    } else if let Some(hashes) = hashes.as_ref() {
                        hashes.get(&key) == Some(&prev.source_sha256)
                    } else if source_cache.matches(&disk_path, &meta, &prev.source_sha256)
                        || (previous_index.updated_at > 0
                            && mtime_secs.is_some_and(|m| m < previous_index.updated_at))
                    {
                        true
                    } else if let Ok(plain) = fs::read(&disk_path) {
                        sha256_hex(&plain) == prev.source_sha256
                    } else {
                        false
                    };
                    if matches
                        || (compatible && cas::recompressed(prev, &disk_path, &mut source_cache))
                    {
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
        pending_conflicts: state.pending_conflicts,
        shared_origins: workspaces::shared_origins(&previous_index, config),
        items,
    })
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
    pub pulled_recovered: usize,
    #[serde(default)]
    pub pull_issues: Vec<SyncPullIssue>,
    pub conflicts: Vec<SyncConflict>,
    pub backup_directory: Option<PathBuf>,
    pub hooks_ran: Vec<HookRunRecord>,
    #[serde(default)]
    pub recording_error: Option<String>,
}

impl AutoSyncReport {
    fn new(timestamp: u64, direction: SyncDirection, device_id: String) -> Self {
        Self {
            timestamp,
            direction,
            device_id,
            pushed_added: 0,
            pushed_updated: 0,
            pushed_removed: 0,
            pending_removals: 0,
            pushed_unchanged: 0,
            pulled_new: 0,
            pulled_updated: 0,
            pulled_skipped: 0,
            pulled_recovered: 0,
            pull_issues: Vec::new(),
            conflicts: Vec::new(),
            backup_directory: None,
            hooks_ran: Vec::new(),
            recording_error: None,
        }
    }
}

pub fn config_path(home: &Path) -> PathBuf {
    std::env::var_os("THREADTOTE_SYNC_CONFIG")
        .map(PathBuf::from)
        .unwrap_or_else(|| hooks::default_config_dir(home).join("sync.toml"))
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

fn read_identity(identity_path: &Path) -> Result<age::x25519::Identity, String> {
    let key_text = fs::read_to_string(identity_path)
        .map_err(|error| format!("Could not read private key: {error}"))?;
    key_text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .ok_or_else(|| "Private key file is empty".to_owned())
        .and_then(|line| {
            age::x25519::Identity::from_str(line)
                .map_err(|_| "Invalid age private key file".to_owned())
        })
}

fn decrypt_bytes(cipher: &[u8], identity_path: &Path) -> Result<Vec<u8>, String> {
    let identity = read_identity(identity_path)?;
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
        let base_dir = roots.profile(agent);
        let paths = agents::sync_source_paths(roots, agent, Discovery::Daily, |name, path| {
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
                let disk = roots.source_path(agent, &item);
                if disk.is_file() {
                    collected.push((agent, category.into(), item, disk));
                }
            }
        }

        // Codex prefers shared skills over legacy skills of the same name.
        for skill_name in &paths.skills {
            if let Some(root) = roots.skill_root(agent, skill_name) {
                collect_skill_files(&root, skill_name, agent, &mut collected);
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
        let inventory = agents::sync_source_paths(
            roots,
            selection.agent,
            Discovery::ExportSelection,
            |_, _| false,
        )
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
            let available = if category == "skills" {
                &inventory.skills
            } else {
                &inventory
                    .files
                    .iter()
                    .find(|(name, _)| *name == category)
                    .ok_or_else(|| format!("Could not read sync inventory for {category}"))?
                    .1
            };
            let available: BTreeSet<_> = available.iter().map(String::as_str).collect();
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
        let base_dir = roots.profile(agent);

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
            let disk = roots.source_path(agent, item);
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
            if let Some(root) = roots.skill_root(agent, skill_name) {
                collect_skill_files(&root, skill_name, agent, &mut skill_files);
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
    let _state_lock = lock_state(&state_file)?;
    let (sync_root, _lock) = open_with_progress(home, &config.transport, cancel, on_progress)?;
    let mut state = read_state(&state_file)?;
    let devices_dir = transport::devices_dir(&sync_root)?;

    let mut source_cache = SourceCache::load(&sync_cfg_path);
    let previous_index = transport::device_index(&devices_dir, &device_id);

    let mut report = AutoSyncReport::new(timestamp, SyncDirection::Push, device_id);

    let published = Publication {
        home,
        config,
        sync_root: &sync_root,
        cancel,
        scope: Scope::Selection,
    }
    .publish(
        selected_files,
        previous_index,
        &mut source_cache,
        &mut report,
        on_progress,
    )?;
    receipts::mark_published(&mut state, published);
    finish_sync_report(&sync_cfg_path, &mut state, &mut report, SyncTrigger::Manual);
    Ok(report)
}

fn within_sync_limit(path: &Path) -> bool {
    fs::metadata(path).map_or(true, |meta| meta.len() <= MAX_SOURCE_BYTES)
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
    Removals(&'a str),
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
            approval: approved_removals.map_or(SyncApproval::DeferRemovals, SyncApproval::Removals),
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
            approval: SyncApproval::Removals(approved_removals),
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

    let _state_lock = lock_state(&state_file)?;
    let (sync_root, _lock) = open_with_progress(home, &config.transport, cancel, on_progress)?;
    let mut state = read_state(&state_file)?;
    let mut source_cache = SourceCache::load(&sync_cfg_path);
    let devices_dir = transport::devices_dir(&sync_root)?;

    let mut report = AutoSyncReport::new(timestamp, direction, device_id.clone());

    // 1. Push local changes into devices/<self>/ (file-level incremental)
    if matches!(direction, SyncDirection::Both | SyncDirection::Push) {
        let pre_ctx = HookContext {
            device_id: Some(device_id.clone()),
            dest: Some(sync_root.clone()),
            detail: json!({ "direction": "push" }),
            ..Default::default()
        };
        let defer_removals = matches!(approval, SyncApproval::DeferRemovals);
        if defer_removals {
            hooks_ran.extend(hooks::run_hooks(
                &hooks_cfg,
                HookEvent::PreExport,
                &pre_ctx,
            )?);
        }

        let previous_index = transport::device_index(&devices_dir, &device_id);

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
            SyncApproval::Removals(approved) => {
                if removal_plan_id(config, &previous_index, &removals)? != approved {
                    return Err(STALE_SYNC_PREVIEW.into());
                }
                None
            }
            SyncApproval::DeferRemovals => {
                report.pending_removals = removals.len();
                removals.clear();
                None
            }
        };
        if !defer_removals {
            hooks_ran.extend(hooks::run_hooks(
                &hooks_cfg,
                HookEvent::PreExport,
                &pre_ctx,
            )?);
        }
        let published = Publication {
            home,
            config,
            sync_root: &sync_root,
            cancel,
            scope: Scope::Device {
                receipts: receipts::Receipts::load(
                    home,
                    &roots,
                    config,
                    &mut state,
                    &previous_index,
                    cancel,
                )?,
                roots: &roots,
                removals,
                approved_hashes,
            },
        }
        .publish(
            local_files,
            previous_index,
            &mut source_cache,
            &mut report,
            on_progress,
        )?;
        receipts::mark_published(&mut state, published);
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

        receive::pull_from_devices(
            home,
            &roots,
            config,
            &devices_dir,
            (&state_file, &mut state),
            cancel,
            &mut report,
        )?;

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
                "recovered": report.pulled_recovered,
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
