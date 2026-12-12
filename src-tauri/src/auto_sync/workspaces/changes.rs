//! A one-shot snapshot. Automatic sync never reads a working diff.
use super::*;
use crate::agents::parts;

const LIMIT: usize = 32 * 1024 * 1024;
#[derive(Serialize, Deserialize)]
struct Snapshot {
    staged: String,
    unstaged: String,
    extras: BTreeMap<String, String>,
}

fn names(repo: &Path, args: &[&str]) -> Result<Vec<String>, String> {
    let out = git(repo, args)?;
    Ok(out.split_terminator('\0').map(String::from).collect())
}

struct Preview {
    raw: Vec<u8>,
    files: Vec<String>,
    untracked: Vec<String>,
}

fn snapshot(repo: &Path, head: &str, selected: &[String]) -> Result<Preview, String> {
    if !git(repo, &["ls-files", "-u"])?.is_empty() {
        return Err("Resolve Git merge conflicts before exporting".into());
    }
    if workspace_git(repo, &["ls-files", "--stage", "-z"])
        .map_err(|e| e.to_string())?
        .split(|b| *b == 0)
        .any(|line| line.starts_with(b"160000 "))
    {
        return Err("Projects with Git submodules cannot yet be restored".into());
    }
    let mut files = names(repo, &["diff", "--cached", "--name-only", "-z", head])?;
    files.extend(names(repo, &["diff", "--name-only", "-z"])?);
    files.sort();
    files.dedup();
    let untracked = names(repo, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    let mut extras = BTreeMap::new();
    let mut total = 0;
    for name in selected {
        if !untracked.contains(name) {
            return Err("Untracked selection changed. Preview again.".into());
        }
        let path = crate::agents::disk_file(repo, name).map_err(|e| e.to_string())?;
        let bytes = super::super::mirror_file::read_limited(&path, (LIMIT - total) as u64)
            .map_err(|e| e.to_string())?;
        total += bytes.len();
        extras.insert(name.clone(), STANDARD.encode(bytes));
    }
    let diff = |args: &[&str]| -> Result<String, String> {
        let mut options = vec![
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--binary",
            "--full-index",
            "--no-color",
            "--src-prefix=a/",
            "--dst-prefix=b/",
            "--ignore-submodules=all",
        ];
        options.extend_from_slice(args);
        let patch = workspace_git(repo, &options).map_err(|e| e.to_string())?;
        if patch.len() > LIMIT {
            return Err("Workspace changes exceed 32 MiB.".into());
        }
        Ok(STANDARD.encode(patch))
    };
    let data = Snapshot {
        staged: diff(&["--cached", head])?,
        unstaged: diff(&[])?,
        extras,
    };
    let raw = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
    if raw.len() > LIMIT {
        return Err("Workspace changes exceed 32 MiB.".into());
    }
    Ok(Preview {
        raw,
        files,
        untracked,
    })
}

pub(super) fn publish(
    home: &Path,
    config: &AutoSyncConfig,
    root: &Path,
    selected: &[String],
    approved: Option<&str>,
) -> Result<Value, String> {
    if !config.shares_workspaces() {
        return Err("Enable workspace sharing on this device first.".into());
    }
    let repo = root.canonicalize().map_err(|e| e.to_string())?;
    let project = candidate(&repo).ok_or("Choose the root of an existing Git checkout.")?;
    let Preview {
        raw,
        files,
        untracked,
    } = snapshot(&repo, &project.head, selected)?;
    let digest = sha256_hex(&raw);
    let plan = sha256_hex(&serde_json::to_vec(&(config, project.version(), &digest)).unwrap());
    if approved.is_none() {
        return Ok(json!({
            "plan": plan,
            "files": files,
            "untracked": untracked,
            "bytes": raw.len(),
            "encrypted": recipient(config).is_some(),
            "head": project.head
        }));
    }
    if approved != Some(&plan) || Project::read(&repo)?.version() != project.version() {
        return Err("Workspace changed. Preview again.".into());
    }
    if files.is_empty() && selected.is_empty() {
        return Err("No changes selected.".into());
    }
    let id = sanitize_device_id(&config.device_id);
    let _guard = lock_state(&state_path(&config_path(home)))?;
    let cancel = AtomicBool::new(false);
    let (root, _mirror) = transport::open_sync_transport(home, &config.transport, &cancel)?;
    let device = root.join("devices").join(&id);
    let index_path = device.join("index.json");
    let mut index: DeviceIndex = serde_json::from_slice(
        &fs::read(&index_path).map_err(|_| "Sync sessions before sharing changes.")?,
    )
    .map_err(|e| e.to_string())?;
    let dest = recipient(config);
    let recipient_id = dest.map(|key| sha256_hex(key.as_bytes()));
    // The sender may have only a public key. Verify that this exact base was
    // already advertised without decrypting the catalog or changing its links.
    if !index.workspaces.as_ref().is_some_and(|catalog| {
        catalog.versions.contains(&project.version()) && catalog.recipient_id == recipient_id
    }) {
        return Err("Sync sessions before sharing changes.".into());
    }
    let payload = if let Some(key) = dest {
        encrypt_bytes(&raw, key)?
    } else {
        raw
    };
    let file = sha256_hex(&payload);
    super::super::atomic_write(&device.join("workspace-changes").join(&file), &payload)?;
    index.changes.insert(
        project.version(),
        ChangeRef {
            recipient_id,
            digest: file,
            encrypted: dest.is_some(),
            bytes: payload.len(),
        },
    );
    index.updated_at = super::super::unix_now();
    super::super::publish::save_index(&index_path, &index)?;
    if let SyncTransport::Git { branch, .. } = &config.transport {
        transport::commit_and_push_device(
            &root,
            &id,
            branch,
            "Share selected workspace changes",
            &cancel,
        )?;
    }
    Ok(json!({"shared":true,"head":project.head,"bytes":payload.len()}))
}

pub(super) fn apply(
    device: &Path,
    change: &ChangeRef,
    config: &AutoSyncConfig,
    repo: &Path,
    scratch: &Path,
) -> Result<(), String> {
    if change.digest.len() != 64 || !change.digest.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid workspace changes.".into());
    }
    let data = super::super::mirror_file::read_limited(
        &device.join("workspace-changes").join(&change.digest),
        (LIMIT + 1024 * 1024) as u64,
    )
    .map_err(|e| e.to_string())?;
    if data.len() != change.bytes || sha256_hex(&data) != change.digest {
        return Err("Workspace changes failed verification.".into());
    }
    let snapshot: Snapshot = serde_json::from_slice(&decode(data, change.encrypted, config)?)
        .map_err(|e| e.to_string())?;
    for (name, encoded, staged) in [
        ("staged.diff", snapshot.staged, true),
        ("unstaged.diff", snapshot.unstaged, false),
    ] {
        if encoded.is_empty() {
            continue;
        }
        let patch = scratch.join(name);
        fs::write(&patch, STANDARD.decode(encoded).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let path = git_path_name(&patch).map_err(|e| e.to_string())?;
        let mut args = vec!["apply", "--whitespace=nowarn"];
        if staged {
            args.push("--index");
        }
        args.extend(["--", &path]);
        git(repo, &args)?;
    }
    crate::migration::validate_names(snapshot.extras.keys().map(String::as_str))
        .map_err(|e| e.to_string())?;
    for (name, encoded) in snapshot.extras {
        use std::io::Write;
        let mut dest = repo.to_owned();
        let components = parts(&name).map_err(|e| e.to_string())?;
        for part in &components[..components.len() - 1] {
            dest.push(part);
            if let Ok(meta) = fs::symlink_metadata(&dest) {
                if !meta.is_dir() || meta.is_symlink() {
                    return Err("Unsafe workspace path.".into());
                }
            } else {
                fs::create_dir(&dest).map_err(|e| e.to_string())?;
            }
        }
        let bytes = STANDARD.decode(encoded).map_err(|e| e.to_string())?;
        fs::File::create_new(dest.join(components.last().unwrap()))
            .and_then(|mut f| f.write_all(&bytes))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}
