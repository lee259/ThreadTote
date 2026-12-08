use super::{
    bundle, discover, disk_file,
    history::{check_parents, checksum, current, Operation},
    rewrite_session,
    session_verification::verify_sessions,
    Agent, Result, SESSION_ROOTS,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, BufRead, BufReader},
    path::{Path, PathBuf},
};
use tempfile::tempdir;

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

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOptions {
    pub workspace: Option<usize>,
    pub merge_configuration: bool,
}

#[derive(Serialize)]
struct ConfigurationMerge {
    path: String,
    status: &'static str,
    sha256: String,
    existing: Option<String>,
    preview: String,
}

pub fn sync_sessions(
    bundle: PathBuf,
    key: Option<PathBuf>,
    destination: PathBuf,
    approved_plan: Option<&str>,
    codex_bin: Option<PathBuf>,
) -> Result<Value> {
    sync_with_options(
        bundle,
        key,
        destination,
        approved_plan,
        codex_bin,
        SyncOptions::default(),
    )
}

pub fn sync_with_options(
    bundle: PathBuf,
    key: Option<PathBuf>,
    destination: PathBuf,
    approved_plan: Option<&str>,
    codex_bin: Option<PathBuf>,
    options: SyncOptions,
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
    } else {
        file.try_lock_shared()
            .map_err(|error| format!("Could not lock the restore folder: {error}"))?;
    }
    let report: Value = serde_json::from_reader(&file)?;
    if report["destination"].as_str().map(Path::new) != Some(dest.as_path()) {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    let scratch = tempdir()?;
    let input = scratch.path().canonicalize()?.join("input");
    if report["providers"].is_array() {
        return Err("Choose the Codex provider folder inside the combined restore.".into());
    }
    let target_agent = if report["agent"] == "claude-code" {
        Agent::ClaudeCode
    } else {
        Agent::Codex
    };
    let mut reader = bundle::open(fs::File::open(bundle)?, key)?;
    if super::bundle_set::providers(&mut reader)?.is_some() {
        reader = super::bundle_set::open_member(&mut reader, target_agent)?;
    }
    let bundle::VerifiedBundle { manifest, .. } = reader.verify(
        |manifest, path| {
            let needed = match target_agent {
                Agent::Codex => {
                    matches!(path, ["original", group, ..] if SESSION_ROOTS.contains(group))
                        || options.merge_configuration && matches!(path, ["configuration", ..])
                }
                Agent::ClaudeCode => matches!(path, ["original", "claude", ..]),
            };
            Ok((manifest.agent == target_agent && needed).then(|| input.clone()))
        },
        |_, _| {},
    )?;
    if manifest.agent != target_agent {
        return Err(
            "Choose a bundle matching the agent of this restore folder".into(),
        );
    }
    if target_agent == Agent::ClaudeCode {
        return sync_claude(
            &dest,
            &report,
            &manifest,
            &input,
            &scratch,
            approved_plan,
            options,
            file,
        );
    }
    let original = input.join("original");
    let incoming = discover(&original, &SESSION_ROOTS, true)?;
    if incoming.is_empty() && !options.merge_configuration {
        return Err("The bundle has no Codex sessions to sync".into());
    }

    let codex = dest.join("codex");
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
    if let (Some(root), Ok(project)) = (
        source_project,
        super::continuation::restored_project_directory_from_report(&dest, &report, 0),
    ) {
        if manifest.project.as_ref().is_none_or(|entry| {
            entry.cwd == root || manifest.workspaces.iter().any(|entry| entry.cwd == root)
        }) {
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
    let scope = options
        .workspace
        .map(|index| {
            super::continuation::restored_project_directory_from_report(&dest, &report, index)
        })
        .transpose()?;
    let mut settings = Vec::new();
    if options.merge_configuration {
        for name in manifest
            .files
            .keys()
            .filter_map(|name| name.strip_prefix("configuration/"))
        {
            let source = disk_file(&input, &format!("configuration/{name}"))?;
            let preview =
                super::configuration::sanitized(name, super::configuration::read_text(&source)?)?;
            fs::write(&source, &preview)?;
            let path = format!("codex/{name}");
            let hash = checksum(&source)?;
            let (status, existing) = match current(&dest, &path) {
                Ok(None) => ("create", None),
                Ok(Some(existing)) if existing == hash => ("unchanged", Some(existing)),
                Ok(Some(existing)) => ("conflict_skipped", Some(existing)),
                Err(_) => ("conflict_skipped", None),
            };
            settings.push(ConfigurationMerge {
                path: name.into(),
                status,
                sha256: hash,
                existing,
                preview,
            });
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
    let map_cwd = |path: &str| {
        super::continuation::map_session_cwd(
            path,
            &manifest.codex_home,
            &codex,
            &mappings,
            &manifest.source_os,
        )
    };
    for relative in incoming {
        let source = original.join(&relative);
        let (id, cwd) = super::session_meta(&source)?;
        if !super::session_id_matches(&source, &id) {
            continue;
        }
        if let Some(scope) = &scope {
            let mapped = map_cwd(&cwd);
            let workspace = mapped.as_deref().and_then(|path| {
                mappings
                    .values()
                    .filter(|root| Path::new(path).starts_with(root))
                    .max_by_key(|root| root.components().count())
            });
            if workspace != Some(scope) {
                continue;
            }
        }
        let staged = normalized.join(plan.len().to_string());
        let (id, mapped) = rewrite_session(
            &source,
            &staged,
            map_cwd,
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

    let plan_id = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(&dest, &options, &plan, &settings))?)
    );
    let mut result = json!({
        "destination": dest, "plan_id": plan_id, "sessions": plan,
        "workspace": options.workspace, "configuration": settings,
    });
    let Some(approved_plan) = approved_plan else {
        return Ok(result);
    };
    if approved_plan != plan_id {
        return Err("The bundle or destination sessions changed. Refresh the preview.".into());
    }

    let has_changes = plan
        .iter()
        .any(|item| matches!(item.action, Action::New | Action::FastForward))
        || settings.iter().any(|item| item.status == "create");
    let mut operation = has_changes
        .then(|| Operation::begin(&dest, options.workspace))
        .transpose()?;
    let mut configuration_applied = Vec::new();
    let mut applied = Vec::new();
    let mut errors = Vec::new();
    let mut verify_ids = Vec::new();
    for (index, session) in plan.iter().enumerate() {
        match session.action {
            Action::Unchanged => verify_ids.push(session.id.clone()),
            Action::New | Action::FastForward => {
                let file = format!("codex/{}", session.path);
                let name = format!("{}.jsonl", session.id);
                match operation.as_mut().expect("sync operation").write(
                    &dest,
                    &file,
                    &normalized.join(index.to_string()),
                    session.target_hash.as_deref(),
                    Some(&name),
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
    for item in settings.iter().filter(|item| item.status == "create") {
        let path = format!("codex/{}", item.path);
        let source = input.join("configuration").join(&item.path);
        match operation
            .as_mut()
            .expect("sync operation")
            .write(&dest, &path, &source, None, None)
        {
            Ok(()) => configuration_applied.push(&item.path),
            Err(error) => errors.push(json!({ "id": item.path, "reason": error.to_string() })),
        }
    }
    result["configuration_applied"] = json!(configuration_applied);
    result["operation_id"] = json!(operation.as_ref().map(Operation::id));
    result["applied"] = json!(applied);
    result["errors"] = json!(errors);
    result["backup_directory"] = json!(operation.as_ref().map(Operation::directory));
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

#[allow(clippy::too_many_arguments)]
fn sync_claude(
    dest: &Path,
    report: &Value,
    manifest: &super::Manifest,
    input: &Path,
    scratch: &tempfile::TempDir,
    approved_plan: Option<&str>,
    options: SyncOptions,
    file: fs::File,
) -> Result<Value> {
    let original = input.join("original/claude");
    let incoming = discover(&original, &["projects"], false)?;
    if incoming.is_empty() {
        return Err("The bundle has no Claude Code sessions to sync".into());
    }
    let claude = dest.join("claude");
    let mut mappings = super::continuation::ProjectPaths::new();
    let source_project = match report.get("source_project") {
        Some(value) => value.as_str(),
        None if report["project"].is_string() => {
            manifest.project.as_ref().map(|entry| entry.cwd.as_str())
        }
        None => None,
    };
    if let (Some(root), Ok(project)) = (
        source_project,
        super::continuation::restored_project_directory_from_report(dest, report, 0),
    ) {
        if manifest.project.as_ref().is_none_or(|entry| {
            entry.cwd == root || manifest.workspaces.iter().any(|entry| entry.cwd == root)
        }) {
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
    let scope = options
        .workspace
        .map(|index| {
            super::continuation::restored_project_directory_from_report(dest, report, index)
        })
        .transpose()?;
    let mut existing = BTreeMap::<String, Vec<String>>::new();
    for path in discover(&claude, &["projects"], false)? {
        if disk_file(dest, &format!("claude/{path}")).is_ok() {
            if let Some(id) = rollout_id(&path) {
                existing.entry(id).or_default().push(path);
            }
        }
    }
    let mut seen = BTreeSet::new();
    let mut plan = Vec::new();
    let normalized = scratch.path().join("normalized");
    fs::create_dir(&normalized)?;
    for relative in incoming {
        let source = original.join(&relative);
        let Ok((id, cwd)) = super::claude::session_meta(&source, &relative) else {
            continue;
        };
        let mapped = super::claude::mapped_cwd(&cwd, &mappings, &manifest.source_os);
        if let Some(scope) = &scope {
            let workspace = mapped.as_deref().and_then(|path| {
                mappings
                    .values()
                    .filter(|root| path.starts_with(root))
                    .max_by_key(|root| root.components().count())
            });
            if workspace != Some(scope) {
                continue;
            }
        }
        if !seen.insert(id.clone()) {
            return Err(format!("Duplicate session ID in the bundle: {id}").into());
        }
        let staged = normalized.join(plan.len().to_string());
        let (path, action, target_hash) = match &mapped {
            None => (relative.clone(), Action::Unmapped, None),
            Some(mapped_dir) => {
                super::claude::rewrite_session_file(
                    &source,
                    &staged,
                    &mappings,
                    &manifest.source_os,
                )?;
                let target_rel = super::claude::relative_native_path(mapped_dir, &id)?;
                match existing.get(&id).map(Vec::as_slice) {
                    Some([existing_path]) => {
                        let target = disk_file(dest, &format!("claude/{existing_path}"))?;
                        let target_hash = checksum(&target)?;
                        let action = compare(&staged, &target)?;
                        (existing_path.clone(), action, Some(target_hash))
                    }
                    Some(_) => (target_rel, Action::Conflict, None),
                    None if check_parents(dest, &format!("claude/{target_rel}"), false).is_ok()
                        && fs::symlink_metadata(claude.join(&target_rel))
                            .is_err_and(|error| error.kind() == io::ErrorKind::NotFound) =>
                    {
                        (target_rel, Action::New, None)
                    }
                    None => (target_rel, Action::Conflict, None),
                }
            }
        };
        let source_hash = checksum(if mapped.is_some() { &staged } else { &source })?;
        plan.push(Session {
            id,
            path,
            action,
            source_hash,
            target_hash,
        });
    }
    let settings: Vec<ConfigurationMerge> = Vec::new();
    let plan_id = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(dest, &options, &plan, &settings))?)
    );
    let mut result = json!({
        "destination": dest, "plan_id": plan_id, "sessions": plan,
        "workspace": options.workspace, "configuration": settings,
    });
    let Some(approved_plan) = approved_plan else {
        return Ok(result);
    };
    if approved_plan != plan_id {
        return Err("The bundle or destination sessions changed. Refresh the preview.".into());
    }
    let has_changes = plan
        .iter()
        .any(|item| matches!(item.action, Action::New | Action::FastForward));
    let mut operation = has_changes
        .then(|| Operation::begin(dest, options.workspace))
        .transpose()?;
    let mut applied = Vec::new();
    let mut errors = Vec::new();
    for (index, session) in plan.iter().enumerate() {
        if matches!(session.action, Action::New | Action::FastForward) {
            let file_path = format!("claude/{}", session.path);
            let name = format!("{}.jsonl", session.id);
            match operation.as_mut().expect("sync operation").write(
                dest,
                &file_path,
                &normalized.join(index.to_string()),
                session.target_hash.as_deref(),
                Some(&name),
            ) {
                Ok(()) => applied.push(&session.id),
                Err(error) => {
                    errors.push(json!({ "id": session.id, "reason": error.to_string() }))
                }
            }
        }
    }
    result["configuration_applied"] = json!(Vec::<String>::new());
    result["operation_id"] = json!(operation.as_ref().map(Operation::id));
    result["applied"] = json!(applied);
    result["errors"] = json!(errors);
    result["backup_directory"] = json!(operation.as_ref().map(Operation::directory));
    drop(file);
    Ok(result)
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
