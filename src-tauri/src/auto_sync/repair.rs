//! Build a replacement beside the old mirror. Never clean the old checkout.
use super::{
    can_repair_git_cache, config_path, default_clone_dir, lock_state, state, state_path,
    transport::{branch_tip, run_git, sync_git_command, verify_worktree},
    AutoSyncConfig, SyncTransport,
};
use serde::Serialize;
use std::{
    fs,
    io::{BufRead, BufReader},
    path::{Path, PathBuf},
    process::Stdio,
    sync::atomic::AtomicBool,
};

#[derive(Debug, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case", tag = "stage", content = "percent")]
pub enum RepairProgress {
    Checking,
    Downloading,
    Receiving(u8),
    Resolving(u8),
    CheckingOut(u8),
    Verifying,
    Replacing,
}

fn git_progress(line: &str) -> Option<RepairProgress> {
    let (label, detail) = line.trim().split_once(':')?;
    let percent = detail
        .split_once('%')?
        .0
        .trim()
        .parse::<u8>()
        .ok()
        .filter(|n| *n <= 100)?;
    match label {
        "Receiving objects" => Some(RepairProgress::Receiving(percent)),
        "Resolving deltas" => Some(RepairProgress::Resolving(percent)),
        "Updating files" | "Checking out files" => Some(RepairProgress::CheckingOut(percent)),
        _ => None,
    }
}

fn clone_snapshot(
    parent: &Path,
    url: &str,
    branch: &str,
    emit: &mut impl FnMut(RepairProgress),
) -> Result<(), String> {
    let mut child = sync_git_command()
        .current_dir(parent)
        .env("LC_ALL", "C")
        .args([
            "clone",
            "--progress",
            "--depth=1",
            "--single-branch",
            "--no-tags",
            "--no-local",
            "--branch",
            branch,
            "--",
            url,
            "mirror",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let stream = BufReader::new(child.stderr.take().unwrap());
    let mut diagnostic = String::new();
    let mut last = None;
    // Git refreshes terminal progress using carriage returns, including on Windows.
    for chunk in stream.split(b'\r') {
        let chunk = match chunk {
            Ok(bytes) => bytes,
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(error.to_string());
            }
        };
        for line in String::from_utf8_lossy(&chunk).lines() {
            if let Some(progress) = git_progress(line) {
                if last != Some(progress) {
                    emit(progress);
                    last = Some(progress);
                }
            } else if !line.trim().is_empty() {
                if diagnostic.len() > 8192 {
                    diagnostic.clear();
                }
                diagnostic.push_str(line.trim());
                diagnostic.push('\n');
            }
        }
    }
    if !child.wait().map_err(|e| e.to_string())?.success() {
        return Err(format!(
            "Could not clone sync repository: {}",
            diagnostic.trim()
        ));
    }
    Ok(())
}

pub fn repair_git_cache(home: &Path, config: &AutoSyncConfig) -> Result<PathBuf, String> {
    repair_git_cache_with_progress(home, config, |_| {})
}

/// Only replace ThreadTote's default mirror, after a fresh clone has succeeded.
pub fn repair_git_cache_with_progress(
    home: &Path,
    config: &AutoSyncConfig,
    mut emit: impl FnMut(RepairProgress),
) -> Result<PathBuf, String> {
    let _lock = lock_state(&state_path(&config_path(home)))?;
    let SyncTransport::Git {
        repo_url, branch, ..
    } = &config.transport
    else {
        return Err("Git sync is not configured.".into());
    };
    if !can_repair_git_cache(home, config) {
        return Err("Only a damaged default Git cache can be repaired.".into());
    }
    let cache = default_clone_dir(home);
    let parent = cache.parent().unwrap();
    let lock = cache.join(".threadtote.lock");
    if lock.exists() && !state::is_stale_lock(&lock) {
        return Err("Another ThreadTote sync is already running for this destination.".into());
    }
    emit(RepairProgress::Checking);
    let branch_exists = branch_tip(repo_url, branch)?.is_some();
    let temp = tempfile::tempdir_in(parent).map_err(|e| e.to_string())?;
    let fresh = temp.path().join("mirror");
    if branch_exists {
        emit(RepairProgress::Downloading);
        clone_snapshot(temp.path(), repo_url, branch, &mut emit)?;
    } else {
        // Do not download another branch when the configured branch is new.
        fs::create_dir(&fresh).map_err(|e| e.to_string())?;
        run_git(&fresh, &["init", "-q", "-b", branch])?;
        run_git(&fresh, &["remote", "add", "origin", repo_url])?;
    }
    emit(RepairProgress::Verifying);
    verify_worktree(&fresh, &AtomicBool::new(false))?;
    if branch_exists {
        run_git(
            &fresh,
            &[
                "rev-parse",
                "--verify",
                &format!("refs/remotes/origin/{branch}"),
            ],
        )?;
    }
    if !can_repair_git_cache(home, config) {
        return Err("Only a damaged default Git cache can be repaired.".into());
    }
    let lock = cache.join(".threadtote.lock");
    if lock.exists() && !state::is_stale_lock(&lock) {
        return Err("Another ThreadTote sync is already running for this destination.".into());
    }
    emit(RepairProgress::Replacing);
    let backup = parent.join(format!("git-sync-repo-backup-{}", uuid::Uuid::new_v4()));
    fs::rename(&cache, &backup).map_err(|e| format!("Could not back up sync cache: {e}"))?;
    if let Err(error) = fs::rename(&fresh, &cache) {
        fs::rename(&backup, &cache).map_err(|e| {
            format!(
                "Could not restore sync cache. Backup: {} ({e})",
                backup.display()
            )
        })?;
        return Err(format!("Could not replace sync cache: {error}"));
    }
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parses_only_measured_clone_phases() {
        assert_eq!(
            git_progress("Receiving objects:  12% (3/25), 2 MiB | 1 MiB/s"),
            Some(RepairProgress::Receiving(12))
        );
        assert_eq!(
            git_progress("Resolving deltas: 100% (1/1), done."),
            Some(RepairProgress::Resolving(100))
        );
        assert_eq!(
            git_progress("Updating files: 35% (35/100)"),
            Some(RepairProgress::CheckingOut(35))
        );
        assert_eq!(git_progress("remote: Counting objects: 100%"), None);
        assert_eq!(git_progress("Receiving objects: 150%"), None);
    }
}
