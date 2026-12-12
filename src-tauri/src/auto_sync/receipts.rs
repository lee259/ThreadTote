//! A receive may rewrite the project directory, JSON paths and zstd stream.
//! Compare the actual local result, never just the peer's logical key.
use super::{
    default_clone_dir, local_destination_path, mirror_file, receive::ReceivedContents,
    sanitize_device_id, sha256_hex, state::LocalSyncState, transport::device_index, workspaces,
    AutoSyncConfig, Roots, SourceCache, SyncTransport,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Receipt {
    destination: PathBuf,
    transport: String,
    hash: String,
    plain: Option<(u64, String)>,
}

impl Receipt {
    pub(super) fn new(
        destination: &Path,
        transport: &str,
        hash: &str,
        session: Option<&[u8]>,
    ) -> Self {
        let plain = session.map(|data| {
            let digest = if destination.extension().is_some_and(|ext| ext == "zst") {
                sha256_hex(data)
            } else {
                hash.to_owned()
            };
            (data.len() as u64, digest)
        });
        Self {
            destination: destination.into(),
            transport: transport.into(),
            hash: hash.into(),
            plain,
        }
    }
}

#[derive(Default)]
pub(super) struct Receipts(BTreeMap<PathBuf, Vec<Receipt>>);

impl Receipts {
    pub(super) fn load(
        home: &Path,
        roots: &Roots,
        config: &AutoSyncConfig,
        state: &mut LocalSyncState,
        previous: &super::DeviceIndex,
        cancel: &AtomicBool,
    ) -> Result<Self, String> {
        let mut result = Self::default();
        if !config.has_destination()
            || (state.applied.is_empty()
                && state.pending_receives.is_empty()
                && previous.deduplicated.is_empty())
        {
            return Ok(result);
        }
        let transport =
            sha256_hex(&serde_json::to_vec(&config.transport).map_err(|e| e.to_string())?);
        let root = match &config.transport {
            SyncTransport::Folder { path } => path.clone(),
            SyncTransport::Git { local_clone, .. } if local_clone.as_os_str().is_empty() => {
                default_clone_dir(home)
            }
            SyncTransport::Git { local_clone, .. } => local_clone.clone(),
        };
        let devices = root.join("devices");
        let own = sanitize_device_id(&config.device_id);
        let mut locals = None;
        let encrypted = config
            .recipient
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
        // Cleanup records travel with the losing device index. They work even
        // on installations with no local receipt history.
        let mut aliases = BTreeMap::<&str, Vec<_>>::new();
        for (key, alias) in &previous.deduplicated {
            if !previous.files.contains_key(key)
                && alias.source.encrypted == encrypted
                && super::logical_key(
                    alias.source.agent,
                    &alias.source.category,
                    &alias.source.relative_path,
                ) == *key
            {
                aliases.entry(&alias.device).or_default().push(alias);
            }
        }
        let Ok(entries) = fs::read_dir(&devices) else {
            return Ok(result);
        };
        for entry in entries.flatten() {
            let device = entry.file_name().to_string_lossy().into_owned();
            if device == own || !entry.file_type().is_ok_and(|ty| ty.is_dir()) {
                continue;
            }
            let index = device_index(&devices, &device);
            if let Some(records) = aliases.get(device.as_str()) {
                for alias in records {
                    let Some(kept) = index.files.get(&alias.key) else {
                        continue;
                    };
                    // The keeper may have advanced since cleanup. Do not push
                    // the previously verified base back ahead of the next pull.
                    if kept.agent != alias.source.agent
                        || kept.category != alias.source.category
                        || kept.encrypted != encrypted
                        || !mirror_file::exists(&entry.path(), kept)
                    {
                        continue;
                    }
                    let file = &alias.source;
                    if let Ok(destination) = local_destination_path(
                        roots,
                        file.agent,
                        &file.category,
                        &file.relative_path,
                        &[],
                    ) {
                        result.insert(Receipt {
                            destination,
                            transport: transport.clone(),
                            hash: file.source_sha256.clone(),
                            plain: alias.plain.clone(),
                        });
                    }
                }
            }
            let mut mappings = None;
            for (key, file) in &index.files {
                if cancel.load(Ordering::Relaxed) {
                    return Err("Sync cancelled.".into());
                }
                let id = format!("{device}:{key}");
                if file.encrypted != encrypted
                    || !config.agents.contains(&file.agent)
                    || !mirror_file::exists(&entry.path(), file)
                {
                    continue;
                }
                if let Some(pending) = state.pending_receives.get(&id) {
                    if pending.transport_hash == transport {
                        result.insert(Receipt {
                            destination: pending.destination.clone(),
                            transport: transport.clone(),
                            hash: pending.intended_hash.clone(),
                            plain: None,
                        });
                    }
                    continue;
                }
                if let Some(receipt) = state.receipts.get(&id) {
                    // Even when the peer has advanced, don't send the old base back before pulling.
                    if let Some(receipt) = receipt.as_ref().filter(|r| r.transport == transport) {
                        result.insert(receipt.clone());
                    }
                    continue;
                }
                // Older state also recorded "keep local" and longer local transcripts as
                // applied. Reconstruct the expected copy before trusting those hashes.
                if state.applied.get(&id) != Some(&file.source_sha256) {
                    continue;
                }
                let Some(hash) = state.applied_local_hashes.get(&id) else {
                    continue;
                };
                let Some(paths) = mappings
                    .get_or_insert_with(|| {
                        workspaces::mappings(
                            home,
                            roots,
                            &device,
                            &index,
                            config,
                            state,
                            &mut locals,
                        )
                        .ok()
                    })
                    .as_ref()
                else {
                    continue;
                };
                let Ok(destination) = local_destination_path(
                    roots,
                    file.agent,
                    &file.category,
                    &file.relative_path,
                    &paths.paths,
                ) else {
                    continue;
                };
                let session = file.category == "sessions";
                let receipt = if hash == &file.source_sha256
                    && !file.relative_path.ends_with(".zst")
                {
                    Receipt {
                        destination,
                        transport: transport.clone(),
                        hash: hash.clone(),
                        plain: session.then(|| (file.bytes, hash.clone())),
                    }
                } else {
                    let Ok(Some(bytes)) = mirror_file::read(&entry.path(), file, config, cancel)
                    else {
                        continue;
                    };
                    let Ok(mapped) = ReceivedContents::prepare(
                        bytes,
                        &file.category,
                        &file.relative_path,
                        &paths.paths,
                    ) else {
                        continue;
                    };
                    if sha256_hex(&mapped.local_bytes) != *hash {
                        continue;
                    }
                    Receipt::new(&destination, &transport, hash, mapped.session.as_deref())
                };
                state.receipts.insert(id, Some(receipt.clone()));
                result.insert(receipt);
            }
        }
        Ok(result)
    }

    fn insert(&mut self, receipt: Receipt) {
        self.0
            .entry(receipt.destination.clone())
            .or_default()
            .push(receipt);
    }

    pub(super) fn matches(
        &self,
        path: &Path,
        cache: &mut SourceCache,
        approved: Option<&String>,
    ) -> bool {
        let exact = self.0.get(path);
        let compressed = path.extension().is_some_and(|ext| ext == "zst");
        let plain = compressed.then(|| path.with_extension(""));
        let candidates = exact.into_iter().flatten().chain(
            plain
                .as_ref()
                .and_then(|p| self.0.get(p))
                .into_iter()
                .flatten(),
        );
        let mut hash = None;
        for receipt in candidates {
            if path == receipt.destination {
                let actual = hash.get_or_insert_with(|| {
                    cache
                        .read(path, Some(&receipt.hash))
                        .ok()
                        .map(|source| source.hash)
                });
                if actual.as_ref() == Some(&receipt.hash)
                    && approved.is_none_or(|h| h == &receipt.hash)
                {
                    return true;
                }
            }
            if compressed
                && receipt.plain.as_ref().is_some_and(|(size, digest)| {
                    cache.matches_compressed_session(path, *size, digest)
                })
            {
                return true;
            }
        }
        false
    }
}

// A later revert is a real edit even when it restores the original received bytes.
pub(super) fn mark_published(state: &mut LocalSyncState, paths: BTreeSet<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    for receipt in state.receipts.values_mut() {
        if receipt.as_ref().is_some_and(|r| {
            paths.contains(&r.destination)
                || (r.plain.is_some()
                    && r.destination.extension().is_some_and(|ext| ext == "jsonl")
                    && paths.contains(&r.destination.with_extension("jsonl.zst")))
        }) {
            *receipt = None;
        }
    }
}
