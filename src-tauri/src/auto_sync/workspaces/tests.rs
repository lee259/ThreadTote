use super::*;
use crate::agents::claude::project_key;
use crate::auto_sync::{run_auto_sync, SyncDirection};
use std::process::Command;

const ID: &str = "12345678-0000-4000-8000-123456789000";
fn cmd(repo: &Path, args: &[&str]) {
    let result = Command::new("git")
        .current_dir(repo)
        .args([
            "-c",
            "user.name=fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.autocrlf=false",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{:?} {}",
        args,
        String::from_utf8_lossy(&result.stderr)
    );
}
fn roots(home: &Path) -> Roots {
    Roots::new(home)
        .with_overrides(Some(home.join(".codex")), None)
        .with_claude_home(Some(home.join(".claude")))
}
fn config(home: &Path, folder: &Path, device: &str) -> AutoSyncConfig {
    AutoSyncConfig {
        share_workspaces: Some(true),
        transport: SyncTransport::Folder {
            path: folder.to_owned(),
        },
        device_id: device.into(),
        ..AutoSyncConfig::default_for_home(home)
    }
}
fn init(home: &Path) -> PathBuf {
    let repo = home.join("repos/source");
    fs::create_dir_all(&repo).unwrap();
    cmd(&repo, &["init", "-q", "-b", "main"]);
    fs::write(repo.join("tracked"), "initial\n").unwrap();
    cmd(&repo, &["add", "."]);
    cmd(&repo, &["commit", "-qm", "fixture"]);
    cmd(
        &repo,
        &[
            "remote",
            "add",
            "origin",
            "https://fixture:fake-password@example.invalid/org/app.git",
        ],
    );
    let cwd = git_path_name(&repo).unwrap();
    let codex = home.join(".codex/sessions");
    let claude = home.join(".claude/projects").join(project_key(&cwd));
    fs::create_dir_all(&codex).unwrap();
    fs::create_dir_all(&claude).unwrap();
    let session = json!({"type":"session_meta","payload":{"id":ID,"cwd":cwd}});
    fs::write(
        codex.join("rollout-test.jsonl.zst"),
        zstd::encode_all(session.to_string().as_bytes(), 1).unwrap(),
    )
    .unwrap();
    fs::write(
        claude.join(format!("{ID}.jsonl")),
        json!({"sessionId":ID,"cwd":cwd,"type":"user"}).to_string(),
    )
    .unwrap();
    repo
}

#[test]
fn matches_origins_and_relinks_an_earlier_receive_without_touching_local_code() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let a = root.join("a");
    let b = root.join("b");
    let sync = root.join("sync");
    let repo = init(&a);
    let cfg = config(&b, &sync, "b");
    run_auto_sync(&a, roots(&a), &config(&a, &sync, "a"), SyncDirection::Push).unwrap();
    let index = transport::device_index(&sync.join("devices"), "a");
    let project = projects(&index, &cfg).unwrap().remove(0);
    assert_eq!(project.sessions.len(), 2);
    assert_eq!(
        project.origin.as_deref(),
        Some("https://example.invalid/org/app.git")
    );
    assert!(index.changes.is_empty());
    assert_eq!(
        run_auto_sync(&b, roots(&b), &cfg, SyncDirection::Pull)
            .unwrap()
            .pulled_new,
        2
    );
    let found = b.join("Projects/other-name");
    fs::create_dir_all(found.parent().unwrap()).unwrap();
    cmd(
        &repo,
        &["clone", "-q", ".", &git_path_name(&found).unwrap()],
    );
    cmd(
        &found,
        &[
            "remote",
            "set-url",
            "origin",
            "git@example.invalid:org/app.git",
        ],
    );
    fs::write(found.join("tracked"), "receiver edits").unwrap();
    let listing = list(&b, &roots(&b), &cfg, None).unwrap();
    let target = git_path_name(&found).unwrap();
    assert_eq!(listing["remote"][0]["matched"], target);
    let overview = crate::auto_sync::inspect_overview(&b, &roots(&b), &cfg).unwrap();
    assert_eq!(overview.projects.len(), 1);
    let summary = &overview.projects[0];
    assert_eq!(summary["matched"], target);
    assert_eq!(summary["token"], listing["remote"][0]["token"]);
    assert_eq!(summary["session_keys"], json!(project.sessions));
    assert_eq!(
        summary["memory_prefix"],
        format!("projects/{}/memory/", project_key(&project.source))
    );
    let result = run_auto_sync(&b, roots(&b), &cfg, SyncDirection::Pull).unwrap();
    assert!(result.pull_issues.is_empty(), "{:?}", result.pull_issues);
    assert_eq!(result.pulled_updated, 1);
    let bytes =
        zstd::decode_all(fs::File::open(b.join(".codex/sessions/rollout-test.jsonl.zst")).unwrap())
            .unwrap();
    assert_eq!(
        serde_json::from_slice::<Value>(&bytes).unwrap()["payload"]["cwd"],
        target
    );
    assert!(b
        .join(".claude/projects")
        .join(project_key(&target))
        .join(format!("{ID}.jsonl"))
        .is_file());
    assert_eq!(
        fs::read_to_string(found.join("tracked")).unwrap(),
        "receiver edits"
    );
    let retry = run_auto_sync(&b, roots(&b), &cfg, SyncDirection::Pull).unwrap();
    assert_eq!(retry.pulled_new + retry.pulled_updated, 0);
}

#[test]
fn optional_changes_are_stale_checked_and_restore_into_an_isolated_checkout() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().canonicalize().unwrap();
    let a = root.join("a");
    let b = root.join("b");
    let sync = root.join("sync");
    fs::create_dir_all(&b).unwrap();
    let repo = init(&a);
    let ca = config(&a, &sync, "a");
    let cb = config(&b, &sync, "b");
    fs::write(repo.join("tracked"), "staged\n").unwrap();
    cmd(&repo, &["add", "tracked"]);
    fs::write(repo.join("tracked"), "unstaged\n").unwrap();
    fs::write(repo.join("extra"), "chosen").unwrap();
    fs::write(repo.join("omit"), "private").unwrap();
    run_auto_sync(&a, roots(&a), &ca, SyncDirection::Push).unwrap();
    assert!(!sync.join("devices/a/workspace-changes").exists());
    let include = vec!["extra".to_owned()];
    let preview = || changes::publish(&a, &ca, &repo, &include, None).unwrap();
    let old = preview();
    fs::write(repo.join("extra"), "updated").unwrap();
    assert!(changes::publish(&a, &ca, &repo, &include, old["plan"].as_str()).is_err());
    let fresh = preview();
    changes::publish(&a, &ca, &repo, &include, fresh["plan"].as_str()).unwrap();
    let listing = list(&b, &roots(&b), &cb, None).unwrap();
    let remote = &listing["remote"][0];
    assert!(remote["changes"].as_u64().unwrap() > 0);
    let dest = b.join("copy");
    let request = || Request::Clone {
        device: "a".into(),
        token: remote["token"].as_str().unwrap().into(),
        path: dest.clone(),
        from: Some(repo.clone()),
        changes: true,
    };
    execute(&b, &roots(&b), &cb, request()).unwrap();
    assert_eq!(
        fs::read_to_string(dest.join("tracked")).unwrap(),
        "unstaged\n"
    );
    assert_eq!(git(&dest, &["show", ":tracked"]).unwrap(), "staged");
    assert_eq!(fs::read_to_string(dest.join("extra")).unwrap(), "updated");
    assert!(!dest.join("omit").exists());
    assert!(execute(&b, &roots(&b), &cb, request()).is_err());
    assert_eq!(
        list(&b, &roots(&b), &cb, None).unwrap()["remote"][0]["matched"],
        git_path_name(&dest).unwrap()
    );
}

#[test]
fn credentials_and_unsafe_transports_are_not_published() {
    for raw in [
        "file:///private/fixture",
        "ext::command",
        "https://example.invalid/app?token=test",
        "-bad",
        "ssh://git@example.invalid/path#fragment",
    ] {
        assert!(origin(raw).is_none());
    }
    assert_eq!(
        identity("git@EXAMPLE.invalid:org/project.git"),
        identity("https://example.invalid/org/project")
    );
    assert_ne!(
        identity("git@example.invalid:other/project.git"),
        identity("https://example.invalid/org/project")
    );
}

#[test]
fn encrypt_only_sender_and_tamper_detection_preserve_the_destination() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let a = root.join("sender");
    let b = root.join("receiver");
    fs::create_dir(&b).unwrap();
    let shared = root.join("shared");
    let repo = init(&a);
    let key = root.join("identity");
    let info = crate::migration::generate_key(key.clone()).unwrap();
    let mut ca = config(&a, &shared, "sender");
    ca.recipient = Some(info["recipient"].as_str().unwrap().into());
    let mut cb = config(&b, &shared, "receiver");
    cb.identity = Some(key);
    run_auto_sync(&a, roots(&a), &ca, SyncDirection::Push).unwrap();
    fs::write(repo.join("tracked"), "sensitive edits").unwrap();
    let preview = changes::publish(&a, &ca, &repo, &[], None).unwrap();
    changes::publish(&a, &ca, &repo, &[], preview["plan"].as_str()).unwrap();
    let index = transport::device_index(&shared.join("devices"), "sender");
    assert!(index.workspaces.as_ref().unwrap().encrypted);
    assert!(projects(&index, &ca).is_err());
    let listing = list(&b, &roots(&b), &cb, None).unwrap();
    let remote = &listing["remote"][0];
    let target = b.join("restore");
    let request = || Request::Clone {
        device: "sender".into(),
        token: remote["token"].as_str().unwrap().into(),
        path: target.clone(),
        from: Some(repo.clone()),
        changes: true,
    };
    let change = index.changes.values().next().unwrap();
    let file = shared
        .join("devices/sender/workspace-changes")
        .join(&change.digest);
    let cipher = fs::read(&file).unwrap();
    assert!(change.encrypted);
    fs::write(&file, b"corrupt").unwrap();
    assert!(execute(&b, &roots(&b), &cb, request())
        .unwrap_err()
        .contains("verification"));
    assert!(!target.exists());
    fs::write(&file, cipher).unwrap();
    execute(&b, &roots(&b), &cb, request()).unwrap();
    assert_eq!(
        fs::read_to_string(target.join("tracked")).unwrap(),
        "sensitive edits"
    );
}

#[test]
fn duplicated_origins_require_selection_and_changed_metadata_invalidates_approval() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let a = root.join("sender");
    let b = root.join("receiver");
    let shared = root.join("shared");
    let repo = init(&a);
    let ca = config(&a, &shared, "a");
    let cb = config(&b, &shared, "b");
    run_auto_sync(&a, roots(&a), &ca, SyncDirection::Push).unwrap();
    for name in ["x", "y"] {
        let copy = b.join("repos").join(name);
        fs::create_dir_all(copy.parent().unwrap()).unwrap();
        cmd(&repo, &["clone", "-q", ".", &git_path_name(&copy).unwrap()]);
        cmd(
            &copy,
            &[
                "remote",
                "set-url",
                "origin",
                "git@example.invalid:org/app.git",
            ],
        );
    }
    let listing = list(&b, &roots(&b), &cb, None).unwrap();
    let remote = &listing["remote"][0];
    assert!(remote["matched"].is_null());
    let choose = || Request::Link {
        device: "a".into(),
        token: remote["token"].as_str().unwrap().into(),
        path: b.join("repos/y"),
    };
    execute(&b, &roots(&b), &cb, choose()).unwrap();
    assert_eq!(
        list(&b, &roots(&b), &cb, None).unwrap()["remote"][0]["matched"],
        git_path_name(&b.join("repos/y")).unwrap()
    );
    cmd(&repo, &["commit", "--allow-empty", "-qm", "next"]);
    let result = run_auto_sync(&a, roots(&a), &ca, SyncDirection::Push).unwrap();
    assert_eq!(result.pushed_added + result.pushed_updated, 0);
    assert!(execute(&b, &roots(&b), &cb, choose())
        .unwrap_err()
        .contains("Refresh"));
}

#[test]
fn existing_local_session_edits_survive_a_late_match_and_legacy_indexes_still_load() {
    let temp = tempfile::tempdir().unwrap();
    let base = temp.path().canonicalize().unwrap();
    let (a, b, shared) = (base.join("a"), base.join("b"), base.join("shared"));
    let source = init(&a);
    let ca = config(&a, &shared, "a");
    let cb = config(&b, &shared, "b");
    run_auto_sync(&a, roots(&a), &ca, SyncDirection::Push).unwrap();
    let index = shared.join("devices/a/index.json");
    let original = fs::read(&index).unwrap();
    let mut legacy: Value = serde_json::from_slice(&original).unwrap();
    legacy.as_object_mut().unwrap().remove("workspaces");
    fs::write(&index, serde_json::to_vec(&legacy).unwrap()).unwrap();
    assert_eq!(
        list(&b, &roots(&b), &cb, None).unwrap()["legacy"],
        json!(["a"])
    );
    let first = run_auto_sync(&b, roots(&b), &cb, SyncDirection::Pull).unwrap();
    assert_eq!(first.pulled_new, 2);
    let path = b.join(".codex/sessions/rollout-test.jsonl.zst");
    let mut bytes = zstd::decode_all(fs::File::open(&path).unwrap()).unwrap();
    bytes.extend_from_slice(b"\n{\"turn\":\"local edit\"}\n");
    let local = zstd::encode_all(&bytes[..], 1).unwrap();
    fs::write(&path, &local).unwrap();
    fs::write(index, original).unwrap();
    let found = b.join("repos/existing");
    fs::create_dir_all(found.parent().unwrap()).unwrap();
    cmd(
        &source,
        &["clone", "-q", ".", &git_path_name(&found).unwrap()],
    );
    cmd(
        &found,
        &[
            "remote",
            "set-url",
            "origin",
            "git@example.invalid:org/app.git",
        ],
    );
    let next = run_auto_sync(&b, roots(&b), &cb, SyncDirection::Pull).unwrap();
    assert_eq!(next.conflicts.len(), 1);
    assert_eq!(fs::read(&path).unwrap(), local);
}

#[test]
fn local_project_details_do_not_require_the_sync_destination() {
    let tmp = tempfile::tempdir().unwrap();
    let home = tmp.path().canonicalize().unwrap().join("sender");
    let repo = init(&home);
    let offline = home.join("unavailable");
    let cfg = config(&home, &offline, "sender");
    let result = execute(&home, &roots(&home), &cfg, Request::Local).unwrap();
    assert_eq!(result["local"][0]["source"], git_path_name(&repo).unwrap());
    assert_eq!(result["local"][0]["sessions"], 2);
    assert!(result["remote_error"].is_null());
    assert!(!offline.exists());
}
