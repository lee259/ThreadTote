use super::*;
use crate::agents::claude::project_key as claude_project_key;
use crate::migration;
use serde_json::Value;
use std::process::Command;

#[test]
fn incremental_folder_sync_encrypts_fast_forwards_and_preserves_conflicts() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home_a = dir.path().join("home-a");
    let home_b = dir.path().join("home-b");
    fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
    fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

    let key_path = dir.path().join("sync.key");
    let key_info = migration::generate_key(key_path.clone()).unwrap();
    let recipient = key_info["recipient"].as_str().unwrap().to_owned();

    let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-11111111-1111-4111-8111-111111111111.jsonl";
    let turn1 = "{\"type\":\"session_meta\",\"payload\":{\"id\":\"11111111-1111-4111-8111-111111111111\",\"cwd\":\"/tmp/demo\"}}\n";
    let turn2 =
        "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 2\"}}\n";
    fs::write(home_a.join(".codex").join(session_rel), turn1).unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex],
        recipient: Some(recipient.clone()),
        identity: Some(key_path.clone()),
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "mac-b".into(),
        ..cfg_a.clone()
    };

    // Push from A (encrypted)
    let r1 = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    assert_eq!(r1.pushed_added, 1);
    assert!(sync_dir
        .join("devices/mac-a/codex/sessions")
        .join(format!("{session_rel}.age"))
        .is_file());

    // Second push with no changes does zero re-encryption/writes
    let r2 = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    assert_eq!(r2.pushed_added, 0);
    assert_eq!(r2.pushed_updated, 0);
    assert_eq!(r2.pushed_unchanged, 1);

    let remote = inspect_incoming(&home_b, &Roots::new(&home_b), &cfg_b).unwrap();
    assert_eq!(remote.devices, ["mac-a"]);
    assert_eq!(remote.items[0].relative_path, session_rel);
    assert!(inspect_incoming(&home_a, &Roots::new(&home_a), &cfg_a)
        .unwrap()
        .items
        .is_empty());
    // Pull into B creates the decrypted session
    let p1 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(p1.pulled_new, 1);
    assert_eq!(
        fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap(),
        turn1
    );

    // Append turn 2 on A -> fast-forwards cleanly on B with backup
    fs::write(
        home_a.join(".codex").join(session_rel),
        format!("{turn1}{turn2}"),
    )
    .unwrap();
    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let p2 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(p2.pulled_updated, 1);
    assert!(p2.backup_directory.is_some());
    assert_eq!(
        fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap(),
        format!("{turn1}{turn2}")
    );

    // Diverge on both A and B -> conflict preserved, B is NOT overwritten
    fs::write(
        home_a.join(".codex").join(session_rel),
        format!("{turn1}{turn2}{{\"turn\":\"A\"}}\n"),
    )
    .unwrap();
    let b_diverged = format!("{turn1}{turn2}{{\"turn\":\"B\"}}\n");
    fs::write(home_b.join(".codex").join(session_rel), &b_diverged).unwrap();
    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let p3 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(p3.conflicts.len(), 1);
    assert_eq!(
        fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap(),
        b_diverged
    );
}

#[test]
fn refuses_to_receive_a_file_when_the_intent_cannot_be_saved() {
    let temp = tempfile::tempdir().unwrap();
    let sender = temp.path().join("sender");
    let receiver = temp.path().join("receiver");
    let source = sender.join(".codex/AGENTS.md");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    fs::write(&source, "synthetic guidance").unwrap();
    let sender_config = AutoSyncConfig {
        transport: SyncTransport::Folder {
            path: temp.path().join("shared"),
        },
        device_id: "sender".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&sender)
    };
    run_auto_sync(
        &sender,
        Roots::new(&sender),
        &sender_config,
        SyncDirection::Push,
    )
    .unwrap();
    let receiver_config = AutoSyncConfig {
        device_id: "receiver".into(),
        ..sender_config
    };
    let state_file = state_path(&config_path(&receiver));
    let report = run_auto_sync_with_controls(
        &receiver,
        Roots::new(&receiver),
        &receiver_config,
        SyncDirection::Pull,
        &AtomicBool::new(false),
        &mut |progress| {
            if progress.stage == "pulling" {
                fs::create_dir_all(&state_file).unwrap();
            }
        },
    )
    .unwrap();
    assert_eq!(report.pulled_new, 0);
    assert!(!receiver.join(".codex/AGENTS.md").exists());
    assert_eq!(report.pull_issues.len(), 1);
    let error = report.recording_error.unwrap();
    assert!(error.contains("Could not save sync state"));
    assert_eq!(
        load_history(&receiver, 1)[0].error.as_deref(),
        Some(error.as_str())
    );
    assert!(state_file.is_dir());
}

#[test]
fn large_encrypted_sync_file_round_trips_through_git_parts() {
    let dir = tempfile::tempdir().unwrap();
    let bare = dir.path().join("remote.git");
    assert!(Command::new("git")
        .args(["init", "--bare", "-q"])
        .arg(&bare)
        .status()
        .unwrap()
        .success());
    let home_a = dir.path().join("a");
    let home_b = dir.path().join("b");
    let source = home_a.join(".codex/AGENTS.md");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    let key_path = dir.path().join("identity.agekey");
    let key_info = migration::generate_key(key_path.clone()).unwrap();
    let recipient = key_info["recipient"].as_str().unwrap().to_owned();

    fs::File::create(&source)
        .unwrap()
        .set_len(SINGLE_FILE_BYTES + 1)
        .unwrap();
    let clone_a = dir.path().join("clone-a");
    let cfg_a = AutoSyncConfig {
        transport: SyncTransport::Git {
            repo_url: bare.to_string_lossy().into_owned(),
            branch: "main".into(),
            local_clone: clone_a.clone(),
        },
        device_id: "dev-a".into(),
        recipient: Some(recipient),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home_a)
    };
    let status = inspect_auto_sync_status(&home_a, Roots::new(&home_a), &cfg_a).unwrap();
    assert_eq!(status.items[0].status, AutoSyncItemStatus::PendingChunked);

    let report = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    assert_eq!(report.pushed_added, 1);
    let remote_dir = clone_a.join("devices/dev-a");
    let committed = read_sync_index(&cfg_a, "dev-a");
    let entry = committed.files.get("codex/guidance/AGENTS.md").unwrap();
    assert!(entry.encrypted);
    let paths = entry.cas.as_ref().unwrap().paths(entry).unwrap();
    assert_eq!(paths.len(), 9);
    // The eight all-zero chunks share one authenticated ciphertext.
    assert_eq!(paths.iter().collect::<BTreeSet<_>>().len(), 2);
    assert!(paths
        .iter()
        .all(|name| fs::metadata(clone_a.join(name)).unwrap().len() < SINGLE_FILE_BYTES));
    assert!(!remote_dir.join(&entry.stored_path).exists());
    let cfg_b = AutoSyncConfig {
        transport: SyncTransport::Git {
            repo_url: bare.to_string_lossy().into_owned(),
            branch: "main".into(),
            local_clone: dir.path().join("clone-b"),
        },
        device_id: "dev-b".into(),
        identity: Some(key_path.clone()),
        ..cfg_a.clone()
    };
    let report = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(report.pulled_new, 1);
    let received = home_b.join(".codex/AGENTS.md");
    assert_eq!(
        sha256_hex(&fs::read(received).unwrap()),
        entry.source_sha256
    );

    fs::write(clone_a.join(&paths[0]), b"corrupted").unwrap();
    assert!(mirror_file::read(&remote_dir, entry, &cfg_b, &AtomicBool::new(false)).is_err());
    // The next Git run restores the committed mirror and replaces the old parts with the short file.
    fs::write(&source, "short update").unwrap();
    let report = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    assert_eq!(report.pushed_updated, 1);
    assert!(paths.iter().all(|path| !clone_a.join(path).exists()));
}

#[test]
fn sync_excludes_files_above_the_supported_size_without_reporting_pending_upload() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let source = home.join(".codex/AGENTS.md");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    fs::File::create(&source)
        .unwrap()
        .set_len(MAX_SOURCE_BYTES + 1)
        .unwrap();
    let cfg = AutoSyncConfig {
        transport: SyncTransport::Folder {
            path: dir.path().join("remote"),
        },
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };
    let status = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
    assert_eq!(status.excluded_size, 1);
    assert_eq!(status.items[0].status, AutoSyncItemStatus::ExcludedSize);
    assert_eq!(status.pending_new, 0);
    let report = run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Push).unwrap();
    assert_eq!(report.pushed_added, 0);
}

#[test]
fn incremental_git_sync_pushes_and_pulls_between_two_devices() {
    let dir = tempfile::tempdir().unwrap();
    let bare = dir.path().join("remote.git");
    let init = Command::new("git")
        .args(["init", "--bare", "-q", &bare.to_string_lossy()])
        .status()
        .unwrap();
    assert!(init.success());

    let home_a = dir.path().join("home-a");
    let home_b = dir.path().join("home-b");
    fs::create_dir_all(home_a.join(".codex")).unwrap();
    fs::create_dir_all(home_b.join(".codex")).unwrap();
    fs::write(home_a.join(".codex/AGENTS.md"), "# Team rules\n").unwrap();

    let clone_a = dir.path().join("clone-a");
    let clone_b = dir.path().join("clone-b");
    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Git {
            repo_url: bare.to_string_lossy().into_owned(),
            branch: "main".into(),
            local_clone: clone_a.clone(),
        },
        device_id: "dev-a".into(),
        agents: vec![Agent::Codex],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    // Seed git identity in clone after first init if global git config is absent.
    let cfg_b = AutoSyncConfig {
        transport: SyncTransport::Git {
            repo_url: bare.to_string_lossy().into_owned(),
            branch: "main".into(),
            local_clone: clone_b,
        },
        device_id: "dev-b".into(),
        ..cfg_a.clone()
    };

    assert!(test_connection(&home_a, &cfg_a).unwrap().ok);
    assert!(!clone_a.exists());
    let mut confirmed = Vec::new();
    let pushed = run_auto_sync_with_controls(
        &home_a,
        Roots::new(&home_a),
        &cfg_a,
        SyncDirection::Push,
        &AtomicBool::new(false),
        &mut |progress| {
            if progress.stage == "pushed" {
                confirmed.extend(progress.synced_keys.unwrap_or_default());
            }
        },
    )
    .unwrap();
    assert_eq!(pushed.pushed_added, 1);
    assert_eq!(confirmed, ["codex/guidance/AGENTS.md"]);

    // The worktree can change independently of the most recent confirmed push.
    fs::write(clone_a.join("devices/dev-a/index.json"), "{}").unwrap();
    let snapshot = inspect_auto_sync_status(&home_a, Roots::new(&home_a), &cfg_a).unwrap();
    assert_eq!(snapshot.synced, 1);
    assert_eq!(snapshot.pending_new, 0);

    let pulled = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pulled.pulled_new, 1);
    assert_eq!(
        fs::read_to_string(home_b.join(".codex/AGENTS.md")).unwrap(),
        "# Team rules\n"
    );

    fs::rename(&bare, dir.path().join("offline.git")).unwrap();
    // The post-sync overview can use the confirmed revision with the server offline.
    let confirmed = inspect_after_sync(&home_b, &Roots::new(&home_b), &cfg_b).unwrap();
    assert!(confirmed.stale_error.is_none());
    assert_eq!(confirmed.devices, ["dev-a"]);
    assert!(confirmed.items.is_empty());
    // Overview fallback uses the committed tracking ref even if the mirror
    // worktree is dirty. Commands that require a fresh remote remain strict.
    let cached = inspect_overview(&home_a, &Roots::new(&home_a), &cfg_a).unwrap();
    assert!(cached.stale_error.is_some());
    assert!(inspect_incoming(&home_a, &Roots::new(&home_a), &cfg_a).is_err());
    let cached = inspect_overview(&home_b, &Roots::new(&home_b), &cfg_b).unwrap();
    assert_eq!(cached.devices, ["dev-a"]);
    assert!(cached.stale_error.is_some());
    let mut changed = cfg_b.clone();
    if let SyncTransport::Git { branch, .. } = &mut changed.transport {
        *branch = "another-branch".into();
    }
    assert!(inspect_overview(&home_b, &Roots::new(&home_b), &changed).is_err());
    let result = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Pull);
    assert!(result.unwrap_err().starts_with("git fetch"));
}

#[test]
fn installs_codex_and_claude_stop_hooks_idempotently() {
    let dir = tempfile::tempdir().unwrap();
    let codex = dir.path().join(".codex");
    let claude = dir.path().join(".claude");

    let codex_path = install_codex_stop_hook(&codex, "threadtote", None, None).unwrap();
    install_codex_stop_hook(
        &codex,
        "threadtote",
        Some("Stop"),
        Some("threadtote auto-sync run"),
    )
    .unwrap();
    let codex_json: Value =
        serde_json::from_str(&fs::read_to_string(&codex_path).unwrap()).unwrap();
    assert_eq!(codex_json["hooks"]["Stop"].as_array().unwrap().len(), 1);
    assert_eq!(
        codex_json["hooks"]["Stop"][0]["hooks"][0]["command"].as_str(),
        Some("threadtote auto-sync run")
    );

    let claude_path =
        install_claude_stop_hook(&claude, "threadtote", Some("SessionEnd"), None).unwrap();
    install_claude_stop_hook(&claude, "threadtote", Some("SessionEnd"), None).unwrap();
    let claude_json: Value =
        serde_json::from_str(&fs::read_to_string(&claude_path).unwrap()).unwrap();
    assert_eq!(
        claude_json["hooks"]["SessionEnd"].as_array().unwrap().len(),
        1
    );
}

#[test]
fn tests_connection_records_history_and_resolves_conflicts() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared");
    let home_a = dir.path().join("home-a");
    let home_b = dir.path().join("home-b");
    fs::create_dir_all(home_a.join(".codex")).unwrap();
    fs::create_dir_all(home_b.join(".codex")).unwrap();
    fs::write(home_a.join(".codex/AGENTS.md"), "# From A\n").unwrap();
    fs::write(home_b.join(".codex/AGENTS.md"), "# From B\n").unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "mac-b".into(),
        ..cfg_a.clone()
    };

    let probe = test_connection(&home_a, &cfg_a).unwrap();
    assert!(probe.ok);
    assert_eq!(probe.transport, "folder");

    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let pull = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pull.conflicts.len(), 1);
    assert_eq!(pending_conflicts(&home_b).unwrap().len(), 1);
    assert_eq!(load_history(&home_b, 10).len(), 1);

    // Resolve by taking remote: backs up local and overwrites with A's file.
    let resolved = resolve_conflict(
        &home_b,
        Roots::new(&home_b),
        &cfg_b,
        "mac-a",
        Agent::Codex,
        "guidance",
        "AGENTS.md",
        ConflictResolution::UseRemote,
    )
    .unwrap();
    assert!(resolved.resolved);
    assert_eq!(
        fs::read_to_string(resolved.backup_path.unwrap()).unwrap(),
        "# From B\n"
    );
    assert!(resolved.remaining_conflicts.is_empty());
    assert_eq!(
        fs::read_to_string(home_b.join(".codex/AGENTS.md")).unwrap(),
        "# From A\n"
    );
    let push = || run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Push).unwrap();
    assert_eq!(push().pushed_added, 0);
    fs::write(home_b.join(".codex/AGENTS.md"), "# Edited\n").unwrap();
    assert_eq!(push().pushed_added, 1);
    fs::write(home_b.join(".codex/AGENTS.md"), "# From A\n").unwrap();
    assert_eq!(push().pushed_updated, 1);
}

#[test]
fn renders_launchd_and_systemd_schedules() {
    let bin = Path::new("/usr/local/bin/threadtote");
    let log = Path::new("/tmp/autosync.log");

    let plist = render_launchd_plist(
        bin,
        &SyncSchedule::Weekly {
            days: vec![1, 7],
            hour: 22,
            minute: 30,
        },
        log,
    );
    assert!(plist.contains("<integer>1</integer>"));
    assert!(plist.contains("<integer>0</integer>")); // ISO Sunday (7) -> launchd 0
    assert!(plist.contains("<integer>22</integer>"));
    assert!(plist.contains("<integer>30</integer>"));

    let (service, timer) = render_systemd_units(bin, &SyncSchedule::Daily { hour: 9, minute: 5 });
    assert!(service.contains("auto-sync run"));
    assert!(timer.contains("OnCalendar=*-*-* 09:05:00"));
}

#[test]
fn syncs_codex_and_claude_skills_incrementally() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home_a = dir.path().join("home-a");
    let home_b = dir.path().join("home-b");

    fs::create_dir_all(home_a.join(".agents/skills/my-skill/scripts")).unwrap();
    fs::create_dir_all(home_a.join(".agents/skills/my-skill/node_modules/pkg")).unwrap();
    fs::write(
        home_a.join(".agents/skills/my-skill/SKILL.md"),
        "# Codex Skill\n",
    )
    .unwrap();
    fs::write(
        home_a.join(".agents/skills/my-skill/scripts/run.sh"),
        "echo ok\n",
    )
    .unwrap();
    fs::write(
        home_a.join(".agents/skills/my-skill/node_modules/pkg/index.js"),
        "ignored",
    )
    .unwrap();

    fs::create_dir_all(home_a.join(".claude/skills/claude-skill")).unwrap();
    fs::write(
        home_a.join(".claude/skills/claude-skill/SKILL.md"),
        "# Claude Skill\n",
    )
    .unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex, Agent::ClaudeCode],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "mac-b".into(),
        ..cfg_a.clone()
    };

    let pushed = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    assert_eq!(pushed.pushed_added, 3);

    let pulled = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pulled.pulled_new, 3);
    assert_eq!(
        fs::read_to_string(home_b.join(".agents/skills/my-skill/SKILL.md")).unwrap(),
        "# Codex Skill\n"
    );
    assert_eq!(
        fs::read_to_string(home_b.join(".agents/skills/my-skill/scripts/run.sh")).unwrap(),
        "echo ok\n"
    );
    assert!(!home_b
        .join(".agents/skills/my-skill/node_modules/pkg/index.js")
        .exists());
    assert_eq!(
        fs::read_to_string(home_b.join(".claude/skills/claude-skill/SKILL.md")).unwrap(),
        "# Claude Skill\n"
    );
}

#[test]
fn remaps_paths_across_devices_without_ping_pong() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home_a = dir.path().join("alice");
    let home_b = dir.path().join("bob");
    fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
    fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

    let repo_a = home_a
        .join("work")
        .join("demo")
        .to_string_lossy()
        .into_owned();
    let repo_b = home_b
        .join("work")
        .join("demo")
        .to_string_lossy()
        .into_owned();
    let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-22222222-2222-4222-8222-222222222222.jsonl";
    let turn1_a = format!(
        "{}\n",
        json!({
            "type": "session_meta",
            "payload": {
                "id": "22222222-2222-4222-8222-222222222222",
                "cwd": repo_a,
            }
        })
    );
    let turn2 =
        "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"next\"}}\n";
    fs::write(home_a.join(".codex").join(session_rel), &turn1_a).unwrap();

    // Also seed a Claude Code session and memory under alice's encoded project directory.
    let key_a = claude_project_key(&repo_a);
    let key_b = claude_project_key(&repo_b);
    let claude_sid = "44444444-4444-4444-8444-444444444444";
    fs::create_dir_all(home_a.join(".claude/projects").join(&key_a).join("memory")).unwrap();
    let claude_session_rel = format!("projects/{key_a}/{claude_sid}.jsonl");
    let claude_turn = format!(
        "{}\n",
        json!({
            "type": "user",
            "sessionId": claude_sid,
            "cwd": repo_a,
            "message": { "role": "user", "content": "hi" }
        })
    );
    fs::write(
        home_a.join(".claude").join(&claude_session_rel),
        &claude_turn,
    )
    .unwrap();
    fs::write(
        home_a
            .join(".claude/projects")
            .join(&key_a)
            .join("memory/MEMORY.md"),
        "# Notes\n",
    )
    .unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-alice".into(),
        agents: vec![Agent::Codex, Agent::ClaudeCode],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "mac-bob".into(),
        ..cfg_a.clone()
    };

    // Alice pushes -> Bob pulls (auto home remapping)
    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let pull_b = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pull_b.pulled_new, 3);
    assert!(pull_b.conflicts.is_empty());

    // Codex session on Bob has Bob's cwd
    let bob_codex = fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap();
    let bob_codex_json: Value = serde_json::from_str(bob_codex.lines().next().unwrap()).unwrap();
    assert_eq!(
        bob_codex_json["payload"]["cwd"].as_str(),
        Some(repo_b.as_str())
    );

    // Claude session and memory landed under Bob's encoded project directory with Bob's cwd
    let bob_claude_session = home_b
        .join(".claude/projects")
        .join(&key_b)
        .join(format!("{claude_sid}.jsonl"));
    assert!(bob_claude_session.is_file());
    let bob_claude_text = fs::read_to_string(&bob_claude_session).unwrap();
    let bob_claude_json: Value =
        serde_json::from_str(bob_claude_text.lines().next().unwrap()).unwrap();
    assert_eq!(bob_claude_json["cwd"].as_str(), Some(repo_b.as_str()));
    assert!(home_b
        .join(".claude/projects")
        .join(&key_b)
        .join("memory/MEMORY.md")
        .is_file());

    // An unchanged receiver must not publish its own copy, even with rewritten paths.
    let check_b = || {
        let status = inspect_auto_sync_status(&home_b, Roots::new(&home_b), &cfg_b).unwrap();
        assert_eq!((status.synced, status.pending_new), (3, 0));
        assert!(inspect_incoming(&home_b, &Roots::new(&home_b), &cfg_b)
            .unwrap()
            .items
            .is_empty());
        let sent =
            run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Both).unwrap();
        assert!(sent.conflicts.is_empty());
        assert_eq!((sent.pushed_added, sent.pushed_updated), (0, 0));
        assert!(read_sync_index(&cfg_b, "mac-bob").files.is_empty());
    };
    check_b();
    // Upgrade a state file written before receipts existed.
    let path = state_path(&config_path(&home_b));
    let mut legacy: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    legacy.as_object_mut().unwrap().remove("receipts");
    fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
    check_b();
    assert_eq!(read_state(&path).unwrap().receipts.len(), 3);
    let other = AutoSyncConfig {
        transport: SyncTransport::Folder {
            path: dir.path().join("another"),
        },
        ..cfg_b.clone()
    };
    assert_eq!(
        inspect_auto_sync_status(&home_b, Roots::new(&home_b), &other)
            .unwrap()
            .pending_new,
        3
    );
    let pull_a = run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Pull).unwrap();
    assert!(pull_a.conflicts.is_empty());
    assert_eq!(pull_a.pulled_updated, 0);
    assert_eq!(pull_a.pulled_new, 0);

    // Alice appends turn 2 -> Bob pulls -> fast-forwards cleanly and preserves Bob's cwd
    fs::write(
        home_a.join(".codex").join(session_rel),
        format!("{turn1_a}{turn2}"),
    )
    .unwrap();
    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let pull_b2 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pull_b2.pulled_updated, 1);
    assert!(pull_b2.conflicts.is_empty());
    let bob_codex2 = fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap();
    let bob_codex2_json: Value = serde_json::from_str(bob_codex2.lines().next().unwrap()).unwrap();
    assert_eq!(
        bob_codex2_json["payload"]["cwd"].as_str(),
        Some(repo_b.as_str())
    );
    assert!(bob_codex2.contains("next"));
    let path = home_b.join(".codex").join(session_rel);
    let compressed = path.with_extension("jsonl.zst");
    fs::write(
        &compressed,
        zstd::stream::encode_all(bob_codex2.as_bytes(), 5).unwrap(),
    )
    .unwrap();
    fs::remove_file(path).unwrap();
    check_b();
    fs::write(
        &compressed,
        zstd::stream::encode_all(format!("{bob_codex2}{turn2}").as_bytes(), 5).unwrap(),
    )
    .unwrap();
    let sent = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Push).unwrap();
    assert_eq!(sent.pushed_added, 1);
}

#[test]
fn compression_only_does_not_reupload_or_remove_a_confirmed_codex_session() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let mirror = dir.path().join("mirror");
    let relative =
        "sessions/rollout-2026-12-11T10-00-00-33333333-3333-4333-8333-333333333333.jsonl";
    let source = home.join(".codex").join(relative);
    let compressed = source.with_extension("jsonl.zst");
    let content = b"{\"type\":\"session_meta\",\"payload\":{\"id\":\"33333333-3333-4333-8333-333333333333\",\"cwd\":\"/tmp/demo\"}}\n";
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    fs::write(&source, content).unwrap();
    let config = AutoSyncConfig {
        transport: SyncTransport::Folder {
            path: mirror.clone(),
        },
        device_id: "test".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };
    let sync = || {
        run_workbench_sync(
            &home,
            Roots::new(&home),
            &config,
            None,
            &AtomicBool::new(false),
            &mut |_| {},
        )
        .unwrap()
    };
    assert_eq!(sync().pushed_added, 1);
    fs::write(
        &compressed,
        zstd::stream::encode_all(content.as_slice(), 3).unwrap(),
    )
    .unwrap();
    fs::remove_file(&source).unwrap();

    let status = inspect_auto_sync_status(&home, Roots::new(&home), &config).unwrap();
    assert_eq!(
        (status.synced, status.pending_new, status.pending_removal),
        (1, 0, 0)
    );
    let repeat = sync();
    assert_eq!(
        (
            repeat.pushed_added,
            repeat.pushed_unchanged,
            repeat.pushed_removed
        ),
        (0, 1, 0)
    );
    let remote = mirror.join("devices/test/codex/sessions");
    assert_eq!(fs::read(remote.join(relative)).unwrap(), content);
    assert!(!remote.join(format!("{relative}.zst")).exists());

    let extended = [content.as_slice(), b"{}\n"].concat();
    fs::write(
        &compressed,
        zstd::stream::encode_all(extended.as_slice(), 3).unwrap(),
    )
    .unwrap();
    let changed = inspect_auto_sync_status(&home, Roots::new(&home), &config).unwrap();
    assert_eq!(
        (changed.synced, changed.pending_new, changed.pending_removal),
        (0, 1, 0)
    );
    assert_eq!(sync().pushed_added, 1);
    assert_eq!(
        zstd::stream::decode_all(fs::File::open(remote.join(format!("{relative}.zst"))).unwrap())
            .unwrap(),
        extended
    );
}

#[test]
fn fast_forwards_and_preserves_ahead_zstd_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home_a = dir.path().join("home-a");
    let home_b = dir.path().join("home-b");
    fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
    fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

    let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-33333333-3333-4333-8333-333333333333.jsonl.zst";
    let turn1 = "{\"type\":\"session_meta\",\"payload\":{\"id\":\"33333333-3333-4333-8333-333333333333\",\"cwd\":\"/tmp/demo\"}}\n";
    let turn2 =
        "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 2\"}}\n";
    let turn3 =
        "{\"type\":\"response_item\",\"payload\":{\"role\":\"user\",\"content\":\"turn 3\"}}\n";

    fs::write(
        home_a.join(".codex").join(session_rel),
        zstd::stream::encode_all(turn1.as_bytes(), 3).unwrap(),
    )
    .unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "mac-b".into(),
        ..cfg_a.clone()
    };

    // Initial push/pull of .jsonl.zst
    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let p1 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(p1.pulled_new, 1);

    // Append turn 2 on A and re-compress -> B fast-forwards cleanly with zero conflict
    fs::write(
        home_a.join(".codex").join(session_rel),
        zstd::stream::encode_all(format!("{turn1}{turn2}").as_bytes(), 3).unwrap(),
    )
    .unwrap();
    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let p2 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(p2.pulled_updated, 1);
    assert!(p2.conflicts.is_empty());

    fs::write(
        home_b.join(".codex").join(session_rel),
        zstd::stream::encode_all(format!("{turn1}{turn2}").as_bytes(), 15).unwrap(),
    )
    .unwrap();
    let push = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Push).unwrap();
    assert_eq!(push.pushed_added, 0);
    // B moves ahead to turn 3 while A is still at turn 2 -> B keeps turn 3 safely
    let b_ahead = format!("{turn1}{turn2}{turn3}");
    fs::write(
        home_b.join(".codex").join(session_rel),
        zstd::stream::encode_all(b_ahead.as_bytes(), 3).unwrap(),
    )
    .unwrap();
    let p3 = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert!(p3.conflicts.is_empty());
    let decoded_b = zstd::stream::decode_all(
        fs::read(home_b.join(".codex").join(session_rel))
            .unwrap()
            .as_slice(),
    )
    .unwrap();
    assert_eq!(String::from_utf8(decoded_b).unwrap(), b_ahead);
    let push = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Push).unwrap();
    assert_eq!(push.pushed_added, 1);
}

#[test]
fn custom_path_mapping_overrides_home_dir_mapping() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home_a = dir.path().join("work-user");
    let home_b = dir.path().join("home-user");
    fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
    fs::create_dir_all(home_b.join(".codex/sessions/2026/04/01")).unwrap();

    let remote_root = home_a
        .join("company-monorepo")
        .to_string_lossy()
        .into_owned();
    let local_root = home_b
        .join("personal")
        .join("code")
        .to_string_lossy()
        .into_owned();
    let remote_app = home_a
        .join("company-monorepo")
        .join("app")
        .to_string_lossy()
        .into_owned();
    let local_app = home_b
        .join("personal")
        .join("code")
        .join("app")
        .to_string_lossy()
        .into_owned();
    let session_rel = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-55555555-5555-4555-8555-555555555555.jsonl";
    let turn = format!(
        "{}\n",
        json!({
            "type": "session_meta",
            "payload": {
                "id": "55555555-5555-4555-8555-555555555555",
                "cwd": remote_app,
            }
        })
    );
    fs::write(home_a.join(".codex").join(session_rel), &turn).unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "work-mac".into(),
        agents: vec![Agent::Codex],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "home-mac".into(),
        path_mappings: vec![PathMapping {
            remote_prefix: remote_root,
            local_prefix: local_root,
        }],
        ..cfg_a.clone()
    };

    run_auto_sync(&home_a, Roots::new(&home_a), &cfg_a, SyncDirection::Push).unwrap();
    let pull = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pull.pulled_new, 1);
    let content = fs::read_to_string(home_b.join(".codex").join(session_rel)).unwrap();
    let parsed: Value = serde_json::from_str(content.lines().next().unwrap()).unwrap();
    assert_eq!(parsed["payload"]["cwd"].as_str(), Some(local_app.as_str()));
}

#[test]
fn renders_autostart_entries_with_background_flag() {
    let exe = Path::new("/Applications/ThreadTote.app/Contents/MacOS/threadtote-desktop");
    let plist = render_autostart_plist(exe);
    assert!(plist.contains("<string>--background</string>"));
    assert!(plist.contains("<key>RunAtLoad</key>"));

    let desktop = render_autostart_desktop_entry(exe);
    assert!(desktop.contains("--background"));
    assert!(desktop.contains("X-GNOME-Autostart-enabled=true"));
}

#[test]
fn cancels_auto_sync_cleanly_when_cancel_token_is_set() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home = dir.path().join("home");
    fs::create_dir_all(home.join(".codex")).unwrap();
    fs::write(home.join(".codex/AGENTS.md"), "# rules\n").unwrap();

    let cfg = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder { path: sync_dir },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cancel = AtomicBool::new(true);
    let err = run_auto_sync_with_controls(
        &home,
        Roots::new(&home),
        &cfg,
        SyncDirection::Both,
        &cancel,
        &mut |_| {},
    )
    .unwrap_err();
    assert_eq!(err, "Sync cancelled.");
}

#[test]
fn pushes_selected_items_without_deleting_existing_remote_files() {
    let dir = tempfile::tempdir().unwrap();
    let sync_dir = dir.path().join("shared-sync");
    let home_a = dir.path().join("home-a");
    let home_b = dir.path().join("home-b");
    fs::create_dir_all(home_a.join(".codex/sessions/2026/04/01")).unwrap();
    fs::create_dir_all(home_a.join(".agents/skills/keep-skill")).unwrap();
    fs::write(home_a.join(".codex/AGENTS.md"), "# Team rules\n").unwrap();
    fs::write(
        home_a.join(".agents/skills/keep-skill/SKILL.md"),
        "# Keep skill\n",
    )
    .unwrap();
    let session_a = "sessions/2026/04/01/rollout-2026-04-01T10-00-00-66666666-6666-4666-8666-666666666666.jsonl";
    fs::write(
        home_a.join(".codex").join(session_a),
        "{\"type\":\"session_meta\",\"payload\":{\"id\":\"66666666-6666-4666-8666-666666666666\",\"cwd\":\"/tmp/demo\"}}\n",
    )
    .unwrap();

    let cfg_a = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex],
        recipient: None,
        identity: None,
        interval_minutes: 15,
        schedule: None,
        auto_merge: true,
        path_mappings: Vec::new(),
        share_workspaces: None,
        keep_running_in_background: true,
    };
    let cfg_b = AutoSyncConfig {
        device_id: "mac-b".into(),
        ..cfg_a.clone()
    };

    // First push only guidance
    let sel1 = vec![Selection {
        agent: Agent::Codex,
        guidance: true,
        ..Default::default()
    }];
    let cancel = AtomicBool::new(false);
    let r1 = push_selection_with_controls(
        &home_a,
        Roots::new(&home_a),
        &cfg_a,
        &sel1,
        &cancel,
        &mut |_| {},
    )
    .unwrap();
    assert_eq!(r1.pushed_added, 1);

    // Second push only one session + one skill; guidance must remain in remote index
    let sel2 = vec![Selection {
        agent: Agent::Codex,
        sessions: vec![session_a.into()],
        skills: vec!["keep-skill".into()],
        ..Default::default()
    }];
    let r2 = push_selection_with_controls(
        &home_a,
        Roots::new(&home_a),
        &cfg_a,
        &sel2,
        &cancel,
        &mut |_| {},
    )
    .unwrap();
    assert_eq!(r2.pushed_added, 2);

    // Device B pulls all 3 files seamlessly
    let pull_b = run_auto_sync(&home_b, Roots::new(&home_b), &cfg_b, SyncDirection::Pull).unwrap();
    assert_eq!(pull_b.pulled_new, 3);
    assert!(home_b.join(".codex/AGENTS.md").is_file());
    assert!(home_b.join(".codex").join(session_a).is_file());
    assert!(home_b.join(".agents/skills/keep-skill/SKILL.md").is_file());
}

#[test]
fn approved_sync_rejects_changes_and_lists_confirmed_removals() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let sync = dir.path().join("sync");
    let source = home.join(".codex/AGENTS.md");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    fs::write(&source, "seed").unwrap();
    let cfg = AutoSyncConfig {
        transport: SyncTransport::Folder { path: sync.clone() },
        device_id: "test".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };
    let apply = |id: &str| {
        run_auto_sync_with_plan(
            &home,
            Roots::new(&home),
            &cfg,
            SyncDirection::Both,
            Some(id),
            &AtomicBool::new(false),
            &mut |_| {},
        )
    };
    let preview = || preview_auto_sync(&home, Roots::new(&home), &cfg).unwrap();
    let before = preview();
    fs::write(&source, "edit").unwrap();
    assert_eq!(
        apply(before.plan_id.as_deref().unwrap()).unwrap_err(),
        STALE_SYNC_PREVIEW
    );
    let remote = sync.join("devices/test/codex/guidance/AGENTS.md");
    assert!(!remote.exists());
    apply(preview().plan_id.as_deref().unwrap()).unwrap();
    assert_eq!(fs::read(&remote).unwrap(), b"edit");

    fs::remove_file(&source).unwrap();
    let deletion = preview();
    assert_eq!(deletion.pending_removal, 1);
    assert_eq!(deletion.items[0].status, AutoSyncItemStatus::PendingRemoval);
    assert!(remote.exists());
    let report = apply(deletion.plan_id.as_deref().unwrap()).unwrap();
    assert_eq!(report.pushed_removed, 1);
    assert!(!remote.exists());
}

#[test]
fn history_persists_the_sync_trigger_and_reads_legacy_entries() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let codex = home.join(".codex");
    fs::create_dir_all(&codex).unwrap();
    fs::write(codex.join("AGENTS.md"), "local guidance\n").unwrap();
    let config = AutoSyncConfig {
        transport: SyncTransport::Folder {
            path: dir.path().join("remote"),
        },
        device_id: "test".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };
    let roots = Roots::new(&home);
    let cancel = AtomicBool::new(false);
    run_workbench_sync(&home, roots.clone(), &config, None, &cancel, &mut |_| {}).unwrap();
    run_auto_sync_with_trigger(
        &home,
        roots.clone(),
        &config,
        SyncDirection::Both,
        SyncTrigger::Automatic,
        &cancel,
        &mut |_| {},
    )
    .unwrap();
    run_auto_sync(&home, roots, &config, SyncDirection::Push).unwrap();

    let history = load_history(&home, 10);
    assert_eq!(history.len(), 3);
    for trigger in [
        SyncTrigger::Manual,
        SyncTrigger::Automatic,
        SyncTrigger::CommandLine,
    ] {
        assert!(history.iter().any(|entry| entry.trigger == trigger));
    }
    let mut legacy = serde_json::to_value(&history[0]).unwrap();
    legacy.as_object_mut().unwrap().remove("trigger");
    fs::write(history_path(&config_path(&home)), format!("{legacy}\n")).unwrap();
    assert_eq!(load_history(&home, 10)[0].trigger, SyncTrigger::Unknown);
}

#[test]
fn workbench_sync_transfers_changes_while_deferring_unapproved_removals() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let sync = dir.path().join("sync");
    let source = home.join(".codex/AGENTS.md");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    fs::write(&source, "initial").unwrap();
    let config = AutoSyncConfig {
        transport: SyncTransport::Folder { path: sync.clone() },
        device_id: "test".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };
    let run = |approved| {
        run_workbench_sync(
            &home,
            Roots::new(&home),
            &config,
            approved,
            &AtomicBool::new(false),
            &mut |_| {},
        )
    };
    assert_eq!(run(None).unwrap().pushed_added, 1);
    fs::write(&source, "updated").unwrap();
    assert_eq!(run(None).unwrap().pushed_updated, 1);

    fs::remove_file(&source).unwrap();
    let skill = home.join(".codex/skills/demo/SKILL.md");
    fs::create_dir_all(skill.parent().unwrap()).unwrap();
    fs::write(&skill, "new skill").unwrap();
    let peer = dir.path().join("peer");
    let incoming = ".agents/skills/peer/SKILL.md";
    fs::create_dir_all(peer.join(incoming).parent().unwrap()).unwrap();
    fs::write(peer.join(incoming), "from peer").unwrap();
    let peer_config = AutoSyncConfig {
        device_id: "peer".into(),
        ..config.clone()
    };
    run_auto_sync(&peer, Roots::new(&peer), &peer_config, SyncDirection::Push).unwrap();
    let report = run(None).unwrap();
    assert_eq!(report.pulled_new, 1);
    assert_eq!(fs::read(home.join(incoming)).unwrap(), b"from peer");
    assert_eq!(
        (
            report.pushed_added,
            report.pending_removals,
            report.pushed_removed
        ),
        (1, 1, 0)
    );
    assert_eq!(
        fs::read(sync.join("devices/test/codex/skills/demo/SKILL.md")).unwrap(),
        b"new skill"
    );
    assert_eq!(run(None).unwrap().pending_removals, 1);
    let remote = sync.join("devices/test/codex/guidance/AGENTS.md");
    assert_eq!(fs::read(&remote).unwrap(), b"updated");
    let review = preview_sync_removals(Roots::new(&home), &config).unwrap();
    assert_eq!(review.pending_removal, 1);
    assert_eq!(review.items[0].status, AutoSyncItemStatus::PendingRemoval);
    fs::write(&source, "restored locally").unwrap();
    assert_eq!(
        run(review.plan_id.as_deref()).unwrap_err(),
        STALE_SYNC_PREVIEW
    );
    assert_eq!(fs::read(&remote).unwrap(), b"updated");
    fs::remove_file(&source).unwrap();
    let fresh = preview_sync_removals(Roots::new(&home), &config).unwrap();
    assert_eq!(run(fresh.plan_id.as_deref()).unwrap().pushed_removed, 1);
    assert!(!remote.exists());
}

#[test]
fn source_read_failure_preserves_remote_file_and_index() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let sync = dir.path().join("sync");
    let source = home.join(".codex/AGENTS.md");
    fs::create_dir_all(source.parent().unwrap()).unwrap();
    fs::write(&source, "keep me").unwrap();
    let cfg = AutoSyncConfig {
        transport: SyncTransport::Folder { path: sync.clone() },
        device_id: "test".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };
    run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Push).unwrap();
    let remote = sync.join("devices/test");
    let original_index = fs::read(remote.join("index.json")).unwrap();
    let result = run_auto_sync_with_controls(
        &home,
        Roots::new(&home),
        &cfg,
        SyncDirection::Push,
        &AtomicBool::new(false),
        &mut |event| {
            if event.stage == "pushing" && event.completed == Some(0) {
                fs::remove_file(&source).unwrap();
                fs::create_dir(&source).unwrap();
            }
        },
    );
    assert!(result.unwrap_err().contains("Could not read sync source"));
    assert_eq!(fs::read(remote.join("index.json")).unwrap(), original_index);
    assert_eq!(
        fs::read(remote.join("codex/guidance/AGENTS.md")).unwrap(),
        b"keep me"
    );
}

#[test]
fn inspect_auto_sync_status_distinguishes_synced_new_and_updated_files() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let sync_dir = dir.path().join("sync");
    fs::create_dir_all(home.join(".codex")).unwrap();
    fs::write(home.join(".codex/AGENTS.md"), "v1 guidance").unwrap();
    fs::write(home.join(".codex/config.toml"), "model = \"o3\"\n").unwrap();

    let cfg = AutoSyncConfig {
        enabled: true,
        transport: SyncTransport::Folder {
            path: sync_dir.clone(),
        },
        device_id: "mac-a".into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(&home)
    };

    let before = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
    assert!(before.configured);
    assert_eq!(before.synced, 0);
    assert_eq!(before.pending_new, 2);
    assert_eq!(before.pending_update, 0);

    run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Push).unwrap();
    let after = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
    assert_eq!(after.synced, 2);
    assert_eq!(after.pending_new, 0);
    assert_eq!(after.pending_update, 0);

    fs::write(home.join(".codex/AGENTS.md"), "v2 guidance updated").unwrap();
    fs::create_dir_all(home.join(".agents/skills/demo")).unwrap();
    fs::write(home.join(".agents/skills/demo/SKILL.md"), "# demo").unwrap();

    let mixed = inspect_auto_sync_status(&home, Roots::new(&home), &cfg).unwrap();
    assert_eq!(mixed.synced, 1);
    assert_eq!(mixed.pending_update, 1);
    assert_eq!(mixed.pending_new, 1);
    assert_eq!(mixed.items[0].status, AutoSyncItemStatus::PendingUpdate);
    assert_eq!(mixed.items[1].status, AutoSyncItemStatus::PendingNew);
    assert_eq!(mixed.items[2].status, AutoSyncItemStatus::Synced);
}

#[test]
fn remote_pending_before_first_sync_and_cache_repair() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("receiver");
    let sender = tmp.path().join("sender");
    let bare = tmp.path().join("remote.git");
    assert!(Command::new("git")
        .args(["init", "--bare", "-q"])
        .arg(&bare)
        .status()
        .unwrap()
        .success());
    assert!(Command::new("git")
        .arg("-C")
        .arg(&bare)
        .args(["config", "uploadpack.allowFilter", "true"])
        .status()
        .unwrap()
        .success());
    let config = |home: &Path, id: &str| AutoSyncConfig {
        transport: SyncTransport::Git {
            repo_url: url::Url::from_file_path(&bare).unwrap().to_string(),
            branch: "main".into(),
            local_clone: default_clone_dir(home),
        },
        device_id: id.into(),
        agents: vec![Agent::Codex],
        ..AutoSyncConfig::default_for_home(home)
    };
    let roots = |home: &Path| Roots::new(home).with_overrides(Some(home.join(".codex")), None);
    fs::create_dir_all(sender.join(".codex")).unwrap();
    fs::write(sender.join(".codex/AGENTS.md"), "fixture").unwrap();
    run_auto_sync(
        &sender,
        roots(&sender),
        &config(&sender, "mac"),
        SyncDirection::Push,
    )
    .unwrap();
    // Repair needs the current snapshot, not the superseded version.
    fs::write(sender.join(".codex/AGENTS.md"), "current fixture").unwrap();
    run_auto_sync(
        &sender,
        roots(&sender),
        &config(&sender, "mac"),
        SyncDirection::Push,
    )
    .unwrap();
    let cfg = config(&home, "windows");
    let cache = default_clone_dir(&home);
    fs::create_dir_all(cache.join(".git")).unwrap();
    fs::write(cache.join("preserve"), "local").unwrap();
    assert_eq!(
        test_connection(&home, &cfg).unwrap().remote_devices,
        ["mac"]
    );

    let mut disabled = cfg.clone();
    disabled.agents.clear();
    assert!(inspect_incoming(&home, &roots(&home), &disabled)
        .unwrap()
        .items
        .is_empty());
    let preview = inspect_incoming(&home, &roots(&home), &cfg).unwrap();
    assert_eq!(preview.items.len(), 1);
    assert_eq!(preview.items[0].relative_path, "AGENTS.md");
    assert!(!preview.items[0].review);
    assert!(!home.join(".codex/AGENTS.md").exists());
    assert!(!state_path(&config_path(&home)).exists());
    assert!(can_repair_git_cache(&home, &cfg));
    let mut offline = cfg.clone();
    if let SyncTransport::Git { repo_url, .. } = &mut offline.transport {
        *repo_url = tmp.path().join("missing.git").display().to_string();
    }
    assert!(repair_git_cache(&home, &offline).is_err());
    assert!(inspect_incoming(&home, &roots(&home), &offline).is_err());
    assert!(cache.join("preserve").exists());
    let mut custom = cfg.clone();
    if let SyncTransport::Git { local_clone, .. } = &mut custom.transport {
        *local_clone = sender.clone();
    }
    assert!(repair_git_cache(&home, &custom).is_err());
    let lock = cache.join(".threadtote.lock");
    fs::write(&lock, "busy").unwrap();
    assert!(repair_git_cache(&home, &cfg).is_err());
    fs::write(&lock, r#"{"pid":0,"host":"stale-host","created_at":0}"#).unwrap();
    let mut phases = Vec::new();
    let backup = repair_git_cache_with_progress(&home, &cfg, |update| phases.push(update)).unwrap();
    assert_eq!(phases.first(), Some(&RepairProgress::Checking));
    assert!(phases.contains(&RepairProgress::Downloading));
    assert!(phases.contains(&RepairProgress::Verifying));
    assert_eq!(phases.last(), Some(&RepairProgress::Replacing));
    let count = Command::new("git")
        .current_dir(&cache)
        .args(["rev-list", "--count", "HEAD"])
        .output()
        .unwrap();
    assert!(count.status.success());
    assert_eq!(String::from_utf8_lossy(&count.stdout).trim(), "1");

    assert_eq!(
        fs::read_to_string(backup.join("preserve")).unwrap(),
        "local"
    );
    assert!(!can_repair_git_cache(&home, &cfg));
    assert!(repair_git_cache(&home, &cfg).is_err());
    let report = run_auto_sync(&home, roots(&home), &cfg, SyncDirection::Pull).unwrap();
    assert_eq!(report.pulled_new, 1);
    assert!(inspect_incoming(&home, &roots(&home), &cfg)
        .unwrap()
        .items
        .is_empty());
    fs::write(sender.join(".codex/AGENTS.md"), "new version").unwrap();
    run_auto_sync(
        &sender,
        roots(&sender),
        &config(&sender, "mac"),
        SyncDirection::Push,
    )
    .unwrap();
    let changed = inspect_incoming(&home, &roots(&home), &cfg).unwrap();
    assert_eq!(changed.items.len(), 1);
    assert!(changed.items[0].review);
    assert_eq!(
        fs::read_to_string(home.join(".codex/AGENTS.md")).unwrap(),
        "current fixture"
    );

    // A receiver must not echo the old base while pulling a newer version.
    let report = run_auto_sync(&home, roots(&home), &cfg, SyncDirection::Both).unwrap();
    assert_eq!(report.pushed_added, 0);
    assert_eq!(report.pulled_updated, 1);
    assert!(!cache.join("devices/windows/index.json").exists());
    // A genuine edit can still be published from a shallow cache.
    fs::write(home.join(".codex/AGENTS.md"), "receiver edit").unwrap();
    let report = run_auto_sync(&home, roots(&home), &cfg, SyncDirection::Both).unwrap();
    assert_eq!(report.pushed_added, 1);
    let remote_count = Command::new("git")
        .current_dir(&bare)
        .args(["rev-list", "--count", "main"])
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&remote_count.stdout).trim(), "4");
}

#[test]
fn git_checkout_with_converted_lines_recovers_only_verified_files() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("home");
    let source = tmp.path().join("source");
    let device = source.join("devices/sender");
    let mut index = DeviceIndex {
        device_id: "sender".into(),
        format_version: 1,
        ..Default::default()
    };
    let session = "projects/fixture/00000000-0000-4000-8000-000000000001.jsonl";
    for (category, relative, body) in [
        ("sessions", session, "{\"cwd\":\"/project\"}\n"),
        ("skills", "sample/SKILL.md", "skill\n"),
        ("guidance", "CLAUDE.md", "changed\n"),
    ] {
        let key = logical_key(Agent::ClaudeCode, category, relative);
        let file = device.join(&key);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, body).unwrap();
        let expected = if category == "guidance" {
            "original\n"
        } else {
            body
        };
        index.files.insert(
            key.clone(),
            SyncFileEntry {
                agent: Agent::ClaudeCode,
                category: category.into(),
                relative_path: relative.into(),
                stored_path: key,
                cas: None,
                source_sha256: sha256_hex(expected.as_bytes()),
                bytes: expected.len() as u64,
                encrypted: false,
            },
        );
    }
    fs::write(
        device.join("index.json"),
        serde_json::to_vec(&index).unwrap(),
    )
    .unwrap();
    let git = |args: &[&str]| {
        let result = Command::new("git")
            .current_dir(&source)
            .args([
                "-c",
                "core.autocrlf=false",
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
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    };
    git(&["init", "-q", "-b", "main"]);
    git(&["add", "devices"]);
    git(&["commit", "-qm", "fixture"]);
    let cache = tmp.path().join("mirror");
    git(&[
        "-c",
        "core.autocrlf=true",
        "clone",
        "-q",
        ".",
        cache.to_str().unwrap(),
    ]);
    assert_eq!(
        fs::read(cache.join("devices/sender/claude/skills/sample/SKILL.md")).unwrap(),
        b"skill\r\n"
    );
    // A newer index timestamp lets Git consider converted files stat-clean across reset.
    fs::File::options()
        .write(true)
        .open(cache.join(".git/index"))
        .unwrap()
        .set_modified(SystemTime::now() + std::time::Duration::from_secs(5))
        .unwrap();
    let cfg = AutoSyncConfig {
        transport: SyncTransport::Git {
            repo_url: source.to_string_lossy().into_owned(),
            branch: "main".into(),
            local_clone: cache,
        },
        agents: vec![Agent::ClaudeCode],
        device_id: "receiver".into(),
        ..AutoSyncConfig::default_for_home(&home)
    };
    let roots = Roots::new(&home).with_claude_home(Some(home.join(".claude")));
    let report = run_auto_sync(&home, roots, &cfg, SyncDirection::Pull).unwrap();
    assert_eq!(report.pulled_new, 2, "{:?}", report.pull_issues);
    assert_eq!(report.pull_issues.len(), 1);
    assert_eq!(
        fs::read(home.join(".claude/skills/sample/SKILL.md")).unwrap(),
        b"skill\n"
    );
    assert!(home.join(".claude").join(session).exists());
    assert!(!home.join(".claude/CLAUDE.md").exists());
}

#[test]
fn git_downloads_only_the_current_branch_snapshot_and_emits_progress() {
    let tmp = tempfile::tempdir().unwrap();
    let source = tmp.path().join("source");
    let mirror = tmp.path().join("mirror");
    fs::create_dir_all(&source).unwrap();
    let git = |args: &[&str]| transport::run_git(&source, args).unwrap();
    git(&["init", "-b", "sync"]);
    let commit = |value: &str| {
        fs::write(source.join("sample"), value).unwrap();
        // Git can silently unpack small fetches without reporting object counts.
        for i in 0..120 {
            fs::write(source.join(format!("item-{i}")), format!("{value}-{i}")).unwrap();
        }
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.org",
            "commit",
            "-m",
            value,
        ]);
        git(&["rev-parse", "HEAD:sample"])
    };
    let old = commit("superseded");
    git(&["branch", "unrelated"]);
    commit("current");
    let transport = SyncTransport::Git {
        repo_url: source.to_string_lossy().into(),
        branch: "sync".into(),
        local_clone: mirror.clone(),
    };
    let refresh = |missing: &str, expected: &str| {
        let mut events = Vec::new();
        let _guard = transport::open_with_progress(
            tmp.path(),
            &transport,
            &AtomicBool::new(false),
            &mut |event| events.push(event.stage),
        )
        .unwrap();
        assert!(events.iter().any(|stage| stage == "git_fetching"));
        assert!(
            events.iter().any(|stage| stage == "git_receiving"),
            "{events:?}"
        );
        assert_eq!(fs::read_to_string(mirror.join("sample")).unwrap(), expected);
        assert_eq!(
            transport::run_git(&mirror, &["rev-list", "--count", "HEAD"]).unwrap(),
            "1"
        );
        assert!(transport::run_git(&mirror, &["cat-file", "-e", missing]).is_err());
        assert!(
            transport::run_git(&mirror, &["rev-parse", "--verify", "origin/unrelated"]).is_err()
        );
    };
    refresh(&old, "current");
    let middle = commit("skipped");
    commit("latest");
    refresh(&middle, "latest");
}

#[test]
fn overview_reuses_manifests_but_rechecks_local_files() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    let repo = root.join("source");
    fs::create_dir_all(&repo).unwrap();
    let git = |args: &[&str]| transport::run_git(&repo, args).unwrap();
    git(&["init", "-b", "main"]);
    git(&["config", "uploadpack.allowFilter", "true"]);
    for (name, count) in [("mac", 2624), ("windows", 1167)] {
        let mut index = DeviceIndex {
            device_id: name.into(),
            format_version: 1,
            ..Default::default()
        };
        for i in 0..count {
            let relative_path = format!("sessions/{name}-{i}.jsonl");
            let key = logical_key(Agent::Codex, "sessions", &relative_path);
            index.files.insert(
                key.clone(),
                SyncFileEntry {
                    agent: Agent::Codex,
                    category: "sessions".into(),
                    relative_path,
                    stored_path: key,
                    cas: None,
                    source_sha256: sha256_hex(b"fixture"),
                    bytes: 7,
                    encrypted: false,
                },
            );
        }
        publish::save_index(&repo.join("devices").join(name).join("index.json"), &index).unwrap();
    }
    git(&["add", "devices"]);
    git(&[
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.org",
        "commit",
        "-m",
        "fixtures",
    ]);
    let home = root.join("receiver");
    let cfg = AutoSyncConfig {
        device_id: "receiver".into(),
        transport: SyncTransport::Git {
            repo_url: url::Url::from_file_path(&repo).unwrap().to_string(),
            branch: "main".into(),
            local_clone: default_clone_dir(&home),
        },
        ..AutoSyncConfig::default_for_home(&home)
    };
    let roots = Roots::new(&home).with_overrides(Some(home.join(".codex")), None);
    let inspect = || {
        let start = std::time::Instant::now();
        let result = inspect_overview(&home, &roots, &cfg).unwrap();
        assert!(result.stale_error.is_none());
        eprintln!("{} pending, {:?}", result.items.len(), start.elapsed());
        result.items.len()
    };
    assert_eq!(inspect(), 3791);
    fs::create_dir_all(home.join(".codex/sessions")).unwrap();
    fs::write(home.join(".codex/sessions/mac-0.jsonl"), b"fixture").unwrap();
    assert_eq!(inspect(), 3790);
    assert!(!default_clone_dir(&home).exists());
}

#[test]
fn pending_conflicts_keep_local_in_one_batch_and_reject_stale_or_destructive_batches() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("receiver");
    let config = |id: &str| AutoSyncConfig {
        enabled: true,
        device_id: id.into(),
        agents: vec![Agent::Codex],
        transport: SyncTransport::Folder {
            path: tmp.path().join("shared"),
        },
        ..AutoSyncConfig::default_for_home(&home)
    };
    let cfg = config("receiver");
    let file = home.join(".codex/AGENTS.md");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, "local").unwrap();
    for device in ["sender-one", "sender-two"] {
        let src = tmp.path().join(device);
        fs::create_dir_all(src.join(".codex")).unwrap();
        fs::write(src.join(".codex/AGENTS.md"), device).unwrap();
        run_auto_sync(&src, Roots::new(&src), &config(device), SyncDirection::Push).unwrap();
    }
    let pull = || run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Pull).unwrap();
    let resolve = |items: &[SyncConflict], choice| {
        resolve_pending_conflicts(
            &home,
            Roots::new(&home),
            &cfg,
            items,
            choice,
            &AtomicBool::new(false),
        )
    };
    let items = pull().conflicts;
    assert_eq!(items.len(), 2);
    assert_eq!(
        inspect_auto_sync_status(&home, Roots::new(&home), &cfg)
            .unwrap()
            .pending_conflicts,
        items
    );
    assert!(resolve(&items, ConflictResolution::UseRemote).is_err());
    fs::write(&file, "newer local edit").unwrap();
    assert!(resolve(&items[..1], ConflictResolution::UseRemote).is_err());
    assert_eq!(fs::read_to_string(&file).unwrap(), "newer local edit");
    assert_eq!(pending_conflicts(&home).unwrap(), items);
    let fresh = pull().conflicts;
    assert!(resolve(&fresh, ConflictResolution::KeepLocal)
        .unwrap()
        .remaining_conflicts
        .is_empty());
    assert!(resolve(&fresh, ConflictResolution::KeepLocal).is_err());
    assert!(pull().conflicts.is_empty());
    assert_eq!(fs::read_to_string(&file).unwrap(), "newer local edit");
    fs::remove_file(&file).unwrap();
    let missing = pull().conflicts;
    assert_eq!(missing.len(), 2);
    assert!(resolve(&missing, ConflictResolution::KeepLocal).is_err());
    assert!(!file.exists());
    let outcome = resolve(&missing[..1], ConflictResolution::UseRemote).unwrap();
    assert!(outcome.backup_path.is_none());
    assert_eq!(fs::read_to_string(&file).unwrap(), missing[0].device_id);
}

#[test]
fn conflict_review_rejects_new_peer_content_and_preserves_the_backup() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("receiver");
    let sender = tmp.path().join("sender");
    let cfg = AutoSyncConfig {
        enabled: true,
        device_id: "receiver".into(),
        agents: vec![Agent::Codex],
        transport: SyncTransport::Folder {
            path: tmp.path().join("shared"),
        },
        ..AutoSyncConfig::default_for_home(&home)
    };
    let src = AutoSyncConfig {
        device_id: "sender".into(),
        ..cfg.clone()
    };
    let file = home.join(".codex/AGENTS.md");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::create_dir_all(sender.join(".codex")).unwrap();
    fs::write(&file, "local before replacement").unwrap();
    let publish = |text| {
        fs::write(sender.join(".codex/AGENTS.md"), text).unwrap();
        run_auto_sync(&sender, Roots::new(&sender), &src, SyncDirection::Push).unwrap();
    };
    let pull = || {
        run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Pull)
            .unwrap()
            .conflicts
    };
    let apply = |items: &[SyncConflict]| {
        resolve_pending_conflicts(
            &home,
            Roots::new(&home),
            &cfg,
            items,
            ConflictResolution::UseRemote,
            &AtomicBool::new(false),
        )
    };
    publish("first");
    let older = pull();
    assert_eq!(older.len(), 1);
    publish("a newer version from sender");
    assert!(apply(&older).is_err());
    assert_eq!(pending_conflicts(&home).unwrap(), older);
    assert_eq!(
        fs::read_to_string(&file).unwrap(),
        "local before replacement"
    );
    let current = pull();
    assert!(apply(&older).is_err());
    let result = apply(&current).unwrap();
    assert_eq!(
        fs::read_to_string(result.backup_path.unwrap()).unwrap(),
        "local before replacement"
    );
    assert_eq!(
        fs::read_to_string(&file).unwrap(),
        "a newer version from sender"
    );
    assert!(pull().is_empty());
    let mut legacy = serde_json::to_value(&older[0]).unwrap();
    legacy.as_object_mut().unwrap().remove("review_hash");
    assert!(serde_json::from_value::<SyncConflict>(legacy)
        .unwrap()
        .review_hash
        .is_none());
}

#[test]
fn conflict_preview_and_remote_batch_validate_every_file_and_back_up_originals() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().join("receiver");
    let sender = tmp.path().join("sender");
    let config = |id: &str| AutoSyncConfig {
        enabled: true,
        device_id: id.into(),
        agents: vec![Agent::Codex],
        transport: SyncTransport::Folder {
            path: tmp.path().join("shared"),
        },
        ..AutoSyncConfig::default_for_home(&home)
    };
    for (root, version) in [(&home, "local"), (&sender, "remote")] {
        fs::create_dir_all(root.join(".codex")).unwrap();
        fs::write(root.join(".codex/AGENTS.md"), format!("same\n{version}\n")).unwrap();
        fs::write(
            root.join(".codex/config.toml"),
            format!("model = \"{version}\"\n"),
        )
        .unwrap();
    }
    let cfg = config("receiver");
    let cancel = AtomicBool::new(false);
    run_auto_sync(
        &sender,
        Roots::new(&sender),
        &config("sender"),
        SyncDirection::Push,
    )
    .unwrap();
    let mut items = run_auto_sync(&home, Roots::new(&home), &cfg, SyncDirection::Pull)
        .unwrap()
        .conflicts;
    let initial = items.clone();
    items.sort_by_key(|item| item.relative_path.clone());
    assert_eq!(items.len(), 2);
    let diff = serde_json::to_value(
        preview_conflict(&home, Roots::new(&home), &cfg, &items[0], &cancel).unwrap(),
    )
    .unwrap();
    assert_eq!(diff["lines"][0]["local"], 2);
    assert_eq!(diff["lines"][0]["text"], "local");
    assert_eq!(diff["lines"][1]["remote"], 2);
    assert_eq!(diff["lines"][1]["text"], "remote");
    assert_eq!(pending_conflicts(&home).unwrap(), initial);
    let apply = || {
        resolve_pending_conflicts(
            &home,
            Roots::new(&home),
            &cfg,
            &items,
            ConflictResolution::UseRemote,
            &cancel,
        )
    };
    let config_file = home.join(".codex/config.toml");
    let guide = home.join(".codex/AGENTS.md");
    fs::write(&config_file, "new edit").unwrap();
    assert!(apply().is_err());
    assert_eq!(fs::read_to_string(&guide).unwrap(), "same\nlocal\n");
    assert!(preview_conflict(&home, Roots::new(&home), &cfg, &items[1], &cancel).is_err());
    fs::write(&config_file, "model = \"local\"\n").unwrap();
    let result = apply().unwrap();
    assert!(result.remaining_conflicts.is_empty());
    let backup = result.backup_path.unwrap();
    for item in items {
        let key = logical_key(item.agent, &item.category, &item.relative_path);
        assert!(fs::read_to_string(backup.join(key))
            .unwrap()
            .contains("local"));
        assert!(
            fs::read_to_string(home.join(".codex").join(item.relative_path))
                .unwrap()
                .contains("remote")
        );
    }
}
