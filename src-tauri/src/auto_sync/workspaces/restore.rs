use super::*;

fn checkout(project: &Project, repo: &Path, local: Option<&Path>) -> Result<(), String> {
    let remote = project.origin.as_deref();
    let source = match local {
        Some(path) => {
            if !candidate(path).is_some_and(|p| matches(project, &p)) {
                return Err("Repository identity changed.".into());
            }
            git_path_name(path).map_err(|e| e.to_string())?
        }
        None => remote
            .ok_or("This workspace has no portable Git remote.")?
            .to_owned(),
    };
    let mut cmd = transport::sync_git_command();
    if local.is_none() {
        cmd.args([
            "-c",
            "protocol.file.allow=never",
            "-c",
            "protocol.ext.allow=never",
        ]);
    }
    let result = cmd
        .args([
            "clone",
            "--no-checkout",
            "--no-local",
            "--template=",
            "--no-recurse-submodules",
            "--",
            &source,
        ])
        .arg(git_path_name(repo).map_err(|e| e.to_string())?)
        .output()
        .map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err(format!(
            "Workspace clone failed: {}",
            String::from_utf8_lossy(&result.stderr).trim()
        ));
    }
    if local.is_some() {
        if let Some(url) = remote {
            git(repo, &["remote", "set-url", "origin", url])?;
        } else {
            git(repo, &["remote", "remove", "origin"])?;
        }
    }
    let tree = git(repo, &["ls-tree", "-r", "--name-only", "-z", &project.head]).map_err(|_| {
        "The workspace commit is unavailable. Push it to the original repository first."
    })?;
    crate::migration::validate_names(tree.split_terminator('\0')).map_err(|e| e.to_string())?;
    git(repo, &["checkout", "--detach", &project.head])?;
    if !project.branch.is_empty() {
        if project.branch.starts_with('-') || project.branch == "HEAD" {
            return Err("Invalid Git branch name".into());
        }
        git(
            repo,
            &[
                "check-ref-format",
                &format!("refs/heads/{}", project.branch),
            ],
        )?;
        git(repo, &["switch", "-C", &project.branch, &project.head])?;
    }
    Ok(())
}

pub(super) fn clone(
    project: &Project,
    dest: &Path,
    from: Option<&Path>,
    patch: Option<(&Path, &ChangeRef)>,
    config: &AutoSyncConfig,
    home: &Path,
) -> Result<PathBuf, String> {
    if !dest.is_absolute() || fs::symlink_metadata(dest).is_ok() {
        return Err("Choose a new folder for the restore".into());
    }
    let parent = dest.parent().ok_or("Choose a new folder for the restore")?;
    // Never place a clone where a later sync can reset or publish it.
    let canonical_parent = parent.canonicalize().map_err(|e| e.to_string())?;
    let default_clone = super::super::default_clone_dir(home);
    let mirror = match &config.transport {
        SyncTransport::Git { local_clone, .. } if local_clone.as_os_str().is_empty() => {
            &default_clone
        }
        SyncTransport::Git { local_clone, .. } => local_clone,
        SyncTransport::Folder { path } => path,
    };
    if mirror
        .canonicalize()
        .is_ok_and(|path| canonical_parent.starts_with(path))
        || canonical_parent
            .iter()
            .any(|c| c.eq_ignore_ascii_case(".git"))
    {
        return Err("Choose a folder outside Git metadata and the sync destination.".into());
    }
    let temp = tempfile::tempdir_in(parent).map_err(|e| e.to_string())?;
    let repo = temp.path().join("project");
    checkout(project, &repo, from)?;
    if let Some((device, change)) = patch {
        changes::apply(device, change, config, &repo, temp.path())?;
    }
    if fs::symlink_metadata(dest).is_ok() {
        return Err("The destination already exists. Choose a new directory.".into());
    }
    fs::rename(repo, dest).map_err(|e| e.to_string())?;
    dest.canonicalize().map_err(|e| e.to_string())
}
