//! Shared publication after the caller has selected files and approved removals.
use super::{
    atomic_write, confirmed_plain_session, logical_key, mirror_file, safe_relative_path,
    source_is_missing, transport::commit_and_push_with_progress, Agent, AutoSyncConfig,
    AutoSyncProgress, AutoSyncReport, DeviceIndex, LocalSyncFile, ProgressCount, Roots,
    SourceCache, SyncFileEntry, SyncTransport, STALE_SYNC_PREVIEW,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

const GIT_PUSH_BATCH_FILES: usize = 150;
const GIT_PUSH_BATCH_BYTES: u64 = 10 * 1024 * 1024;

fn agent_id_str(agent: Agent) -> &'static str {
    match agent {
        Agent::Codex => "codex",
        Agent::ClaudeCode => "claude-code",
    }
}

fn remove_superseded_storage(
    root: &Path,
    previous: &DeviceIndex,
    current: &DeviceIndex,
) -> Result<(), String> {
    for (key, old) in &previous.files {
        if old.cas.is_some() {
            continue;
        }
        let replacement = current.files.get(key);
        if replacement.is_some_and(|entry| entry.stored_path == old.stored_path) {
            continue;
        }
        if mirror_file::is_chunked(&old.stored_path) {
            mirror_file::remove_parts(root, &old.stored_path, old.bytes)?;
        } else if replacement
            .is_some_and(|entry| entry.cas.is_some() || mirror_file::is_chunked(&entry.stored_path))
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

pub(super) enum Scope<'a> {
    Selection,
    Device {
        receipts: super::receipts::Receipts,
        roots: &'a Roots,
        removals: BTreeSet<String>,
        approved_hashes: Option<BTreeMap<String, String>>,
    },
}

pub(super) struct Publication<'a> {
    pub home: &'a Path,
    pub config: &'a AutoSyncConfig,
    pub sync_root: &'a Path,
    pub cancel: &'a AtomicBool,
    pub scope: Scope<'a>,
}

pub(super) fn save_index(path: &Path, index: &DeviceIndex) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(index)
        .map_err(|error| format!("Could not serialize device index: {error}"))?;
    atomic_write(path, &bytes)
}

#[derive(Default)]
struct Batch {
    keys: Vec<String>,
    bytes: u64,
    uploaded: usize,
    number: usize,
}

impl Batch {
    fn full(&self) -> bool {
        self.keys.len() >= GIT_PUSH_BATCH_FILES || self.bytes >= GIT_PUSH_BATCH_BYTES
    }

    fn confirm(&mut self) -> Vec<String> {
        self.bytes = 0;
        self.uploaded += self.keys.len();
        std::mem::take(&mut self.keys)
    }
}

impl Publication<'_> {
    pub(super) fn publish(
        self,
        local_files: Vec<LocalSyncFile>,
        previous_index: DeviceIndex,
        source_cache: &mut SourceCache,
        report: &mut AutoSyncReport,
        on_progress: &mut dyn FnMut(AutoSyncProgress),
    ) -> Result<BTreeSet<PathBuf>, String> {
        // Do not block the first upload on workspace discovery. Only the final
        // catalog needs these results. Scope the worker to this transfer.
        std::thread::scope(|scope| {
            let cancel = self.cancel;
            let discovery = self
                .config
                .shares_workspaces()
                .then(|| scope.spawn(|| super::workspaces::discover(&local_files, cancel)));
            self.publish_files(
                &local_files,
                previous_index,
                source_cache,
                report,
                on_progress,
                || match discovery {
                    Some(worker) => worker.join().map_err(|_| "Workspace discovery failed.")?,
                    None => Ok(Vec::new()),
                },
            )
        })
    }

    fn publish_files(
        self,
        local_files: &[LocalSyncFile],
        previous_index: DeviceIndex,
        source_cache: &mut SourceCache,
        report: &mut AutoSyncReport,
        on_progress: &mut dyn FnMut(AutoSyncProgress),
        finish_discovery: impl FnOnce() -> Result<Vec<super::workspaces::Project>, String>,
    ) -> Result<BTreeSet<PathBuf>, String> {
        let mut published = BTreeSet::new();
        let Self {
            home,
            config,
            sync_root,
            cancel,
            scope,
        } = self;
        let device_id = &report.device_id;
        let self_dir = sync_root.join("devices").join(device_id);
        let index_path = self_dir.join("index.json");
        let approved_hashes = match &scope {
            Scope::Selection => None,
            Scope::Device {
                approved_hashes, ..
            } => approved_hashes.as_ref(),
        };
        let selected = matches!(scope, Scope::Selection);
        let total_local = local_files.len();
        let mut agent_progress: BTreeMap<String, ProgressCount> = BTreeMap::new();
        let mut category_progress: BTreeMap<String, ProgressCount> = BTreeMap::new();
        for (agent, category, _, _) in local_files {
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

        let mut batch = Batch::default();
        let is_git_transport = matches!(config.transport, SyncTransport::Git { .. });
        let mut store = if is_git_transport {
            super::cas::Store::open(sync_root, device_id)?
        } else {
            None
        };
        // Checkpoints overlay the previous index. Only the final index may remove files.
        let mut next = DeviceIndex {
            format_version: if store.is_some() { 2 } else { 1 },
            device_id: device_id.clone(),
            home_dir: Some(home.to_string_lossy().into_owned()),
            updated_at: report.timestamp,
            files: previous_index.files.clone(),
            deduplicated: previous_index.deduplicated.clone(),
            workspaces: previous_index.workspaces.clone(),
            changes: previous_index.changes.clone(),
        };
        for (index, (agent, category, relative_path, disk_path)) in
            local_files.iter().cloned().enumerate()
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
            let unchanged_compressed_copy = !selected
                && !previous_index.files.contains_key(&key)
                && confirmed_plain_session(&previous_index, &key, encrypted).is_some_and(|entry| {
                    mirror_file::exists(&self_dir, entry)
                        && source_cache.matches_compressed_session(
                            &disk_path,
                            entry.bytes,
                            &entry.source_sha256,
                        )
                });
            let received = matches!(&scope, Scope::Device { receipts, .. } if receipts.matches(&disk_path, source_cache, approved_hashes.and_then(|h| h.get(&key))));
            if unchanged_compressed_copy || received {
                if let Some(approved) = approved_hashes {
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
                // Preserve the existing index without publishing a second copy.
                report.pushed_unchanged += 1;
            } else {
                let existing = previous_index.files.get(&key).filter(|prev| {
                    prev.encrypted == encrypted
                        && super::cas::compatible(prev, &key, encrypt_recipient)
                });
                let stored_exists =
                    existing.is_some_and(|entry| mirror_file::exists(&self_dir, entry));
                let confirmed_hash = existing
                    .filter(|_| stored_exists && approved_hashes.is_none())
                    .map(|entry| entry.source_sha256.as_str());

                let source = match source_cache.read(&disk_path, confirmed_hash) {
                    Ok(source) => source,
                    Err(_) if selected => continue,
                    Err(error) => {
                        return Err(format!(
                            "Could not read sync source {}: {error}",
                            disk_path.display()
                        ))
                    }
                };
                let hash = source.hash;
                let plain_len = source.len;
                if let Some(approved) = approved_hashes {
                    if approved.get(&key) != Some(&hash) {
                        return Err(STALE_SYNC_PREVIEW.into());
                    }
                }

                let matches_index = existing.is_some_and(|entry| entry.source_sha256 == hash);
                let unchanged = stored_exists
                    && (matches_index
                        || existing.is_some_and(|entry| {
                            super::cas::recompressed(entry, &disk_path, source_cache)
                        }));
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
                    let mut entry = SyncFileEntry {
                        agent,
                        category: category.clone(),
                        relative_path,
                        stored_path: mirror_file::stored_path(
                            &key,
                            &hash,
                            plain_len,
                            encrypt_recipient,
                        ),
                        cas: None,
                        source_sha256: hash,
                        bytes: plain_len,
                        encrypted,
                    };
                    let written = if let Some(store) = store.as_mut() {
                        store.put(
                            sync_root,
                            &mut entry,
                            plain,
                            next.home_dir.as_deref(),
                            encrypt_recipient,
                            cancel,
                        )?
                    } else {
                        mirror_file::write(
                            &self_dir,
                            &entry.stored_path,
                            &plain,
                            encrypt_recipient,
                            cancel,
                        )?
                    };
                    next.files.insert(key.clone(), entry);
                    if previous_index.files.contains_key(&key) {
                        report.pushed_updated += 1;
                    } else {
                        report.pushed_added += 1;
                    }

                    batch.bytes = batch.bytes.saturating_add(written);
                    published.insert(disk_path);
                    batch.keys.push(key.clone());
                }

                next.deduplicated.remove(&key);
                if let Some(plain) = key.strip_suffix(".jsonl.zst") {
                    next.deduplicated.remove(&format!("{plain}.jsonl"));
                }
            }

            let event = |stage: &str, batch: &Batch, synced_keys| AutoSyncProgress {
                stage: stage.into(),
                completed: Some(index + 1),
                total: Some(total_local),
                current_agent: Some(agent),
                current_category: Some(category.clone()),
                current_file: Some(current_rel.clone()),
                uploaded_files: Some(batch.uploaded),
                batch_index: (batch.number > 0).then_some(batch.number),
                agent_progress: Some(agent_progress.clone()),
                category_progress: Some(category_progress.clone()),
                synced_keys,
                ..Default::default()
            };
            if index % 10 == 0 || index + 1 == total_local {
                let keys = (!is_git_transport && !batch.keys.is_empty()).then(|| batch.confirm());
                on_progress(event("pushing", &batch, keys));
            }

            if let SyncTransport::Git { branch, .. } = &config.transport {
                if batch.full() && index + 1 < total_local {
                    save_index(&index_path, &next)?;
                    batch.number += 1;
                    on_progress(event("uploading", &batch, None));
                    let message = format!("sync({device_id}): batch {}/{}", index + 1, total_local);
                    remove_superseded_storage(&self_dir, &previous_index, &next)?;
                    if let Some(store) = store.as_mut() {
                        store.checkpoint(sync_root, &previous_index, &next, cancel)?;
                    }
                    commit_and_push_with_progress(
                        sync_root,
                        device_id,
                        branch,
                        &message,
                        cancel,
                        &mut |mut p| {
                            p.uploaded_files = Some(batch.uploaded);
                            p.batch_index = Some(batch.number);
                            on_progress(p);
                        },
                    )?;
                    source_cache.save();
                    let committed = batch.confirm();
                    on_progress(event("pushing", &batch, Some(committed)));
                }
            }
        }
        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        if let Scope::Device {
            roots, removals, ..
        } = scope
        {
            report.pushed_removed = apply_removals(roots, removals, &self_dir, &mut next, cancel)?;
        }
        if config.shares_workspaces() {
            super::workspaces::update_catalog(&mut next, finish_discovery()?, config, selected)?;
        } else {
            next.workspaces = None;
            next.changes.clear();
        }
        let changed = next.changes.len() != previous_index.changes.len()
            || next.workspaces != previous_index.workspaces
            || report.pushed_added + report.pushed_updated + report.pushed_removed > 0;
        // Receiving alone must not create an empty device commit.
        if !selected && !changed && !index_path.exists() && next.files.is_empty() {
            return Ok(published);
        }
        if changed || !index_path.exists() || previous_index.home_dir != next.home_dir {
            save_index(&index_path, &next)?;
            remove_superseded_storage(&self_dir, &previous_index, &next)?;
            if let SyncTransport::Git { branch, .. } = &config.transport {
                batch.number += 1;
                on_progress(AutoSyncProgress {
                    stage: "uploading".into(),
                    completed: Some(total_local),
                    total: Some(total_local),
                    uploaded_files: Some(batch.uploaded),
                    batch_index: Some(batch.number),
                    agent_progress: Some(agent_progress),
                    category_progress: Some(category_progress),
                    ..Default::default()
                });
                let suffix = if selected {
                    "(selected)".to_owned()
                } else {
                    format!("-{}", report.pushed_removed)
                };
                if let Some(store) = store.as_mut() {
                    store.checkpoint(sync_root, &previous_index, &next, cancel)?;
                }
                let message = format!(
                    "sync({device_id}): +{} ~{} {suffix}",
                    report.pushed_added, report.pushed_updated
                );
                commit_and_push_with_progress(
                    sync_root,
                    device_id,
                    branch,
                    &message,
                    cancel,
                    &mut |mut p| {
                        p.uploaded_files = Some(batch.uploaded);
                        p.batch_index = Some(batch.number);
                        on_progress(p);
                    },
                )?;
                let keys = batch.confirm();
                on_progress(AutoSyncProgress {
                    stage: "pushed".into(),
                    uploaded_files: Some(batch.uploaded),
                    synced_keys: Some(keys),
                    ..Default::default()
                });
            }
        }
        Ok(published)
    }
}

fn apply_removals(
    roots: &Roots,
    removals: BTreeSet<String>,
    self_dir: &Path,
    next: &mut DeviceIndex,
    cancel: &AtomicBool,
) -> Result<usize, String> {
    let mut removed = 0;
    for key in removals {
        let Some(entry) = next.files.get(&key) else {
            continue;
        };
        if source_is_missing(roots, entry)? {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            if entry.cas.is_none() && !mirror_file::is_chunked(&entry.stored_path) {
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
            removed += 1;

            next.files.remove(&key);
        }
    }

    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auto_sync::{
        push_selection_with_controls, run_auto_sync_with_controls, SyncDirection,
    };
    use crate::migration::Selection;

    #[test]
    fn selected_push_confirms_only_committed_batches_and_daily_sync_finishes_the_rest() {
        let temp = tempfile::tempdir().unwrap();
        let home = temp.path();
        let remote = home.join("remote.git");
        assert!(std::process::Command::new("git")
            .args(["init", "--bare", "-q"])
            .arg(&remote)
            .status()
            .unwrap()
            .success());
        let skill = home.join(".agents/skills/example");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "example").unwrap();
        for i in 0..GIT_PUSH_BATCH_FILES {
            fs::write(skill.join(format!("file-{i}.md")), "fixture").unwrap();
        }
        let roots = Roots::new(home).with_overrides(Some(home.join(".codex")), None);
        let config = AutoSyncConfig {
            transport: SyncTransport::Git {
                repo_url: remote.to_string_lossy().into_owned(),
                branch: "main".into(),
                local_clone: home.join("mirror"),
            },
            device_id: "sender".into(),
            agents: vec![Agent::Codex],
            ..AutoSyncConfig::default_for_home(home)
        };
        let cancel = AtomicBool::new(false);
        let mut confirmed = BTreeSet::new();
        let error = push_selection_with_controls(
            home,
            roots.clone(),
            &config,
            &[Selection {
                skills: vec!["example".into()],
                ..Default::default()
            }],
            &cancel,
            &mut |event| {
                if event.stage == "uploading" {
                    assert!(event.synced_keys.is_none());
                    if event.batch_index == Some(2) {
                        cancel.store(true, Ordering::Relaxed);
                    }
                }
                confirmed.extend(event.synced_keys.unwrap_or_default());
            },
        )
        .unwrap_err();
        assert_eq!(error, "Sync cancelled.");
        assert_eq!(confirmed.len(), GIT_PUSH_BATCH_FILES);
        let report = run_auto_sync_with_controls(
            home,
            roots,
            &config,
            SyncDirection::Push,
            &AtomicBool::new(false),
            &mut |event| {
                for key in event.synced_keys.unwrap_or_default() {
                    assert!(confirmed.insert(key));
                }
            },
        )
        .unwrap();
        assert_eq!(report.pushed_unchanged, GIT_PUSH_BATCH_FILES);
        assert_eq!(report.pushed_added, 1);
        assert_eq!(confirmed.len(), GIT_PUSH_BATCH_FILES + 1);
    }
}
