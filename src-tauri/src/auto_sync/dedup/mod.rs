//! Cleanup of verified duplicates in the current Git snapshot, never local profiles.
mod git;
mod migrate;
#[cfg(test)]
mod tests;
mod verify;

use super::*;
use git::Snapshot;
use serde_json::Value;

const STALE: &str = "The sync snapshot changed. Preview duplicates again.";
const INVALID: &str = "The duplicate cleanup could not verify the sync index.";
const NO_UNDO: &str = "The sync branch changed. Undo is no longer available.";

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
#[cfg_attr(feature = "cli", derive(clap::Subcommand))]
pub enum Request {
    /// Verify and list duplicate copies without removing them.
    Preview,
    /// Preview a content-addressed storage upgrade.
    PreviewStorage,
    /// Convert the verified files from the approved storage plan.
    Migrate { plan: String },
    /// Remove the verified duplicates in the approved plan.
    Apply { plan: String },
    /// Undo the latest cleanup or upgrade using its undo revision.
    Undo { revision: String },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Alias {
    pub source: SyncFileEntry,
    pub device: String,
    pub key: String,
    pub hash: String,
    pub equivalent: bool,
    pub plain: Option<(u64, String)>,
}

#[derive(Serialize)]
struct Row {
    device: String,
    key: String,
    keep_device: String,
    keep_key: String,
    bytes: u64,
    reason: &'static str,
    #[serde(skip)]
    alias: Alias,
}

#[derive(Default, Serialize)]
struct Plan {
    rows: Vec<Row>,
    skipped: Vec<String>,
    bytes: u64,
}

#[derive(Serialize, Deserialize)]
struct Undo {
    before: String,
    revision: String,
    count: usize,
    #[serde(default)]
    storage: bool,
}

fn undo_path(home: &Path, config: &AutoSyncConfig) -> Result<PathBuf, String> {
    let id = sha256_hex(&serde_json::to_vec(&config.transport).map_err(|e| e.to_string())?);
    Ok(config_path(home).with_file_name(format!("cleanup-{id}.json")))
}

fn undo_record(home: &Path, config: &AutoSyncConfig) -> Option<Undo> {
    serde_json::from_slice(&fs::read(undo_path(home, config).ok()?).ok()?).ok()
}

pub(super) fn undo_kind(home: &Path, config: &AutoSyncConfig, revision: &str) -> Option<bool> {
    undo_record(home, config)
        .filter(|r| r.revision == revision)
        .map(|r| r.storage)
}

// Match only the same logical file on separate devices. A common basename
// is never enough. Claude encodes the device home in its project directory.
fn group(index: &DeviceIndex, file: &SyncFileEntry) -> String {
    let mut relative = file.relative_path.clone();
    if file.category == "sessions" {
        if let Some(plain) = relative.strip_suffix(".jsonl.zst") {
            relative = format!("{plain}.jsonl");
        }
    }
    if file.agent == Agent::ClaudeCode {
        if let Some(home) = index
            .home_dir
            .as_deref()
            .map(trim_trailing_separator)
            .filter(|s| !s.is_empty())
        {
            relative =
                paths::remap_claude_relative_path(&relative, &[(home, "/ThreadToteHome".into())]);
        }
    }
    logical_key(file.agent, &file.category, &relative)
}

pub(super) fn count_candidates(
    index: &DeviceIndex,
    config: &AutoSyncConfig,
    seen: &mut BTreeMap<String, BTreeSet<String>>,
) -> usize {
    let mut count = 0;
    for file in index
        .files
        .values()
        .filter(|f| config.agents.contains(&f.agent))
    {
        let key = if file.category == "sessions" {
            group(index, file)
        } else {
            format!("{}:{}", group(index, file), file.source_sha256)
        };
        let token = if file.cas.is_some() {
            file.stored_path.clone()
        } else {
            format!("device:{}", index.device_id)
        };
        let group = seen.entry(key).or_default();
        if group.insert(token) && group.len() > 1 {
            count += 1;
        }
    }
    count
}

type Id = (String, String);
type Indexes = BTreeMap<String, DeviceIndex>;

fn preview(
    snapshot: &mut Snapshot,
    config: &AutoSyncConfig,
    indexes: &Indexes,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<Plan, String> {
    let mut groups = BTreeMap::<String, Vec<Id>>::new();
    let mut protected = BTreeSet::new();
    for (device, index) in indexes {
        let mut stored = BTreeSet::new();
        for (key, file) in &index.files {
            // An index with overlapping storage must never drive a deletion.
            if (file.cas.is_none() && !stored.insert(&file.stored_path))
                || key != &logical_key(file.agent, &file.category, &file.relative_path)
            {
                return Err(INVALID.into());
            }
            if config.agents.contains(&file.agent) {
                groups
                    .entry(group(index, file))
                    .or_default()
                    .push((device.clone(), key.clone()));
            }
        }
        for alias in index.deduplicated.values() {
            protected.insert((alias.device.clone(), alias.key.clone()));
        }
        if index.workspaces.is_some() {
            match workspaces::linked_sessions(index, config) {
                Ok(keys) => protected.extend(keys.into_iter().map(|key| (device.clone(), key))),
                Err(_) => {
                    protected.extend(index.files.keys().map(|key| (device.clone(), key.clone())))
                }
            }
        }
    }
    let mut plan = Plan::default();
    groups.retain(|_, ids| {
        let first = &indexes[&ids[0].0].files[&ids[0].1];
        ids.iter().any(|id| {
            id.0 != ids[0].0
                && (first.cas.is_none()
                    || indexes[&id.0].files[&id.1].stored_path != first.stored_path)
        })
    });
    let total = groups.len();
    for (i, ids) in groups.into_values().enumerate() {
        if i % total.div_ceil(100) == 0 {
            progress(i, total);
        }
        let unique: BTreeSet<_> = ids.iter().map(|id| &id.0).collect();
        let rows = if unique.len() != ids.len() {
            None
        } else {
            verify::compare(snapshot, config, indexes, &ids, &protected).ok()
        };
        if let Some(rows) = rows {
            for row in rows {
                plan.bytes += row.bytes;
                plan.rows.push(row);
            }
        } else {
            plan.skipped.push(
                ids.iter()
                    .map(|(d, k)| format!("{d}/{k}"))
                    .collect::<Vec<_>>()
                    .join(" · "),
            );
        }
    }
    if total > 0 {
        progress(total, total);
    }
    Ok(plan)
}

#[cfg(test)]
fn execute(home: &Path, config: &AutoSyncConfig, request: Request) -> Result<Value, String> {
    execute_with_progress(home, config, request, |_, _| {})
}

pub fn execute_with_progress(
    home: &Path,
    config: &AutoSyncConfig,
    request: Request,
    mut progress: impl FnMut(usize, usize),
) -> Result<Value, String> {
    let _lock = if matches!(request, Request::Preview | Request::PreviewStorage) {
        None
    } else {
        Some(lock_state(&state_path(&config_path(home)))?)
    };
    let undo = undo_record(home, config);
    let mut snapshot = Snapshot::open(home, config, matches!(request, Request::Undo { .. }))?;
    let undo = undo.filter(|r| r.revision == snapshot.tip);
    if let Request::Undo { revision } = request {
        let record = undo.filter(|r| r.revision == revision).ok_or(NO_UNDO)?;
        let tree = snapshot.parent_tree(&record.before)?;
        let revision = snapshot.commit(&tree, "Restore the previous ThreadTote sync snapshot")?;
        snapshot.push(&revision)?;
        return Ok(json!({"restored":record.count}));
    }
    let mut indexes = snapshot.indexes()?;
    if matches!(request, Request::PreviewStorage | Request::Migrate { .. }) {
        return migrate::run(
            home,
            config,
            request,
            &mut snapshot,
            indexes,
            undo,
            &mut progress,
        );
    }
    let undo = undo.filter(|r| !r.storage);
    let plan = preview(&mut snapshot, config, &indexes, &mut progress)?;
    let token = sha256_hex(
        &serde_json::to_vec(&(&snapshot.tip, config, &plan)).map_err(|e| e.to_string())?,
    );
    if let Request::Apply { plan: approved } = request {
        if token != approved || plan.rows.is_empty() {
            return Err(STALE.into());
        }
        let mut removed = BTreeSet::new();
        let mut changed = BTreeSet::new();
        for row in &plan.rows {
            let index = indexes.get_mut(&row.device).ok_or(INVALID)?;
            let source = index.files.remove(&row.key).ok_or(INVALID)?;
            removed.extend(verify::storage_paths(
                &row.device,
                &row.key,
                &source,
                config,
            )?);
            index
                .deduplicated
                .insert(row.key.clone(), row.alias.clone());
            changed.insert(row.device.clone());
        }
        for index in indexes.values() {
            for file in index.files.values() {
                if let Some(reference) = &file.cas {
                    for path in reference.paths(file)? {
                        removed.remove(&path);
                    }
                }
            }
        }
        indexes.retain(|d, _| changed.contains(d));
        let tree = snapshot.tree(&indexes, &removed)?;
        let revision = snapshot.commit(&tree, "Remove verified duplicate ThreadTote copies")?;
        let record = publish(home, config, &snapshot, revision, plan.rows.len(), false)?;
        return Ok(json!({"removed":record.count,"undo":record}));
    }
    Ok(json!({"plan":token,"rows":plan.rows,"skipped":plan.skipped,"bytes":plan.bytes,"undo":undo}))
}

fn publish(
    home: &Path,
    config: &AutoSyncConfig,
    snapshot: &Snapshot,
    revision: String,
    count: usize,
    storage: bool,
) -> Result<Undo, String> {
    let record = Undo {
        before: snapshot.tip.clone(),
        revision,
        count,
        storage,
    };
    // Save the parent before the push so a lost response is recoverable.
    atomic_write(
        &undo_path(home, config)?,
        &serde_json::to_vec(&record).map_err(|e| e.to_string())?,
    )?;
    snapshot.push(&record.revision)?;
    Ok(record)
}
