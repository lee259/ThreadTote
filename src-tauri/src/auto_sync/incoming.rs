//! Read remote manifests without applying files, invoking hooks or publishing local changes.
use super::{
    config_path, local_destination_path, read_state, receive::destination_hash, sanitize_device_id,
    state_path, transport, workspaces, Agent, AutoSyncConfig, DeviceIndex, Roots, SyncTransport,
};
use serde::Serialize;
use std::{fs, path::Path};

#[derive(Serialize, Default)]
pub struct IncomingStatus {
    pub devices: Vec<String>,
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
    let mut result = IncomingStatus::default();
    if !config.has_destination() {
        return Ok(result);
    }

    let state = read_state(&state_path(&config_path(home)))?;
    let mut locals = None;
    let inspect = |device: String, index: DeviceIndex| -> Result<(), String> {
        let bindings =
            workspaces::mappings(home, roots, &device, &index, config, &state, &mut locals)?;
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
    visit_peers(home, config, inspect)?;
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
                for device in tree.devices(&own)? {
                    let index = tree.index(&device)?;
                    inspect(device, index)?;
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
