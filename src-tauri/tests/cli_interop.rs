#![cfg(feature = "cli")]

use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
};
use threadtote_desktop::migration::{self, Roots, Selection};

struct Fixture {
    _temp: tempfile::TempDir,
    home: PathBuf,
    skills: PathBuf,
    codex: PathBuf,
}

impl Fixture {
    fn new() -> migration::Result<Self> {
        let temp = tempfile::tempdir()?;
        let home = temp.path().canonicalize()?;
        let skills = home.join(".agents/skills");
        let codex = home.join(".codex");
        for name in ["take", "leave"] {
            let skill = skills.join(name);
            fs::create_dir_all(&skill)?;
            fs::write(skill.join("SKILL.md"), name)?;
        }
        fs::create_dir_all(&codex)?;
        Ok(Self {
            _temp: temp,
            home,
            skills,
            codex,
        })
    }

    fn cli(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_threadtote"))
            .current_dir(&self.home)
            .args(["--codex-home", self.codex.to_str().unwrap()])
            .args(["--skills-root", self.skills.to_str().unwrap()])
            .args(args)
            .output()
            .unwrap()
    }

    fn ok(&self, args: &[&str]) -> Value {
        let output = self.cli(args);
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).unwrap()
    }

    fn export(&self, selection: &[&str], output: &str) -> Value {
        let mut args = vec!["export"];
        args.extend(selection);
        let preview = self.ok(&args);
        args.extend(["--apply", plan_id(&preview), "--output", output]);
        self.ok(&args)
    }

    fn restore(&self, bundle: &str, destination: &str) -> Value {
        let preview = self.ok(&["restore", bundle, "--dest", destination]);
        self.ok(&[
            "restore",
            bundle,
            "--dest",
            destination,
            "--apply",
            plan_id(&preview),
        ])
    }

    fn roots(&self) -> Roots {
        Roots::new(&self.home).with_overrides(Some(self.codex.clone()), Some(self.skills.clone()))
    }
}

fn plan_id(report: &Value) -> &str {
    report["plan_id"].as_str().unwrap()
}

fn assert_restored(root: &Path) -> migration::Result<()> {
    assert_eq!(
        fs::read_to_string(root.join("shared/skills/take/SKILL.md"))?,
        "take"
    );
    assert!(!root.join("shared/skills/leave").exists());
    Ok(())
}

#[test]
fn migrates_selected_memory_without_touching_an_existing_store() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let v1 = fixture.codex.join("memories");
    let v2 = fixture.codex.join("memories_v2");
    fs::create_dir_all(v1.join(".git"))?;
    fs::create_dir_all(v2.join("rollout_summaries"))?;
    let old_summary = "v1\nThe review word is maple.\n";
    let new_summary = "v1\nThe review word is spruce.\n";
    fs::write(v1.join("memory_summary.md"), old_summary)?;
    fs::write(v1.join(".git/internal.md"), "not selected")?;
    fs::write(v2.join("memory_summary.md"), new_summary)?;
    fs::write(v2.join("rollout_summaries/review.md"), "supporting note")?;
    fs::write(v2.join("credentials.json"), "not selected")?;
    #[cfg(unix)]
    std::os::unix::fs::symlink(
        v2.join("rollout_summaries/review.md"),
        v2.join("rollout_summaries/link.md"),
    )?;

    let inventory = fixture.ok(&["inventory"]);
    assert_eq!(
        inventory["memories"],
        json!([
            "memories/memory_summary.md",
            "memories_v2/memory_summary.md",
            "memories_v2/rollout_summaries/review.md"
        ])
    );
    assert_eq!(
        fixture.ok(&["preview-memory", "memories/memory_summary.md"])["text"],
        old_summary
    );
    assert!(!fixture
        .cli(&["preview-memory", "memories_v2/credentials.json"])
        .status
        .success());

    let selection = [
        "--memory",
        "memories/memory_summary.md",
        "--memory",
        "memories_v2",
    ];
    let preview = fixture.ok(&[
        "export",
        selection[0],
        selection[1],
        selection[2],
        selection[3],
    ]);
    assert_eq!(
        preview["memory_files"]["codex/memories_v2/memory_summary.md"],
        new_summary.len()
    );
    assert!(!preview.to_string().contains("spruce"));
    fs::write(
        v2.join("memory_summary.md"),
        new_summary.replace("spruce", "poplar"),
    )?;
    let stale = fixture.cli(&[
        "export",
        "--memory",
        "memories/memory_summary.md",
        "--memory",
        "memories_v2",
        "--apply",
        plan_id(&preview),
        "--output",
        "stale.zip",
    ]);
    assert!(!stale.status.success());
    assert!(!fixture.home.join("stale.zip").exists());
    fs::write(v2.join("memory_summary.md"), new_summary)?;
    fixture.export(&selection, "memory.zip");

    let existing = fixture.home.join("existing/codex/memories");
    fs::create_dir_all(&existing)?;
    fs::write(existing.join("memory_summary.md"), "destination preference")?;
    assert!(!fixture
        .cli(&["restore", "memory.zip", "--dest", "existing"])
        .status
        .success());
    assert_eq!(
        fs::read_to_string(existing.join("memory_summary.md"))?,
        "destination preference"
    );
    let report = fixture.restore("memory.zip", "restored");
    assert_eq!(report["memory_stores"][0]["status"], "restored_unverified");
    assert_eq!(report["memory_stores"][1]["version"], "v2");
    let dest = fixture.home.join("restored/codex");
    assert_eq!(
        fs::read_to_string(dest.join("memories/memory_summary.md"))?,
        old_summary
    );
    assert_eq!(
        fs::read_to_string(dest.join("memories_v2/memory_summary.md"))?,
        new_summary
    );
    assert!(dest
        .join("memories_v2/rollout_summaries/review.md")
        .is_file());
    assert!(!dest.join("config.toml").exists());
    if std::env::var_os("THREADTOTE_NATIVE_MEMORY_VERIFY").is_some() {
        let verification = fixture.ok(&["verify-memories", "restored"]);
        assert_eq!(verification["verified"][0]["version"], "v1");
        assert_eq!(verification["verified"][1]["version"], "v2");
        assert_eq!(verification["verified"][0]["status"], "summary_readable");
        assert_eq!(verification["verified"][1]["status"], "summary_readable");
        assert!(!verification.to_string().contains("spruce"));
    }
    Ok(())
}

#[test]
fn archives_memory_with_an_unsupported_or_unselected_summary() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let v1 = fixture.codex.join("memories");
    let v2 = fixture.codex.join("memories_v2");
    fs::create_dir_all(&v1)?;
    fs::create_dir_all(&v2)?;
    fs::write(v1.join("MEMORY.md"), "detail selected without summary")?;
    fs::write(v2.join("memory_summary.md"), "unknown-format\nsummary")?;
    fixture.export(
        &["--memory", "memories/MEMORY.md", "--memory", "memories_v2"],
        "archive.zip",
    );
    let report = fixture.restore("archive.zip", "restored");
    assert_eq!(report["memory_stores"][0]["status"], "summary_missing");
    assert_eq!(report["memory_stores"][1]["status"], "summary_unsupported");
    assert!(report["memory_stores"][0]["launch_command"].is_null());
    assert!(!fixture.home.join("restored/codex/memories_v2").exists());
    assert!(fixture
        .home
        .join("restored/original/memory/memories_v2/memory_summary.md")
        .exists());
    let check = fixture.ok(&["verify-memories", "restored"]);
    assert_eq!(check["verified"], json!([]));
    assert_eq!(check["archived"].as_array().unwrap().len(), 2);
    Ok(())
}

#[test]
fn confirmed_plans_reject_changed_content_and_restore_destinations() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    fixture.export(&["--skill", "take"], "first.zip");
    let restore = fixture.ok(&["restore", "first.zip", "--dest", "restored"]);

    let old_export = fixture.ok(&["export", "--skill", "take"]);
    fs::write(fixture.skills.join("take/SKILL.md"), "edit")?;
    let stale = fixture.cli(&[
        "export",
        "--skill",
        "take",
        "--apply",
        plan_id(&old_export),
        "--output",
        "changed.zip",
    ]);
    assert_eq!(stale.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&stale.stderr).contains("Refresh the preview"));
    assert!(!fixture.home.join("changed.zip").exists());

    let wrong_dest = fixture.cli(&[
        "restore",
        "first.zip",
        "--dest",
        "elsewhere",
        "--apply",
        plan_id(&restore),
    ]);
    assert_eq!(wrong_dest.status.code(), Some(1));
    assert!(!fixture.home.join("elsewhere").exists());

    fixture.export(&["--skill", "take"], "changed.zip");
    fs::copy(
        fixture.home.join("changed.zip"),
        fixture.home.join("first.zip"),
    )?;
    let replaced = fixture.cli(&[
        "restore",
        "first.zip",
        "--dest",
        "restored",
        "--apply",
        plan_id(&restore),
    ]);
    assert_eq!(replaced.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&replaced.stderr).contains("Refresh the preview"));
    assert!(!fixture.home.join("restored").exists());

    fixture.restore("first.zip", "restored");
    assert_eq!(
        fs::read_to_string(fixture.home.join("restored/shared/skills/take/SKILL.md"))?,
        "edit"
    );
    Ok(())
}

#[test]
fn session_sync_advances_once_and_preserves_divergence() -> migration::Result<()> {
    use std::io::Write;

    let fixture = Fixture::new()?;
    let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
    let relative = format!("sessions/2026/12/03/rollout-2026-12-03T00-00-00-{id}.jsonl");
    let source = fixture.codex.join(&relative);
    fs::create_dir_all(source.parent().unwrap())?;
    let meta = json!({ "type": "session_meta", "payload": { "id": id, "cwd": fixture.codex } });
    let append = |path: &Path, message: &str| -> migration::Result<()> {
        let mut file = fs::OpenOptions::new().append(true).open(path)?;
        writeln!(
            file,
            "{}",
            json!({ "type": "event_msg", "payload": { "type": "user_message", "message": message } })
        )?;
        Ok(())
    };
    fs::write(&source, format!("{meta}\n"))?;
    append(&source, "first")?;
    let export = |output| fixture.export(&["--session", &relative], output);
    let preview = |bundle| fixture.ok(&["sync", bundle, "--dest", "restored"]);
    let apply = |bundle, plan| {
        let output = fixture.cli(&[
            "sync",
            bundle,
            "--dest",
            "restored",
            "--apply",
            plan,
            "--codex-bin",
            "missing-test-codex",
        ]);
        let report: Value = serde_json::from_slice(&output.stdout).unwrap();
        let expected = if report["verification_error"].is_string() {
            3
        } else {
            0
        };
        assert_eq!(output.status.code(), Some(expected));
        report
    };
    export("initial.zip");
    fixture.restore("initial.zip", "restored");
    let target = fixture.home.join("restored/codex").join(&relative);
    let before = fs::read(&target)?;

    append(&source, "from A")?;
    export("incoming.zip");
    let proposal = preview("incoming.zip");
    assert_eq!(proposal["sessions"][0]["action"], "fast_forward");
    assert_eq!(fs::read(&target)?, before);
    let result = apply("incoming.zip", proposal["plan_id"].as_str().unwrap());
    assert_eq!(result["applied"], json!([id]));
    assert!(result["verification_error"].is_string());
    let backup =
        Path::new(result["backup_directory"].as_str().unwrap()).join(format!("{id}.jsonl"));
    assert_eq!(fs::read(backup)?, before);
    let repeated = preview("incoming.zip");
    assert_eq!(repeated["sessions"][0]["action"], "unchanged");
    assert_eq!(
        apply("incoming.zip", repeated["plan_id"].as_str().unwrap())["applied"],
        json!([])
    );
    assert_eq!(
        preview("initial.zip")["sessions"][0]["action"],
        "target_ahead"
    );

    append(&source, "A again")?;
    export("third.zip");
    let old_plan = preview("third.zip");
    append(&target, "from B")?;
    let target_branch = fs::read(&target)?;
    let stale = fixture.cli(&[
        "sync",
        "third.zip",
        "--dest",
        "restored",
        "--apply",
        old_plan["plan_id"].as_str().unwrap(),
    ]);
    assert!(!stale.status.success());
    let conflict = preview("third.zip");
    assert_eq!(conflict["sessions"][0]["action"], "conflict");
    let result = apply("third.zip", conflict["plan_id"].as_str().unwrap());
    assert_eq!(result["applied"], json!([]));
    assert_eq!(fs::read(target)?, target_branch);
    Ok(())
}

#[test]
fn archive_only_is_visible_before_restore_and_verification_failures_have_a_status(
) -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
    let relative = format!("sessions/rollout-2026-12-03T00-00-00-{id}.jsonl");
    let path = fixture.codex.join(&relative);
    let cwd = fixture.home.join("work");
    fs::create_dir_all(path.parent().unwrap())?;
    fs::write(
        &path,
        json!({"type":"session_meta", "payload":{"id":id, "cwd":cwd}}).to_string(),
    )?;
    let plan = fixture.ok(&["export", "--session", &relative]);
    assert_eq!(plan["session_plan"][0]["status"], "archive_only");
    fixture.export(&["--session", &relative], "archive.zip");
    let preview = fixture.ok(&["restore", "archive.zip", "--dest", "archived"]);
    assert_eq!(preview["session_status"], "archive_only");
    assert_eq!(preview["archive_only"], json!([id]));
    assert!(!fixture.home.join("archived").exists());

    let missing_cwd = fixture.codex.join("missing-work");
    fs::write(
        &path,
        json!({"type":"session_meta", "payload":{"id":id,"cwd":missing_cwd}}).to_string(),
    )?;
    fixture.export(&["--session", &relative], "candidate.zip");
    let preview = fixture.ok(&["restore", "candidate.zip", "--dest", "restored"]);
    assert_eq!(preview["native_candidates"], json!([id]));
    let restored = fixture.restore("candidate.zip", "restored");
    assert!(restored["continue_command"]
        .as_str()
        .unwrap()
        .contains("CODEX_HOME"));
    assert_eq!(
        restored["codex_home"],
        json!(fixture.home.join("restored/codex"))
    );
    let verification = fixture.cli(&["verify", "restored"]);
    assert_eq!(verification.status.code(), Some(3));
    let report: Value = serde_json::from_slice(&verification.stdout)?;
    assert_eq!(report["failed"][0]["id"], id);
    assert_eq!(report["verified"], json!([]));
    Ok(())
}

#[test]
fn cli_exports_a_bundle_the_desktop_backend_can_restore() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    assert_eq!(
        fixture.ok(&["inventory"])["skills"],
        json!(["leave", "take"])
    );
    let empty = fixture.cli(&["export"]);
    assert_eq!(empty.status.code(), Some(1));
    assert!(empty.stdout.is_empty());
    let bad = fixture.cli(&["export", "--skill", "take", "--output", "unexpected.age"]);
    assert_eq!(bad.status.code(), Some(2));
    assert!(!fixture.home.join("unexpected.age").exists());

    let key = fixture.home.join("desktop.key");
    let pubkey = migration::generate_key(key.clone())?;
    let pubkey = pubkey["recipient"].as_str().unwrap();
    let preview = fixture.ok(&["export", "--skill", "take", "--recipient", pubkey]);
    assert_eq!(preview["files"], json!(["shared/skills/take/SKILL.md"]));
    let bundle = fixture.home.join("by-cli.age");
    assert!(!bundle.exists());
    fixture.ok(&[
        "export",
        "--skill",
        "take",
        "--apply",
        plan_id(&preview),
        "--recipient",
        pubkey,
        "--output",
        "by-cli.age",
    ]);

    let dest = fixture.home.join("by-desktop");
    let report = migration::restore(bundle.clone(), Some(key.clone()), dest.clone(), None)?;
    assert_eq!(report["selected_files"], preview["files"]);
    assert!(!dest.exists());
    migration::restore(bundle, Some(key), dest.clone(), Some(plan_id(&report)))?;
    assert_restored(&dest)
}

#[test]
fn plain_export_and_restore_need_no_keys() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    fixture.export(&["--skill", "take"], "move.zip");
    let bundle = fixture.home.join("move.zip");
    assert!(!migration::bundle_encrypted(bundle.clone())?);
    let plan = fixture.ok(&["export", "--skill", "take"]);
    assert_eq!(
        fixture
            .cli(&[
                "export",
                "--skill",
                "take",
                "--apply",
                plan_id(&plan),
                "--output",
                "move.zip"
            ])
            .status
            .code(),
        Some(1)
    );

    let dest = fixture.home.join("restored");
    let preview = migration::restore(bundle, None, dest.clone(), None)?;
    assert_eq!(
        preview["selected_files"],
        json!(["shared/skills/take/SKILL.md"])
    );
    assert!(!dest.exists());
    fixture.restore("move.zip", "restored");
    assert_restored(&dest)
}

#[test]
fn cli_can_restore_a_bundle_from_the_desktop_backend() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let key = fixture.ok(&["keygen", "--identity", "cli.key"]);
    fixture.ok(&["keygen", "--identity", "wrong.key"]);
    let bundle = fixture.home.join("by-desktop.age");
    let selection = || Selection {
        skills: vec!["take".into()],
        ..Selection::default()
    };
    let preview =
        migration::preview_export(fixture.roots(), selection(), key["recipient"].as_str())?;
    migration::export(
        fixture.roots(),
        selection(),
        key["recipient"].as_str(),
        bundle,
        plan_id(&preview),
    )?;
    assert!(migration::bundle_encrypted(
        fixture.home.join("by-desktop.age")
    )?);
    let missing_key = fixture.cli(&["restore", "by-desktop.age", "--dest", "by-cli"]);
    assert_eq!(missing_key.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&missing_key.stderr).contains("Provide the receiving private key")
    );

    let restore = [
        "restore",
        "by-desktop.age",
        "--identity",
        "cli.key",
        "--dest",
        "by-cli",
    ];
    let report = fixture.ok(&restore);
    assert_eq!(
        report["selected_files"],
        json!(["shared/skills/take/SKILL.md"])
    );
    let dest = fixture.home.join("by-cli");
    assert!(!dest.exists());
    let failed = fixture.cli(&[
        "restore",
        "by-desktop.age",
        "--identity",
        "wrong.key",
        "--dest",
        "by-cli",
        "--apply",
        plan_id(&report),
    ]);
    assert_eq!(failed.status.code(), Some(1));
    assert!(!dest.exists());
    let mut apply = restore.to_vec();
    apply.extend(["--apply", plan_id(&report)]);
    fixture.ok(&apply);
    assert_eq!(fixture.cli(&apply).status.code(), Some(1));
    assert_restored(&dest)
}
