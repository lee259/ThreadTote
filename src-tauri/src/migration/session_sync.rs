use super::{
    discover, disk_file, hash_copy, open_bundle, parent, parts, rewrite_session,
    session_verification::verify_sessions, verify, Result, SESSION_ROOTS,
};
use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, BufRead, BufReader},
    path::{Path, PathBuf},
};
use tempfile::{tempdir, Builder, NamedTempFile};

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Action {
    New,
    FastForward,
    Unchanged,
    TargetAhead,
    Conflict,
    Unmapped,
}

#[derive(Serialize)]
struct Session {
    id: String,
    path: String,
    action: Action,
    source_hash: String,
    target_hash: Option<String>,
}

pub fn sync_sessions(
    bundle: PathBuf,
    key: Option<PathBuf>,
    destination: PathBuf,
    approved_plan: Option<&str>,
    codex_bin: Option<PathBuf>,
) -> Result<Value> {
    let dest = destination.canonicalize()?;
    let report_file = disk_file(&dest, "restore-report.json")
        .map_err(|_| "Choose a restore folder created by ThreadTote")?;
    let file = fs::File::options()
        .read(true)
        .write(approved_plan.is_some())
        .open(report_file)?;
    // Serialize applies to this recovery directory without leaving a stale lock on crash.
    if approved_plan.is_some() {
        file.try_lock()
            .map_err(|error| format!("Could not lock the restore folder: {error}"))?;
    }
    let report: Value = serde_json::from_reader(&file)?;
    if report["destination"].as_str().map(Path::new) != Some(dest.as_path()) {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    let scratch = tempdir()?;
    let input = scratch.path().join("input");
    let mut archive = open_bundle(bundle, key)?;
    let manifest = verify(&mut archive, Some(&input))?;
    let original = input.join("original");
    let incoming = discover(&original, &SESSION_ROOTS, true)?;
    if incoming.is_empty() {
        return Err("The bundle has no Codex sessions to sync".into());
    }

    let codex = dest.join("codex");
    let project = dest.join("project");
    // Match the normalization used when this folder was originally restored.
    let portable_history = report["session_rewrite_version"] == 2;
    let source_project = match report.get("source_project") {
        Some(value) => value.as_str(),
        None if report["project"].is_string() => {
            manifest.project.as_ref().map(|entry| entry.cwd.as_str())
        }
        None => None,
    };
    let mut mappings = super::continuation::ProjectPaths::new();
    if let Some(root) = source_project {
        if project.canonicalize().is_ok_and(|path| path == project)
            && manifest.project.as_ref().is_none_or(|entry| {
                entry.cwd == root || manifest.workspaces.iter().any(|entry| entry.cwd == root)
            })
        {
            mappings.insert(root.to_string(), project);
        }
    }
    for (index, item) in report["workspaces"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .skip(1)
    {
        let directory = dest.join(super::workspace_prefix(index)).join("project");
        if let Some(source) = item["source"]
            .as_str()
            .filter(|_| directory.canonicalize().is_ok_and(|path| path == directory))
        {
            mappings.insert(source.to_owned(), directory);
        }
    }
    let references = super::references::Targets::from_report(&report, &dest);
    let mut existing = BTreeMap::<String, Vec<String>>::new();
    for path in discover(&codex, &SESSION_ROOTS, true)? {
        disk_file(&dest, &format!("codex/{path}"))?;
        // Keep invalid histories with a recognizable UUID in the conflict check.
        if let Some(id) = rollout_id(&path) {
            existing.entry(id).or_default().push(path);
        }
    }

    let mut seen = BTreeSet::new();
    let mut plan = Vec::new();
    let normalized = scratch.path().join("normalized");
    fs::create_dir(&normalized)?;
    for relative in incoming {
        let source = original.join(&relative);
        let staged = normalized.join(plan.len().to_string());
        let (id, mapped) = rewrite_session(
            &source,
            &staged,
            |path| {
                super::continuation::map_session_cwd(path, &manifest.codex_home, &codex, &mappings)
            },
            portable_history,
            references.as_ref(),
        )?;
        let id = uuid::Uuid::parse_str(&id)?.to_string();
        if !seen.insert(id.clone()) {
            return Err(format!("Duplicate session ID in the bundle: {id}").into());
        }
        let (path, action, target_hash) = if !mapped {
            (relative, Action::Unmapped, None)
        } else {
            match existing.get(&id).map(Vec::as_slice) {
                Some([path]) => {
                    let target = disk_file(&dest, &format!("codex/{path}"))?;
                    let target_hash = checksum(&target)?;
                    let action = compare(&staged, &target)?;
                    (path.clone(), action, Some(target_hash))
                }
                Some(_) => (relative, Action::Conflict, None),
                None if check_parents(&dest, &format!("codex/{relative}"), false).is_ok()
                    && fs::symlink_metadata(codex.join(&relative))
                        .is_err_and(|error| error.kind() == io::ErrorKind::NotFound) =>
                {
                    (relative, Action::New, None)
                }
                None => (relative, Action::Conflict, None),
            }
        };
        let source_hash = checksum(if mapped { &staged } else { &source })?;
        plan.push(Session {
            id,
            path,
            action,
            source_hash,
            target_hash,
        });
    }

    let plan_id = format!("{:x}", Sha256::digest(serde_json::to_vec(&(&dest, &plan))?));
    let mut result = json!({ "destination": dest, "plan_id": plan_id, "sessions": plan });
    let Some(approved_plan) = approved_plan else {
        return Ok(result);
    };
    if approved_plan != plan_id {
        return Err("The bundle or destination sessions changed. Refresh the preview.".into());
    }

    let mut backup = None;
    let mut applied = Vec::new();
    let mut errors = Vec::new();
    let mut verify_ids = Vec::new();
    for (index, session) in plan.iter().enumerate() {
        match session.action {
            Action::Unchanged => verify_ids.push(session.id.clone()),
            Action::New | Action::FastForward => {
                match apply_one(
                    &dest,
                    session,
                    &normalized.join(index.to_string()),
                    &mut backup,
                ) {
                    Ok(()) => {
                        applied.push(&session.id);
                        verify_ids.push(session.id.clone());
                    }
                    Err(error) => {
                        errors.push(json!({ "id": session.id, "reason": error.to_string() }))
                    }
                }
            }
            _ => {}
        }
    }
    result["applied"] = json!(applied);
    result["errors"] = json!(errors);
    result["backup_directory"] = json!(backup);
    drop(file);
    match verify_sessions(&dest, verify_ids, Vec::new(), codex_bin) {
        Ok(verification) => result["verification"] = verification,
        Err(error) => result["verification_error"] = json!(error.to_string()),
    }
    Ok(result)
}

fn rollout_id(path: &str) -> Option<String> {
    let stem = path.strip_suffix(".jsonl")?;
    let id = stem.get(stem.len().checked_sub(36)?..)?;
    uuid::Uuid::parse_str(id).ok().map(|id| id.to_string())
}

fn checksum(path: &Path) -> Result<String> {
    Ok(hash_copy(&mut fs::File::open(path)?, &mut io::sink())?.0)
}

fn compare(source: &Path, target: &Path) -> Result<Action> {
    let mut source = BufReader::new(fs::File::open(source)?).lines();
    let mut target = BufReader::new(fs::File::open(target)?).lines();
    loop {
        match (source.next().transpose()?, target.next().transpose()?) {
            (None, None) => return Ok(Action::Unchanged),
            (Some(_), None) => return Ok(Action::FastForward),
            (None, Some(_)) => return Ok(Action::TargetAhead),
            (Some(a), Some(b)) => {
                let a: Value = serde_json::from_str(&a)?;
                if !serde_json::from_str::<Value>(&b).is_ok_and(|value| value == a) {
                    return Ok(Action::Conflict);
                }
            }
        }
    }
}

fn check_parents(root: &Path, relative: &str, create: bool) -> Result<()> {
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

fn apply_one(
    dest: &Path,
    session: &Session,
    source: &Path,
    backup: &mut Option<PathBuf>,
) -> Result<()> {
    let relative = format!("codex/{}", session.path);
    check_parents(dest, &relative, true)?;
    let target = dest.join(&relative);
    let mut staged = NamedTempFile::new_in(parent(&target))?;
    io::copy(&mut fs::File::open(source)?, &mut staged)?;
    if let Some(expected) = &session.target_hash {
        let current = disk_file(dest, &relative)?;
        let permissions = fs::metadata(&current)?.permissions();
        staged.as_file().set_permissions(permissions)?;
        staged.as_file().sync_all()?;
        let backup_file = if let Some(root) = backup {
            root.join(format!("{}.jsonl", session.id))
        } else {
            let root = Builder::new()
                .prefix("session-sync-backup-")
                .tempdir_in(dest)?
                .keep();
            let path = root.join(format!("{}.jsonl", session.id));
            *backup = Some(root);
            path
        };
        let mut saved = NamedTempFile::new_in(parent(&backup_file))?;
        let (hash, _) = hash_copy(&mut fs::File::open(&current)?, &mut saved)?;
        if &hash != expected {
            return Err("The destination session changed. Refresh the preview.".into());
        }
        saved.as_file().sync_all()?;
        saved.persist_noclobber(backup_file)?;
        if &checksum(&disk_file(dest, &relative)?)? != expected {
            return Err("The destination session changed. Refresh the preview.".into());
        }
        staged.persist(target)?;
    } else {
        staged.as_file().sync_all()?;
        staged.persist_noclobber(target)?;
    }
    Ok(())
}
