//! Whole-branch maintenance. Never run on a schedule or mutate the live mirror.
use super::{
    atomic_write, config_path, default_backup_root, lock_state, sanitize_device_id, sha256_hex,
    state_path, transport, AutoSyncConfig, AutoSyncProgress, DeviceIndex, SyncTransport,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};
use tempfile::TempDir;

const STALE: &str = "The sync branch changed. Prepare a new history backup.";
const INVALID: &str = "The selected branch is not a verified ThreadTote sync branch.";
const BAD_BACKUP: &str = "The history backup is missing or incomplete. No changes were published.";

#[derive(Debug, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case")]
#[cfg_attr(feature = "cli", derive(clap::Subcommand))]
pub enum Request {
    /// Download, back up and verify the complete branch without rewriting it.
    Prepare,
    /// Rewrite the branch using the verified backup and the exact plan ID.
    Apply { plan: String },
    /// Restore the backup while the branch still points to the compacted revision.
    Restore { revision: String },
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Report {
    pub tip: String,
    pub tree: String,
    pub commits: u64,
    pub files: usize,
    pub history_bytes: u64,
    pub snapshot_bytes: u64,
    pub backup: PathBuf,
    pub backup_bytes: u64,
    pub plan: String,
    pub compacted: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    root_data: Option<String>,
}

struct Branch<'a> {
    url: &'a str,
    reference: String,
    base: PathBuf,
    cancel: &'a AtomicBool,
}

impl Branch<'_> {
    fn git(&self, dir: &Path, args: &[&str]) -> Result<String, String> {
        transport::run_git_cancellable(dir, args, self.cancel)
            .map_err(|e| e.replace(self.url, "[remote]"))
    }

    fn tip(&self) -> Result<String, String> {
        transport::branch_tip_cancellable(
            self.url,
            &self.reference["refs/heads/".len()..],
            self.cancel,
        )
        .map_err(|e| e.replace(self.url, "[remote]"))?
        .ok_or_else(|| INVALID.into())
    }

    fn plan(&self, tip: &str) -> String {
        sha256_hex(
            format!(
                "threadtote-history-v1\0{}\0{}\0{tip}",
                self.url, self.reference
            )
            .as_bytes(),
        )
    }

    fn backup(&self, tip: &str) -> PathBuf {
        self.base.join(format!("{}.bundle", self.plan(tip)))
    }

    fn isolated(&self) -> Result<TempDir, String> {
        let temp = tempfile::tempdir_in(&self.base).map_err(|e| e.to_string())?;
        self.git(temp.path(), &["init", "--bare", "-q"])?;
        Ok(temp)
    }

    fn check_tree(&self, dir: &Path, tip: &str) -> Result<String, String> {
        let tree = self.git(dir, &["rev-parse", &format!("{tip}^{{tree}}")])?;
        // Refuse mixed-purpose repositories even when a valid index is present.
        let entries = self.git(dir, &["ls-tree", "-z", "--name-only", tip])?;
        let objects = super::cas::ROOT.split('/').next().unwrap();
        if entries
            .split_terminator('\0')
            .any(|name| name != "devices" && name != objects)
        {
            return Err(INVALID.into());
        }
        let devices = self
            .git(dir, &["ls-tree", "--name-only", &format!("{tip}:devices")])
            .map_err(|_| INVALID)?;
        if devices.is_empty() {
            return Err(INVALID.into());
        }
        for device in devices.lines() {
            if sanitize_device_id(device) != device {
                return Err(INVALID.into());
            }
            let spec = format!("{tip}:devices/{device}/index.json");
            let data = self.git(dir, &["cat-file", "blob", &spec])?;
            let index: DeviceIndex = serde_json::from_str(&data).map_err(|_| INVALID)?;
            if index.device_id != device || !matches!(index.format_version, 1 | 2) {
                return Err(INVALID.into());
            }
        }
        Ok(tree)
    }

    fn fetch_backup(
        &self,
        tip: &str,
        emit: &mut dyn FnMut(AutoSyncProgress),
    ) -> Result<(), String> {
        let backup = self.backup(tip);
        if backup.try_exists().map_err(|e| e.to_string())? {
            return Ok(());
        }
        let tmp = self.isolated()?;
        let root = tmp.path();
        self.git(root, &["remote", "add", "origin", self.url])?;
        let refspec = format!("{}:{}", self.reference, self.reference);
        // Do not use the shallow mirror or its alternates. The bundle must
        // remain independently restorable even if every sync cache is lost.
        transport::run_git_progress(
            root,
            &[
                "fetch",
                "--progress",
                "--no-tags",
                "--recurse-submodules=no",
                "origin",
                &refspec,
            ],
            self.cancel,
            emit,
        )
        .map_err(|e| e.replace(self.url, "[remote]"))?;
        if self.git(root, &["rev-parse", &self.reference])? != tip {
            return Err(STALE.into());
        }
        if self.git(root, &["rev-parse", "--is-shallow-repository"])? != "false" {
            return Err(BAD_BACKUP.into());
        }
        self.check_tree(root, tip)?;
        stage(emit, "packing");
        self.git(
            root,
            &["bundle", "create", "history.bundle", &self.reference],
        )?;
        let path = root.join("history.bundle");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o600))
                .map_err(|e| e.to_string())?;
        }
        fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .and_then(|f| f.sync_all())
            .map_err(|e| e.to_string())?;
        self.git(root, &["bundle", "verify", "history.bundle"])?;
        fs::rename(path, &backup).map_err(|e| e.to_string())?;
        Ok(())
    }

    fn verify(&self, tip: &str, emit: &mut dyn FnMut(AutoSyncProgress)) -> Result<TempDir, String> {
        stage(emit, "verifying");
        let backup = self.backup(tip);
        if !fs::symlink_metadata(&backup).is_ok_and(|m| m.is_file()) {
            return Err(BAD_BACKUP.into());
        }
        let temp = self.isolated()?;
        let dir = temp.path();
        let path = crate::migration::git_path_name(&backup).map_err(|e| e.to_string())?;
        let reference = format!("{}:{}", self.reference, self.reference);
        self.git(dir, &["bundle", "verify", &path])?;
        self.git(
            dir,
            &[
                "-c",
                "fetch.fsckObjects=true",
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--",
                &path,
                &reference,
            ],
        )?;
        if self.git(dir, &["rev-parse", &self.reference])? != tip
            || self.git(dir, &["rev-parse", "--is-shallow-repository"])? != "false"
        {
            return Err(BAD_BACKUP.into());
        }
        self.git(dir, &["fsck", "--full", "--no-dangling", tip])?;
        Ok(temp)
    }

    fn root_commit(&self, dir: &Path, tree: &str) -> Result<String, String> {
        self.git(
            dir,
            &[
                "-c",
                "user.name=ThreadTote",
                "-c",
                "user.email=threadtote@local",
                "commit-tree",
                tree,
                "-m",
                "Preserve current ThreadTote sync snapshot",
            ],
        )
    }

    fn report(&self, dir: &Path, tip: String, tree: String, root: &str) -> Result<Report, String> {
        let metric = |args: &[&str]| {
            self.git(dir, args)?
                .parse::<u64>()
                .map_err(|e| e.to_string())
        };
        let commits = metric(&["rev-list", "--count", &tip])?;
        let files = self
            .git(dir, &["ls-tree", "-rz", "--name-only", &tip])?
            .matches('\0')
            .count();
        let snapshot_bytes = metric(&["rev-list", "--objects", "--disk-usage", root])?;
        let history_bytes =
            metric(&["rev-list", "--objects", "--disk-usage", &tip, "--not", root])?;
        let backup = self.backup(&tip);
        let backup_bytes = fs::metadata(&backup).map_err(|e| e.to_string())?.len();
        Ok(Report {
            plan: self.plan(&tip),
            tip,
            tree,
            commits,
            files,
            snapshot_bytes,
            history_bytes,
            backup,
            backup_bytes,
            compacted: None,
            root_data: None,
        })
    }

    fn publish(&self, dir: &Path, expected: &str, next: &str) -> Result<(), String> {
        if self.tip()? != expected {
            return Err(STALE.into());
        }
        self.git(dir, &["remote", "add", "origin", self.url])?;
        // The lease also covers changes between the last check and the push.
        self.git(
            dir,
            &[
                "push",
                "--no-follow-tags",
                "--recurse-submodules=no",
                &format!("--force-with-lease={}:{}", self.reference, expected),
                "--",
                "origin",
                &format!("{next}:{}", self.reference),
            ],
        )?;
        if self.tip()? != next {
            return Err(
                "Could not confirm the published branch. Check the remote before retrying.".into(),
            );
        }
        Ok(())
    }
}

fn stage(emit: &mut dyn FnMut(AutoSyncProgress), name: &str) {
    emit(AutoSyncProgress {
        stage: name.to_owned(),
        ..Default::default()
    });
}

pub fn execute(
    home: &Path,
    config: &AutoSyncConfig,
    request: Request,
    cancel: &AtomicBool,
    mut emit: impl FnMut(AutoSyncProgress),
) -> Result<Report, String> {
    let SyncTransport::Git {
        repo_url, branch, ..
    } = &config.transport
    else {
        return Err(INVALID.into());
    };
    let _lock = lock_state(&state_path(&config_path(home)))?;
    let base = default_backup_root(home).join("git-history");
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let remote = Branch {
        url: repo_url,
        reference: format!("refs/heads/{branch}"),
        base,
        cancel,
    };
    stage(&mut emit, "checking");
    let current = remote.tip()?;
    let receipt = remote.base.join(format!("{}.json", remote.plan(&current)));
    let mut restore_commit = None;
    let tip = match &request {
        Request::Prepare => {
            if receipt.is_file() {
                let record: Report =
                    serde_json::from_slice(&fs::read(&receipt).map_err(|e| e.to_string())?)
                        .map_err(|_| BAD_BACKUP)?;
                if record.compacted.as_deref() == Some(&current)
                    && remote.plan(&record.tip) == record.plan
                    && record.backup == remote.backup(&record.tip)
                {
                    if !fs::symlink_metadata(&record.backup)
                        .is_ok_and(|m| m.is_file() && m.len() == record.backup_bytes)
                    {
                        return Err(BAD_BACKUP.into());
                    }
                    return Ok(record);
                }
            }
            stage(&mut emit, "downloading");
            remote.fetch_backup(&current, &mut emit)?;
            current.clone()
        }
        Request::Apply { plan } if *plan == remote.plan(&current) => current.clone(),
        Request::Restore { revision } if *revision == current => {
            let record: Report =
                serde_json::from_slice(&fs::read(receipt).map_err(|_| BAD_BACKUP)?)
                    .map_err(|_| BAD_BACKUP)?;
            if record.compacted.as_deref() != Some(&current)
                || remote.plan(&record.tip) != record.plan
            {
                return Err(STALE.into());
            }
            if !matches!(record.tip.len(), 40 | 64)
                || !record.tip.bytes().all(|b| b.is_ascii_hexdigit())
            {
                return Err(BAD_BACKUP.into());
            }
            restore_commit = Some(record.root_data.ok_or(BAD_BACKUP)?);
            record.tip
        }
        _ => return Err(STALE.into()),
    };
    let verified = remote.verify(&tip, &mut emit)?;
    let dir = verified.path();
    let tree = remote.check_tree(dir, &tip)?;
    let root = remote.root_commit(dir, &tree)?;
    let mut report = remote.report(dir, tip, tree, &root)?;
    if remote.tip()? != current {
        return Err(STALE.into());
    }
    if matches!(request, Request::Prepare) {
        return Ok(report);
    }
    if report.commits < 2 {
        return Err("This branch already has a single commit.".into());
    }
    stage(&mut emit, "publishing");
    if let Some(data) = restore_commit {
        // Reconstruct the advertised root to let Git omit the shared tree
        // during restore, even when the original snapshot exceeds push limits.
        fs::write(dir.join("root.txt"), data).map_err(|e| e.to_string())?;
        let restored = remote.git(dir, &["hash-object", "-w", "-t", "commit", "root.txt"])?;
        if restored != current
            || remote.git(dir, &["rev-parse", &format!("{current}^{{tree}}")])? != report.tree
        {
            return Err(BAD_BACKUP.into());
        }
        remote.publish(dir, &current, &report.tip)?;
    } else {
        let raw = remote.git(dir, &["cat-file", "commit", &root])? + "\n";
        if !raw.starts_with(&format!("tree {}\nauthor ", report.tree)) {
            return Err(INVALID.into());
        }
        report.root_data = Some(raw);
        report.compacted = Some(root.clone());
        let path = remote.base.join(format!("{}.json", remote.plan(&root)));
        atomic_write(
            &path,
            &serde_json::to_vec(&report).map_err(|e| e.to_string())?,
        )?;
        remote.publish(dir, &current, &root)?;
    }
    Ok(report)
}
