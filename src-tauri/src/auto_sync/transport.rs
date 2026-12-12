//! Local mirrors, Git publication and shared-folder connectivity.
use super::{
    default_clone_dir, sanitize_device_id, state::DirLock, AutoSyncConfig, AutoSyncProgress,
    ConnectionTestResult, DeviceIndex, SyncTransport,
};
use crate::background_command;
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

pub(super) fn devices_dir(root: &Path) -> Result<PathBuf, String> {
    let dir = root.join("devices");
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not initialize devices directory: {error}"))?;
    Ok(dir)
}

// Call only after opening and locking the transport. Previews use the confirmed remote index.
pub(super) fn device_index(devices: &Path, device_id: &str) -> DeviceIndex {
    fs::read_to_string(devices.join(device_id).join("index.json"))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub(super) fn read_sync_index(config: &AutoSyncConfig, device_id: &str) -> DeviceIndex {
    let configured = config.has_destination();
    let index_path = format!("devices/{device_id}/index.json");
    let index = match &config.transport {
        _ if !configured => None,
        SyncTransport::Folder { path } => fs::read_to_string(path.join(&index_path)).ok(),
        SyncTransport::Git {
            branch,
            local_clone,
            repo_url,
        } if local_clone.join(".git").exists()
            && verify_worktree(local_clone, &AtomicBool::new(false)).is_ok() =>
        {
            // A cancelled push can leave a newer index in the working tree.
            let origin = run_git(local_clone, &["config", "--get", "remote.origin.url"]).ok();
            let remote_index = format!("refs/remotes/origin/{branch}:{index_path}");
            origin
                .filter(|origin| origin == repo_url.trim())
                .and_then(|_| run_git(local_clone, &["show", &remote_index]).ok())
        }
        SyncTransport::Git { .. } => None,
    };
    index
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

pub(super) fn sync_git_command() -> Command {
    let mut git = background_command("git");
    // The temporary checkout plus a Claude project key can exceed MAX_PATH.
    // Pass this before the subcommand so clone's initial checkout also sees it.
    #[cfg(windows)]
    git.args(["-c", "core.longpaths=true"]);
    // Manifests hash exact bytes, including during the initial repair checkout.
    git.args(["-c", "core.autocrlf=false"])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(std::process::Stdio::null());
    git
}

pub(super) fn run_git_cancellable(
    dir: &Path,
    args: &[&str],
    cancel: &AtomicBool,
) -> Result<String, String> {
    run_git_progress(dir, args, cancel, &mut |_| {})
}

fn run_git_progress(
    dir: &Path,
    args: &[&str],
    cancel: &AtomicBool,
    emit: &mut dyn FnMut(AutoSyncProgress),
) -> Result<String, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let mut child = sync_git_command()
        .env("LC_ALL", "C")
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        // Each sync batch can invoke Git maintenance. Keep those background jobs
        // out of sync and limit the delta search used by the foreground push.
        .args([
            "-c",
            "maintenance.auto=false",
            "-c",
            "gc.auto=0",
            "-c",
            "pack.threads=1",
            "-c",
            "pack.windowMemory=32m",
            "-c",
            "pack.deltaCacheSize=16m",
            "-c",
            "core.bigFileThreshold=16m",
        ])
        .args(args)
        .current_dir(dir)
        .spawn()
        .map_err(|error| format!("Failed to run git {}: {error}", args.join(" ")))?;

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });
    let (tx, rx) = std::sync::mpsc::channel();
    let stderr_handle = child
        .stderr
        .take()
        .map(|pipe| std::thread::spawn(move || super::git_progress::read(pipe, tx)));

    let mut drain = || {
        let mut events = rx.try_iter().peekable();
        while let Some(event) = events.next() {
            if events.peek().is_none_or(|next| next.stage != event.stage) {
                emit(event);
            }
        }
    };
    let status = loop {
        drain();
        if cancel.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            if let Some(h) = stdout_handle {
                let _ = h.join();
            }
            if let Some(h) = stderr_handle {
                let _ = h.join();
            }
            return Err("Sync cancelled.".into());
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "Failed while waiting for git {}: {error}",
                    args.join(" ")
                ));
            }
        }
    };

    let stdout_bytes = stdout_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();
    let stderr_bytes = stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    drain();
    if !status.success() {
        let stderr = String::from_utf8_lossy(&stderr_bytes).trim().to_owned();
        let stdout = String::from_utf8_lossy(&stdout_bytes).trim().to_owned();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("git {} failed: {detail}", args.join(" ")));
    }
    Ok(String::from_utf8_lossy(&stdout_bytes).trim().to_owned())
}

pub(super) fn run_git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let never = AtomicBool::new(false);
    run_git_cancellable(dir, args, &never)
}

pub(super) fn verify_worktree(local_clone: &Path, cancel: &AtomicBool) -> Result<(), String> {
    // A partial .git can make Git discover a parent checkout. Verify the
    // worktree root before changing remotes, resetting or cleaning files.
    let probe = run_git_cancellable(
        local_clone,
        &["rev-parse", "--is-inside-work-tree", "--show-prefix"],
        cancel,
    );
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    if probe.as_deref() != Ok("true") {
        let detail = probe
            .err()
            .unwrap_or_else(|| "Expected a Git worktree root.".into());
        return Err(format!(
            "Cannot verify the local Git sync folder. If this is a dedicated sync cache, quit ThreadTote, rename the folder as a backup, then restart and sync again. {} ({detail})",
            local_clone.display()
        ));
    }

    Ok(())
}

#[cfg(test)]
fn prepare_git_workspace(
    repo_url: &str,
    branch: &str,
    local_clone: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    prepare_with_progress(&mut |_| {}, repo_url, branch, local_clone, cancel)
}

fn prepare_with_progress(
    emit: &mut dyn FnMut(AutoSyncProgress),
    repo_url: &str,
    branch: &str,
    local_clone: &Path,
    cancel: &AtomicBool,
) -> Result<(), String> {
    if repo_url.trim().is_empty() {
        return Err("Git sync repository URL is not configured.".into());
    }
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    if branch.starts_with('-') || repo_url.starts_with('-') || branch.is_empty() {
        return Err("Invalid Git sync repository or branch.".into());
    }
    if !local_clone.join(".git").exists() {
        let tip = branch_tip_cancellable(repo_url, branch, cancel)?;
        if let Some(parent) = local_clone.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create clone parent directory: {error}"))?;
        }
        let parent = local_clone.parent().unwrap_or_else(|| Path::new("."));
        if tip.is_some() {
            emit(AutoSyncProgress {
                stage: "git_fetching".into(),
                ..Default::default()
            });
            run_git_progress(
                parent,
                &[
                    "clone",
                    "--progress",
                    "--depth=1",
                    "--single-branch",
                    "--no-tags",
                    "--no-local",
                    "--branch",
                    branch,
                    "--",
                    repo_url,
                    &local_clone.to_string_lossy(),
                ],
                cancel,
                emit,
            )
            .map_err(|error| format!("Could not clone sync repository: {error}"))?;
        } else {
            // An unborn sync branch must not inherit another branch's data.
            fs::create_dir_all(local_clone).map_err(|e| e.to_string())?;
            if fs::read_dir(local_clone)
                .map_err(|e| e.to_string())?
                .next()
                .is_some()
            {
                return Err("The Git sync cache directory is not empty.".into());
            }
            run_git_cancellable(local_clone, &["init", "-q", "-b", branch], cancel)?;
            run_git(
                local_clone,
                &["remote", "add", "-t", branch, "origin", repo_url],
            )?;
        }
        return Ok(());
    }

    verify_worktree(local_clone, cancel)?;
    let _ = run_git(local_clone, &["config", "core.autocrlf", "false"]);
    run_git(local_clone, &["remote", "set-url", "origin", repo_url])?;
    // Clean any uncommitted leftovers from an earlier interrupted run so they never bloat the next batch.
    if run_git(local_clone, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        let _ = run_git(local_clone, &["reset", "--hard", "HEAD"]);
    }
    let _ = run_git(
        local_clone,
        &["clean", "-fd", "--", "devices", super::cas::ROOT],
    );

    // Only the selected branch's current tree is used by sync. Keep the
    // tracking refspec aligned so push updates the confirmed preview too.
    let wanted = format!("+refs/heads/{branch}:refs/remotes/origin/{branch}");
    if run_git(local_clone, &["config", "--get", "remote.origin.fetch"]).as_deref() != Ok(&wanted) {
        run_git(
            local_clone,
            &["check-ref-format", &format!("refs/heads/{branch}")],
        )?;
        run_git(
            local_clone,
            &[
                "config",
                "--local",
                "--replace-all",
                "remote.origin.fetch",
                &wanted,
            ],
        )?;
    }
    emit(AutoSyncProgress {
        stage: "git_fetching".into(),
        ..Default::default()
    });
    if let Err(error) = run_git_progress(
        local_clone,
        &[
            "fetch",
            "--depth=1",
            "--no-tags",
            "--progress",
            "origin",
            &wanted,
        ],
        cancel,
        emit,
    ) {
        if !error.contains("couldn't find remote ref")
            || branch_tip_cancellable(repo_url, branch, cancel)?.is_some()
        {
            return Err(error);
        }
        run_git(
            local_clone,
            &["update-ref", "-d", &format!("refs/remotes/origin/{branch}")],
        )?;
    }
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    if run_git(
        local_clone,
        &["rev-parse", "--verify", &format!("origin/{branch}")],
    )
    .is_ok()
    {
        emit(AutoSyncProgress {
            stage: "git_checkout".into(),
            ..Default::default()
        });
        // Always align the mirror clone to origin/<branch> so an unpushed commit left behind
        // by an abrupt app restart/crash never blocks future small-batch pushes.
        run_git_progress(
            local_clone,
            &[
                "checkout",
                "--progress",
                "-B",
                branch,
                &format!("origin/{branch}"),
            ],
            cancel,
            emit,
        )?;
        let _ = run_git(
            local_clone,
            &["clean", "-fd", "--", "devices", super::cas::ROOT],
        );
    } else {
        // Start a new branch without inheriting a previously selected branch's files.
        run_git(
            local_clone,
            &["symbolic-ref", "HEAD", &format!("refs/heads/{branch}")],
        )?;
        run_git(local_clone, &["update-ref", "-d", "HEAD"])?;
        run_git(local_clone, &["read-tree", "--empty"])?;
        run_git(
            local_clone,
            &["clean", "-fd", "--", "devices", super::cas::ROOT],
        )?;
    }
    Ok(())
}

pub(super) fn open_sync_transport(
    home: &Path,
    transport: &SyncTransport,
    cancel: &AtomicBool,
) -> Result<(PathBuf, DirLock), String> {
    open_with_progress(home, transport, cancel, &mut |_| {})
}

pub(super) fn open_with_progress(
    home: &Path,
    transport: &SyncTransport,
    cancel: &AtomicBool,
    emit: &mut dyn FnMut(AutoSyncProgress),
) -> Result<(PathBuf, DirLock), String> {
    match transport {
        SyncTransport::Folder { path } => {
            if path.as_os_str().is_empty() {
                return Err("Shared folder path is empty.".into());
            }
            Ok((path.clone(), DirLock::acquire(path)?))
        }
        SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } => {
            let clone_dir = if local_clone.as_os_str().is_empty() {
                default_clone_dir(home)
            } else {
                local_clone.clone()
            };
            // Existing mirrors need protection before fetch, checkout and reset.
            // A first clone needs an empty destination, so acquire its lock after cloning.
            let existing_lock = if clone_dir.join(".git").exists() {
                Some(DirLock::acquire(&clone_dir)?)
            } else {
                None
            };
            prepare_with_progress(emit, repo_url, branch, &clone_dir, cancel)?;
            let lock = match existing_lock {
                Some(lock) => lock,
                None => DirLock::acquire(&clone_dir)?,
            };
            Ok((clone_dir, lock))
        }
    }
}

pub(super) fn commit_and_push_device(
    sync_root: &Path,
    device_id: &str,
    branch: &str,
    message: &str,
    cancel: &AtomicBool,
) -> Result<(), String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let rel_device = format!("devices/{device_id}");
    run_git_cancellable(sync_root, &["add", "--", &rel_device], cancel)?;
    let status = run_git(sync_root, &["status", "--porcelain", "--", &rel_device])?;
    if !status.is_empty() {
        let prev_head = run_git(sync_root, &["rev-parse", "--verify", "HEAD"]).ok();
        if run_git(sync_root, &["config", "user.name"]).is_err() {
            run_git(
                sync_root,
                &[
                    "-c",
                    "user.name=ThreadTote",
                    "-c",
                    "user.email=threadtote@local",
                    "commit",
                    "-m",
                    message,
                ],
            )?;
        } else {
            run_git(sync_root, &["commit", "-m", message])?;
        }
        if let Err(err) = run_git_cancellable(sync_root, &["push", "-u", "origin", branch], cancel)
        {
            // Roll back the unpushed batch commit so a cancelled or failed push never leaves a bloated commit behind.
            if let Some(head) = prev_head {
                let _ = run_git(sync_root, &["reset", "--hard", &head]);
            } else {
                let _ = run_git(sync_root, &["update-ref", "-d", "HEAD"]);
                let _ = run_git(sync_root, &["rm", "-rf", "--cached", "."]);
                let _ = run_git(
                    sync_root,
                    &["clean", "-fd", "--", "devices", super::cas::ROOT],
                );
            }
            return Err(err);
        }
    }
    Ok(())
}

fn list_remote_devices(sync_root: &Path, self_device_id: &str) -> Vec<String> {
    let devices_dir = sync_root.join("devices");
    let Ok(entries) = fs::read_dir(&devices_dir) else {
        return Vec::new();
    };
    let mut devices = Vec::new();
    for entry in entries.flatten() {
        if entry.path().is_dir() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name != self_device_id && entry.path().join("index.json").is_file() {
                devices.push(name);
            }
        }
    }
    devices.sort();
    devices
}

pub fn test_connection(
    home: &Path,
    config: &AutoSyncConfig,
) -> Result<ConnectionTestResult, String> {
    let self_id = sanitize_device_id(&config.device_id);
    match &config.transport {
        SyncTransport::Folder { path } => {
            if path.as_os_str().is_empty() {
                return Err("Shared folder path is empty.".into());
            }
            fs::create_dir_all(path).map_err(|error| {
                format!("Cannot access shared folder {}: {error}", path.display())
            })?;
            let probe = path.join(format!(".threadtote-probe-{}", std::process::id()));
            fs::write(&probe, b"ok")
                .map_err(|error| format!("Shared folder is not writable: {error}"))?;
            let _ = fs::remove_file(&probe);
            let remote_devices = list_remote_devices(path, &self_id);
            let detail = if remote_devices.is_empty() {
                format!("Folder is readable and writable ({}).", path.display())
            } else {
                format!(
                    "Folder is readable and writable; found {} other device(s): {}.",
                    remote_devices.len(),
                    remote_devices.join(", ")
                )
            };
            Ok(ConnectionTestResult {
                ok: true,
                transport: "folder".into(),
                detail,
                remote_devices,
            })
        }
        SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } => {
            let view = remote_tree(home, repo_url, branch, local_clone)?;
            let branch_exists = view.is_some();
            let remote_devices = match view {
                Some(tree) => tree.devices(&self_id)?,
                None => Vec::new(),
            };
            let detail = if branch_exists {
                format!(
                    "Connected to Git repository; branch '{}' exists.",
                    branch.trim()
                )
            } else {
                format!(
                    "Connected to Git repository; branch '{}' will be created on first push.",
                    branch.trim()
                )
            };
            Ok(ConnectionTestResult {
                ok: true,
                transport: "git".into(),
                detail,
                remote_devices,
            })
        }
    }
}

// A preview must never reset, clean or check out the working mirror.
pub(super) struct RemoteTree {
    root: PathBuf,
    pub(super) revision: String,
    _temporary: Option<tempfile::TempDir>,
}

impl RemoteTree {
    pub(super) fn devices(&self, own: &str) -> Result<Vec<String>, String> {
        let paths = run_git(
            &self.root,
            &[
                "ls-tree",
                "-r",
                "--name-only",
                &self.revision,
                "--",
                "devices",
            ],
        )?;
        Ok(paths
            .lines()
            .filter_map(|path| {
                let device = path.strip_prefix("devices/")?.strip_suffix("/index.json")?;
                (device != own && !device.is_empty() && sanitize_device_id(device) == device)
                    .then(|| device.to_owned())
            })
            .collect())
    }

    pub(super) fn index(&self, device: &str) -> Result<DeviceIndex, String> {
        let text = run_git(
            &self.root,
            &[
                "show",
                &format!("{}:devices/{device}/index.json", self.revision),
            ],
        )?;
        serde_json::from_str(&text).map_err(|e| format!("Could not read remote sync index: {e}"))
    }
}

pub(super) fn branch_tip(url: &str, branch: &str) -> Result<Option<String>, String> {
    branch_tip_cancellable(url, branch, &AtomicBool::new(false))
}

fn branch_tip_cancellable(
    url: &str,
    branch: &str,
    cancel: &AtomicBool,
) -> Result<Option<String>, String> {
    if url.trim().is_empty() || url.starts_with('-') || branch.is_empty() || branch.starts_with('-')
    {
        return Err("Invalid Git sync repository or branch.".into());
    }
    let reference = format!("refs/heads/{branch}");
    if !sync_git_command()
        .args(["check-ref-format", &reference])
        .output()
        .map_err(|e| e.to_string())?
        .status
        .success()
    {
        return Err("Invalid Git branch name".into());
    }
    let output = run_git_cancellable(
        Path::new("."),
        &["ls-remote", "--heads", "--", url, &reference],
        cancel,
    )
    .map_err(|error| {
        if cancel.load(Ordering::Relaxed) {
            return "Sync cancelled.".into();
        }
        let detail = error
            .split_once(" failed: ")
            .map_or(error.as_str(), |(_, detail)| detail);
        format!("Could not reach Git repository: {detail}")
    })?;
    Ok(output
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .find(|(hash, name)| *name == reference && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(|(hash, _)| hash.to_owned()))
}

pub(super) fn remote_tree(
    home: &Path,
    url: &str,
    branch: &str,
    local_clone: &Path,
) -> Result<Option<RemoteTree>, String> {
    let Some(tip) = branch_tip(url, branch)? else {
        return Ok(None);
    };
    let cache = if local_clone.as_os_str().is_empty() {
        default_clone_dir(home)
    } else {
        local_clone.to_owned()
    };
    if cache.join(".git").is_dir()
        && verify_worktree(&cache, &AtomicBool::new(false)).is_ok()
        && run_git(&cache, &["config", "--get", "remote.origin.url"]).as_deref() == Ok(url)
        && run_git(
            &cache,
            &[
                "rev-parse",
                "--verify",
                &format!("refs/remotes/origin/{branch}"),
            ],
        )
        .as_deref()
            == Ok(&tip)
    {
        return Ok(Some(RemoteTree {
            root: cache,
            revision: tip,
            _temporary: None,
        }));
    }
    // Ask for the latest tree only. Git lazily fetches the index blobs we read.
    let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let output = sync_git_command()
        .current_dir(temp.path())
        .args([
            "clone",
            "--bare",
            "--depth=1",
            "--no-tags",
            "--filter=blob:none",
            "--single-branch",
            "--branch",
            branch,
            "--",
            url,
            "snapshot",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(format!(
            "Could not read remote sync index: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(Some(RemoteTree {
        root: temp.path().join("snapshot"),
        revision: run_git(&temp.path().join("snapshot"), &["rev-parse", "HEAD"])?,
        _temporary: Some(temp),
    }))
}

pub fn can_repair_git_cache(home: &Path, config: &AutoSyncConfig) -> bool {
    let SyncTransport::Git { local_clone, .. } = &config.transport else {
        return false;
    };
    let cache = default_clone_dir(home);
    if !config.has_destination()
        || (!local_clone.as_os_str().is_empty() && *local_clone != cache)
        || !fs::symlink_metadata(&cache).is_ok_and(|m| m.is_dir() && !m.is_symlink())
        || !fs::read_dir(&cache).is_ok_and(|mut entries| entries.next().is_some())
    {
        return false;
    }
    !cache.join(".git").exists() || verify_worktree(&cache, &AtomicBool::new(false)).is_err()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn long_claude_paths_survive_clone_repair_and_checkout() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let source = home.join("source");
        fs::create_dir(&source).unwrap();
        let relative = format!(
            "devices/sender/claude/sessions/projects/{}/00000000-0000-4000-8000-000000000001.jsonl",
            "workspace-".repeat(19)
        );
        assert!(relative.len() > 260);
        let file = source.join(&relative);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, "synthetic session").unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .current_dir(&source)
                .args([
                    "-c",
                    "core.longpaths=true",
                    "-c",
                    "user.name=Fixture",
                    "-c",
                    "user.email=fixture@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                ])
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["add", "devices"]);
        git(&["commit", "-qm", "seed"]);
        let repo_url = url::Url::from_file_path(&source).unwrap().to_string();
        let cache = default_clone_dir(home);
        let cancel = AtomicBool::new(false);
        let first = home.join("first-clone");
        prepare_git_workspace(&repo_url, "main", &first, &cancel).unwrap();
        assert_eq!(
            fs::read_to_string(first.join(&relative)).unwrap(),
            "synthetic session"
        );
        fs::create_dir_all(cache.join(".git")).unwrap();
        let config = AutoSyncConfig {
            transport: SyncTransport::Git {
                repo_url: repo_url.clone(),
                branch: "main".into(),
                local_clone: cache.clone(),
            },
            ..AutoSyncConfig::default_for_home(home)
        };
        let backup = super::super::repair_git_cache(home, &config).unwrap();
        assert!(backup.join(".git").exists());
        assert_eq!(
            fs::read_to_string(cache.join(&relative)).unwrap(),
            "synthetic session"
        );
        fs::write(&file, "updated").unwrap();
        git(&["commit", "-qam", "update"]);
        prepare_git_workspace(&repo_url, "main", &cache, &cancel).unwrap();
        assert_eq!(
            fs::read_to_string(cache.join(&relative)).unwrap(),
            "updated"
        );
        assert!(!Command::new("git")
            .current_dir(&cache)
            .args(["config", "--local", "--get", "core.longpaths"])
            .output()
            .unwrap()
            .status
            .success());
    }

    #[test]
    fn sync_git_overrides_expensive_mirror_pack_settings_without_persisting_them() {
        let dir = tempfile::tempdir().unwrap();
        let git = |args: &[&str]| {
            let output = Command::new("git")
                .current_dir(dir.path())
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        };
        git(&["init", "--quiet"]);
        git(&["config", "--local", "maintenance.auto", "true"]);
        git(&["config", "--local", "pack.threads", "8"]);

        for (key, expected) in [
            ("maintenance.auto", "false"),
            ("gc.auto", "0"),
            ("pack.threads", "1"),
            ("pack.windowMemory", "32m"),
            ("pack.deltaCacheSize", "16m"),
            ("core.bigFileThreshold", "16m"),
        ] {
            assert_eq!(
                run_git(dir.path(), &["config", "--get", key]).unwrap(),
                expected,
                "{key}"
            );
        }
        assert_eq!(
            git(&["config", "--local", "--get", "maintenance.auto"]),
            "true"
        );
        assert_eq!(git(&["config", "--local", "--get", "pack.threads"]), "8");
    }

    #[test]
    fn invalid_git_mirror_reports_recovery_before_fetch() {
        let dir = tempfile::tempdir().unwrap();
        let mirror = default_clone_dir(dir.path());
        fs::create_dir_all(mirror.join(".git")).unwrap();
        let err = prepare_git_workspace("unused.git", "main", &mirror, &AtomicBool::new(false))
            .unwrap_err();
        assert!(
            err.contains("git-sync-repo") && err.contains("rename"),
            "{err}"
        );

        run_git(dir.path(), &["init", "-q"]).unwrap();
        fs::create_dir_all(mirror.join("devices")).unwrap();
        let marker = mirror.join("devices/pending");
        fs::write(&marker, "pending").unwrap();
        let cancel = AtomicBool::new(false);
        let err = prepare_git_workspace("unused.git", "main", &mirror, &cancel).unwrap_err();
        assert!(err.contains("rename"), "{err}");
        assert!(marker.exists());

        let backup = mirror.with_extension("backup");
        fs::rename(&mirror, &backup).unwrap();
        run_git(dir.path(), &["init", "--bare", "-q", "remote.git"]).unwrap();
        let remote = dir.path().join("remote.git");
        for _ in 0..2 {
            prepare_git_workspace(&remote.to_string_lossy(), "main", &mirror, &cancel).unwrap();
        }
        assert!(backup.join("devices/pending").exists());
    }
}
