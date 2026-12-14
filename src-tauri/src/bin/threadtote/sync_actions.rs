//! JSON adapters for the same reviewed operations as the desktop sync page.
use super::{auto_sync as sync, json, migration::Result, Roots, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};
use sync::{
    workspaces::batch::{self, Batch},
    ConflictResolution, SyncConflict,
};

fn id(value: impl serde::Serialize) -> Result<String> {
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(&value)?)))
}

pub fn overview(home: &Path, roots: Roots) -> Result<Value> {
    let config = sync::load_config(home)?;
    let incoming = sync::inspect_overview(home, &roots, &config)?;
    let local = sync::inspect_auto_sync_status(home, roots, &config)?;
    Ok(
        json!({"incoming":incoming,"local":local,"can_repair_cache":sync::can_repair_git_cache(home,&config)}),
    )
}

pub fn repair(home: &Path, apply: bool) -> Result<Value> {
    let config = sync::load_config(home)?;
    if !apply {
        return Ok(
            json!({"can_repair_cache":sync::can_repair_git_cache(home,&config),"cache":sync::default_clone_dir(home)}),
        );
    }
    Ok(json!({"backup_path":sync::repair_git_cache(home,&config)?}))
}

fn choice(remote: bool) -> ConflictResolution {
    if remote {
        ConflictResolution::UseRemote
    } else {
        ConflictResolution::KeepLocal
    }
}

pub fn resolve(
    home: &Path,
    roots: Roots,
    item: SyncConflict,
    preview: bool,
    remote: bool,
    review: Option<String>,
) -> Result<Value> {
    if review.is_some() && item.review_hash != review {
        return Err("The conflict changed. Preview the current version again.".into());
    }
    let config = sync::load_config(home)?;
    let cancel = AtomicBool::new(false);
    if preview {
        let diff = sync::preview_conflict(home, roots, &config, &item, &cancel)?;
        return Ok(json!({"conflict":item,"review_hash":item.review_hash,"diff":diff}));
    }
    Ok(serde_json::to_value(sync::resolve_pending_conflicts(
        home,
        roots,
        &config,
        &[item],
        choice(remote),
        &cancel,
    )?)?)
}

pub fn resolve_all(
    home: &Path,
    roots: Roots,
    remote: bool,
    apply: Option<String>,
) -> Result<Value> {
    let config = sync::load_config(home)?;
    let pending = sync::pending_conflicts(home)?;
    let resolution = choice(remote);
    let plan = id((
        "conflicts-v1",
        &config.transport,
        &config.device_id,
        &config.agents,
        resolution,
        &pending,
    ))?;
    let (items, skipped): (Vec<_>, Vec<_>) = pending
        .into_iter()
        .partition(|item| remote || !item.local_missing);
    if items.iter().any(|item| item.review_hash.is_none()) {
        return Err("A conflict has no review hash. Sync again before choosing a version.".into());
    }
    let mut targets = BTreeSet::new();
    if remote
        && items
            .iter()
            .any(|item| !targets.insert((item.agent as u8, &item.category, &item.relative_path)))
    {
        return Err(
            "Multiple devices target the same local file. Choose one version individually.".into(),
        );
    }
    let Some(approved) = apply else {
        let restore = items.iter().filter(|i| i.local_missing).count();
        return Ok(
            json!({"plan":(!items.is_empty()).then_some(plan),"resolution":resolution,
            "replace":if remote {items.len()-restore}else{0},"restore":restore,"items":items,"skipped":skipped}),
        );
    };
    if approved != plan || items.is_empty() {
        return Err("Conflict plan changed. Preview again.".into());
    }
    Ok(serde_json::to_value(sync::resolve_pending_conflicts(
        home,
        roots,
        &config,
        &items,
        resolution,
        &AtomicBool::new(false),
    )?)?)
}

pub fn restore_projects(
    home: &Path,
    roots: Roots,
    folder: PathBuf,
    apply: Vec<String>,
) -> Result<Value> {
    let config = sync::load_config(home)?;
    let mut selected = BTreeSet::new();
    for key in apply {
        if !selected.insert(key) {
            return Err("Duplicate project approval.".into());
        }
    }
    let preview = selected.is_empty();
    let mut items = Vec::new();
    let mut report = batch::preview_unlinked(home, &roots, &config, &folder)?;
    let folder: PathBuf = serde_json::from_value(report["folder"].clone())?;
    let rows = report["rows"]
        .as_array_mut()
        .ok_or("Invalid workspace restore plan.")?;
    for row in rows {
        if row["manual"] != true {
            let key = id(("restore-project-v1", &config.device_id, &folder, &row))?;
            if selected.remove(&key) {
                items.push(serde_json::from_value(row.clone())?);
            }
            row["row_id"] = json!(key);
        }
    }
    if preview {
        return Ok(report);
    }
    if !selected.is_empty() {
        return Err("Project restore plan changed. Preview again.".into());
    }
    let results = batch::execute(home, &config, Batch::Apply { folder, items }, |_| {})?;
    let failed: Vec<_> = results
        .as_array()
        .ok_or("Invalid workspace result.")?
        .iter()
        .filter(|r| r["error"].is_string())
        .collect();
    Ok(json!({"results":results,"failed":failed}))
}
