//! Explicit v1 -> CAS conversion. Never changes logical paths, aliases or workspace links.
use super::*;

pub(super) fn run(
    home: &Path,
    config: &AutoSyncConfig,
    request: Request,
    snapshot: &mut Snapshot,
    mut indexes: Indexes,
    undo: Option<Undo>,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<Value, String> {
    let mut store = cas::Store::default();
    let mut ids = Vec::new();
    for (device, index) in &indexes {
        store.include(index, true)?;
        let mut paths = BTreeSet::new();
        for (key, file) in &index.files {
            if file.cas.is_some() {
                continue;
            }
            if !paths.insert(&file.stored_path)
                || logical_key(file.agent, &file.category, &file.relative_path) != *key
            {
                return Err(INVALID.into());
            }
            if config.agents.contains(&file.agent) {
                ids.push((device.clone(), key.clone()));
            }
        }
    }
    let token = sha256_hex(
        &serde_json::to_vec(&("cas-v1", &snapshot.tip, config, &ids)).map_err(|e| e.to_string())?,
    );
    let applying = if let Request::Migrate { plan } = request {
        if ids.is_empty() || plan != token {
            return Err("The storage upgrade preview is stale. Preview again.".into());
        }
        true
    } else {
        false
    };
    let recipient = config
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    // An upgrade changes storage only. Never re-encrypt an old device's
    // files to a different recipient just because a new key was configured.
    if ids
        .iter()
        .any(|(device, key)| indexes[device].files[key].encrypted)
    {
        let identity =
            read_identity(config.identity.as_deref().ok_or(
                "Remote sync files are encrypted. Configure your private key path first.",
            )?)?;
        if recipient != Some(identity.to_public().to_string().as_str()) {
            return Err("Storage upgrade requires the matching encryption key pair.".into());
        }
    }
    let mut removed = BTreeSet::new();
    let mut devices = BTreeMap::<String, usize>::new();
    let mut bytes = 0u64;
    let cancel = AtomicBool::new(false);
    for (i, id) in ids.iter().enumerate() {
        if i % ids.len().div_ceil(100) == 0 {
            progress(i, ids.len());
        }
        let index = indexes.get_mut(&id.0).ok_or(INVALID)?;
        let file = index.files.get_mut(&id.1).ok_or(INVALID)?;
        // Verify all selected inputs, including age and every chunk, in both passes.
        let raw = verify::read_raw(snapshot, config, id, file)?;
        bytes += file.bytes;
        *devices.entry(id.0.clone()).or_default() += 1;
        if applying {
            removed.extend(verify::storage_paths(&id.0, &id.1, file, config)?);
            store.put_with(
                file,
                raw,
                index.home_dir.as_deref(),
                recipient,
                &cancel,
                |name, limit, data| snapshot.install(name, limit, data),
            )?;
            index.format_version = 2;
        }
    }
    if !ids.is_empty() {
        progress(ids.len(), ids.len());
    }
    if !applying {
        return Ok(
            json!({"plan":token,"devices":devices,"bytes":bytes,"count":ids.len(),"undo":undo.filter(|r|r.storage)}),
        );
    }
    indexes.retain(|device, _| devices.contains_key(device));
    let tree = snapshot.tree(&indexes, &removed)?;
    let revision = snapshot.commit(
        &tree,
        "Move verified ThreadTote files to shared content storage",
    )?;
    let record = publish(home, config, snapshot, revision, ids.len(), true)?;
    Ok(json!({"migrated":ids.len(),"undo":record}))
}
