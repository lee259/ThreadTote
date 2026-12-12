//! The object database is the checkpoint. Only advance the tracking ref once
//! the entire selected tree is local, even if the app stopped between packs.
use super::*;

const BATCH: usize = 64;

fn missing(root: &Path, revision: &str, cancel: &AtomicBool) -> Result<Vec<String>, String> {
    let objects = run_git_cancellable(
        root,
        &[
            "rev-list",
            "-1",
            "--objects",
            "--no-object-names",
            "--missing=print",
            revision,
        ],
        cancel,
    )?;
    objects
        .lines()
        .filter_map(|line| line.strip_prefix('?'))
        .map(|oid| {
            if matches!(oid.len(), 40 | 64) && oid.bytes().all(|c| c.is_ascii_hexdigit()) {
                Ok(oid.to_owned())
            } else {
                Err("Invalid Git object ID.".into())
            }
        })
        .collect()
}

pub(super) fn fetch(
    root: &Path,
    branch: &str,
    cancel: &AtomicBool,
    emit: &mut dyn FnMut(AutoSyncProgress),
) -> Result<(), String> {
    // Keep promisor settings command-local. A later preview must never
    // silently contact the network while reading the mirror.
    let reference = format!("refs/heads/{branch}");
    run_git_progress(
        root,
        &[
            "-c",
            "remote.origin.promisor=true",
            "-c",
            "remote.origin.partialclonefilter=blob:none",
            "fetch",
            "--depth=1",
            "--no-tags",
            "--progress",
            "--recurse-submodules=no",
            "--filter=blob:none",
            "--refmap=",
            "origin",
            &reference,
        ],
        cancel,
        emit,
    )?;
    let revision = run_git_cancellable(
        root,
        &["rev-parse", "--verify", "FETCH_HEAD^{commit}"],
        cancel,
    )?;
    let tracking = format!("refs/remotes/origin/{branch}");
    let ids = missing(root, &revision, cancel)?;
    // Servers without filtering return a complete pack on the first fetch.
    if !ids.is_empty() {
        let mut completed = 0;
        for batch in ids.chunks(BATCH) {
            let mut args = vec![
                "-c",
                "fetch.negotiationAlgorithm=noop",
                "fetch",
                "--no-write-fetch-head",
                "--no-tags",
                "--recurse-submodules=no",
                "--progress",
                "origin",
            ];
            args.extend(batch.iter().map(String::as_str));
            let mut progress = |transfer| {
                emit(AutoSyncProgress {
                    stage: "git_download".into(),
                    completed: Some(completed),
                    total: Some(ids.len()),
                    transfer,
                    ..Default::default()
                })
            };
            progress(None);
            run_git_progress(root, &args, cancel, &mut |event| progress(event.transfer))?;
            completed += batch.len();
        }
        if !missing(root, &revision, cancel)?.is_empty() {
            return Err("Git did not return all requested objects.".into());
        }
        emit(AutoSyncProgress {
            stage: "git_download".into(),
            completed: Some(ids.len()),
            total: Some(ids.len()),
            ..Default::default()
        });
    }
    run_git_cancellable(root, &["update-ref", &tracking, &revision], cancel)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resumes_from_verified_objects_and_tracks_only_complete_snapshots() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("source");
        let dst = tmp.path().join("mirror");
        fs::create_dir(&src).unwrap();
        let git = |args: &[&str]| run_git(&src, args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "uploadpack.allowFilter", "true"]);
        git(&["config", "uploadpack.allowAnySHA1InWant", "true"]);
        let commit = || {
            git(&["add", "."]);
            git(&[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "test",
            ]);
        };
        for i in 0..BATCH + 3 {
            fs::write(src.join(i.to_string()), format!("synthetic file {i}")).unwrap();
        }
        commit();
        let url = url::Url::from_file_path(&src).unwrap().to_string();
        let cancel = AtomicBool::new(false);
        let stopped = prepare_with_progress(
            &mut |p| {
                if p.stage == "git_download" && p.completed == Some(BATCH) {
                    cancel.store(true, Ordering::Relaxed);
                }
            },
            &url,
            "main",
            &dst,
            &cancel,
        );
        assert_eq!(stopped.unwrap_err(), "Sync cancelled.");
        assert!(run_git(&dst, &["rev-parse", "--verify", "refs/remotes/origin/main"]).is_err());
        assert!(!dst.join("0").exists());
        let retry = || {
            let mut total = 0;
            prepare_with_progress(
                &mut |p| {
                    if p.stage == "git_download" {
                        total = p.total.unwrap();
                    }
                },
                &url,
                "main",
                &dst,
                &AtomicBool::new(false),
            )
            .unwrap();
            total
        };
        assert_eq!(retry(), 3);
        assert_eq!(retry(), 0);
        fs::write(src.join("0"), "edited").unwrap();
        commit();
        assert_eq!(retry(), 1);
        assert_eq!(fs::read_to_string(dst.join("0")).unwrap(), "edited");
        assert_eq!(
            run_git(&dst, &["rev-parse", "HEAD"]).unwrap(),
            git(&["rev-parse", "HEAD"])
        );
    }
}
