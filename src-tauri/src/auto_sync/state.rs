use super::{
    atomic_write, config_path, default_device_id, unix_now, AutoSyncReport, SyncConflict,
    SyncDirection, SyncPullIssue,
};
use crate::agents::Agent;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct LocalSyncState {
    /// Map of `<remote_device_id>:<logical_key>` -> last applied source sha256.
    pub(super) applied: BTreeMap<String, String>,
    /// Map of `<remote_device_id>:<logical_key>` -> sha256 of the local bytes actually written
    /// (may differ from source_sha256 when cross-device path remapping rewrote session paths).
    #[serde(default)]
    pub(super) applied_local_hashes: BTreeMap<String, String>,
    #[serde(default)]
    // None marks a local decision/edit. Missing keys are eligible for legacy verification.
    pub(super) receipts: BTreeMap<String, Option<super::receipts::Receipt>>,
    #[serde(default)]
    pub(super) pending_conflicts: Vec<SyncConflict>,
    #[serde(default)]
    pub(super) kept_local_deletions: BTreeMap<String, String>,
    #[serde(default)]
    pub(super) pending_receives: BTreeMap<String, PendingReceive>,
    #[serde(default)]
    pub(super) workspace_links: BTreeMap<String, PathBuf>,
    #[serde(default)]
    pub(super) applied_workspaces: BTreeMap<String, String>,
    pub(super) last_sync_at: Option<u64>,
    last_error: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub(super) struct PendingReceive {
    pub(super) device: String,
    pub(super) agent: Agent,
    pub(super) relative_path: String,
    pub(super) destination: PathBuf,
    pub(super) transport_hash: String,
    pub(super) expected_hash: Option<String>,
    pub(super) source_hash: String,
    pub(super) intended_hash: String,
    pub(super) backup_directory: Option<PathBuf>,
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
    pub pulled_recovered: usize,
    #[serde(default)]
    pub pull_issues: Vec<SyncPullIssue>,
    pub conflicts: Vec<SyncConflict>,
    pub backup_directory: Option<PathBuf>,
    #[serde(default)]
    pub error: Option<String>,
}

pub(super) fn read_state(path: &Path) -> Result<LocalSyncState, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|error| format!("Could not read sync state: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(LocalSyncState::default()),
        Err(error) => Err(format!("Could not read sync state: {error}")),
    }
}

pub(super) struct StateLock(fs::File);

impl Drop for StateLock {
    fn drop(&mut self) {
        // Release explicitly even if a concurrently spawned child briefly inherited the descriptor.
        let _ = self.0.unlock();
    }
}

// Hold this across read, transfer, and report writes, even when callers use different mirrors.
pub(super) fn lock_state(path: &Path) -> Result<StateLock, String> {
    let lock_path = path.with_extension("lock");
    fs::create_dir_all(lock_path.parent().unwrap_or_else(|| Path::new(".")))
        .map_err(|error| format!("Could not create sync state directory: {error}"))?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(|error| format!("Could not open sync state lock: {error}"))?;
    lock.try_lock()
        .map_err(|error| format!("Could not lock sync state: {error}"))?;
    Ok(StateLock(lock))
}

pub(super) fn save_state(path: &Path, state: &LocalSyncState) -> Result<(), String> {
    serde_json::to_vec_pretty(state)
        .map_err(|error| error.to_string())
        .and_then(|bytes| atomic_write(path, &bytes))
        .map_err(|error| format!("Could not save sync state: {error}"))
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

pub(super) fn finish_sync_report(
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
        pulled_recovered: report.pulled_recovered,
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

const STALE_LOCK_SECS: u64 = 30 * 60;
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
        let status = std::process::Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .ok()?;
        Some(status.success())
    }
    #[cfg(windows)]
    {
        let tasklist = PathBuf::from(std::env::var_os("SystemRoot")?).join("System32/tasklist.exe");
        let output = crate::background_command(tasklist)
            .args(["/FI", &format!("PID eq {pid}"), "/FO", "CSV", "/NH"])
            .output()
            .ok()?;
        let pid_column = format!("\",\"{pid}\",\"");
        output.status.success().then(|| {
            String::from_utf8_lossy(&output.stdout)
                .lines()
                .any(|line| line.contains(&pid_column))
        })
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
        None
    }
}

pub(super) fn is_stale_lock(lock: &Path) -> bool {
    let now = unix_now();
    if let Ok(text) = fs::read_to_string(lock) {
        if let Ok(meta) = serde_json::from_str::<LockMetadata>(&text) {
            if meta.host == default_device_id() {
                if let Some(alive) = is_local_process_alive(meta.pid) {
                    return !alive;
                }
            }
            return now.saturating_sub(meta.created_at) >= STALE_LOCK_SECS;
        }
    }
    fs::metadata(lock)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|modified| SystemTime::now().duration_since(modified).ok())
        .is_some_and(|age| age.as_secs() >= STALE_LOCK_SECS)
}

pub(super) struct DirLock(PathBuf);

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

    pub(super) fn acquire(root: &Path) -> Result<Self, String> {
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

#[cfg(test)]
mod tests {
    use super::*;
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
}
