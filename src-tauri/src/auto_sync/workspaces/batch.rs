//! One peer-index read per batch. Preview never clones. A retry carries only
//! reviewed failed rows, so successful links and checkouts are left alone.
use super::*;

#[derive(Deserialize, Debug)]
pub struct Choice {
    token: String,
    path: PathBuf,
    link: bool,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "action", rename_all = "snake_case")]
pub enum Batch {
    Plan {
        folder: PathBuf,
        tokens: Vec<String>,
    },
    Apply {
        folder: PathBuf,
        items: Vec<Choice>,
    },
}

fn folder_name(p: &Project) -> String {
    let leaf = p.source.rsplit(['/', '\\']).next().unwrap_or("");
    if leaf.is_empty() || leaf.starts_with('.') || crate::migration::validate_names([leaf]).is_err()
    {
        "project".into()
    } else {
        leaf.to_owned()
    }
}

fn plan(
    folder: &Path,
    tokens: &[String],
    projects: &BTreeMap<String, (String, Project)>,
) -> Result<Value, String> {
    let mut local = Vec::new();
    scan(folder, &mut local, 5);
    let mut reserved = BTreeSet::new();
    let mut rows = Vec::new();
    for token in tokens {
        let (_, project) = projects
            .get(token)
            .ok_or("Workspace changed. Refresh the workspace list.")?;
        let mut found = local.iter().filter(|l| matches(project, l));
        let first = found.next();
        if found.next().is_some() || project.key().is_none() {
            rows.push(json!({"token":token,"manual":true}));
            continue;
        }
        if let Some(repo) = first {
            rows.push(json!({"token":token,"path":repo.source,"link":true}));
            continue;
        }
        let base = folder_name(project);
        let mut path = None;
        for n in 1..=1000 {
            let leaf = if n == 1 {
                base.clone()
            } else {
                format!("{base}-{n}")
            };
            let candidate = folder.join(&leaf);
            if matches!(fs::symlink_metadata(&candidate),Err(e) if e.kind()==std::io::ErrorKind::NotFound)
                && reserved.insert(leaf.to_lowercase())
            {
                path = Some(candidate);
                break;
            }
        }
        if let Some(path) = path {
            rows.push(json!({"token":token,"path":git_path_name(&path).map_err(|e|e.to_string())?,"link":false}));
        } else {
            rows.push(json!({"token":token,"manual":true}));
        }
    }
    Ok(json!({"folder":git_path_name(folder).map_err(|e|e.to_string())?,"rows":rows}))
}

fn restore_one(
    home: &Path,
    config: &AutoSyncConfig,
    folder: &Path,
    choice: &Choice,
    projects: &BTreeMap<String, (String, Project)>,
    state: &mut LocalSyncState,
) -> Result<(), String> {
    let (device, project) = projects
        .get(&choice.token)
        .ok_or("Workspace changed. Refresh the workspace list.")?;
    if project.origin.is_none() || !choice.path.is_absolute() {
        return Err("Invalid workspace metadata.".into());
    }
    let path = if choice.link {
        let path = choice.path.canonicalize().map_err(|e| e.to_string())?;
        if !path.starts_with(folder)
            || !candidate(&path).is_some_and(|repo| matches(project, &repo))
        {
            return Err("Repository identity changed.".into());
        }
        path
    } else {
        let name = choice
            .path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or("Invalid workspace metadata.")?;
        crate::migration::validate_names([name]).map_err(|e| e.to_string())?;
        if name.starts_with('.')
            || choice
                .path
                .parent()
                .and_then(|p| p.canonicalize().ok())
                .as_deref()
                != Some(folder)
        {
            return Err("Choose a new folder for the restore".into());
        }
        restore::clone(project, &folder.join(name), None, None, config, home)?
    };
    let key = link_key(config, device, project);
    let previous = state.workspace_links.insert(key.clone(), path.clone());
    if let Err(e) = save_state(&state_path(&config_path(home)), state) {
        state.workspace_links.remove(&key);
        if let Some(old) = previous {
            state.workspace_links.insert(key, old);
        }
        return Err(format!(
            "Could not save workspace link for {}: {e}",
            path.display()
        ));
    }
    Ok(())
}

pub fn execute(
    home: &Path,
    config: &AutoSyncConfig,
    request: Batch,
    mut progress: impl FnMut(usize),
) -> Result<Value, String> {
    let (folder, wanted) = match &request {
        Batch::Plan { folder, tokens } => (folder, tokens.iter().collect::<BTreeSet<_>>()),
        Batch::Apply { folder, items } => {
            let tokens = items.iter().map(|i| &i.token).collect::<BTreeSet<_>>();
            if tokens.len() != items.len() {
                return Err("Invalid workspace metadata.".into());
            }
            (folder, tokens)
        }
    };
    if !config.has_destination() || !folder.is_absolute() || !folder.is_dir() || wanted.is_empty() {
        return Err("Choose an existing projects folder.".into());
    }
    let folder = folder.canonicalize().map_err(|e| e.to_string())?;
    let file = state_path(&config_path(home));
    let _guard = if matches!(request, Batch::Apply { .. }) {
        Some(lock_state(&file)?)
    } else {
        None
    };
    let mut selected = BTreeMap::new();
    super::super::incoming::visit_peers(home, config, |device, index| {
        if device.is_empty() || sanitize_device_id(&device) != device {
            return Err("Invalid workspace device.".into());
        }
        for project in projects(&index, config)? {
            let id = token(config, &device, &project, &index);
            if wanted.contains(&id) {
                selected.insert(id, (device.clone(), project));
            }
        }
        Ok(())
    })?;
    match request {
        Batch::Plan { tokens, .. } => plan(&folder, &tokens, &selected),
        Batch::Apply { items, .. } => {
            let mut state = read_state(&file)?;
            let mut results = vec![];
            for (i, choice) in items.iter().enumerate() {
                progress(i);
                let error = restore_one(home, config, &folder, choice, &selected, &mut state).err();
                results.push(json!({"token":choice.token,"error":error}));
            }
            Ok(json!(results))
        }
    }
}

/// Scripted clients have no open overview. Discover unlinked projects and
/// build the same folder plan with a single read of the peer indexes.
pub fn preview_unlinked(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
    folder: &Path,
) -> Result<Value, String> {
    if !config.has_destination() {
        return Err("Configure a sync destination first.".into());
    }
    if !folder.is_dir() {
        return Err("Choose an existing projects folder.".into());
    }
    let folder = folder.canonicalize().map_err(|e| e.to_string())?;
    let state = read_state(&state_path(&config_path(home)))?;
    let locals = local(home, roots, config)?;
    let mut selected = BTreeMap::new();
    let mut summaries = BTreeMap::new();
    super::super::incoming::visit_peers(home, config, |device, index| {
        for project in projects(&index, config)? {
            if matching(home, &index, &project, config, &state, &device, &locals).is_some() {
                continue;
            }
            let key = token(config, &device, &project, &index);
            summaries.insert(
                key.clone(),
                peer_summary(config, &device, &index, &project, None),
            );
            selected.insert(key, (device.clone(), project));
        }
        Ok(())
    })?;
    let tokens: Vec<_> = selected.keys().cloned().collect();
    let mut report = plan(&folder, &tokens, &selected)?;
    for (row, key) in report["rows"]
        .as_array_mut()
        .ok_or("Invalid workspace plan.")?
        .iter_mut()
        .zip(tokens)
    {
        row["project"] = summaries.remove(&key).ok_or("Invalid workspace plan.")?;
    }
    Ok(report)
}
