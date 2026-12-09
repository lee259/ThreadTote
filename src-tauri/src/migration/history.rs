use super::{disk_file, hash_copy, parent, parts, plan_id, Result, SESSION_ROOTS};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tempfile::NamedTempFile;

const DIR: &str = "threadtote-history";

#[derive(Serialize, Deserialize)]
struct Record {
    id: String,
    timestamp: u64,
    workspace: Option<usize>,
    changes: Vec<Change>,
}

#[derive(Serialize, Deserialize)]
struct Change {
    path: String,
    before: Option<String>,
    after: String,
    backup: Option<String>,
}

fn safe_target(name: &str) -> bool {
    let Ok(path) = parts(name) else { return false };
    match path.as_slice() {
        ["codex", root, _, ..] if SESSION_ROOTS.contains(root) => super::is_rollout(name),
        ["codex", path @ ..] => super::configuration::supported(path),
        _ => false,
    }
}

pub(super) fn checksum(path: &Path) -> Result<String> {
    Ok(hash_copy(&mut File::open(path)?, &mut io::sink())?.0)
}

pub(super) fn current(dest: &Path, relative: &str) -> Result<Option<String>> {
    check_parents(dest, relative, false)?;
    match fs::symlink_metadata(dest.join(relative)) {
        Ok(metadata) if metadata.is_file() => Ok(Some(checksum(&disk_file(dest, relative)?)?)),
        Ok(_) => Err("A merge target must be a regular file".into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub(super) fn check_parents(root: &Path, relative: &str, create: bool) -> Result<()> {
    let segments = parts(relative)?;
    let mut path = root.to_path_buf();
    for segment in &segments[..segments.len() - 1] {
        path.push(segment);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return Err("A session folder must be a regular directory".into()),
            Err(error) if error.kind() == io::ErrorKind::NotFound && create => {
                fs::create_dir(&path)?
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

pub(super) struct Operation {
    root: PathBuf,
    record: Record,
}

impl Operation {
    pub(super) fn begin(dest: &Path, workspace: Option<usize>) -> Result<Self> {
        let id = uuid::Uuid::new_v4().to_string();
        let root = dest.join(DIR).join(&id);
        check_parents(dest, &format!("{DIR}/{id}/record.json"), true)?;
        Ok(Self {
            root,
            record: Record {
                id,
                timestamp: SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs(),
                workspace,
                changes: Vec::new(),
            },
        })
    }

    pub(super) fn id(&self) -> &str {
        &self.record.id
    }

    pub(super) fn directory(&self) -> &Path {
        &self.root
    }

    pub(super) fn write(
        &mut self,
        dest: &Path,
        relative: &str,
        source: &Path,
        expected: Option<&str>,
        backup_name: Option<&str>,
    ) -> Result<()> {
        if !safe_target(relative) {
            return Err("Invalid merge target".into());
        }
        if current(dest, relative)?.as_deref() != expected {
            return Err("The destination session changed. Refresh the preview.".into());
        }
        check_parents(dest, relative, true)?;
        let target = dest.join(relative);
        let mut staged = NamedTempFile::new_in(parent(&target))?;
        let (after, _) = hash_copy(&mut File::open(source)?, &mut staged)?;
        let mut backup = None;
        if let Some(expected) = expected {
            let file = disk_file(dest, relative)?;
            let permissions = fs::metadata(&file)?.permissions();
            let name = backup_name
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{:x}.bak", Sha256::digest(relative.as_bytes())));
            let mut saved = NamedTempFile::new_in(&self.root)?;
            let (actual, _) = hash_copy(&mut File::open(&file)?, &mut saved)?;
            if actual != expected {
                return Err("The destination session changed. Refresh the preview.".into());
            }
            saved.as_file().set_permissions(permissions.clone())?;
            saved.as_file().sync_all()?;
            saved.persist_noclobber(self.root.join(&name))?;
            staged.as_file().set_permissions(permissions)?;
            backup = Some(name);
        }
        staged.as_file().sync_all()?;
        self.record.changes.push(Change {
            path: relative.into(),
            before: expected.map(str::to_owned),
            after,
            backup,
        });
        // Keep recovery information durable before replacing anything in the restored home.
        let mut journal = NamedTempFile::new_in(&self.root)?;
        serde_json::to_writer_pretty(&mut journal, &self.record)?;
        journal.write_all(b"\n")?;
        journal.as_file().sync_all()?;
        journal.persist(self.root.join("record.json"))?;
        if current(dest, relative)?.as_deref() != expected {
            return Err("The destination session changed. Refresh the preview.".into());
        }
        if expected.is_some() {
            staged.persist(target)?;
        } else {
            staged.persist_noclobber(target)?;
        }
        Ok(())
    }
}

fn load(dest: &Path, id: &str) -> Result<Record> {
    if uuid::Uuid::parse_str(id)
        .ok()
        .is_none_or(|uuid| uuid.to_string() != id)
    {
        return Err("Invalid sync operation".into());
    }
    let record: Record = serde_json::from_reader(File::open(disk_file(
        dest,
        &format!("{DIR}/{id}/record.json"),
    )?)?)?;
    if record.id != id
        || record.changes.iter().any(|item| {
            !safe_target(&item.path)
                || item.before.is_some() != item.backup.is_some()
                || item
                    .backup
                    .as_ref()
                    .is_some_and(|name| parts(name).is_err() || name.contains('/'))
        })
    {
        return Err("Invalid sync operation".into());
    }
    Ok(record)
}

fn records(dest: &Path) -> Result<Vec<Record>> {
    let root = dest.join(DIR);
    let mut records = Vec::new();
    if root.canonicalize().is_ok_and(|path| path == root) {
        for item in fs::read_dir(root)? {
            let item = item?;
            if !item.file_type()?.is_dir() {
                continue;
            }
            let Some(name) = item.file_name().into_string().ok() else {
                continue;
            };
            let journal = item.path().join("record.json");
            if !journal.exists() {
                continue;
            }
            records.push(load(dest, &name)?);
        }
    }
    records.sort_by(|a, b| b.timestamp.cmp(&a.timestamp).then_with(|| b.id.cmp(&a.id)));
    Ok(records)
}

pub(super) fn added_sessions(dest: &Path) -> Result<Vec<String>> {
    let mut ids = std::collections::BTreeSet::new();
    for record in records(dest)? {
        for change in record.changes {
            if change.before.is_some()
                || (!change.path.ends_with(".jsonl") && !change.path.ends_with(".jsonl.zst"))
                || disk_file(dest, &change.path).is_err()
            {
                continue;
            }
            let name = Path::new(&change.path)
                .file_stem()
                .and_then(|name| name.to_str())
                .unwrap_or_default();
            if let Some(id) = name
                .get(name.len().saturating_sub(36)..)
                .and_then(|id| uuid::Uuid::parse_str(id).ok())
            {
                ids.insert(id.to_string());
            }
        }
    }
    Ok(ids.into_iter().collect())
}

pub fn restore_history(dest: PathBuf) -> Result<Value> {
    let dest = dest.canonicalize()?;
    let report = super::load_restore_report(&dest)?;
    let operations = records(&dest)?.into_iter().map(|record| {
        let recoverable = record.changes.iter().filter(|item| {
            matches!(current(&dest, &item.path), Ok(Some(hash)) if hash == item.after)
                && (item.before.is_none() || valid_backup(&dest, &record.id, item))
        }).count();
        let returned = record.changes.iter().filter(|item| {
            current(&dest, &item.path).is_ok_and(|hash| hash == item.before)
        }).count();
        json!({
            "id": record.id, "timestamp": record.timestamp, "workspace": record.workspace,
            "changes": record.changes.len(), "recoverable": recoverable, "rolled_back": returned,
        })
    }).collect::<Vec<_>>();
    Ok(
        json!({"destination": dest, "restored_at": report["restored_at"], "operations": operations }),
    )
}

fn valid_backup(dest: &Path, operation: &str, item: &Change) -> bool {
    let (Some(name), Some(expected)) = (&item.backup, &item.before) else {
        return false;
    };
    disk_file(dest, &format!("{DIR}/{operation}/{name}"))
        .and_then(|path| checksum(&path))
        .is_ok_and(|hash| &hash == expected)
}

pub fn rollback_sync(dest: PathBuf, operation: &str, approved: Option<&str>) -> Result<Value> {
    let dest = dest.canonicalize()?;
    super::load_restore_report(&dest)?;
    let file = fs::OpenOptions::new()
        .read(true)
        .write(approved.is_some())
        .open(disk_file(&dest, "restore-report.json")?)?;
    if approved.is_some() {
        file.try_lock()?;
    } else {
        file.try_lock_shared()?;
    }
    let record = load(&dest, operation)?;
    let mut items = Vec::new();
    let mut observed = Vec::new();
    for item in &record.changes {
        let current = current(&dest, &item.path);
        let state = match &current {
            Ok(value) if value.as_deref() == item.before.as_deref() => "already_rolled_back",
            Ok(Some(value)) if value == &item.after => {
                if item.before.is_none() {
                    "remove_added"
                } else if valid_backup(&dest, operation, item) {
                    "restore_backup"
                } else {
                    "backup_unavailable"
                }
            }
            _ => "changed_kept",
        };
        observed.push(current.ok());
        items.push(state);
    }
    let id = plan_id(json!([&dest, &record, &items, &observed]))?;
    if approved.is_some_and(|plan| plan != id) {
        return Err("The rollback inputs changed. Refresh the preview.".into());
    }
    let mut changed = Vec::new();
    let mut errors = Vec::new();
    if approved.is_some() {
        for (state, item) in items.iter().zip(&record.changes) {
            if !matches!(*state, "remove_added" | "restore_backup") {
                continue;
            }
            let apply = || -> Result<()> {
                let target = disk_file(&dest, &item.path)?;
                if checksum(&target)? != item.after {
                    return Err("The rollback inputs changed. Refresh the preview.".into());
                }
                if *state == "remove_added" {
                    fs::remove_file(&target)?;
                } else {
                    let name = item.backup.as_deref().ok_or("Invalid sync operation")?;
                    let backup = disk_file(&dest, &format!("{DIR}/{operation}/{name}"))?;
                    let mut temporary = NamedTempFile::new_in(parent(&target))?;
                    let (hash, _) = hash_copy(&mut File::open(&backup)?, &mut temporary)?;
                    if Some(hash) != item.before || checksum(&target)? != item.after {
                        return Err("The rollback inputs changed. Refresh the preview.".into());
                    }
                    temporary
                        .as_file()
                        .set_permissions(fs::metadata(&backup)?.permissions())?;
                    temporary.as_file().sync_all()?;
                    temporary.persist(target)?;
                }
                Ok(())
            };
            match apply() {
                Ok(()) => changed.push(&item.path),
                Err(error) => errors.push(json!({"id": item.path, "reason": error.to_string()})),
            }
        }
    }
    Ok(
        json!({"plan_id": id, "operation_id": operation, "items": items.iter().zip(&record.changes).map(|(status,item)| json!({"path":item.path,"status":status})).collect::<Vec<_>>(), "changed": changed, "errors": errors}),
    )
}
