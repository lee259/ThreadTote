//! Read remote manifests without applying files, invoking hooks or publishing local changes.
use super::{
    config_path, local_destination_path, read_state, receive::destination_hash, sanitize_device_id,
    state_path, transport, workspaces, Agent, AutoSyncConfig, DeviceIndex, Roots, SyncTransport,
};
use serde::Serialize;
use std::{fs, path::Path};

#[derive(Serialize, Default)]
pub struct IncomingStatus {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stale_error: Option<String>,
    pub devices: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub projects: Vec<serde_json::Value>,
    pub duplicate_candidates: usize,
    pub cleanup_undo: bool,
    pub storage_undo: bool,
    pub legacy_files: usize,
    pub items: Vec<IncomingItem>,
}

#[derive(Serialize)]
pub struct IncomingItem {
    pub device_id: String,
    pub agent: Agent,
    pub category: String,
    pub relative_path: String,
    pub bytes: u64,
    pub review: bool,
}

pub fn inspect_incoming(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
) -> Result<IncomingStatus, String> {
    inspect(home, roots, config, Check::Fresh)
}

pub fn inspect_overview(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
) -> Result<IncomingStatus, String> {
    inspect(home, roots, config, Check::Overview)
}

pub fn inspect_after_sync(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
) -> Result<IncomingStatus, String> {
    inspect(home, roots, config, Check::AfterSync)
}

#[derive(PartialEq)]
enum Check {
    Fresh,
    Overview,
    AfterSync,
}

fn inspect(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
    check: Check,
) -> Result<IncomingStatus, String> {
    let mut result = IncomingStatus::default();
    if !config.has_destination() {
        return Ok(result);
    }

    let state = read_state(&state_path(&config_path(home)))?;
    let mut locals = None;
    let mut inspect = |device: String,
                       index: DeviceIndex,
                       aliases: &std::collections::BTreeMap<String, super::dedup::Alias>|
     -> Result<(), String> {
        let bindings = workspaces::map_projects(
            home,
            roots,
            &device,
            &index,
            config,
            &state,
            &mut locals,
            (check != Check::Fresh).then_some(&mut result.projects),
        )?;
        for (key, file) in index.files {
            if !config.agents.contains(&file.agent) {
                continue;
            }
            let state_key = format!("{device}:{key}");
            let path = local_destination_path(
                roots,
                file.agent,
                &file.category,
                &file.relative_path,
                &bindings.paths,
            )?;
            let path = super::paths::receive_path(path, &file);
            let exists = path.try_exists().map_err(|e| e.to_string())?;
            let applied = state.applied.get(&state_key);
            let pending = state.pending_receives.contains_key(&state_key)
                || (applied.is_some()
                    && bindings.targets.get(&key).is_some_and(|target| {
                        state.applied_workspaces.get(&state_key) != Some(target)
                    })
                    && !state.kept_local_deletions.contains_key(&state_key));
            if !pending {
                if !exists
                    && state.kept_local_deletions.get(&state_key) == Some(&file.source_sha256)
                {
                    continue;
                }
                if applied == Some(&file.source_sha256)
                    && (exists || super::has_compressed_session(&file, &path))
                {
                    continue;
                }
                if exists
                    && aliases.get(&state_key).is_some_and(|alias| {
                        alias.equivalent
                            && alias.hash == file.source_sha256
                            && local_destination_path(
                                roots,
                                alias.source.agent,
                                &alias.source.category,
                                &alias.source.relative_path,
                                &[],
                            )
                            .is_ok_and(|dest| dest == path)
                            && destination_hash(&path).ok().flatten().as_ref()
                                == Some(&alias.source.source_sha256)
                    })
                {
                    continue;
                }
                if exists
                    && fs::symlink_metadata(&path)
                        .is_ok_and(|m| m.is_file() && m.len() == file.bytes)
                    && destination_hash(&path)?.as_ref() == Some(&file.source_sha256)
                {
                    continue;
                }
            }
            result.items.push(IncomingItem {
                device_id: device.clone(),
                agent: file.agent,
                category: file.category,
                relative_path: file.relative_path,
                bytes: file.bytes,
                review: pending || !config.auto_merge || exists || applied.is_some(),
            });
        }
        result.devices.push(device);
        Ok(())
    };
    if let SyncTransport::Git {
        repo_url,
        branch,
        local_clone,
    } = &config.transport
    {
        let confirmed = if check == Check::AfterSync {
            transport::confirmed_tree(home, repo_url, branch, local_clone)
        } else {
            None
        };
        let load = || transport::remote_tree(home, repo_url, branch, local_clone);
        let tree = match confirmed.map_or_else(load, |tree| Ok(Some(tree))) {
            Err(error) if check != Check::Fresh => {
                let Some(previous) = transport::last_known(home, repo_url, branch, local_clone)
                else {
                    return Err(error);
                };
                result.stale_error = Some(error);
                Some(previous)
            }
            other => other?,
        };
        if let Some(tree) = tree {
            let own = sanitize_device_id(&config.device_id);
            let mut seen = std::collections::BTreeMap::new();
            let mut indexes = tree.indexes;
            let mut aliases = std::collections::BTreeMap::new();
            // Storage diagnostics are now requested explicitly in settings.
            // Daily previews need only the transfer list.
            if check == Check::Fresh {
                for index in indexes.values() {
                    result.legacy_files += index
                        .files
                        .values()
                        .filter(|file| file.cas.is_none() && config.agents.contains(&file.agent))
                        .count();
                    result.duplicate_candidates +=
                        super::dedup::count_candidates(index, config, &mut seen);
                }
            }
            if let Some(index) = indexes.remove(&own) {
                for alias in index.deduplicated.into_values() {
                    aliases.insert(format!("{}:{}", alias.device, alias.key), alias);
                }
            }
            for (device, index) in indexes {
                inspect(device, index, &aliases)?;
            }
            if check == Check::Fresh {
                match super::dedup::undo_kind(home, config, &tree.revision) {
                    Some(true) => result.storage_undo = true,
                    Some(false) => result.cleanup_undo = true,
                    None => (),
                }
            }
        }
    } else {
        visit_peers(home, config, |device, index| {
            inspect(device, index, &Default::default())
        })?;
    }
    Ok(result)
}

pub(super) fn visit_peers(
    home: &Path,
    config: &AutoSyncConfig,
    mut inspect: impl FnMut(String, DeviceIndex) -> Result<(), String>,
) -> Result<(), String> {
    let own = sanitize_device_id(&config.device_id);
    match &config.transport {
        SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } => {
            if let Some(tree) = transport::remote_tree(home, repo_url, branch, local_clone)? {
                for (device, index) in tree.indexes {
                    if device != own {
                        inspect(device, index)?;
                    }
                }
            }
        }
        SyncTransport::Folder { path } => {
            if !path.is_dir() {
                return Err("Shared folder is unavailable.".into());
            }
            let devices = path.join("devices");
            if devices.try_exists().map_err(|e| e.to_string())? {
                for entry in fs::read_dir(devices).map_err(|e| e.to_string())? {
                    let entry = entry.map_err(|e| e.to_string())?;
                    let device = entry.file_name().to_string_lossy().into_owned();
                    if device == own || !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                        continue;
                    }
                    let raw = fs::read(entry.path().join("index.json"))
                        .map_err(|e| format!("Could not read remote sync index: {e}"))?;
                    inspect(
                        device,
                        serde_json::from_slice(&raw)
                            .map_err(|e| format!("Could not read remote sync index: {e}"))?,
                    )?;
                }
            }
        }
    }
    Ok(())
}
