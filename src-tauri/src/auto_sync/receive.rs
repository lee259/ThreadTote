mod conflicts;
use super::paths::{
    decode_session_bytes, encode_session_bytes, local_destination_path, remap_session_jsonl,
};
use super::receipts::Receipt;
use super::state::{
    lock_state, read_state, save_state, state_path, LocalSyncState, PendingReceive,
};
use super::transport::open_sync_transport;
use super::workspaces;
use super::{
    config_path, default_backup_root, logical_key, mirror_file, safe_relative_path,
    sanitize_device_id, sha256_hex, unix_now, AutoSyncConfig, AutoSyncReport, ConflictResolution,
    ConflictResolveResult, DeviceIndex, SyncConflict, SyncFileEntry, SyncPullIssue,
};
use crate::agents::{Agent, Roots};
pub use conflicts::ConflictPreview;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

pub(super) fn pull_from_devices(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
    devices_dir: &Path,
    (state_file, state): (&Path, &mut LocalSyncState),
    cancel: &AtomicBool,
    report: &mut AutoSyncReport,
) -> Result<(), String> {
    let backup_dir = default_backup_root(home).join(format!(
        "auto-sync-{}-{}",
        report.timestamp,
        uuid::Uuid::new_v4()
    ));
    let transport_hash =
        sha256_hex(&serde_json::to_vec(&config.transport).map_err(|error| error.to_string())?);
    let unseen = state.pending_receives.keys().cloned().collect();
    let mut receiver = Receiver {
        locals: None,
        roots,
        config,
        cancel,
        state,
        state_file,
        transport_hash,
        unseen,
        report,
        backup_dir,
    };
    for entry in fs::read_dir(devices_dir)
        .map_err(|error| format!("Could not read devices directory: {error}"))?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let device = entry.file_name().to_string_lossy().into_owned();
        if device != receiver.report.device_id {
            receiver.pull_device(home, &entry.path(), &device)?;
        }
    }
    for key in receiver.unseen {
        let pending = &receiver.state.pending_receives[&key];
        if config.agents.contains(&pending.agent) {
            receiver.report.pull_issues.push(SyncPullIssue {
                device_id: pending.device.clone(),
                relative_path: Some(pending.relative_path.clone()),
                reason: "The source for an interrupted receive is unavailable. Try syncing again."
                    .into(),
            });
        }
    }
    Ok(())
}

struct Receiver<'a> {
    locals: Option<Vec<workspaces::Project>>,
    roots: &'a Roots,
    config: &'a AutoSyncConfig,
    cancel: &'a AtomicBool,
    state: &'a mut LocalSyncState,
    state_file: &'a Path,
    transport_hash: String,
    unseen: BTreeSet<String>,
    report: &'a mut AutoSyncReport,
    backup_dir: PathBuf,
}

impl Receiver<'_> {
    fn pull_device(&mut self, home: &Path, directory: &Path, device: &str) -> Result<(), String> {
        let index = fs::read(directory.join("index.json"))
            .map_err(|error| format!("Could not read remote sync index: {error}"))
            .and_then(|bytes| {
                serde_json::from_slice::<DeviceIndex>(&bytes)
                    .map_err(|error| format!("Could not read remote sync index: {error}"))
            });
        let index = match index {
            Ok(index) => index,
            Err(reason) => {
                self.report.pull_issues.push(SyncPullIssue {
                    device_id: device.to_owned(),
                    relative_path: None,
                    reason,
                });
                return Ok(());
            }
        };
        let bindings = match workspaces::mappings(
            home,
            self.roots,
            device,
            &index,
            self.config,
            self.state,
            &mut self.locals,
        ) {
            Ok(mapping) => mapping,
            Err(reason) => {
                self.report.pull_issues.push(SyncPullIssue {
                    device_id: device.into(),
                    relative_path: None,
                    reason,
                });
                return Ok(());
            }
        };

        for (key, file) in index.files {
            if self.cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            if !self.config.agents.contains(&file.agent) {
                continue;
            }
            let target = bindings.targets.get(&key);
            let state_key = format!("{device}:{key}");
            let rebind =
                target.is_some() && self.state.applied_workspaces.get(&state_key) != target;
            let before = (self.report.conflicts.len(), self.report.pulled_skipped);
            if let Err(reason) = self.pull_file(directory, device, &key, &file, &bindings, rebind) {
                if self.cancel.load(Ordering::Relaxed) {
                    return Err(reason);
                }
                self.report.pull_issues.push(SyncPullIssue {
                    device_id: device.to_owned(),
                    relative_path: Some(file.relative_path),
                    reason,
                });
            } else if let Some(target) = target {
                if self.report.conflicts.len() == before.0
                    && (self.config.auto_merge || self.report.pulled_skipped == before.1)
                    && self.state.applied.get(&state_key) == Some(&file.source_sha256)
                {
                    self.state
                        .applied_workspaces
                        .insert(state_key, target.clone());
                }
            }
        }
        Ok(())
    }

    fn pull_file(
        &mut self,
        directory: &Path,
        device: &str,
        key: &str,
        file: &SyncFileEntry,
        bindings: &workspaces::Bindings,
        rebind: bool,
    ) -> Result<(), String> {
        let mappings = &bindings.paths;
        let state_key = format!("{device}:{key}");
        let destination = local_destination_path(
            self.roots,
            file.agent,
            &file.category,
            &file.relative_path,
            mappings,
        )?;
        let destination = super::paths::receive_path(destination, file);
        let exists = destination.try_exists().map_err(|error| {
            format!(
                "Could not inspect local file {}: {error}",
                destination.display()
            )
        })?;

        self.unseen.remove(&state_key);
        if let Some(pending) = self.state.pending_receives.get(&state_key).cloned() {
            if pending.transport_hash != self.transport_hash {
                return Err("The sync destination for an interrupted receive changed. Restore the original sync destination and try again.".into());
            }
            if pending.destination != destination {
                return Err("The destination of an interrupted receive changed. Restore the original path mapping and try again.".into());
            }
            let current_hash = destination_hash(&destination)?;
            if current_hash.as_deref() == Some(&pending.intended_hash) {
                self.state.pending_receives.remove(&state_key);
                // Rebuild from the recovered source on the next pass.
                self.state.receipts.remove(&state_key);
                self.state
                    .applied
                    .insert(state_key.clone(), pending.source_hash.clone());
                self.state
                    .applied_local_hashes
                    .insert(state_key.clone(), pending.intended_hash);
                self.state.kept_local_deletions.remove(&state_key);
                if pending.backup_directory.is_some() {
                    self.report.backup_directory = pending.backup_directory;
                }
                self.report.pulled_recovered += 1;
                if pending.source_hash == file.source_sha256 {
                    return Ok(());
                }
            } else if current_hash != pending.expected_hash
                || pending.source_hash != file.source_sha256
            {
                self.report_conflict_with_reason(
                    device,
                    file,
                    &destination,
                    current_hash.as_deref(),
                    "A local or remote copy changed during an interrupted receive. Review the conflict before retrying.",
                );
                return Ok(());
            }
        }

        if self
            .state
            .pending_receives
            .iter()
            .any(|(key, pending)| key != &state_key && pending.destination == destination)
        {
            return Err("An interrupted receive for this destination is still pending.".into());
        }

        // Claude encodes the project in its directory name. A newly linked project
        // gets a separate copy, while the old profile and explicit deletions survive.
        let relocating = rebind
            && file.agent == Agent::ClaudeCode
            && !self.state.kept_local_deletions.contains_key(&state_key);
        if !exists
            && !rebind
            && self.state.applied.get(&state_key) == Some(&file.source_sha256)
            && super::has_compressed_session(file, &destination)
        {
            self.report.pulled_skipped += 1;
            return Ok(());
        }
        if !exists && !relocating && self.state.applied.contains_key(&state_key) {
            if self.state.kept_local_deletions.get(&state_key) == Some(&file.source_sha256) {
                self.report.pulled_skipped += 1;
            } else {
                self.report_conflict(device, file, &destination, None);
            }
            return Ok(());
        }
        self.state.kept_local_deletions.remove(&state_key);
        if !rebind && self.state.applied.get(&state_key) == Some(&file.source_sha256) {
            self.report.pulled_skipped += 1;
            return Ok(());
        }

        let bytes = mirror_file::read(directory, file, self.config, self.cancel)?
            .ok_or("The remote copy has not arrived. Try syncing again.")?;
        // A recorded local hash may refer to a longer session that was kept
        // during an earlier pull. Only rebase an unchanged peer transcript.
        let previous_session = if rebind
            && exists
            && file.category == "sessions"
            && self.state.applied.get(&state_key) == Some(&file.source_sha256)
        {
            decode_session_bytes(&file.relative_path, &bytes)
                .map(|raw| remap_session_jsonl(&raw, &bindings.previous_paths).0)
        } else {
            None
        };
        let incoming =
            ReceivedContents::prepare(bytes, &file.category, &file.relative_path, mappings)?
                .for_destination(file, &destination)?;

        if let Some(pending) = self.state.pending_receives.get(&state_key).cloned() {
            if sha256_hex(&incoming.local_bytes) != pending.intended_hash {
                self.report_conflict_with_reason(
                    device,
                    file,
                    &destination,
                    pending.expected_hash.as_deref(),
                    "A local or remote copy changed during an interrupted receive. Review the conflict before retrying.",
                );
                return Ok(());
            }
            if !self.config.auto_merge {
                return Err(
                    "Automatic merging is disabled. Enable it to retry the interrupted receive."
                        .into(),
                );
            }
            return self.write_received(
                device,
                key,
                file,
                destination,
                pending.expected_hash.clone(),
                &incoming,
            );
        }

        if !exists {
            if self.config.auto_merge {
                self.write_received(device, key, file, destination, None, &incoming)?;
            } else {
                self.report.pulled_skipped += 1;
            }
            return Ok(());
        }

        let local = fs::read(&destination).map_err(|error| {
            format!(
                "Could not read local file {}: {error}",
                destination.display()
            )
        })?;
        let local_hash = sha256_hex(&local);
        if local == incoming.local_bytes {
            self.state.receipts.insert(
                state_key.clone(),
                Some(Receipt::new(
                    &destination,
                    &self.transport_hash,
                    &local_hash,
                    incoming.session.as_deref(),
                )),
            );
            self.record_applied(state_key, file, local_hash);
            self.report.pulled_skipped += 1;
            return Ok(());
        }

        if rebind
            && self.state.applied.get(&state_key) == Some(&file.source_sha256)
            && self.state.applied_local_hashes.get(&state_key) != Some(&local_hash)
        {
            self.report_conflict(device, file, &destination, Some(&local_hash));
            return Ok(());
        }
        let local_session = incoming
            .session
            .as_ref()
            .and_then(|_| decode_session_bytes(&destination.to_string_lossy(), &local));
        let sessions = local_session.as_deref().zip(incoming.session.as_deref());
        // Retain the local session if it already contains all the remote turns.
        if sessions.is_some_and(|(local, remote)| local.starts_with(remote)) {
            let receipt = sessions
                .filter(|(local, remote)| local == remote)
                .map(|(data, _)| {
                    Receipt::new(&destination, &self.transport_hash, &local_hash, Some(data))
                });
            self.state.receipts.insert(state_key.clone(), receipt);
            self.record_applied(state_key, file, local_hash);
            self.report.pulled_skipped += 1;
            return Ok(());
        }

        if previous_session
            .as_ref()
            .is_some_and(|old| Some(old) != local_session.as_ref())
        {
            self.report_conflict(device, file, &destination, Some(&local_hash));
            return Ok(());
        }
        let fast_forward = sessions.is_some_and(|(local, remote)| remote.starts_with(local));
        let clean_base = self.state.applied.get(&state_key) == Some(&local_hash)
            || self.state.applied_local_hashes.get(&state_key) == Some(&local_hash);
        if (fast_forward || clean_base) && self.config.auto_merge {
            self.write_received(device, key, file, destination, Some(local_hash), &incoming)?;
        } else {
            self.report_conflict(device, file, &destination, Some(&local_hash));
        }
        Ok(())
    }

    fn write_received(
        &mut self,
        device: &str,
        key: &str,
        file: &SyncFileEntry,
        destination: PathBuf,
        expected_hash: Option<String>,
        incoming: &ReceivedContents,
    ) -> Result<(), String> {
        let bytes = &incoming.local_bytes;
        let state_key = format!("{device}:{key}");
        let intended_hash = sha256_hex(bytes);
        let backup_directory = expected_hash.as_ref().map(|_| self.backup_dir.clone());
        let pending = PendingReceive {
            device: device.to_owned(),
            agent: file.agent,
            relative_path: file.relative_path.clone(),
            destination: destination.clone(),
            transport_hash: self.transport_hash.clone(),
            expected_hash: expected_hash.clone(),
            source_hash: file.source_sha256.clone(),
            intended_hash: intended_hash.clone(),
            backup_directory: backup_directory.clone(),
        };
        let previous = self
            .state
            .pending_receives
            .insert(state_key.clone(), pending);
        if let Err(reason) = save_state(self.state_file, self.state) {
            if let Some(previous) = previous {
                self.state.pending_receives.insert(state_key, previous);
            } else {
                self.state.pending_receives.remove(&state_key);
            }
            return Err(reason);
        }
        if let Some(backup) = backup_directory {
            if destination_hash(&destination)? != expected_hash {
                return Err(DESTINATION_CHANGED.into());
            }
            let backup_file_path = backup_file(&backup.join(device), key, &destination)?;
            if destination_hash(&backup_file_path)? != expected_hash {
                return Err(DESTINATION_CHANGED.into());
            }
            self.report.backup_directory = Some(backup);
        }
        write_if_expected(&destination, expected_hash.as_deref(), bytes)?;
        self.state.pending_receives.remove(&state_key);
        self.state.receipts.insert(
            state_key.clone(),
            Some(Receipt::new(
                &destination,
                &self.transport_hash,
                &intended_hash,
                incoming.session.as_deref(),
            )),
        );
        self.record_applied(state_key, file, intended_hash);
        if expected_hash.is_some() {
            self.report.pulled_updated += 1;
        } else {
            self.report.pulled_new += 1;
        }
        Ok(())
    }

    fn record_applied(&mut self, key: String, file: &SyncFileEntry, local_hash: String) {
        self.state
            .applied_local_hashes
            .insert(key.clone(), local_hash);
        self.state.applied.insert(key, file.source_sha256.clone());
    }

    fn report_conflict(
        &mut self,
        device: &str,
        file: &SyncFileEntry,
        destination: &Path,
        local: Option<&str>,
    ) {
        let reason = if local.is_none() {
            "The local copy is missing. Choose whether to restore it from the remote copy."
        } else if file.category == "sessions" {
            "Session diverged on both devices; local copy was preserved."
        } else {
            "File changed on both devices; local copy was preserved."
        };
        self.report_conflict_with_reason(device, file, destination, local, reason);
    }

    fn report_conflict_with_reason(
        &mut self,
        device: &str,
        file: &SyncFileEntry,
        destination: &Path,
        local: Option<&str>,
        reason: &str,
    ) {
        self.report.conflicts.push(SyncConflict {
            device_id: device.to_owned(),
            agent: file.agent,
            category: file.category.clone(),
            relative_path: file.relative_path.clone(),
            reason: reason.into(),
            local_missing: local.is_none(),
            review_hash: Some(review_hash(&self.transport_hash, file, destination, local)),
        });
    }
}

pub(super) struct ReceivedContents {
    pub(super) local_bytes: Vec<u8>,
    pub(super) session: Option<Vec<u8>>,
}

impl ReceivedContents {
    fn for_destination(mut self, file: &SyncFileEntry, path: &Path) -> Result<Self, String> {
        let local = path.to_string_lossy();
        if file.category == "sessions"
            && file.relative_path.ends_with(".zst") != local.ends_with(".zst")
        {
            let text = self
                .session
                .as_deref()
                .ok_or("Could not decode the received session.")?;
            self.local_bytes = encode_session_bytes(&local, text)?;
        }
        Ok(self)
    }

    pub(super) fn prepare(
        bytes: Vec<u8>,
        category: &str,
        relative_path: &str,
        mappings: &[(String, String)],
    ) -> Result<Self, String> {
        if category == "sessions" {
            if let Some(decoded) = decode_session_bytes(relative_path, &bytes) {
                let (session, changed) = remap_session_jsonl(&decoded, mappings);
                let local_bytes = if changed {
                    encode_session_bytes(relative_path, &session)?
                } else {
                    bytes
                };
                return Ok(Self {
                    local_bytes,
                    session: Some(session),
                });
            }
        }
        Ok(Self {
            local_bytes: bytes,
            session: None,
        })
    }
}

const DESTINATION_CHANGED: &str =
    "The local file changed before it could be written. Review the next sync result.";

pub(super) fn destination_hash(path: &Path) -> Result<Option<String>, String> {
    let mut file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => {
            return Err(format!(
                "Could not read local file {}: {error}",
                path.display()
            ))
        }
    };
    let mut hash = Sha256::new();
    std::io::copy(&mut file, &mut hash)
        .map_err(|error| format!("Could not read local file {}: {error}", path.display()))?;
    Ok(Some(format!("{:x}", hash.finalize())))
}

fn write_if_expected(path: &Path, expected: Option<&str>, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or("The local sync file has no parent directory.")?;
    let write = || -> std::io::Result<()> {
        fs::create_dir_all(parent)?;
        let mut staged = tempfile::NamedTempFile::new_in(parent)?;
        staged.write_all(bytes)?;
        staged.as_file().sync_all()?;
        if let Some(expected) = expected {
            if destination_hash(path)
                .map_err(std::io::Error::other)?
                .as_deref()
                != Some(expected)
            {
                return Err(std::io::Error::other(DESTINATION_CHANGED));
            }
            staged.persist(path)?;
        } else {
            staged.persist_noclobber(path)?;
        }
        Ok(())
    };
    write().map_err(|error| format!("Could not write local file {}: {error}", path.display()))
}

fn backup_file(backup_dir: &Path, logical: &str, original: &Path) -> Result<PathBuf, String> {
    let target = backup_dir.join(safe_relative_path(logical)?);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)
            .map_err(|error| format!("Could not create backup directory: {error}"))?;
    }
    fs::copy(original, &target)
        .map_err(|error| format!("Could not back up {}: {error}", original.display()))?;
    Ok(target)
}

const STALE_CONFLICT: &str = "The conflict changed. Sync again before choosing a version.";

fn review_hash(transport: &str, entry: &SyncFileEntry, path: &Path, local: Option<&str>) -> String {
    sha256_hex(
        format!(
            "{transport}\0{}\0{}\0{}",
            entry.source_sha256,
            path.display(),
            local.unwrap_or("missing")
        )
        .as_bytes(),
    )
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
    let request = pending_conflict(home, remote_device_id, agent, category, relative_path)?;
    resolve_pending_conflicts(
        home,
        roots,
        config,
        &[request],
        resolution,
        &AtomicBool::new(false),
    )
}

pub fn pending_conflict(
    home: &Path,
    device: &str,
    agent: Agent,
    category: &str,
    path: &str,
) -> Result<SyncConflict, String> {
    let mut matches = super::pending_conflicts(home)?.into_iter().filter(|item| {
        item.device_id == device
            && item.agent == agent
            && item.category == category
            && item.relative_path == path
    });
    let item = matches.next().ok_or(STALE_CONFLICT)?;
    if matches.next().is_some() || item.review_hash.is_none() {
        return Err(STALE_CONFLICT.into());
    }
    Ok(item)
}

pub fn resolve_pending_conflicts(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    selected: &[SyncConflict],
    resolution: ConflictResolution,
    cancel: &AtomicBool,
) -> Result<ConflictResolveResult, String> {
    resolve_selection(home, roots, config, selected, Some(resolution), cancel)?.resolved()
}

pub fn preview_conflict(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    item: &SyncConflict,
    cancel: &AtomicBool,
) -> Result<ConflictPreview, String> {
    match resolve_selection(
        home,
        roots,
        config,
        std::slice::from_ref(item),
        None,
        cancel,
    )? {
        Outcome::Preview(p) => Ok(p),
        _ => Err(STALE_CONFLICT.into()),
    }
}

enum Outcome {
    Preview(ConflictPreview),
    Resolved(ConflictResolveResult),
}
impl Outcome {
    fn resolved(self) -> Result<ConflictResolveResult, String> {
        match self {
            Self::Resolved(r) => Ok(r),
            _ => Err(STALE_CONFLICT.into()),
        }
    }
}

// Preview and apply share transport, path mapping and stale-version checks.
fn resolve_selection(
    home: &Path,
    roots: Roots,
    config: &AutoSyncConfig,
    selected: &[SyncConflict],
    choice: Option<ConflictResolution>,
    cancel: &AtomicBool,
) -> Result<Outcome, String> {
    if selected.is_empty() || (choice.is_none() && selected.len() != 1) {
        return Err(STALE_CONFLICT.into());
    }
    let resolution = choice.unwrap_or(ConflictResolution::UseRemote);
    if selected.len() > 1
        && resolution == ConflictResolution::KeepLocal
        && selected.iter().any(|item| item.local_missing)
    {
        return Err("Only existing local copies can be kept in bulk.".into());
    }
    let mut writes = Vec::new();
    let mut destinations = BTreeSet::new();
    let backup_dir = default_backup_root(home).join(format!(
        "conflict-resolve-{}-{}",
        unix_now(),
        uuid::Uuid::new_v4()
    ));
    let state_file = state_path(&config_path(home));
    let _state_lock = lock_state(&state_file)?;
    let mut state = read_state(&state_file)?;
    let pending: std::collections::BTreeMap<_, _> = state
        .pending_conflicts
        .iter()
        .map(|item| {
            (
                (
                    item.device_id.as_str(),
                    logical_key(item.agent, &item.category, &item.relative_path),
                ),
                item,
            )
        })
        .collect();
    let mut groups = std::collections::BTreeMap::new();
    let mut keys = BTreeSet::new();
    for item in selected {
        let key = logical_key(item.agent, &item.category, &item.relative_path);
        let id = (item.device_id.as_str(), key);
        if pending.get(&id).copied() != Some(item)
            || !config.agents.contains(&item.agent)
            || item.review_hash.is_none()
            || !keys.insert(id)
        {
            return Err(STALE_CONFLICT.into());
        }
        groups
            .entry(&item.device_id)
            .or_insert_with(Vec::new)
            .push(item);
    }
    let (sync_root, _lock) = open_sync_transport(home, &config.transport, cancel)?;
    let transport = sha256_hex(&serde_json::to_vec(&config.transport).map_err(|e| e.to_string())?);
    let mut locals = None;
    let mut last = None;
    for (device, items) in groups {
        let remote_device_dir = sync_root.join("devices").join(sanitize_device_id(device));
        let raw_index = fs::read(remote_device_dir.join("index.json"))
            .map_err(|error| format!("Could not read remote device index: {error}"))?;
        let index: DeviceIndex = serde_json::from_slice(&raw_index)
            .map_err(|error| format!("Invalid remote device index: {error}"))?;
        let bindings =
            workspaces::mappings(home, &roots, device, &index, config, &state, &mut locals)?;
        for item in items {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            let key = logical_key(item.agent, &item.category, &item.relative_path);
            let entry = index.files.get(&key).ok_or(STALE_CONFLICT)?;
            if entry.agent != item.agent
                || entry.category != item.category
                || entry.relative_path != item.relative_path
            {
                return Err(STALE_CONFLICT.into());
            }
            let mappings = &bindings.paths;
            let dest_path = local_destination_path(
                &roots,
                item.agent,
                &item.category,
                &item.relative_path,
                mappings,
            )?;
            let dest_path = super::paths::receive_path(dest_path, entry);
            let expected = destination_hash(&dest_path)?;
            if expected.is_none() != item.local_missing
                || item.review_hash.as_deref()
                    != Some(
                        review_hash(&transport, entry, &dest_path, expected.as_deref()).as_str(),
                    )
            {
                return Err(STALE_CONFLICT.into());
            }
            let state_key = format!("{device}:{key}");
            let category = &item.category;
            let relative_path = &item.relative_path;
            let mut backup_path = None;
            if resolution == ConflictResolution::UseRemote {
                let plain_bytes = mirror_file::read(&remote_device_dir, entry, config, cancel)?
                    .ok_or_else(|| {
                        format!("Could not read remote file {}.", entry.relative_path)
                    })?;
                let incoming =
                    ReceivedContents::prepare(plain_bytes, category, relative_path, mappings)?
                        .for_destination(entry, &dest_path)?;
                if choice.is_none() {
                    return conflicts::compare(&dest_path, expected.as_deref(), &incoming)
                        .map(Outcome::Preview);
                }
                if !destinations.insert(dest_path.to_string_lossy().to_lowercase()) {
                    return Err("Multiple devices target the same local file. Choose one version individually.".into());
                }
                let bytes_to_write = incoming.local_bytes;
                if expected.is_some() {
                    backup_path = Some(backup_dir.join(safe_relative_path(&key)?));
                }
                let hash = sha256_hex(&bytes_to_write);
                let mut staged = tempfile::NamedTempFile::new().map_err(|e| e.to_string())?;
                staged
                    .write_all(&bytes_to_write)
                    .map_err(|e| e.to_string())?;
                writes.push(conflicts::Replacement {
                    path: dest_path.clone(),
                    expected,
                    backup: backup_path.clone(),
                    hash: hash.clone(),
                    staged: staged.into_temp_path(),
                });

                state.receipts.insert(
                    state_key.clone(),
                    Some(Receipt::new(
                        &dest_path,
                        &transport,
                        &hash,
                        incoming.session.as_deref(),
                    )),
                );

                state.applied_local_hashes.insert(state_key.clone(), hash);
                state.kept_local_deletions.remove(&state_key);
            } else {
                state.receipts.insert(state_key.clone(), None);
                if let Some(local_hash) = expected {
                    state.kept_local_deletions.remove(&state_key);
                    state
                        .applied_local_hashes
                        .insert(state_key.clone(), local_hash);
                } else {
                    state.applied_local_hashes.remove(&state_key);
                    state
                        .kept_local_deletions
                        .insert(state_key.clone(), entry.source_sha256.clone());
                }
            }
            if let Some(target) = bindings.targets.get(&key) {
                state
                    .applied_workspaces
                    .insert(state_key.clone(), target.clone());
            }
            state.pending_receives.remove(&state_key);
            state.applied.insert(state_key, entry.source_sha256.clone());

            last = Some((dest_path, backup_path));
        }
    }
    state.pending_conflicts.retain(|item| {
        !keys.contains(&(
            item.device_id.as_str(),
            logical_key(item.agent, &item.category, &item.relative_path),
        ))
    });
    let (local_path, mut backup_path) = last.ok_or(STALE_CONFLICT)?;
    for write in &writes {
        if let Some(saved) = &write.backup {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            let key = saved
                .strip_prefix(&backup_dir)
                .ok()
                .and_then(Path::to_str)
                .ok_or(STALE_CONFLICT)?;
            if saved.exists() {
                return Err(STALE_CONFLICT.into());
            }
            backup_file(&backup_dir, key, &write.path)?;
            if destination_hash(saved)? != write.expected {
                return Err(DESTINATION_CHANGED.into());
            }
        }
    }
    conflicts::commit(&writes, cancel, || save_state(&state_file, &state))?;
    if writes.len() > 1 && writes.iter().any(|w| w.backup.is_some()) {
        backup_path = Some(backup_dir);
    }
    Ok(Outcome::Resolved(ConflictResolveResult {
        resolved: true,
        resolution,
        local_path,
        backup_path,
        remaining_conflicts: state.pending_conflicts,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auto_sync::{run_auto_sync, SyncDirection, SyncTransport};

    #[test]
    fn retries_a_pending_write_after_its_remote_copy_arrives() {
        let temp = tempfile::tempdir().unwrap();
        let sender = temp.path().join("sender");
        let receiver = temp.path().join("receiver");
        let shared = temp.path().join("shared");
        let source = sender.join(".codex/AGENTS.md");
        let destination = receiver.join(".codex/AGENTS.md");
        let payload = b"synthetic guidance";
        fs::create_dir_all(source.parent().unwrap()).unwrap();
        fs::write(&source, payload).unwrap();
        let config = AutoSyncConfig {
            transport: SyncTransport::Folder {
                path: shared.clone(),
            },
            device_id: "sender".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(&sender)
        };
        run_auto_sync(&sender, Roots::new(&sender), &config, SyncDirection::Push).unwrap();

        let state_file = state_path(&config_path(&receiver));
        let intended_hash = sha256_hex(payload);
        let mut state = LocalSyncState::default();
        state.pending_receives.insert(
            "sender:codex/guidance/AGENTS.md".into(),
            PendingReceive {
                device: "sender".into(),
                agent: Agent::Codex,
                relative_path: "AGENTS.md".into(),
                destination: destination.clone(),
                transport_hash: sha256_hex(&serde_json::to_vec(&config.transport).unwrap()),
                expected_hash: None,
                source_hash: intended_hash.clone(),
                intended_hash,
                backup_directory: None,
            },
        );
        save_state(&state_file, &state).unwrap();

        let copy = shared.join("devices/sender/codex/guidance/AGENTS.md");
        fs::remove_file(&copy).unwrap();
        let config = AutoSyncConfig {
            device_id: "receiver".into(),
            ..config
        };
        let pull = || {
            run_auto_sync(
                &receiver,
                Roots::new(&receiver),
                &config,
                SyncDirection::Pull,
            )
            .unwrap()
        };
        let delayed = pull();
        assert_eq!(delayed.pulled_new, 0);
        assert_eq!(delayed.pull_issues.len(), 1);
        assert!(!destination.exists());

        fs::write(copy, payload).unwrap();
        let completed = pull();
        assert_eq!(completed.pulled_new, 1);
        assert_eq!(completed.pulled_recovered, 0);
        assert!(completed.pull_issues.is_empty());
        assert_eq!(fs::read(&destination).unwrap(), payload);
        assert_eq!(pull().pulled_skipped, 1);
    }
}
