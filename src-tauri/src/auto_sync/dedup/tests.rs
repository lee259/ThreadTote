use super::*;
use transport::run_git;

const SESSION: &str =
    "sessions/rollout-2026-12-11T10-00-00-33333333-3333-4333-8333-333333333333.jsonl";
const EXTRA: &str =
    "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"next\"}}\n";

fn setup(root: &Path, id: &str) -> (PathBuf, AutoSyncConfig) {
    let home = root.join(id);
    let bare = root.join("remote.git");
    if !bare.exists() {
        run_git(root, &["init", "--bare", "-b", "main", "remote.git"]).unwrap();
    }
    fs::create_dir_all(home.join(".codex/sessions")).unwrap();
    let config = AutoSyncConfig {
        transport: SyncTransport::Git {
            repo_url: bare.to_string_lossy().into(),
            branch: "main".into(),
            local_clone: default_clone_dir(&home),
        },
        device_id: id.into(),
        agents: vec![Agent::Codex, Agent::ClaudeCode],
        share_workspaces: Some(false),
        ..AutoSyncConfig::default_for_home(&home)
    };
    (home, config)
}

// Seed real v1 Git snapshots with the shared-folder writer used by older versions.
fn legacy(home: &Path, config: &AutoSyncConfig) -> AutoSyncReport {
    let cancel = AtomicBool::new(false);
    let (root, guard) = transport::open_sync_transport(home, &config.transport, &cancel).unwrap();
    drop(guard);
    let folder = AutoSyncConfig {
        transport: SyncTransport::Folder { path: root.clone() },
        ..config.clone()
    };
    let report = send(home, &folder);
    transport::commit_and_push_device(&root, &config.device_id, "main", "Legacy fixture", &cancel)
        .unwrap();
    report
}

fn send(home: &Path, config: &AutoSyncConfig) -> AutoSyncReport {
    run_auto_sync(home, Roots::new(home), config, SyncDirection::Push).unwrap()
}

fn session(home: &Path) -> String {
    format!(
        "{}\n",
        json!({"type":"session_meta","payload":{"id":"33333333-3333-4333-8333-333333333333","cwd":home.join("project")}})
    )
}

#[test]
fn cleanup_round_trip_and_no_echo_without_local_receipts() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let bare = root.join("remote.git");
    let (a, ca) = setup(root, "a");
    let (b, cb) = setup(root, "b");
    for (home, cfg) in [(&a, &ca), (&b, &cb)] {
        fs::write(home.join(".codex/AGENTS.md"), "shared").unwrap();
        let path = home.join(".codex").join(SESSION);
        let text = session(home);
        if home == &a {
            fs::write(path, text).unwrap();
        } else {
            fs::write(
                path.with_extension("jsonl.zst"),
                zstd::stream::encode_all(text.as_bytes(), 5).unwrap(),
            )
            .unwrap();
        }
        let p = home
            .join(".claude/projects")
            .join(agents::claude::project_key(
                &home.join("demo").to_string_lossy(),
            ))
            .join("memory");
        fs::create_dir_all(&p).unwrap();
        fs::write(p.join("MEMORY.md"), "fixture").unwrap();
        assert_eq!(legacy(home, cfg).pushed_added, 3);
    }
    let tree = || run_git(&bare, &["rev-parse", "main^{tree}"]).unwrap();
    let before = tree();
    let incoming = inspect_incoming(&b, &Roots::new(&b), &cb).unwrap();
    assert_eq!(incoming.duplicate_candidates, 3);
    let plan = execute(&b, &cb, Request::Preview).unwrap();
    assert_eq!(plan["rows"].as_array().unwrap().len(), 3, "{plan}");
    assert_eq!(tree(), before);
    let apply = || {
        execute(
            &b,
            &cb,
            Request::Apply {
                plan: plan["plan"].as_str().unwrap().to_owned(),
            },
        )
    };
    let done = apply().unwrap();
    assert_eq!(done["removed"], 3);
    assert_ne!(tree(), before);
    assert!(apply().is_err());
    let undo = || {
        execute(
            &b,
            &cb,
            Request::Undo {
                revision: done["undo"]["revision"].as_str().unwrap().into(),
            },
        )
    };
    assert_eq!(undo().unwrap()["restored"], 3);
    assert_eq!(tree(), before);
    let fresh = execute(&b, &cb, Request::Preview).unwrap();
    execute(
        &b,
        &cb,
        Request::Apply {
            plan: fresh["plan"].as_str().unwrap().into(),
        },
    )
    .unwrap();
    let cleaned = tree();
    let pending = inspect_incoming(&b, &Roots::new(&b), &cb).unwrap();
    assert!(pending.items.is_empty() && pending.cleanup_undo);
    assert_eq!(send(&b, &cb).pushed_added, 0);
    assert_eq!(tree(), cleaned);
    let both = run_auto_sync(&b, Roots::new(&b), &cb, SyncDirection::Both).unwrap();
    assert_eq!(
        (both.pushed_added, both.pulled_new, both.conflicts.len()),
        (0, 0, 0)
    );
    assert!(!b.join(".codex").join(SESSION).exists());
    let status = inspect_auto_sync_status(&b, Roots::new(&b), &cb).unwrap();
    assert_eq!((status.synced, status.pending_new), (3, 0));
    let path = b.join(".codex").join(SESSION).with_extension("jsonl.zst");
    fs::write(
        &path,
        zstd::stream::encode_all(session(&b).as_bytes(), 12).unwrap(),
    )
    .unwrap();
    assert_eq!(send(&b, &cb).pushed_added, 0);
    fs::write(
        a.join(".codex").join(SESSION),
        format!("{}{EXTRA}", session(&a)),
    )
    .unwrap();
    send(&a, &ca);
    let update = run_auto_sync(&b, Roots::new(&b), &cb, SyncDirection::Both).unwrap();
    assert_eq!((update.pushed_added, update.pulled_updated), (0, 1));
    assert!(!b.join(".codex").join(SESSION).exists());
    assert_eq!(
        zstd::stream::decode_all(fs::read(&path).unwrap().as_slice()).unwrap(),
        format!("{}{EXTRA}", session(&b)).as_bytes()
    );
    fs::write(
        &path,
        zstd::stream::encode_all(format!("{}{EXTRA}{EXTRA}", session(&b)).as_bytes(), 12).unwrap(),
    )
    .unwrap();
    assert_eq!(send(&b, &cb).pushed_added, 1);
    assert!(undo().is_err());
}

#[test]
fn only_complete_session_prefixes_are_eligible_and_stale_plans_are_rejected() {
    let tmp = tempfile::tempdir().unwrap();
    let (a, ca) = setup(tmp.path(), "a");
    let (b, cb) = setup(tmp.path(), "b");
    fs::write(a.join(".codex").join(SESSION), session(&a)).unwrap();
    fs::write(
        b.join(".codex").join(SESSION),
        format!("{}{EXTRA}", session(&b)),
    )
    .unwrap();
    send(&a, &ca);
    send(&b, &cb);
    let plan = execute(&a, &ca, Request::Preview).unwrap();
    assert_eq!(plan["rows"][0]["reason"], "prefix", "{plan}");
    assert_eq!(plan["rows"][0]["keep_device"], "b");
    fs::write(
        a.join(".codex").join(SESSION),
        format!("{}{}", session(&a), EXTRA.replace("next", "other")),
    )
    .unwrap();
    send(&a, &ca);
    assert_eq!(
        execute(
            &a,
            &ca,
            Request::Apply {
                plan: plan["plan"].as_str().unwrap().into()
            }
        )
        .unwrap_err(),
        STALE
    );
    let fresh = execute(&a, &ca, Request::Preview).unwrap();
    assert_eq!(fresh["rows"], json!([]));
    assert_eq!(fresh["skipped"].as_array().unwrap().len(), 1);
}

#[test]
fn corrupt_and_encrypted_copies_are_never_removed_without_proof() {
    let tmp = tempfile::tempdir().unwrap();
    let (a, mut ca) = setup(tmp.path(), "a");
    let (b, mut cb) = setup(tmp.path(), "b");
    let key = tmp.path().join("test.key");
    let info = crate::migration::generate_key(key.clone()).unwrap();
    for (home, cfg) in [(&a, &mut ca), (&b, &mut cb)] {
        cfg.recipient = Some(info["recipient"].as_str().unwrap().into());
        fs::write(home.join(".codex/AGENTS.md"), "fixture").unwrap();
        legacy(home, cfg);
    }
    let unknown = execute(&b, &cb, Request::Preview).unwrap();
    assert_eq!(unknown["rows"], json!([]));
    assert_eq!(unknown["skipped"].as_array().unwrap().len(), 1);
    cb.identity = Some(key);
    let verified = execute(&b, &cb, Request::Preview).unwrap();
    assert_eq!(verified["rows"][0]["reason"], "exact");
    let repo = default_clone_dir(&b);
    fs::write(
        repo.join("devices/b/codex/guidance/AGENTS.md.age"),
        "corrupt",
    )
    .unwrap();
    transport::commit_and_push_device(
        &repo,
        "b",
        "main",
        "Damage fixture",
        &AtomicBool::new(false),
    )
    .unwrap();
    let corrupt = execute(&b, &cb, Request::Preview).unwrap();
    assert_eq!(corrupt["rows"], json!([]));
    assert_eq!(corrupt["skipped"].as_array().unwrap().len(), 1);
}

#[test]
fn newer_remote_commit_blocks_a_prepared_cleanup_push() {
    let tmp = tempfile::tempdir().unwrap();
    let (home, cfg) = setup(tmp.path(), "fixture");
    let path = home.join(".codex/AGENTS.md");
    fs::write(&path, "one").unwrap();
    send(&home, &cfg);
    let snapshot = Snapshot::open(&home, &cfg, false).unwrap();
    let bare = tmp.path().join("remote.git");
    let git = || run_git(&bare, &["rev-parse", "main"]).unwrap();
    let proposal = snapshot
        .commit(
            &run_git(&bare, &["rev-parse", "main^{tree}"]).unwrap(),
            "Pending cleanup",
        )
        .unwrap();
    fs::write(path, "two").unwrap();
    send(&home, &cfg);
    let newer = git();
    assert!(snapshot.push(&proposal).is_err());
    assert_eq!(git(), newer);
}

#[test]
fn preserves_workspace_links_and_reports_verification_progress() {
    let tmp = tempfile::tempdir().unwrap();
    for id in ["a", "b"] {
        let (home, mut cfg) = setup(tmp.path(), id);
        cfg.share_workspaces = Some(true);
        let project = home.join("project");
        fs::create_dir_all(&project).unwrap();
        run_git(&project, &["init", "-b", "main"]).unwrap();
        run_git(
            &project,
            &[
                "remote",
                "add",
                "origin",
                "https://example.invalid/team/demo.git",
            ],
        )
        .unwrap();
        run_git(
            &project,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.org",
                "commit",
                "--allow-empty",
                "-m",
                "fixture",
            ],
        )
        .unwrap();
        fs::write(home.join(".codex").join(SESSION), session(&home)).unwrap();
        fs::write(home.join(".codex/AGENTS.md"), "identical").unwrap();
        legacy(&home, &cfg);
    }
    let (home, config) = setup(tmp.path(), "b");
    let mut events = Vec::new();
    let plan = execute_with_progress(&home, &config, Request::Preview, |done, total| {
        events.push((done, total))
    })
    .unwrap();
    assert_eq!(events, [(0, 2), (1, 2), (2, 2)]);
    assert_eq!(plan["rows"].as_array().unwrap().len(), 1, "{plan}");
    assert_eq!(plan["rows"][0]["key"], "codex/guidance/AGENTS.md");
    assert_eq!(plan["skipped"].as_array().unwrap().len(), 1);
}

fn objects(root: &Path) -> Vec<String> {
    run_git(
        &root.join("remote.git"),
        &["ls-tree", "-r", "--name-only", "main", "--", cas::ROOT],
    )
    .unwrap()
    .lines()
    .map(str::to_owned)
    .collect()
}

#[test]
fn cas_shares_portable_sessions_and_releases_only_the_last_reference() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let (a, ca) = setup(root, "a");
    let (b, cb) = setup(root, "b");
    let (c, cc) = setup(root, "c");
    let text = |home: &Path| format!("{}{}", session(home), EXTRA.repeat(90));
    let src = a.join(".codex").join(SESSION);
    let packed = b.join(".codex").join(SESSION).with_extension("jsonl.zst");
    fs::write(&src, text(&a)).unwrap();
    fs::write(
        &packed,
        zstd::stream::encode_all(text(&b).as_bytes(), 14).unwrap(),
    )
    .unwrap();
    send(&a, &ca);
    let first = objects(root);
    assert_eq!(first.len(), 1);
    send(&b, &cb);
    assert_eq!(objects(root), first);
    fs::write(
        &packed,
        zstd::stream::encode_all(text(&b).as_bytes(), 1).unwrap(),
    )
    .unwrap();
    let repacked = send(&b, &cb);
    assert_eq!((repacked.pushed_updated, repacked.pushed_unchanged), (0, 1));
    assert_eq!(
        inspect_auto_sync_status(&b, Roots::new(&b), &cb)
            .unwrap()
            .synced,
        1
    );
    let ia = read_sync_index(&ca, "a");
    let ib = read_sync_index(&cb, "b");
    let fa = ia.files.values().next().unwrap();
    let fb = ib.files.values().next().unwrap();
    assert_ne!(fa.source_sha256, fb.source_sha256);
    assert_eq!(fa.stored_path, fb.stored_path);
    assert_eq!(ia.format_version, 2);
    assert_eq!(
        inspect_incoming(&b, &Roots::new(&b), &cb)
            .unwrap()
            .duplicate_candidates,
        0
    );
    let report = run_auto_sync(&c, Roots::new(&c), &cc, SyncDirection::Pull).unwrap();
    assert!(
        report.pull_issues.is_empty() && report.conflicts.is_empty(),
        "{report:?}"
    );
    assert_eq!(report.pulled_new, 1);
    let local = c.join(".codex").join(SESSION);
    let restored = if local.exists() {
        fs::read(&local).unwrap()
    } else {
        zstd::stream::decode_all(
            fs::read(local.with_extension("jsonl.zst"))
                .unwrap()
                .as_slice(),
        )
        .unwrap()
    };
    assert_eq!(restored, text(&c).as_bytes());
    assert_eq!(send(&c, &cc).pushed_added, 0);
    fs::write(&src, format!("{}{EXTRA}", text(&a))).unwrap();
    send(&a, &ca);
    assert_eq!(objects(root).len(), 2);
    assert!(objects(root).contains(&first[0]));
    fs::remove_file(&packed).unwrap();
    let plan = preview_sync_removals(Roots::new(&b), &cb).unwrap();
    run_workbench_sync(
        &b,
        Roots::new(&b),
        &cb,
        plan.plan_id.as_deref(),
        &AtomicBool::new(false),
        &mut |_| {},
    )
    .unwrap();
    assert_eq!(objects(root).len(), 1);
    assert!(!objects(root).contains(&first[0]));
}

#[test]
fn cas_upgrade_preserves_indexes_and_undo_restores_legacy_tree() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let (a, ca) = setup(root, "a");
    let (b, cb) = setup(root, "b");
    for (home, cfg) in [(&a, &ca), (&b, &cb)] {
        fs::write(home.join(".codex/AGENTS.md"), "same").unwrap();
        fs::write(home.join(".codex").join(SESSION), session(home)).unwrap();
        legacy(home, cfg);
    }
    let bare = root.join("remote.git");
    let tree = || run_git(&bare, &["rev-parse", "main^{tree}"]).unwrap();
    let old = tree();
    let preview = execute(&b, &cb, Request::PreviewStorage).unwrap();
    assert_eq!(preview["count"], 4);
    assert_eq!(tree(), old);
    let request = || Request::Migrate {
        plan: preview["plan"].as_str().unwrap().into(),
    };
    let result = execute(&b, &cb, request()).unwrap();
    assert_eq!(result["migrated"], 4);
    assert_eq!(objects(root).len(), 2);
    let after = inspect_incoming(&b, &Roots::new(&b), &cb).unwrap();
    assert_eq!(
        (
            after.legacy_files,
            after.duplicate_candidates,
            after.storage_undo
        ),
        (0, 0, true)
    );
    assert!(execute(&b, &cb, request()).is_err());
    let mut snapshot = Snapshot::open(&b, &cb, false).unwrap();
    for (id, index) in snapshot.indexes().unwrap() {
        assert_eq!(index.files.len(), 2);
        for (key, entry) in index.files {
            assert!(entry.cas.is_some());
            assert!(run_git(
                &bare,
                &["cat-file", "-e", &format!("main:devices/{id}/{key}")]
            )
            .is_err());
            let raw = verify::read_raw(&mut snapshot, &cb, &(id.clone(), key), &entry).unwrap();
            assert_eq!(sha256_hex(&raw), entry.source_sha256);
        }
    }
    execute(
        &b,
        &cb,
        Request::Undo {
            revision: result["undo"]["revision"].as_str().unwrap().into(),
        },
    )
    .unwrap();
    assert_eq!(tree(), old);
}

#[test]
fn cas_encryption_scopes_reuse_to_one_recipient_and_detects_tampering() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let key = root.join("key");
    let other = root.join("second");
    let recipient = crate::migration::generate_key(key.clone()).unwrap()["recipient"]
        .as_str()
        .unwrap()
        .to_owned();
    let second = crate::migration::generate_key(other).unwrap()["recipient"]
        .as_str()
        .unwrap()
        .to_owned();
    for (id, public, count) in [
        ("a", &recipient, 1),
        ("b", &recipient, 1),
        ("c", &second, 2),
    ] {
        let (home, mut cfg) = setup(root, id);
        cfg.recipient = Some(public.clone());
        fs::write(home.join(".codex/AGENTS.md"), "secret fixture").unwrap();
        send(&home, &cfg);
        assert_eq!(objects(root).len(), count);
    }
    let (b, mut cb) = setup(root, "b");
    cb.identity = Some(key);
    let index = read_sync_index(&cb, "b");
    let file = index.files.values().next().unwrap();
    let mirror = default_clone_dir(&b);
    let device = mirror.join("devices/b");
    let cancel = AtomicBool::new(false);
    assert_eq!(
        mirror_file::read(&device, file, &cb, &cancel)
            .unwrap()
            .unwrap(),
        b"secret fixture"
    );
    let object = mirror.join(&file.cas.as_ref().unwrap().paths(file).unwrap()[0]);
    assert_ne!(fs::read(&object).unwrap(), b"secret fixture");
    fs::write(object, "tampered").unwrap();
    assert!(mirror_file::read(&device, file, &cb, &cancel).is_err());
}

#[test]
fn v1_branch_requires_explicit_upgrade_and_retains_later_edits() {
    let tmp = tempfile::tempdir().unwrap();
    let (a, ca) = setup(tmp.path(), "a");
    let (b, cb) = setup(tmp.path(), "b");
    fs::write(a.join(".codex/AGENTS.md"), "legacy").unwrap();
    legacy(&a, &ca);
    let stale = execute(&a, &ca, Request::PreviewStorage).unwrap();
    fs::write(b.join(".codex/AGENTS.md"), "second").unwrap();
    send(&b, &cb);
    assert_eq!(read_sync_index(&cb, "b").format_version, 1);
    assert!(objects(tmp.path()).is_empty());
    assert!(execute(
        &a,
        &ca,
        Request::Migrate {
            plan: stale["plan"].as_str().unwrap().into()
        }
    )
    .is_err());
    let fresh = execute(&b, &cb, Request::PreviewStorage).unwrap();
    let applied = execute(
        &b,
        &cb,
        Request::Migrate {
            plan: fresh["plan"].as_str().unwrap().into(),
        },
    )
    .unwrap();
    assert_eq!(applied["migrated"], 2);
    fs::write(a.join(".codex/AGENTS.md"), "second").unwrap();
    send(&a, &ca);
    assert_eq!(read_sync_index(&ca, "a").format_version, 2);
    assert_eq!(objects(tmp.path()).len(), 1);
    assert!(execute(
        &b,
        &cb,
        Request::Undo {
            revision: applied["undo"]["revision"].as_str().unwrap().into()
        }
    )
    .is_err());
}

#[test]
fn storage_upgrade_requires_matching_keys_and_reuses_encrypted_objects() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path();
    let key = root.join("identity.agekey");
    let public = crate::migration::generate_key(key.clone()).unwrap()["recipient"]
        .as_str()
        .unwrap()
        .to_string();
    for id in ["first", "second"] {
        let (home, mut config) = setup(root, id);
        config.recipient = Some(public.clone());
        fs::write(home.join(".codex/AGENTS.md"), "private").unwrap();
        legacy(&home, &config);
    }
    let (home, mut config) = setup(root, "third");
    config.identity = Some(key);
    config.recipient = Some(
        crate::migration::generate_key(root.join("other")).unwrap()["recipient"]
            .as_str()
            .unwrap()
            .to_string(),
    );
    assert!(execute(&home, &config, Request::PreviewStorage)
        .unwrap_err()
        .contains("key pair"));
    assert!(objects(root).is_empty());
    config.recipient = Some(public);
    let plan = execute(&home, &config, Request::PreviewStorage).unwrap();
    execute(
        &home,
        &config,
        Request::Migrate {
            plan: plan["plan"].as_str().unwrap().to_string(),
        },
    )
    .unwrap();
    assert_eq!(objects(root).len(), 1);
    let report = run_auto_sync(&home, Roots::new(&home), &config, SyncDirection::Pull).unwrap();
    assert!(report.pull_issues.is_empty());
    assert_eq!(fs::read(home.join(".codex/AGENTS.md")).unwrap(), b"private");
}

#[test]
fn compaction_keeps_tree_and_other_refs_and_restores_from_standalone_backup() {
    use crate::auto_sync::compact::{execute, Request};
    let tmp = tempfile::tempdir().unwrap();
    let (home, cfg) = setup(tmp.path(), "source");
    let repo = tmp.path().join("remote.git");
    let git = |args: &[&str]| run_git(&repo, args).unwrap();
    let run = |request| execute(&home, &cfg, request, &AtomicBool::new(false), |_| {});
    let file = home.join(".codex/AGENTS.md");
    fs::write(&file, "past").unwrap();
    send(&home, &cfg);
    git(&["branch", "other", "main"]);
    git(&["tag", "saved", "main"]);
    let other = git(&["rev-parse", "other"]);
    fs::write(&file, "current").unwrap();
    send(&home, &cfg);
    let old = git(&["rev-parse", "main"]);
    let tree = git(&["rev-parse", "main^{tree}"]);
    let plan = run(Request::Prepare).unwrap();
    assert_eq!(plan.commits, 2);
    assert!(plan.files >= 2 && plan.backup_bytes > 0 && plan.history_bytes > 0);
    assert_eq!(git(&["rev-parse", "main"]), old);
    let compacted = run(Request::Apply { plan: plan.plan })
        .unwrap()
        .compacted
        .unwrap();
    assert_eq!(git(&["rev-list", "--count", "main"]), "1");
    assert_eq!(git(&["rev-parse", "main^{tree}"]), tree);
    assert_eq!(git(&["rev-parse", "saved"]), other);
    assert_eq!(git(&["rev-parse", "other"]), other);
    assert_eq!(
        run(Request::Prepare).unwrap().compacted.as_ref(),
        Some(&compacted)
    );
    git(&["reflog", "expire", "--expire=now", "--all"]);
    git(&["gc", "--prune=now"]);
    assert!(run_git(&repo, &["cat-file", "-e", &old]).is_err());
    run(Request::Restore {
        revision: compacted,
    })
    .unwrap();
    assert_eq!(git(&["rev-parse", "main"]), old);
    assert_eq!(fs::read_to_string(file).unwrap(), "current");
}

#[test]
fn compaction_refuses_corrupt_backups_or_concurrent_changes() {
    use crate::auto_sync::compact::{execute, Request};
    let tmp = tempfile::tempdir().unwrap();
    let (home, cfg) = setup(tmp.path(), "source");
    let repo = tmp.path().join("remote.git");
    let run = |request| execute(&home, &cfg, request, &AtomicBool::new(false), |_| {});
    let file = home.join(".codex/AGENTS.md");
    fs::write(&file, "initial").unwrap();
    legacy(&home, &cfg);
    let first = run(Request::Prepare).unwrap();
    assert_eq!(first.commits, 1);
    assert!(run(Request::Apply { plan: first.plan }).is_err());
    fs::write(&file, "second revision").unwrap();
    legacy(&home, &cfg);
    let plan = run(Request::Prepare).unwrap();
    let bundle = fs::read(&plan.backup).unwrap();
    fs::write(&plan.backup, "bad backup").unwrap();
    assert!(run(Request::Apply {
        plan: plan.plan.clone()
    })
    .is_err());
    assert_eq!(run_git(&repo, &["rev-parse", "main"]).unwrap(), plan.tip);
    fs::write(&plan.backup, bundle).unwrap();
    fs::write(&file, "peer change after preview").unwrap();
    legacy(&home, &cfg);
    assert!(run(Request::Apply { plan: plan.plan }).is_err());
    let next = run(Request::Prepare).unwrap();
    let compacted = run(Request::Apply { plan: next.plan })
        .unwrap()
        .compacted
        .unwrap();
    // The existing shallow mirror follows the new root on its next normal push.
    fs::write(file, "after compaction").unwrap();
    assert_eq!(send(&home, &cfg).pushed_updated, 1);
    assert!(run(Request::Restore {
        revision: compacted
    })
    .is_err());
    assert_eq!(
        run_git(&repo, &["rev-list", "--count", "main"]).unwrap(),
        "2"
    );
}

#[test]
fn compaction_refuses_mixed_repositories_and_respects_cancellation() {
    use crate::auto_sync::compact::{execute, Request};
    let tmp = tempfile::tempdir().unwrap();
    let (home, cfg) = setup(tmp.path(), "source");
    fs::write(home.join(".codex/AGENTS.md"), "sync data").unwrap();
    send(&home, &cfg);
    let run = |cancel| {
        execute(
            &home,
            &cfg,
            Request::Prepare,
            &AtomicBool::new(cancel),
            |_| {},
        )
    };
    assert!(run(true).is_err());
    let root = default_clone_dir(&home);
    fs::write(root.join("unrelated.txt"), "another project").unwrap();
    run_git(&root, &["add", "unrelated.txt"]).unwrap();
    run_git(
        &root,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-m",
            "Mixed repo",
        ],
    )
    .unwrap();
    run_git(&root, &["push", "origin", "HEAD:main"]).unwrap();
    assert!(run(false).unwrap_err().contains("not a verified"));
}
