//! Local mirrors, Git publication and shared-folder connectivity.
use super::{
    default_clone_dir, sanitize_device_id, state::DirLock, AutoSyncConfig, ConnectionTestResult,
    DeviceIndex, SyncTransport,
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
        } if local_clone.join(".git").exists() => {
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

fn sync_git_command() -> Command {
    let mut git = background_command("git");
    git.env("GIT_TERMINAL_PROMPT", "0")
        .stdin(std::process::Stdio::null());
    git
}

fn run_git_cancellable(dir: &Path, args: &[&str], cancel: &AtomicBool) -> Result<String, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    let mut child = sync_git_command()
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        // Each sync batch can invoke Git maintenance. Keep those background jobs
        // out of sync and limit the delta search used by the foreground push.
        .args([
            "-c",
            "core.autocrlf=false",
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
    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let status = loop {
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

    if !status.success() {
        let stderr = String::from_utf8_lossy(&stderr_bytes).trim().to_owned();
        let stdout = String::from_utf8_lossy(&stdout_bytes).trim().to_owned();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!("git {} failed: {detail}", args.join(" ")));
    }
    Ok(String::from_utf8_lossy(&stdout_bytes).trim().to_owned())
}

fn run_git(dir: &Path, args: &[&str]) -> Result<String, String> {
    let never = AtomicBool::new(false);
    run_git_cancellable(dir, args, &never)
}

fn prepare_git_workspace(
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
    if !local_clone.join(".git").exists() {
        if let Some(parent) = local_clone.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("Could not create clone parent directory: {error}"))?;
        }
        let parent = local_clone.parent().unwrap_or_else(|| Path::new("."));
        run_git_cancellable(
            parent,
            &["clone", repo_url, &local_clone.to_string_lossy()],
            cancel,
        )
        .map_err(|error| format!("Could not clone sync repository: {error}"))?;
        // Checkout or create target branch.
        if run_git(local_clone, &["rev-parse", "--verify", branch]).is_ok() {
            let _ = run_git(local_clone, &["checkout", branch]);
        } else if run_git(
            local_clone,
            &["rev-parse", "--verify", &format!("origin/{branch}")],
        )
        .is_ok()
        {
            let _ = run_git(
                local_clone,
                &["checkout", "-b", branch, &format!("origin/{branch}")],
            );
        } else {
            let _ = run_git(local_clone, &["checkout", "-B", branch]);
        }
        return Ok(());
    }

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

    let _ = run_git(local_clone, &["config", "core.autocrlf", "false"]);
    let _ = run_git(local_clone, &["remote", "set-url", "origin", repo_url]);
    // Clean any uncommitted leftovers from an earlier interrupted run so they never bloat the next batch.
    if run_git(local_clone, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        let _ = run_git(local_clone, &["reset", "--hard", "HEAD"]);
    }
    let _ = run_git(local_clone, &["clean", "-fd", "--", "devices"]);

    run_git_cancellable(local_clone, &["fetch", "--prune", "origin"], cancel)?;
    if cancel.load(Ordering::Relaxed) {
        return Err("Sync cancelled.".into());
    }
    if run_git(
        local_clone,
        &["rev-parse", "--verify", &format!("origin/{branch}")],
    )
    .is_ok()
    {
        // Always align the mirror clone to origin/<branch> so an unpushed commit left behind
        // by an abrupt app restart/crash never blocks future small-batch pushes.
        run_git(
            local_clone,
            &["checkout", "-B", branch, &format!("origin/{branch}")],
        )?;
        let _ = run_git(local_clone, &["clean", "-fd", "--", "devices"]);
    } else if run_git(local_clone, &["rev-parse", "--verify", "HEAD"]).is_ok() {
        // Remote branch does not exist yet, so any local HEAD is from a failed/aborted initial push.
        // Drop the stale local branch and leftover files so the next push starts cleanly in small batches.
        let _ = run_git(local_clone, &["update-ref", "-d", "HEAD"]);
        let _ = run_git(local_clone, &["rm", "-rf", "--cached", "."]);
        let _ = run_git(local_clone, &["clean", "-fd", "--", "devices"]);
    }
    Ok(())
}

pub(super) fn open_sync_transport(
    home: &Path,
    transport: &SyncTransport,
    cancel: &AtomicBool,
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
            prepare_git_workspace(repo_url, branch, &clone_dir, cancel)?;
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
                let _ = run_git(sync_root, &["clean", "-fd", "--", "devices"]);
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
            let url = repo_url.trim();
            if url.is_empty() {
                return Err("Git repository URL is empty.".into());
            }
            let output = sync_git_command()
                .args(["ls-remote", "--heads", url])
                .output()
                .map_err(|error| format!("Failed to run git ls-remote: {error}"))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                return Err(if stderr.is_empty() {
                    "Could not reach Git repository (check URL, SSH key, or credentials).".into()
                } else {
                    format!("Could not reach Git repository: {stderr}")
                });
            }
            let stdout = String::from_utf8_lossy(&output.stdout);
            let target_ref = format!("refs/heads/{}", branch.trim());
            let branch_exists = stdout.lines().any(|line| line.ends_with(&target_ref));
            let clone_dir = if local_clone.as_os_str().is_empty() {
                default_clone_dir(home)
            } else {
                local_clone.clone()
            };
            let remote_devices = list_remote_devices(&clone_dir, &self_id);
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

#[cfg(test)]
mod tests {
    use super::*;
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
