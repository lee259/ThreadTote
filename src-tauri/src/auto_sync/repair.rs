//! Build a replacement beside the old mirror. Never clean the old checkout.
use super::{
    can_repair_git_cache, config_path, default_clone_dir, lock_state, state, state_path,
    transport::{branch_tip, prepare_with_progress, run_git, verify_worktree},
    AutoSyncConfig, SyncTransport,
};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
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

fn git_progress(progress: &super::AutoSyncProgress) -> Option<RepairProgress> {
    let (done, total) = (progress.completed?, progress.total?);
    if total == 0 || done > total {
        return None;
    }
    let percent = (done.saturating_mul(100) / total) as u8;
    match progress.stage.as_str() {
        "git_download" | "git_receiving" => Some(RepairProgress::Receiving(percent)),
        "git_resolving" => Some(RepairProgress::Resolving(percent)),
        "git_checkout" => Some(RepairProgress::CheckingOut(percent)),
        _ => None,
    }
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
    // A failed repair keeps its completed objects outside the damaged mirror.
    // Each destination gets a separate staging directory, never a user checkout.
    let key =
        super::sha256_hex(&serde_json::to_vec(&(repo_url, branch)).map_err(|e| e.to_string())?);
    let fresh = parent.join(format!("repair-{}", &key[..24]));
    if fs::symlink_metadata(&fresh).is_ok_and(|m| !m.is_dir())
        || fs::symlink_metadata(fresh.join(".git")).is_ok_and(|m| !m.is_dir())
    {
        return Err("Invalid Git repair directory.".into());
    }
    {
        let _stage = state::DirLock::acquire(&fresh)?;
        emit(RepairProgress::Downloading);
        let mut last = None;
        prepare_with_progress(
            &mut |p| {
                if let Some(stage) = git_progress(&p) {
                    if last != Some(stage) {
                        emit(stage);
                        last = Some(stage);
                    }
                }
            },
            repo_url,
            branch,
            &fresh,
            &AtomicBool::new(false),
        )?;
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
        let event = |stage: &str, done| {
            git_progress(&super::super::AutoSyncProgress {
                stage: stage.into(),
                completed: Some(done),
                total: Some(25),
                ..Default::default()
            })
        };
        assert_eq!(
            event("git_download", 3),
            Some(RepairProgress::Receiving(12))
        );
        assert_eq!(
            event("git_resolving", 25),
            Some(RepairProgress::Resolving(100))
        );
        assert_eq!(
            event("git_checkout", 5),
            Some(RepairProgress::CheckingOut(20))
        );
        assert_eq!(event("git_checkout", 30), None);
        assert_eq!(event("scanning", 1), None);
    }
}
