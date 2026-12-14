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
        Self::from_temp(tempfile::tempdir()?)
    }

    fn from_temp(temp: tempfile::TempDir) -> migration::Result<Self> {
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

    fn sync_cli(&self) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_threadtote"));
        command
            .current_dir(&self.home)
            .env("HOME", &self.home)
            .env("USERPROFILE", &self.home)
            .env("THREADTOTE_CLI_HOME", &self.home)
            .env("THREADTOTE_SYNC_CONFIG", self.home.join("sync.toml"))
            .env("THREADTOTE_HOOKS_CONFIG", self.home.join("hooks.toml"))
            .arg("--codex-home")
            .arg(&self.codex)
            .arg("--claude-home")
            .arg(self.home.join(".claude"))
            .arg("--skills-root")
            .arg(&self.skills)
            .arg("auto-sync");
        command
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
    let refreshed = fixture.ok(&["export", "--skill", "take"]);
    let key = "shared/skills/take/SKILL.md";
    let old_fingerprint = &old_export["file_fingerprints"][key];
    let new_fingerprint = &refreshed["file_fingerprints"][key];
    assert!(old_fingerprint[0].is_string() && new_fingerprint[0].is_string());
    assert_ne!(old_fingerprint[0], new_fingerprint[0]);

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
#[cfg(unix)]
fn exports_skill_sources_without_installed_node_dependencies() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let skill = fixture.skills.join("take");
    fs::write(skill.join("package.json"), "{}")?;
    fs::create_dir(skill.join("node_modules"))?;
    fs::write(skill.join("node_modules/dependency.js"), "installed code")?;
    std::os::unix::fs::symlink("dependency.js", skill.join("node_modules/link.js"))?;
    let preview = fixture.ok(&["export", "--skill", "take"]);
    assert_eq!(
        preview["files"],
        json!([
            "shared/skills/take/SKILL.md",
            "shared/skills/take/package.json"
        ])
    );
    fixture.export(&["--skill", "take"], "skill.zip");
    fixture.restore("skill.zip", "restored");
    assert_eq!(
        fs::read_to_string(
            fixture
                .home
                .join("restored/shared/skills/take/package.json")
        )?,
        "{}"
    );
    assert!(!fixture
        .home
        .join("restored/shared/skills/take/node_modules")
        .exists());
    Ok(())
}

#[test]
fn archives_mismatched_codex_session_and_ignores_invalid_git_marker() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
    let other_id = "7c2f98d0-7c84-4d26-8bc4-274236d7619e";
    let relative = format!("sessions/rollout-2026-12-03T00-00-00-{other_id}.jsonl");
    let path = fixture.codex.join(&relative);
    let cwd = fixture.codex.join("not-a-checkout");
    fs::create_dir_all(cwd.join(".git"))?;
    fs::create_dir_all(path.parent().unwrap())?;
    let original = json!({"type":"session_meta", "payload":{"id":id, "cwd":cwd}}).to_string();
    fs::write(&path, &original)?;

    let inventory = fixture.ok(&["inventory"]);
    assert_eq!(inventory["sessions"], json!([relative]));
    assert!(inventory["session_locations"][&relative].is_object());
    assert_eq!(
        inventory["session_locations"][&relative]["git_root"],
        Value::Null
    );
    let preview = fixture.ok(&["export", "--session", &relative]);
    assert_eq!(preview["session_plan"][0]["status"], "archive_only");
    assert_eq!(preview["session_plan"][0]["reason"], "session_id_mismatch");
    fixture.export(&["--session", &relative], "archive.zip");
    let restored = fixture.restore("archive.zip", "restored");
    assert_eq!(restored["archive_only"], json!([id]));
    assert_eq!(restored["native_candidates"], json!([]));
    assert_eq!(
        fs::read_to_string(fixture.home.join("restored/original").join(&relative))?,
        original
    );
    assert!(!fixture.home.join("restored/codex").join(&relative).exists());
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
    assert_eq!(
        fixture.ok(&["preview-item", "skills", "take"])["kind"],
        "text"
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
    let exported = fixture.ok(&[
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
    assert_eq!(exported["bundle_bytes"], fs::metadata(&bundle)?.len());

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
    assert_eq!(
        fixture.ok(&["bundle-encrypted", "by-desktop.age"])["encrypted"],
        true
    );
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

    let approved_plan = plan_id(&report);
    assert_eq!(approved_plan.len(), 64);
    assert!(approved_plan.bytes().all(|byte| byte.is_ascii_hexdigit()));
    let altered_plan = format!("{approved_plan}\n");
    let mut stale_apply = restore.to_vec();
    stale_apply.extend(["--apply", &altered_plan]);
    assert_eq!(fixture.cli(&stale_apply).status.code(), Some(1));
    assert!(!dest.exists());

    let mut apply = restore.to_vec();
    apply.extend(["--apply", approved_plan]);
    fixture.ok(&apply);
    assert_eq!(fixture.cli(&apply).status.code(), Some(1));
    assert_eq!(
        fixture.ok(&["restore-report", "by-cli"])["destination"],
        json!(dest.canonicalize()?)
    );
    assert_restored(&dest)
}

fn git_fixture(root: &Path, commands: &[&[&str]]) -> migration::Result<()> {
    let strip = |value: &str| {
        #[cfg(windows)]
        {
            if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
                return format!(r"\\{unc}");
            }
            if let Some(rest) = value.strip_prefix(r"\\?\") {
                return rest.to_owned();
            }
        }
        value.to_owned()
    };
    let dir = root
        .to_str()
        .map(|raw| PathBuf::from(strip(raw)))
        .unwrap_or_else(|| root.to_path_buf());
    for args in commands {
        let cleaned: Vec<String> = args.iter().map(|arg| strip(arg)).collect();
        let output = Command::new("git")
            .current_dir(&dir)
            .args(&cleaned)
            .output()?;
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    Ok(())
}

#[test]
fn links_checkout_without_overwriting_either_worktree() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let project = fixture.home.join("source");
    fs::create_dir(&project)?;
    fs::write(project.join("tracked.txt"), "base\n")?;
    git_fixture(
        &project,
        &[
            &["init", "-b", "source"],
            &["add", "."],
            &[
                "-c",
                "user.name=QA",
                "-c",
                "user.email=qa@example.test",
                "commit",
                "-m",
                "base",
            ],
        ],
    )?;
    git_fixture(&fixture.home, &[&["clone", "source", "existing"]])?;
    let existing = fixture.home.join("existing");
    fs::write(project.join("tracked.txt"), "source edits\n")?;
    fs::write(project.join("local.txt"), "incoming\n")?;
    fs::write(existing.join("tracked.txt"), "target edits\n")?;
    git_fixture(&existing, &[&["add", "tracked.txt"]])?;
    fs::write(existing.join("local.txt"), "target\n")?;
    let id = "0bc5d32f-3aed-4b5e-affe-b9791385c835";
    let session = format!("sessions/rollout-2026-12-04T00-00-00-{id}.jsonl");
    fs::create_dir(fixture.codex.join("sessions"))?;
    let meta = json!({"type":"session_meta","payload":{"id":id,"cwd":project}});
    fs::write(fixture.codex.join(&session), format!("{meta}\n"))?;
    fixture.export(
        &[
            "--session",
            &session,
            "--project",
            project.to_str().unwrap(),
            "--project-file",
            "local.txt",
        ],
        "move.zip",
    );
    let args = [
        "restore",
        "move.zip",
        "--dest",
        "restored",
        "--existing-project",
        "existing",
    ];
    let preview = fixture.ok(&args);
    let restored = fixture.home.join("restored");
    assert!(!restored.exists());
    assert_eq!(preview["linked_checkout"]["path"], json!(existing));
    assert_eq!(preview["linked_checkout"]["head"], preview["project"]);
    assert_eq!(
        preview["linked_checkout"]["changes"],
        json!(["M  tracked.txt", "?? local.txt"])
    );
    fs::write(existing.join("local.txt"), "changed since preview\n")?;
    let approve = |plan| [args.as_slice(), &["--apply", plan]].concat();
    let stale = fixture.cli(&approve(plan_id(&preview)));
    assert!(!stale.status.success());
    assert!(String::from_utf8_lossy(&stale.stderr).contains("Refresh the preview"));
    assert!(!restored.exists());
    let report = fixture.ok(&approve(plan_id(&fixture.ok(&args))));
    assert_eq!(report["native_candidates"], json!([id]));
    assert_eq!(report["project_directory"], json!(existing));
    assert_eq!(
        fs::read_to_string(existing.join("tracked.txt"))?,
        "target edits\n"
    );
    assert_eq!(
        fs::read_to_string(existing.join("local.txt"))?,
        "changed since preview\n"
    );
    assert_eq!(
        fs::read_to_string(restored.join("project/tracked.txt"))?,
        "source edits\n"
    );
    assert_eq!(
        fs::read_to_string(restored.join("project/local.txt"))?,
        "incoming\n"
    );
    assert_eq!(
        migration::restored_project_directory(&restored, 0)?,
        existing
    );
    let record: Value =
        serde_json::from_str(&fs::read_to_string(restored.join("codex").join(session))?)?;
    assert_eq!(record["payload"]["cwd"], json!(existing));
    let synced = fixture.ok(&["sync", "move.zip", "--dest", "restored", "--workspace", "0"]);
    assert_eq!(synced["sessions"][0]["action"], "unchanged");
    git_fixture(
        &existing,
        &[&[
            "-c",
            "user.name=QA",
            "-c",
            "user.email=qa@example.test",
            "commit",
            "-m",
            "different head",
        ]],
    )?;
    let wrong_commit = fixture.cli(&[
        "restore",
        "move.zip",
        "--dest",
        "another",
        "--existing-project",
        "existing",
    ]);
    assert!(!wrong_commit.status.success());
    assert!(String::from_utf8_lossy(&wrong_commit.stderr).contains("same commit"));
    assert!(!fixture.home.join("another").exists());
    Ok(())
}

#[cfg(target_os = "macos")]
#[test]
fn restores_sessions_recorded_with_the_macos_tmp_alias() -> migration::Result<()> {
    let fixture = Fixture::from_temp(tempfile::tempdir_in("/tmp")?)?;
    let project = fixture.home.join("project");
    let subdirectory = project.join("nested");
    fs::create_dir_all(&subdirectory)?;
    fs::write(subdirectory.join("tracked.txt"), "base\n")?;
    git_fixture(
        &project,
        &[
            &["init", "-b", "test"],
            &["add", "."],
            &[
                "-c",
                "user.name=QA",
                "-c",
                "user.email=qa@example.test",
                "commit",
                "-m",
                "base",
            ],
        ],
    )?;
    let attachment = fixture.codex.join("attachments/example.png");
    fs::create_dir_all(attachment.parent().unwrap())?;
    fs::write(&attachment, "fixture")?;
    fs::create_dir_all(fixture.codex.join("sessions"))?;
    let id = "0bc5d32f-3aed-4b5e-affe-b9791385c835";
    let session = format!("sessions/rollout-2026-12-04T00-00-00-{id}.jsonl");
    let cwd = Path::new("/").join(subdirectory.strip_prefix("/private")?);
    let linked_file = Path::new("/").join(attachment.strip_prefix("/private")?);
    let original = [
        json!({"type":"session_meta","payload":{"id":id,"cwd":cwd}}),
        json!({"type":"turn_context","payload":{"cwd":cwd}}),
        json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
            {"type":"input_text","text":format!("[attachment]({})", linked_file.display())}
        ]}}),
    ]
    .iter()
    .map(|record| format!("{record}\n"))
    .collect::<String>();
    fs::write(fixture.codex.join(&session), &original)?;
    let selection = [
        "--session",
        &session,
        "--artifact",
        "attachments/example.png",
        "--project",
        project.to_str().unwrap(),
    ];
    let mut args = vec!["export"];
    args.extend(selection);
    let preview = fixture.ok(&args);
    assert_eq!(
        preview["session_plan"][0]["status"],
        "pending_native_verification"
    );
    fixture.export(&selection, "alias.zip");
    fs::rename(&project, fixture.home.join("offline-project"))?;
    let preview = fixture.ok(&["restore", "alias.zip", "--dest", "restored"]);
    assert_eq!(preview["native_candidates"], json!([id]));
    let report = fixture.restore("alias.zip", "restored");
    assert_eq!(report["native_candidates"], json!([id]));
    assert_eq!(report["references"][0]["status"], "linked");
    let restored = fixture.home.join("restored");
    assert_eq!(
        fs::read_to_string(restored.join("original").join(&session))?,
        original
    );
    let rewritten = fs::read_to_string(restored.join("codex").join(&session))?;
    let mut records = rewritten.lines().map(serde_json::from_str::<Value>);
    let expected_cwd = json!(restored.join("project/nested"));
    assert_eq!(records.next().unwrap()?["payload"]["cwd"], expected_cwd);
    assert_eq!(records.next().unwrap()?["payload"]["cwd"], expected_cwd);
    assert!(rewritten.contains(
        &*restored
            .join("codex/attachments/example.png")
            .to_string_lossy()
    ));
    let sync = fixture.ok(&["sync", "alias.zip", "--dest", "restored"]);
    assert_eq!(sync["sessions"][0]["action"], "unchanged");
    Ok(())
}

#[test]
fn restores_two_workspaces_and_relinks_selected_files() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    for name in ["first", "second"] {
        let project = fixture.home.join(name);
        fs::create_dir(&project)?;
        fs::write(project.join("tracked.txt"), "base\n".repeat(512))?;
        git_fixture(
            &project,
            &[
                &["init", "-b", name],
                &["add", "."],
                &[
                    "-c",
                    "user.name=QA",
                    "-c",
                    "user.email=qa@example.test",
                    "commit",
                    "-m",
                    "base",
                ],
            ],
        )?;
        fs::write(project.join("tracked.txt"), format!("change {name}\n"))?;
    }
    let note = fixture.home.join("Project knowledge.md");
    let original_note = "[reference](Reference.md#details)\n";
    fs::write(&note, original_note)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&note, fs::Permissions::from_mode(0o444))?;
    }
    fs::write(fixture.home.join("Reference.md"), "# Details\n")?;
    let attachment = fixture.codex.join("attachments/example.png");
    fs::create_dir_all(attachment.parent().unwrap())?;
    fs::write(&attachment, "synthetic image\n")?;
    let missing = fixture.home.join("old.pdf");
    let replacement = fixture.home.join("new.pdf");
    fs::write(&replacement, "replacement\n")?;
    fs::create_dir_all(fixture.codex.join("sessions"))?;
    let ids = [
        "0bc5d32f-3aed-4b5e-affe-b9791385c835",
        "1bc5d32f-3aed-4b5e-affe-b9791385c835",
    ];
    let mut sessions = Vec::new();
    for (name, id) in ["first", "second"].into_iter().zip(ids) {
        let relative = format!("sessions/rollout-2026-12-04T00-00-00-{id}.jsonl");
        let source = fixture.home.join(name);
        let links = format!(
            "[notes](<{}>) [external]({}) [website](https://example.test/guide)",
            note.display(),
            missing.display()
        );
        let records = [
            json!({"type":"session_meta","payload":{"id":id,"cwd":source}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
                {"type":"input_text","text":links},
                {"type":"input_image","image_url":url::Url::from_file_path(&attachment).unwrap().to_string()}
            ]}}),
        ];
        fs::write(
            fixture.codex.join(&relative),
            format!("{}\n{}\n", records[0], records[1]),
        )?;
        sessions.push(relative);
    }
    let scanned = fixture.ok(&["inventory"]);
    for session in &sessions {
        assert_eq!(
            scanned["session_sizes"][session],
            fs::metadata(fixture.codex.join(session))?.len()
        );
        let root = scanned["session_locations"][session]["git_root"]
            .as_str()
            .expect("fixture workspace");
        assert!(scanned["workspace_object_sizes"][root]
            .as_u64()
            .is_some_and(|bytes| bytes > 0));
    }
    let selection = [
        "--project",
        "first",
        "--workspace",
        "second",
        "--session",
        &sessions[0],
        "--session",
        &sessions[1],
        "--knowledge",
        "Project knowledge.md",
        "--knowledge",
        "Reference.md",
        "--artifact",
        "attachments/example.png",
    ];
    fixture.export(&selection, "workspaces.zip");
    let preview = fixture.ok(&["restore", "workspaces.zip", "--dest", "restored"]);
    assert_eq!(preview["workspaces"].as_array().unwrap().len(), 2);
    assert_eq!(preview["native_candidates"], json!(ids));
    assert_eq!(
        preview["references"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|item| item["status"] == "missing")
            .count(),
        2
    );
    assert!(!fixture.home.join("restored").exists());
    let link = format!("{}={}", missing.display(), replacement.display());
    assert!(!fixture
        .cli(&[
            "restore",
            "workspaces.zip",
            "--dest",
            "restored",
            "--relink",
            &link,
            "--apply",
            plan_id(&preview),
        ])
        .status
        .success());
    let preview = fixture.ok(&[
        "restore",
        "workspaces.zip",
        "--dest",
        "restored",
        "--relink",
        &link,
    ]);
    let report = fixture.ok(&[
        "restore",
        "workspaces.zip",
        "--dest",
        "restored",
        "--relink",
        &link,
        "--apply",
        plan_id(&preview),
    ]);
    let dest = fixture.home.join("restored");
    for (index, (name, relative)) in ["first", "second"].into_iter().zip(&sessions).enumerate() {
        let project = if index == 0 {
            dest.join("project")
        } else {
            dest.join("workspaces/1/project")
        };
        assert_eq!(
            fs::read_to_string(project.join("tracked.txt"))?,
            format!("change {name}\n")
        );
        let original = fs::read_to_string(dest.join("original").join(relative))?;
        assert_eq!(fs::read_to_string(fixture.codex.join(relative))?, original);
        let restored = fs::read_to_string(dest.join("codex").join(relative))?;
        let records = restored
            .lines()
            .map(serde_json::from_str::<Value>)
            .collect::<serde_json::Result<Vec<_>>>()?;
        assert_eq!(records[0]["payload"]["cwd"], json!(project));
        let text = records[1]["payload"]["content"][0]["text"]
            .as_str()
            .unwrap();
        assert!(text.contains("knowledge/1/Project%20knowledge.md"));
        assert!(text.contains(&url::Url::from_file_path(&replacement).unwrap().to_string()));
        assert!(text.contains("https://example.test/guide"));
        let uri = records[1]["payload"]["content"][1]["image_url"]
            .as_str()
            .unwrap();
        let path = url::Url::parse(uri)?.to_file_path().unwrap();
        assert_eq!(fs::read_to_string(path)?, "synthetic image\n");
        assert!(
            fs::read_to_string(dest.join("knowledge/1/Project knowledge.md"))?
                .contains("knowledge/2/Reference.md#details")
        );
        assert_eq!(
            fs::read_to_string(dest.join("original/documents/knowledge/1/Project knowledge.md"))?,
            original_note
        );
    }
    assert!(report["references"]
        .as_array()
        .unwrap()
        .iter()
        .all(|item| item["status"] == "linked"));
    let sync = fixture.ok(&["sync", "workspaces.zip", "--dest", "restored"]);
    assert!(sync["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|item| item["action"] == "unchanged"));
    Ok(())
}

#[test]
fn configuration_is_filtered_and_conflicts_and_edits_survive_rollback() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    fs::create_dir_all(fixture.codex.join("agents"))?;
    fs::create_dir_all(fixture.codex.join("rules"))?;
    fs::write(
        fixture.codex.join("config.toml"),
        r#"
model = "gpt-5.4"
model_provider = "fixture_provider"
approval_policy = "never"
project_doc_fallback_filenames = ["GUIDE.md"]
[model_providers.fixture_provider]
api_key = "a fixture secret"
"#,
    )?;
    fs::write(
        fixture.codex.join("review.config.toml"),
        "model_reasoning_effort = \"high\"\n",
    )?;
    fs::write(
        fixture.codex.join("agents/reviewer.toml"),
        r#"
name = "reviewer"
description = "Synthetic reviewer"
developer_instructions = "Review carefully."
[mcp_servers.example]
command = "/old/path"
"#,
    )?;
    fs::write(
        fixture.codex.join("rules/default.rules"),
        "prefix_rule(pattern=[\"echo\"], decision=\"forbidden\")\n",
    )?;
    fixture.export(
        &[
            "--configuration",
            "config.toml",
            "--configuration",
            "review.config.toml",
            "--configuration",
            "agents/reviewer.toml",
            "--configuration",
            "rules/default.rules",
        ],
        "settings.zip",
    );
    let restore = fixture.restore("settings.zip", "restored");
    assert_eq!(restore["configuration"].as_array().unwrap().len(), 4);
    let dest = fixture.home.join("restored");
    assert_eq!(
        migration::load_restore_report(&dest)?["configuration"],
        restore["configuration"]
    );
    let codex = dest.join("codex");
    let draft = fs::read_to_string(dest.join("configuration/config.toml"))?;
    assert!(draft.contains("gpt-5.4"));
    for omitted in ["fixture secret", "model_provider", "approval_policy"] {
        assert!(!draft.contains(omitted));
    }
    assert!(!codex.join("config.toml").exists());
    fs::create_dir(codex.join("rules"))?;
    let rules = codex.join("rules/default.rules");
    fs::write(&rules, "# target rules\n")?;
    let plan = fixture.ok(&["configuration", "restored", "activate"]);
    assert_eq!(
        plan["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["path"] == "rules/default.rules")
            .unwrap()["status"],
        "conflict_skipped"
    );
    fs::write(&rules, "# edited target rules\n")?;
    assert!(!fixture
        .cli(&[
            "configuration",
            "restored",
            "activate",
            "--apply",
            plan_id(&plan)
        ])
        .status
        .success());
    assert!(!codex.join("config.toml").exists());
    let plan = fixture.ok(&["configuration", "restored", "activate"]);
    let activated = fixture.ok(&[
        "configuration",
        "restored",
        "activate",
        "--apply",
        plan_id(&plan),
    ]);
    assert_eq!(activated["changed"].as_array().unwrap().len(), 3);
    assert_eq!(activated["rollback_available"], true);
    assert_eq!(fs::read_to_string(&rules)?, "# edited target rules\n");
    let agent = codex.join("agents/reviewer.toml");
    assert!(!fs::read_to_string(&agent)?.contains("old/path"));
    fs::write(&agent, "# edited agent")?;
    let plan = fixture.ok(&["configuration", "restored", "rollback"]);
    assert!(plan["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["status"] == "edited_skipped"));
    fixture.ok(&[
        "configuration",
        "restored",
        "rollback",
        "--apply",
        plan_id(&plan),
    ]);
    assert!(!codex.join("config.toml").exists());
    assert!(!codex.join("review.config.toml").exists());
    assert_eq!(fs::read_to_string(&rules)?, "# edited target rules\n");
    assert_eq!(fs::read_to_string(agent)?, "# edited agent");
    assert!(dest.join("configuration/config.toml").is_file());
    Ok(())
}

#[test]
fn portable_codex_http_mcp_requires_previewed_activation() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let config = r#"
[mcp_servers.docs]
url = "https://tools.example.test/v1/mcp"
enabled = false
bearer_token_env_var = "TOOLS_TOKEN"
env_http_headers = { "X-Org" = "TOOLS_ORG" }
enabled_tools = ["read_docs"]

[mcp_servers.stdio]
command = "LOCAL-COMMAND"

[mcp_servers.headers]
url = "https://header.example.test/mcp"
http_headers = { Authorization = "RAW-CREDENTIAL" }

[mcp_servers.query]
url = "https://query.example.test/mcp?access_token=RAW-QUERY"

[mcp_servers.userinfo]
url = "https://name:RAW-PASSWORD@account.example.test/mcp"

[mcp_servers.loopback]
url = "https://localhost./mcp"
"#;
    fs::write(fixture.codex.join("config.toml"), config)?;
    let preview = fixture.ok(&["preview-configuration", "config.toml"]);
    let portable: toml::Table = toml::from_str(preview["text"].as_str().unwrap())?;
    let servers = portable["mcp_servers"].as_table().unwrap();
    assert_eq!(servers.len(), 1);
    assert_eq!(
        servers["docs"]["url"].as_str(),
        Some("https://tools.example.test/v1/mcp")
    );
    assert_eq!(servers["docs"]["enabled"].as_bool(), Some(false));
    assert_eq!(
        servers["docs"]["bearer_token_env_var"].as_str(),
        Some("TOOLS_TOKEN")
    );
    assert_eq!(
        servers["docs"]["env_http_headers"]["X-Org"].as_str(),
        Some("TOOLS_ORG")
    );
    assert_eq!(
        servers["docs"]["enabled_tools"][0].as_str(),
        Some("read_docs")
    );

    fixture.export(&["--configuration", "config.toml"], "portable.zip");
    fixture.restore("portable.zip", "restored");
    let destination = fixture.home.join("restored/codex/config.toml");
    assert!(!destination.exists());
    let args = ["configuration", "restored", "activate"];
    let plan = fixture.ok(&args);
    assert_eq!(plan["items"][0]["preview"], preview["text"]);
    fs::write(&destination, "# existing config\n")?;
    assert!(!fixture
        .cli(&[args.as_slice(), &["--apply", plan_id(&plan)]].concat())
        .status
        .success());
    assert_eq!(fs::read_to_string(&destination)?, "# existing config\n");
    fs::remove_file(&destination)?;

    let plan = fixture.ok(&args);
    fixture.ok(&[args.as_slice(), &["--apply", plan_id(&plan)]].concat());
    assert_eq!(
        fs::read_to_string(&destination)?,
        preview["text"].as_str().unwrap()
    );
    let rollback = ["configuration", "restored", "rollback"];
    let plan = fixture.ok(&rollback);
    fixture.ok(&[rollback.as_slice(), &["--apply", plan_id(&plan)]].concat());
    assert!(!destination.exists());
    Ok(())
}

#[test]
fn portable_claude_http_mcp_requires_previewed_activation() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let profile = fixture.home.join("claude-profile");
    fs::create_dir_all(profile.join("rules"))?;
    fs::write(profile.join("rules/review.md"), "Review the result.")?;
    let source_config = profile.join(".claude.json");
    fs::write(
        &source_config,
        serde_json::to_vec(&json!({
            "oauthAccount": {"emailAddress": "fixture@example.test"},
            "projects": {"/work/private": {"hasTrustDialogAccepted": true}},
            "mcpServers": {
                "docs": {"type": "http", "url": "https://tools.example.test/v1/mcp"},
                "stdio": {"type": "stdio", "command": "LOCAL-COMMAND"},
                "auth": {"type": "http", "url": "https://auth.example.test/mcp", "headers": {"Authorization": "RAW-CREDENTIAL"}},
                "query": {"type": "http", "url": "https://query.example.test/mcp?access_token=RAW-QUERY"},
                "loopback": {"type": "http", "url": "https://127.0.0.1/mcp"},
                "malformed": {"url": "https://broken.example.test/mcp", "other": true}
            }
        }))?,
    )?;
    let source = [
        "--agent",
        "claude-code",
        "--claude-home",
        profile.to_str().unwrap(),
    ];
    let list = fixture.ok(&[["inventory"].as_slice(), &source].concat());
    assert_eq!(
        list["configuration"],
        json!([".claude.json", "rules/review.md"])
    );
    let preview = fixture.ok(&[
        ["preview-configuration", ".claude.json"].as_slice(),
        &source,
    ]
    .concat());
    let portable_text = preview["text"].as_str().unwrap();
    let portable: Value = serde_json::from_str(portable_text)?;
    assert_eq!(
        portable,
        json!({"mcpServers": {"docs": {"type": "http", "url": "https://tools.example.test/v1/mcp"}}})
    );
    fixture.export(
        &[
            source.as_slice(),
            &[
                "--configuration",
                ".claude.json",
                "--configuration",
                "rules/review.md",
            ],
        ]
        .concat(),
        "claude-mcp.zip",
    );
    let restored = fixture.restore("claude-mcp.zip", "restored");
    assert_eq!(restored["configuration"], json!([".claude.json"]));
    assert_eq!(
        fs::read_to_string(fixture.home.join("restored/claude/rules/review.md"))?,
        "Review the result."
    );
    let staged = fixture.home.join("restored/configuration/.claude.json");
    assert_eq!(fs::read_to_string(&staged)?, portable_text);
    let destination = fixture.home.join("restored/claude/.claude.json");
    assert!(!destination.exists());

    let activate = ["configuration", "restored", "activate"];
    let plan = fixture.ok(&activate);
    assert_eq!(plan["items"][0]["status"], "create");
    assert_eq!(plan["items"][0]["preview"], portable_text);
    assert!(!destination.exists());
    let existing = r#"{"projects":{"/work/receiving":{"hasTrustDialogAccepted":true}}}"#;
    fs::write(&destination, existing)?;
    let stale = fixture.cli(&[activate.as_slice(), &["--apply", plan_id(&plan)]].concat());
    assert!(!stale.status.success());
    assert_eq!(
        fixture.ok(&activate)["items"][0]["status"],
        "conflict_skipped"
    );
    assert_eq!(fs::read_to_string(&destination)?, existing);
    fs::remove_file(&destination)?;

    let plan = fixture.ok(&activate);
    let applied = fixture.ok(&[activate.as_slice(), &["--apply", plan_id(&plan)]].concat());
    assert_eq!(applied["changed"], json!([".claude.json"]));
    assert_eq!(fs::read_to_string(&destination)?, portable_text);
    assert_eq!(fixture.ok(&activate)["items"][0]["status"], "unchanged");
    let rollback = ["configuration", "restored", "rollback"];
    let plan = fixture.ok(&rollback);
    assert_eq!(plan["items"][0]["status"], "remove");
    fs::write(&destination, existing)?;
    assert_eq!(
        fixture.ok(&rollback)["items"][0]["status"],
        "edited_skipped"
    );
    let stale = fixture.cli(&[rollback.as_slice(), &["--apply", plan_id(&plan)]].concat());
    assert!(!stale.status.success());
    assert_eq!(fs::read_to_string(&destination)?, existing);
    fs::write(&destination, portable_text)?;
    let plan = fixture.ok(&rollback);
    fixture.ok(&[rollback.as_slice(), &["--apply", plan_id(&plan)]].concat());
    assert!(!destination.exists());
    assert_eq!(fs::read_to_string(staged)?, portable_text);
    Ok(())
}

#[test]
fn reconnect_checklist_carries_identifiers_without_values_or_executable_hooks(
) -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let cache = fixture
        .codex
        .join("plugins/cache/fixture-market/fixture-plugin/1.2.3/.codex-plugin");
    fs::create_dir_all(&cache)?;
    fs::write(cache.join("plugin.json"), "{}")?;
    fs::write(
        fixture.codex.join("config.toml"),
        r#"
[plugins."fixture-plugin@fixture-market"]
enabled = true
[plugins."other-plugin@secret-market"]
enabled = false
[marketplaces.fixture-market]
source_type = "git"
source = "https://github.com/example/fixture-market.git"
[marketplaces.secret-market]
source_type = "git"
source = "https://github.com/example/fixture-market.git?token=PRIVATE-TOKEN"
[mcp_servers.fixture_local]
command = "/private/executable"
args = ["PRIVATE-ARG"]
env = { SERVICE_TOKEN = "PRIVATE-ENV" }
env_vars = ["PASSTHROUGH"]
[mcp_servers.fixture_remote]
url = "https://username:password@private.test/SECRET?key=PRIVATE-URL"
bearer_token_env_var = "REMOTE_TOKEN"
http_headers = { Authorization = "PRIVATE-HEADER" }
env_http_headers = { "X-Auth" = "HEADER_TOKEN" }
[hooks]
[[hooks.PreToolUse]]
matcher = "PRIVATE-MATCH"
[[hooks.PreToolUse.hooks]]
type = "command"
command = "PRIVATE-INLINE"
"#,
    )?;
    fs::write(
        fixture.codex.join("hooks.json"),
        r#"{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"PRIVATE-HOOK"}]}]}}"#,
    )?;
    let list = fixture.ok(&["dependencies"]);
    assert_eq!(list["entries"].as_array().unwrap().len(), 6);
    assert_eq!(list["entries"][0]["version"], "1.2.3");
    assert_eq!(
        list["entries"][0]["marketplace_source"],
        "https://github.com/example/fixture-market.git"
    );
    assert_eq!(list["entries"][0]["enabled"], true);
    assert!(list["entries"][1].get("marketplace_source").is_none());
    let rendered = list.to_string();
    for name in [
        "SERVICE_TOKEN",
        "PASSTHROUGH",
        "REMOTE_TOKEN",
        "HEADER_TOKEN",
    ] {
        assert!(rendered.contains(name));
    }
    for secret in [
        "PRIVATE-",
        "private.test",
        "/private/executable",
        "password",
        "SECRET",
    ] {
        assert!(!rendered.contains(secret));
    }
    fixture.export(&["--include-dependencies"], "reconnect.zip");
    let report = fixture.restore("reconnect.zip", "restored");
    assert_eq!(report["dependencies"], list);
    let home = fixture.home.join("restored/codex");
    assert!(!home.join("config.toml").exists());
    assert!(!home.join("hooks.json").exists());
    let check = fixture.ok(&["reconnect", "restored"]);
    assert!(check["items"]
        .as_array()
        .unwrap()
        .iter()
        .all(|item| item["status"]
            == if item["entry"]["enabled"] == true {
                "needs_setup"
            } else {
                "disabled_at_source"
            }));
    fs::write(
        home.join("config.toml"),
        "[mcp_servers.fixture_local]\ncommand = \"test-stub\"\n",
    )?;
    fs::write(
        home.join("hooks.json"),
        r#"{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"trusted-fixture"}]}]}}"#,
    )?;
    let check = fixture.ok(&["reconnect", "restored"]);
    assert!(check["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["entry"]["name"] == "fixture_local" && item["status"] == "configured"));
    assert!(check["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|item| item["entry"]["name"] == "SessionStart" && item["status"] == "review_hook"));
    Ok(())
}

#[test]
fn scoped_sync_preserves_configuration_and_can_roll_back_only_untouched_files(
) -> migration::Result<()> {
    let fixture = Fixture::new()?;
    for repo in ["first", "second"] {
        let project = fixture.home.join(repo);
        fs::create_dir(&project)?;
        fs::write(project.join("tracked"), repo)?;
        git_fixture(
            &project,
            &[
                &["init", "-b", "main"],
                &["add", "."],
                &[
                    "-c",
                    "user.name=QA",
                    "-c",
                    "user.email=qa@example.test",
                    "commit",
                    "-m",
                    "base",
                ],
            ],
        )?;
    }
    fixture.export(&["--project", "first", "--workspace", "second"], "base.zip");
    fixture.restore("base.zip", "restored");
    let home = fixture.home.join("restored/codex");
    fs::write(home.join("config.toml"), "model = \"target\"\n")?;
    fs::write(fixture.codex.join("config.toml"), "model = \"source\"\n")?;
    fs::write(
        fixture.codex.join("review.config.toml"),
        "model_reasoning_effort = \"high\"\n",
    )?;
    fs::create_dir(fixture.codex.join("sessions"))?;
    let mut sessions = Vec::new();
    for (index, repo) in ["first", "second"].into_iter().enumerate() {
        let id = format!("{index}bc5d32f-3aed-4b5e-affe-b9791385c835");
        let relative = format!("sessions/rollout-2026-12-04T00-00-00-{id}.jsonl");
        fs::write(
            fixture.codex.join(&relative),
            format!(
                "{}\n",
                json!({"type":"session_meta","payload":{"id":id,"cwd":fixture.home.join(repo)}})
            ),
        )?;
        sessions.push(relative);
    }
    fixture.export(
        &[
            "--project",
            "first",
            "--workspace",
            "second",
            "--session",
            &sessions[0],
            "--session",
            &sessions[1],
            "--configuration",
            "config.toml",
            "--configuration",
            "review.config.toml",
        ],
        "next.zip",
    );
    let args = [
        "sync",
        "next.zip",
        "--dest",
        "restored",
        "--workspace",
        "1",
        "--merge-configuration",
    ];
    let planned = fixture.ok(&args);
    assert_eq!(planned["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(planned["sessions"][0]["path"], sessions[1]);
    assert_eq!(planned["configuration"][0]["status"], "conflict_skipped");
    assert_eq!(planned["configuration"][1]["status"], "create");
    assert!(!home.join(&sessions[1]).exists());
    let mut confirm = args.to_vec();
    confirm.extend([
        "--apply",
        plan_id(&planned),
        "--codex-bin",
        "missing-test-codex",
    ]);
    let output = fixture.cli(&confirm);
    assert_eq!(output.status.code(), Some(3));
    let applied: Value = serde_json::from_slice(&output.stdout)?;
    assert_eq!(
        applied["configuration_applied"],
        json!(["review.config.toml"])
    );
    assert!(home.join(&sessions[1]).exists());
    assert!(!home.join(&sessions[0]).exists());
    assert_eq!(
        fs::read_to_string(home.join("config.toml"))?,
        "model = \"target\"\n"
    );
    assert_eq!(
        migration::load_restore_report(&fixture.home.join("restored"))?["native_candidates"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let history = fixture.ok(&["history", "restored"]);
    assert!(history["restored_at"].is_u64());
    assert_eq!(history["operations"][0]["recoverable"], 2);
    let again = fixture.ok(&args);
    assert_eq!(again["sessions"][0]["action"], "unchanged");
    assert_eq!(again["configuration"][1]["status"], "unchanged");
    let operation = applied["operation_id"].as_str().unwrap();
    let stale = fixture.ok(&["rollback-sync", "restored", operation]);
    fs::write(home.join("review.config.toml"), "# changed by user\n")?;
    assert!(!fixture
        .cli(&[
            "rollback-sync",
            "restored",
            operation,
            "--apply",
            plan_id(&stale)
        ])
        .status
        .success());
    let plan = fixture.ok(&["rollback-sync", "restored", operation]);
    let result = fixture.ok(&[
        "rollback-sync",
        "restored",
        operation,
        "--apply",
        plan_id(&plan),
    ]);
    assert_eq!(result["changed"].as_array().unwrap().len(), 1);
    assert!(!home.join(&sessions[1]).exists());
    assert_eq!(
        fs::read_to_string(home.join("review.config.toml"))?,
        "# changed by user\n"
    );
    assert_eq!(
        fixture.ok(&["history", "restored"])["operations"][0]["rolled_back"],
        1
    );
    assert!(
        migration::load_restore_report(&fixture.home.join("restored"))?["native_candidates"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    Ok(())
}

#[cfg(unix)]
#[test]
fn a_partial_configuration_merge_can_retry_and_rollback_independently() -> migration::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new()?;
    fixture.export(&["--skill", "take"], "first.zip");
    fixture.restore("first.zip", "restored");
    let home = fixture.home.join("restored/codex");
    let blocked = home.join("agents");
    fs::create_dir(&blocked)?;
    fs::create_dir(fixture.codex.join("agents"))?;
    fs::write(
        fixture.codex.join("agents/reviewer.toml"),
        "name='reviewer'\ndescription='test'\ndeveloper_instructions='review'\n",
    )?;
    fs::write(fixture.codex.join("config.toml"), "model = \"fixture\"\n")?;
    fixture.export(
        &[
            "--configuration",
            "config.toml",
            "--configuration",
            "agents/reviewer.toml",
        ],
        "settings.zip",
    );
    let args = [
        "sync",
        "settings.zip",
        "--dest",
        "restored",
        "--merge-configuration",
    ];
    let plan = fixture.ok(&args);
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o500))?;
    // A root test runner can write through these permissions.
    if tempfile::NamedTempFile::new_in(&blocked).is_ok() {
        return Ok(());
    }
    let output = fixture.cli(&[
        "sync",
        "settings.zip",
        "--dest",
        "restored",
        "--merge-configuration",
        "--apply",
        plan_id(&plan),
    ]);
    fs::set_permissions(&blocked, fs::Permissions::from_mode(0o700))?;
    assert_eq!(output.status.code(), Some(3));
    let partial: Value = serde_json::from_slice(&output.stdout)?;
    assert_eq!(partial["errors"][0]["id"], "agents/reviewer.toml");
    assert_eq!(partial["configuration_applied"], json!(["config.toml"]));
    let retry = fixture.ok(&args);
    let result = fixture.ok(&[
        "sync",
        "settings.zip",
        "--dest",
        "restored",
        "--merge-configuration",
        "--apply",
        plan_id(&retry),
    ]);
    assert_eq!(
        result["configuration_applied"],
        json!(["agents/reviewer.toml"])
    );
    let operation = result["operation_id"].as_str().unwrap();
    let undo = fixture.ok(&["rollback-sync", "restored", operation]);
    fixture.ok(&[
        "rollback-sync",
        "restored",
        operation,
        "--apply",
        plan_id(&undo),
    ]);
    assert!(!blocked.join("reviewer.toml").exists());
    assert!(home.join("config.toml").exists());
    Ok(())
}

#[test]
fn migrates_claude_code_with_original_session_identity_and_selected_profile_files(
) -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let profile = fixture.home.join("claude-source");
    let project = fixture.home.join("source workspace");
    let nested = project.join("nested");
    let id = "7c2f98d0-7c84-4d26-8bc4-274236d7619e";
    let session = format!("projects/source/{id}.jsonl");
    let archive_id = "abc5d32f-3aed-4b5e-affe-b9791385c835";
    let archive = format!("projects/elsewhere/{archive_id}.jsonl");
    let missing_cwd_id = "153e3240-2f89-4bf3-8ba7-603f89d1f356";
    let missing_cwd_session = format!("projects/source/{missing_cwd_id}.jsonl");
    let missing_cwd = project.join("local-only");
    fs::create_dir_all(&nested)?;
    fs::write(nested.join("CLAUDE.md"), "project instructions\n")?;
    git_fixture(
        &project,
        &[
            &["init", "-b", "main"],
            &["add", "."],
            &[
                "-c",
                "user.name=QA",
                "-c",
                "user.email=qa@example.test",
                "commit",
                "-m",
                "base",
            ],
        ],
    )?;
    fs::create_dir_all(profile.join("projects/source"))?;
    fs::create_dir_all(profile.join("projects/elsewhere"))?;
    fs::create_dir_all(profile.join("skills/fixture"))?;
    fs::write(profile.join("CLAUDE.md"), "profile instructions")?;
    fs::write(profile.join("skills/fixture/SKILL.md"), "fixture skill")?;
    fs::write(profile.join("settings.json"), "NATIVE_SETTINGS_SENTINEL")?;
    fs::write(profile.join(".credentials.json"), "PRIVATE_AUTH_SENTINEL")?;
    let record = |id: &str, cwd: &Path| {
        json!({
            "type": "user", "sessionId": id, "cwd": cwd, "timestamp": "2026-12-01T10:00:00Z",
            "message": {"role": "user", "content": "Keep this history"}
        })
    };
    let original = format!(
        "{}\n{}\n",
        json!({"type":"queue-operation","sessionId":id}),
        record(id, &nested)
    );
    fs::write(profile.join(&session), &original)?;
    fs::write(
        profile.join(&archive),
        format!("{}\n", record(archive_id, &fixture.home.join("unmapped"))),
    )?;
    fs::create_dir(&missing_cwd)?;
    let missing_cwd_original = format!("{}\n", record(missing_cwd_id, &missing_cwd));
    fs::write(profile.join(&missing_cwd_session), &missing_cwd_original)?;
    let profile = profile.to_str().unwrap();
    let inventory = fixture.ok(&[
        "inventory",
        "--agent",
        "claude-code",
        "--claude-home",
        profile,
    ]);
    assert_eq!(inventory["agent"], "claude-code");
    assert_eq!(
        inventory["session_locations"][&session]["git_root"],
        json!(project)
    );
    assert_eq!(inventory["guidance"], json!(["CLAUDE.md"]));
    assert_eq!(inventory["skills"], json!(["fixture"]));
    let preview = fixture.ok(&[
        "export",
        "--agent",
        "claude-code",
        "--claude-home",
        profile,
        "--session",
        &session,
    ]);
    assert_eq!(preview["session_plan"][0]["status"], "archive_only");
    assert_eq!(
        preview["session_plan"][0]["suggested_project"],
        json!(project)
    );
    fixture.export(
        &[
            "--agent",
            "claude-code",
            "--claude-home",
            profile,
            "--session",
            &session,
            "--session",
            &archive,
            "--session",
            &missing_cwd_session,
            "--project",
            project.to_str().unwrap(),
            "--guidance",
            "--skill",
            "fixture",
        ],
        "claude.zip",
    );
    fs::rename(project, fixture.home.join("offline-project"))?;
    let preview = fixture.ok(&["restore", "claude.zip", "--dest", "claude restored"]);
    assert_eq!(preview["native_candidates"], json!([id]));
    assert_eq!(preview["archive_only"], json!([archive_id, missing_cwd_id]));
    assert!(!fixture.home.join("claude restored").exists());
    assert!(preview["claude_sessions"]
        .as_array()
        .unwrap()
        .iter()
        .all(|item| item["resume_command"].is_null()));
    let restored = fixture.restore("claude.zip", "claude restored");
    let destination = fixture.home.join("claude restored");
    assert_eq!(restored["agent"], "claude-code");
    assert_eq!(restored["native_candidates"], preview["native_candidates"]);
    assert_eq!(restored["archive_only"], preview["archive_only"]);
    assert_eq!(
        fs::read_to_string(
            destination
                .join("original/claude")
                .join(&missing_cwd_session)
        )?,
        missing_cwd_original
    );
    assert!(!destination.join("project/local-only").exists());
    assert_eq!(
        fs::read_to_string(destination.join("original/claude").join(&session))?,
        original
    );
    assert_eq!(
        fs::read_to_string(destination.join("claude/CLAUDE.md"))?,
        "profile instructions"
    );
    assert_eq!(
        fs::read_to_string(destination.join("claude/skills/fixture/SKILL.md"))?,
        "fixture skill"
    );
    assert_eq!(
        fs::read_to_string(destination.join("project/nested/CLAUDE.md"))?,
        "project instructions\n"
    );
    assert!(!destination.join("codex").exists());
    assert!(!destination.join("claude/.credentials.json").exists());
    assert!(!destination.join("claude/settings.json").exists());
    let file = fs::read_dir(destination.join("claude/projects"))?
        .next()
        .unwrap()?
        .path()
        .join(format!("{id}.jsonl"));
    let copied = fs::read_to_string(file)?;
    let user: Value = serde_json::from_str(copied.lines().nth(1).unwrap())?;
    assert_eq!(user["sessionId"], id);
    assert_eq!(user["cwd"], json!(destination.join("project/nested")));
    let verified = fixture.ok(&["verify", "claude restored"]);
    assert_eq!(verified["verification"], "local_files_only");
    let command = verified["claude_sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == id)
        .unwrap()["resume_command"]
        .as_str()
        .unwrap();
    assert!(command.contains("CLAUDE_CONFIG_DIR"));
    assert!(command.contains(&format!("claude --resume '{id}'")));
    let synced = fixture.ok(&["sync", "claude.zip", "--dest", "claude restored"]);
    let synced_item = synced["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == id)
        .unwrap();
    assert_eq!(synced_item["action"], "unchanged");
    Ok(())
}

#[test]
fn restores_claude_memory_by_workspace_and_filters_preferences() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let project = fixture.home.join("project");
    fs::create_dir(&project)?;
    fs::write(project.join("tracked"), "fixture")?;
    git_fixture(
        &project,
        &[
            &["init", "-b", "main"],
            &["add", "."],
            &[
                "-c",
                "user.name=QA",
                "-c",
                "user.email=qa@example.test",
                "commit",
                "-m",
                "base",
            ],
        ],
    )?;
    let worktree = fixture.home.join("feature checkout");
    git_fixture(
        &project,
        &[&[
            "worktree",
            "add",
            "-b",
            "feature",
            worktree.to_str().unwrap(),
        ]],
    )?;
    let key: String = project
        .to_str()
        .unwrap()
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '-' })
        .collect();
    let profile = fixture.home.join("claude-profile");
    let store = format!("projects/{key}/memory");
    let memory = profile.join(&store);
    fs::create_dir_all(&memory)?;
    let summary = "- [Fixture](notes.md) — keep the project ritual\n";
    fs::write(memory.join("MEMORY.md"), summary)?;
    fs::write(memory.join("notes.md"), "fixture ritual")?;
    fs::write(memory.join("credentials.json"), "ignore this file")?;
    fs::write(
        profile.join("settings.json"),
        r#"{"model":"sonnet","effortLevel":"low","autoMemoryEnabled":true,"env":{"API_KEY":"fixture-secret"},"hooks":{"SessionStart":[]},"permissions":{"allow":["Bash(*)"]},"autoMemoryDirectory":"/other"}"#,
    )?;
    let profile = profile.to_str().unwrap();
    let inventory = fixture.ok(&[
        "inventory",
        "--agent",
        "claude-code",
        "--claude-home",
        profile,
    ]);
    assert_eq!(inventory["memories"].as_array().unwrap().len(), 2);
    assert_eq!(inventory["configuration"], json!(["settings.json"]));
    let safe = json!({"autoMemoryEnabled":true,"effortLevel":"low","model":"sonnet"});
    let config = fixture.ok(&[
        "preview-configuration",
        "settings.json",
        "--agent",
        "claude-code",
        "--claude-home",
        profile,
    ]);
    assert_eq!(
        serde_json::from_str::<Value>(config["text"].as_str().unwrap())?,
        safe
    );
    let note = fixture.ok(&[
        "preview-memory",
        &format!("{store}/MEMORY.md"),
        "--agent",
        "claude-code",
        "--claude-home",
        profile,
    ]);
    assert_eq!(note["text"], summary);

    fixture.export(
        &[
            "--agent",
            "claude-code",
            "--claude-home",
            profile,
            "--memory",
            &store,
            "--configuration",
            "settings.json",
            "--project",
            worktree.to_str().unwrap(),
        ],
        "with-profile.zip",
    );
    let preview = fixture.ok(&["restore", "with-profile.zip", "--dest", "restored"]);
    let memory = &preview["claude_profile"]["memories"][0];
    assert_eq!(memory["source"], store);
    assert_eq!(memory["index_included"], true);
    let mapped = PathBuf::from(memory["destination"].as_str().unwrap());
    assert!(!mapped.exists());
    fixture.restore("with-profile.zip", "restored");
    assert_eq!(fs::read_to_string(mapped.join("MEMORY.md"))?, summary);
    assert_eq!(
        fs::read_to_string(mapped.join("notes.md"))?,
        "fixture ritual"
    );
    assert!(!mapped.join("credentials.json").exists());
    let restored = fixture.home.join("restored");
    let settings: Value =
        serde_json::from_slice(&fs::read(restored.join("claude/settings.json"))?)?;
    assert_eq!(settings, safe);
    assert_eq!(
        fixture.ok(&["verify", "restored"])["claude_profile"],
        preview["claude_profile"]
    );

    fixture.export(
        &[
            "--agent",
            "claude-code",
            "--claude-home",
            profile,
            "--memory",
            &store,
        ],
        "unmapped.zip",
    );
    let archive = fixture.restore("unmapped.zip", "archive");
    assert!(archive["claude_profile"]["memories"][0]["destination"].is_null());
    assert_eq!(
        fs::read_to_string(
            fixture
                .home
                .join("archive/original/claude-memory")
                .join(store)
                .join("MEMORY.md")
        )?,
        summary
    );
    assert!(!fixture.home.join("archive/claude/projects").exists());
    Ok(())
}

#[test]
fn migrates_codex_user_skills_from_both_roots() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let legacy = fixture.codex.join("skills");
    for (name, text) in [
        ("old-workflow", "legacy instructions"),
        ("take", "legacy duplicate"),
        (".system", "built-in skill"),
    ] {
        let folder = legacy.join(name);
        fs::create_dir_all(&folder)?;
        fs::write(folder.join("SKILL.md"), text)?;
    }
    fs::write(legacy.join("old-workflow/reference.md"), "supporting file")?;

    #[cfg(unix)]
    std::os::unix::fs::symlink(&fixture.skills.join("leave"), legacy.join("linked-skill"))?;

    assert_eq!(
        fixture.ok(&["inventory"])["skills"],
        json!(["leave", "old-workflow", "take"])
    );
    for (name, text) in [("old-workflow", "legacy instructions"), ("take", "take")] {
        let preview =
            migration::preview_item(fixture.roots(), migration::PreviewCategory::Skills, name)?;
        assert_eq!(preview["text"], text);
    }
    assert!(!fixture
        .cli(&["export", "--skill", ".system"])
        .status
        .success());
    fixture.export(
        &["--skill", "old-workflow", "--skill", "take"],
        "skills.zip",
    );
    fixture.restore("skills.zip", "restored");
    let skills = fixture.home.join("restored/shared/skills");
    assert_eq!(
        fs::read_to_string(skills.join("old-workflow/SKILL.md"))?,
        "legacy instructions"
    );
    assert_eq!(
        fs::read_to_string(skills.join("old-workflow/reference.md"))?,
        "supporting file"
    );
    assert_eq!(fs::read_to_string(skills.join("take/SKILL.md"))?, "take");
    Ok(())
}

#[test]
fn migrates_selected_claude_library_markdown_into_the_isolated_profile() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let profile = fixture.home.join("claude-profile");
    let selected = [
        (
            "agents/reviewer.md",
            "---\nname: reviewer\ndescription: Review a draft\n---\nReview the requested draft.\n",
        ),
        ("commands/review.md", "Review the requested document.\n"),
        (
            "output-styles/concise.md",
            "---\nname: Concise\n---\nKeep responses concise.\n",
        ),
        ("rules/team/style.md", "Use active voice.\n"),
    ];
    for (name, content) in selected.into_iter().chain([
        ("rules/leave.md", "Unselected rule."),
        ("agents/token.json", r#"{"token":"fixture"}"#),
    ]) {
        let path = profile.join(name);
        fs::create_dir_all(path.parent().unwrap())?;
        fs::write(path, content)?;
    }
    let profile_arg = profile.to_str().unwrap();
    let source = ["--agent", "claude-code", "--claude-home", profile_arg];
    let mut inventory_args = vec!["inventory"];
    inventory_args.extend(source);
    let inventory = fixture.ok(&inventory_args);
    assert_eq!(
        inventory["configuration"],
        json!([
            "agents/reviewer.md",
            "commands/review.md",
            "output-styles/concise.md",
            "rules/leave.md",
            "rules/team/style.md"
        ])
    );

    let mut preview_args = vec!["preview-configuration", "output-styles/concise.md"];
    preview_args.extend(source);
    assert_eq!(fixture.ok(&preview_args)["text"], selected[2].1);

    let mut export_args = source.to_vec();
    for (name, _) in selected {
        export_args.extend(["--configuration", name]);
    }
    fixture.export(&export_args, "library.zip");
    let preview = fixture.ok(&["restore", "library.zip", "--dest", "library"]);
    assert_eq!(preview["agent"], "claude-code");
    assert_eq!(
        preview["selected_files"],
        json!([
            "claude/agents/reviewer.md",
            "claude/commands/review.md",
            "claude/output-styles/concise.md",
            "claude/rules/team/style.md"
        ])
    );
    let destination = fixture.home.join("library/claude");
    assert!(!destination.exists());
    fixture.restore("library.zip", "library");
    for (name, content) in selected {
        assert_eq!(fs::read_to_string(destination.join(name))?, content);
    }
    assert!(!destination.join("agents/token.json").exists());
    assert!(!destination.join("rules/leave.md").exists());
    Ok(())
}

#[test]
fn interactive_cli_requires_a_terminal_without_affecting_scriptable_commands(
) -> migration::Result<()> {
    let fixture = Fixture::new()?;
    for entry in [&[][..], &["tui"][..]] {
        let result = fixture.cli(entry);
        assert!(!result.status.success());
        assert!(result.stdout.is_empty());
        assert!(
            String::from_utf8_lossy(&result.stderr).contains("Interactive mode needs a terminal")
        );
    }
    assert!(fixture.ok(&["inventory"])["skills"].is_array());
    Ok(())
}

#[test]
fn exports_both_providers_in_one_bundle_and_restores_isolated_profiles() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let claude = fixture.home.join("claude-source");
    fs::create_dir(&claude)?;
    fs::write(fixture.codex.join("AGENTS.md"), "Codex instructions")?;
    fs::write(claude.join("CLAUDE.md"), "Claude Code instructions")?;
    let project = fixture.home.join("claude workspace");
    fs::create_dir(&project)?;
    fs::write(project.join("tracked"), "workspace data")?;
    git_fixture(
        &project,
        &[
            &["init", "-b", "main"],
            &["add", "."],
            &[
                "-c",
                "user.name=QA",
                "-c",
                "user.email=qa@example.test",
                "commit",
                "-m",
                "base",
            ],
        ],
    )?;
    let claude_id = "7c2f98d0-7c84-4d26-8bc4-274236d7619e";
    let claude_session = format!("projects/source/{claude_id}.jsonl");
    fs::create_dir_all(claude.join("projects/source"))?;
    let claude_record = json!({ "type": "user", "sessionId": claude_id, "cwd": project,
        "message": { "role": "user", "content": "A portable test conversation" } });
    fs::write(claude.join(&claude_session), format!("{claude_record}\n"))?;
    let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
    let session = format!("sessions/rollout-2026-12-03T00-00-00-{id}.jsonl");
    let source = fixture.codex.join(&session);
    fs::create_dir_all(source.parent().unwrap())?;
    let meta = json!({ "type": "session_meta", "payload": { "id": id, "cwd": fixture.codex } });
    fs::write(&source, format!("{meta}\n"))?;

    let pick = |agent: &str| {
        json!({
            "agent": agent,
            "sessions": if agent == "codex" { vec![&session] } else { vec![&claude_session] },
            "project": (agent == "claude-code").then_some(&project),
            "artifacts": [], "skills": [], "memories": [],
            "guidance": true, "projectFiles": []
        })
    };
    fs::write(
        fixture.home.join("selection.json"),
        serde_json::to_vec(&[pick("codex"), pick("claude-code")])?,
    )?;
    let selection = [
        "--claude-home",
        claude.to_str().unwrap(),
        "export-set",
        "--selection",
        "selection.json",
    ];
    let preview = fixture.ok(&selection);
    let providers = preview["providers"].as_array().unwrap();
    assert_eq!(providers.len(), 2);
    assert_eq!(
        providers[0]["files"],
        json!([
            "claude/CLAUDE.md",
            format!("original/claude/{claude_session}")
        ])
    );
    assert_eq!(
        providers[1]["files"],
        json!(["codex/AGENTS.md", format!("original/{session}")])
    );
    fs::write(claude.join("CLAUDE.md"), "Updated Claude Code instructions")?;
    let apply = |plan| {
        [
            selection.as_slice(),
            &["--apply", plan, "--output", "both.zip"],
        ]
        .concat()
    };
    let stale = fixture.cli(&apply(plan_id(&preview)));
    assert!(!stale.status.success());
    assert!(!fixture.home.join("both.zip").exists());

    fixture.ok(&apply(plan_id(&fixture.ok(&selection))));
    let preview = fixture.ok(&["restore", "both.zip", "--dest", "restored"]);
    assert!(!fixture.home.join("restored").exists());
    assert_eq!(preview["providers"].as_array().unwrap().len(), 2);
    let report = fixture.restore("both.zip", "restored");
    let dest = fixture.home.join("restored");
    assert_eq!(
        fs::read_to_string(dest.join("codex/codex/AGENTS.md"))?,
        "Codex instructions"
    );
    assert_eq!(
        fs::read_to_string(dest.join("claude-code/claude/CLAUDE.md"))?,
        "Updated Claude Code instructions"
    );
    assert_eq!(migration::load_restore_report(&dest)?, report);
    let verification = fixture.cli(&["verify", "restored", "--codex-bin", "missing-test-codex"]);
    assert_eq!(verification.status.code(), Some(3));
    let combined: Value = serde_json::from_slice(&verification.stdout)?;
    let verified_providers = combined["providers"].as_array().unwrap();
    let checked_claude = verified_providers
        .iter()
        .find(|item| item["agent"] == "claude-code")
        .unwrap();
    assert_eq!(
        checked_claude["destination"],
        json!(dest.join("claude-code"))
    );
    assert_eq!(checked_claude["result"]["verification"], "local_files_only");
    assert!(
        checked_claude["result"]["claude_sessions"][0]["resume_command"]
            .as_str()
            .is_some_and(|command| command.contains(claude_id))
    );
    let checked_codex = verified_providers
        .iter()
        .find(|item| item["agent"] == "codex")
        .unwrap();
    assert!(checked_codex["verification_error"].is_string());
    for provider in report["providers"].as_array().unwrap() {
        let folder = Path::new(provider["destination"].as_str().unwrap());
        let current = migration::load_restore_report(folder)?;
        assert_eq!(current["destination"], provider["destination"]);
        assert_eq!(current["agent"], provider["agent"]);
        assert!(provider["continue_command"]
            .as_str()
            .unwrap()
            .contains(folder.to_str().unwrap()));
    }

    use std::io::Write;
    let next_turn = json!({
        "type": "event_msg",
        "payload": { "type": "user_message", "message": "New combined bundle content" }
    });
    writeln!(
        fs::OpenOptions::new().append(true).open(source)?,
        "{next_turn}"
    )?;
    let updated = fixture.ok(&selection);
    fixture.ok(&[
        selection.as_slice(),
        &["--apply", plan_id(&updated), "--output", "updated.zip"],
    ]
    .concat());
    let sync = ["sync", "updated.zip", "--dest", "restored/codex"];
    let target = dest.join("codex/codex").join(&session);
    let before = fs::read(&target)?;
    let preview = fixture.ok(&sync);
    assert_eq!(preview["sessions"][0]["action"], "fast_forward");
    assert_eq!(fs::read(&target)?, before);
    let applied = fixture.cli(
        &[
            sync.as_slice(),
            &[
                "--apply",
                plan_id(&preview),
                "--codex-bin",
                "missing-test-codex",
            ],
        ]
        .concat(),
    );
    let result: Value = serde_json::from_slice(&applied.stdout)?;
    assert_eq!(result["applied"], json!([id]));
    assert_eq!(result["errors"], json!([]));
    assert!(fs::read_to_string(&target)?.contains("New combined bundle content"));
    assert_eq!(
        fs::read_to_string(dest.join("claude-code/claude/CLAUDE.md"))?,
        "Updated Claude Code instructions"
    );

    let key = fixture.ok(&["keygen", "--identity", "receiver.key"]);
    let recipient = key["recipient"].as_str().unwrap();
    let encrypted = [selection.as_slice(), &["--recipient", recipient]].concat();
    let plan = fixture.ok(&encrypted);
    fixture.ok(&[
        encrypted.as_slice(),
        &["--apply", plan_id(&plan), "--output", "both.age"],
    ]
    .concat());
    let restore = [
        "restore",
        "both.age",
        "--identity",
        "receiver.key",
        "--dest",
        "encrypted",
    ];
    let preview = fixture.ok(&restore);
    assert!(!fixture.home.join("encrypted").exists());
    fixture.ok(&[restore.as_slice(), &["--apply", plan_id(&preview)]].concat());
    assert!(fixture
        .home
        .join("encrypted/claude-code/claude/CLAUDE.md")
        .is_file());
    assert!(fixture
        .home
        .join("encrypted/codex/codex/AGENTS.md")
        .is_file());
    Ok(())
}

#[test]
fn file_sync_cli_previews_removals_and_pushes_only_selected_files() -> migration::Result<()> {
    let f = Fixture::new()?;
    let sync_config = f.home.join("sync.toml");
    let mirror = f.home.join("mirror");
    fs::write(
        &sync_config,
        format!(
            "device_id = \"cli-test\"\nagents = [\"codex\"]\n[transport]\nkind = \"folder\"\npath = {}\n",
            serde_json::to_string(&mirror)?
        ),
    )?;
    fs::write(f.codex.join("AGENTS.md"), "portable guidance")?;
    let cli = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_threadtote"))
            .current_dir(&f.home)
            .env("THREADTOTE_SYNC_CONFIG", &sync_config)
            .env("THREADTOTE_HOOKS_CONFIG", f.home.join("hooks.toml"))
            .args(["--codex-home", f.codex.to_str().unwrap()])
            .args(["--skills-root", f.skills.to_str().unwrap()])
            .args(args)
            .output()
            .unwrap()
    };
    let ok = |args: &[&str]| -> Value {
        let output = cli(args);
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).unwrap()
    };

    let selection = f.home.join("selection.json");
    fs::write(
        &selection,
        serde_json::to_vec(&serde_json::json!([{
            "agent": "codex", "sessions": [], "artifacts": [], "skills": [],
            "guidance": true, "projectFiles": []
        }]))?,
    )?;
    let pushed = ok(&[
        "auto-sync",
        "push-selection",
        "--selection",
        selection.to_str().unwrap(),
    ]);
    let remote = mirror.join("devices/cli-test/codex");
    assert_eq!(pushed["pushed_added"], 1);
    assert!(remote.join("guidance/AGENTS.md").is_file());
    assert!(!remote.join("skills/take/SKILL.md").exists());

    fs::remove_file(f.codex.join("AGENTS.md"))?;
    let unattended = ok(&["auto-sync", "run", "--push-only"]);
    assert_eq!(unattended["pushed_removed"], 0);
    assert_eq!(unattended["pending_removals"], 1);
    assert!(remote.join("guidance/AGENTS.md").is_file());
    assert!(remote.join("skills/take/SKILL.md").is_file());

    let status = ok(&["auto-sync", "status", "--files"]);
    assert_eq!(status["snapshot"]["pending_removal"], 1);
    let review = ok(&["auto-sync", "preview-removals"]);
    assert_eq!(review["items"][0]["relative_path"], "AGENTS.md");
    let plan = plan_id(&review);

    // Reappearance invalidates a removal approval before the destination is changed.
    fs::write(f.codex.join("AGENTS.md"), "restored locally")?;
    let stale = cli(&["auto-sync", "run", "--push-only", "--apply-removals", plan]);
    assert!(!stale.status.success());
    assert!(String::from_utf8_lossy(&stale.stderr).contains("preview is stale"));
    assert!(remote.join("guidance/AGENTS.md").is_file());

    fs::remove_file(f.codex.join("AGENTS.md"))?;
    let removed = ok(&["auto-sync", "run", "--push-only", "--apply-removals", plan]);
    assert_eq!(removed["pushed_removed"], 1);
    assert!(!remote.join("guidance/AGENTS.md").exists());
    assert!(remote.join("skills/take/SKILL.md").is_file());
    Ok(())
}

#[test]
fn folder_sync_reports_incomplete_receipts_and_preserves_local_deletions() -> migration::Result<()>
{
    let sender = Fixture::new()?;
    let receiver = Fixture::new()?;
    fs::remove_dir_all(&receiver.skills)?;
    let shared = sender.home.join("shared");
    fs::create_dir(&shared)?;
    let cli = |device: &Fixture, args: &[&str]| device.sync_cli().args(args).output().unwrap();
    for (device, name) in [(&sender, "sender"), (&receiver, "receiver")] {
        let output = cli(
            device,
            &[
                "init",
                "--device",
                name,
                "--transport",
                "folder",
                "--folder",
                shared.to_str().unwrap(),
            ],
        );
        assert!(output.status.success(), "{:?}", output);
    }
    let run = |device, direction| {
        let output = cli(device, &["run", direction]);
        let report: Value = serde_json::from_slice(&output.stdout)
            .unwrap_or_else(|error| panic!("{error}: {output:?}"));
        (output.status.code(), report)
    };

    fs::write(sender.codex.join("AGENTS.md"), "synthetic guidance")?;
    assert_eq!(run(&sender, "--push-only").0, Some(0));
    let published = shared.join("devices/sender/codex/guidance/AGENTS.md");
    let delayed = sender.home.join("not-yet-replicated");
    fs::rename(&published, &delayed)?;

    let destination = receiver.codex.join("AGENTS.md");
    let (status, partial) = run(&receiver, "--pull-only");
    assert_eq!(status, Some(3));
    assert_eq!(partial["pulled_new"], 2); // Both synthetic skills arrived.
    assert_eq!(partial["pull_issues"][0]["relative_path"], "AGENTS.md");
    assert!(!destination.exists());
    let history: Value = serde_json::from_slice(&cli(&receiver, &["history"]).stdout)?;
    assert_eq!(history["history"][0]["pull_issues"], partial["pull_issues"]);

    fs::rename(delayed, published)?;
    let history_path = receiver.home.join("sync-history.jsonl");
    let saved_history = receiver.home.join("previous-history");
    fs::rename(&history_path, &saved_history)?;
    fs::create_dir(&history_path)?;
    let (status, report) = run(&receiver, "--pull-only");
    assert_eq!(status, Some(3));
    assert_eq!(report["pulled_new"], 1);
    assert!(report["recording_error"]
        .as_str()
        .unwrap()
        .contains("sync history"));
    assert_eq!(fs::read_to_string(&destination)?, "synthetic guidance");
    fs::remove_dir(&history_path)?;
    fs::rename(saved_history, history_path)?;
    let (status, report) = run(&receiver, "--pull-only");
    assert_eq!(status, Some(0));
    assert_eq!(report["pulled_skipped"], 3);

    fs::remove_file(&destination)?;
    let (status, report) = run(&receiver, "--pull-only");
    assert_eq!(status, Some(3));
    assert_eq!(report["conflicts"][0]["local_missing"], true);
    assert!(!destination.exists());
    let resolve = |choice| {
        cli(
            &receiver,
            &[
                "resolve",
                "--device",
                "sender",
                "--agent",
                "codex",
                "--category",
                "guidance",
                "--path",
                "AGENTS.md",
                choice,
            ],
        )
    };
    let resolved = resolve("--keep-local");
    assert!(resolved.status.success(), "{resolved:?}");
    assert_eq!(run(&receiver, "--pull-only").0, Some(0));
    assert!(!destination.exists());

    fs::write(sender.codex.join("AGENTS.md"), "updated synthetic guidance")?;
    assert_eq!(run(&sender, "--push-only").0, Some(0));
    assert_eq!(run(&receiver, "--pull-only").0, Some(3));
    let resolved = resolve("--use-remote");
    assert!(resolved.status.success(), "{resolved:?}");
    assert_eq!(
        fs::read_to_string(destination)?,
        "updated synthetic guidance"
    );
    assert_eq!(run(&receiver, "--pull-only").0, Some(0));
    Ok(())
}

#[cfg(any(unix, windows))]
#[test]
fn daily_sync_recovers_a_killed_receive_and_keeps_intervening_local_edits() -> migration::Result<()>
{
    use std::{
        process::Stdio,
        thread,
        time::{Duration, Instant},
    };

    for local_edit in [false, true] {
        let sender = Fixture::new()?;
        let receiver = Fixture::new()?;
        fs::remove_dir_all(sender.skills.join("leave"))?;
        fs::remove_dir_all(&receiver.skills)?;
        let shared = sender.home.join("shared");
        fs::create_dir(&shared)?;
        for (fixture, name) in [(&sender, "sender"), (&receiver, "receiver")] {
            let result = fixture
                .sync_cli()
                .args([
                    "init",
                    "--device",
                    name,
                    "--transport",
                    "folder",
                    "--folder",
                ])
                .arg(&shared)
                .output()?;
            assert!(result.status.success(), "{result:?}");
        }
        fs::write(sender.codex.join("AGENTS.md"), "received rules")?;
        let push = sender.sync_cli().args(["run", "--push-only"]).output()?;
        assert!(push.status.success(), "{push:?}");
        // The second copy is indexed but arrives only after the first receiving process stops.
        let skill_copy = shared.join("devices/sender/codex/skills/take/SKILL.md");
        let delayed = sender.home.join("delayed-skill");
        fs::rename(&skill_copy, &delayed)?;

        // Wait after the file writes and before the process records its final report.
        let hook = receiver.home.join("hooks.toml");
        #[cfg(unix)]
        let (command, args, script_name, script) = (
            "/bin/sh",
            vec!["hold.sh"],
            "hold.sh",
            "touch ready\nfor n in 1 2 3 4 5 6 7 8 9 10; do\n  test -e release-hook && exit 0\n  sleep 1\ndone\n",
        );
        #[cfg(windows)]
        let (command, args, script_name, script) = (
            "powershell.exe",
            vec!["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", "hold.ps1"],
            "hold.ps1",
            "New-Item -Path ready -ItemType File | Out-Null\nfor ($i = 0; $i -lt 100 -and !(Test-Path release-hook); $i++) { Start-Sleep -Milliseconds 100 }\n",
        );
        fs::write(&hook, format!(
            "[[hooks]]\nid = \"pause-receive\"\nevent = \"post_sync\"\ncommand = {}\nargs = {}\ncwd = {}\ntimeout_secs = 15\n",
            serde_json::to_string(command)?,
            serde_json::to_string(&args)?,
            serde_json::to_string(&receiver.home)?
        ))?;
        fs::write(receiver.home.join(script_name), script)?;
        let mut child = receiver
            .sync_cli()
            .args(["run", "--pull-only"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()?;
        let deadline = Instant::now() + Duration::from_secs(8);
        let ready = receiver.home.join("ready");
        while !ready.exists() && Instant::now() < deadline && child.try_wait()?.is_none() {
            thread::sleep(Duration::from_millis(30));
        }
        let reached_hook = ready.exists();
        let overlap = receiver.sync_cli().args(["run", "--pull-only"]).output();
        let killed = child.kill();
        let stopped = child.wait()?;
        fs::write(receiver.home.join("release-hook"), "")?;
        assert!(
            reached_hook,
            "the receiving process never reached its post-sync hook"
        );
        killed?;
        assert!(!stopped.success());
        let overlap = overlap?;
        assert!(!overlap.status.success());
        assert!(String::from_utf8_lossy(&overlap.stderr).contains("Could not lock sync state"));
        fs::remove_file(hook)?;

        let destination = receiver.codex.join("AGENTS.md");
        assert_eq!(fs::read_to_string(&destination)?, "received rules");
        assert!(!receiver.skills.join("take/SKILL.md").exists());
        if local_edit {
            fs::write(&destination, "my local edit after the interruption")?;
        }
        fs::rename(delayed, skill_copy)?;

        let result = receiver.sync_cli().args(["run", "--pull-only"]).output()?;
        assert!(result.status.success(), "{result:?}");
        let report: Value = serde_json::from_slice(&result.stdout)?;
        assert_eq!(report["pulled_new"], 1);
        assert_eq!(report["pulled_recovered"], if local_edit { 0 } else { 1 });
        assert_eq!(
            fs::read_to_string(receiver.skills.join("take/SKILL.md"))?,
            "take"
        );
        if local_edit {
            assert_eq!(
                fs::read_to_string(&destination)?,
                "my local edit after the interruption"
            );
            assert_eq!(report["conflicts"][0]["relative_path"], "AGENTS.md");
            assert!(report["conflicts"][0]["reason"]
                .as_str()
                .unwrap()
                .contains("interrupted receive"));
        } else {
            assert_eq!(fs::read_to_string(&destination)?, "received rules");
            assert_eq!(report["conflicts"], json!([]));
        }
        let history = receiver.sync_cli().arg("history").output()?;
        let history: Value = serde_json::from_slice(&history.stdout)?;
        assert_eq!(
            history["history"][0]["pulled_recovered"],
            report["pulled_recovered"]
        );
        let repeated = receiver.sync_cli().args(["run", "--pull-only"]).output()?;
        let repeated: Value = serde_json::from_slice(&repeated.stdout)?;
        assert_eq!(repeated["pulled_new"], 0);
        assert_eq!(repeated["pulled_recovered"], 0);
        if local_edit {
            assert_eq!(repeated["conflicts"][0]["relative_path"], "AGENTS.md");
            let resolved = receiver
                .sync_cli()
                .args([
                    "resolve",
                    "--device",
                    "sender",
                    "--agent",
                    "codex",
                    "--category",
                    "guidance",
                    "--path",
                    "AGENTS.md",
                    "--keep-local",
                ])
                .output()?;
            assert!(resolved.status.success(), "{resolved:?}");
            let final_run = receiver.sync_cli().args(["run", "--pull-only"]).output()?;
            assert!(final_run.status.success(), "{final_run:?}");
            let final_report: Value = serde_json::from_slice(&final_run.stdout)?;
            assert_eq!(final_report["conflicts"], json!([]));
            assert_eq!(
                fs::read_to_string(destination)?,
                "my local edit after the interruption"
            );
        }
    }
    Ok(())
}

#[cfg(unix)]
#[test]
fn file_sync_checks_changes_without_building_workspace_inventory() -> migration::Result<()> {
    use std::os::unix::fs::PermissionsExt;

    let f = Fixture::new()?;
    let mirror = f.home.join("mirror");
    let sync_config = f.home.join("sync.toml");
    fs::write(
        &sync_config,
        format!(
            "device_id = \"cli-test\"\nagents = [\"codex\", \"claude-code\"]\n[transport]\nkind = \"folder\"\npath = {}\n",
            serde_json::to_string(&mirror)?
        ),
    )?;
    let workspace = f.home.join("workspace");
    fs::create_dir(&workspace)?;
    assert!(Command::new("git")
        .current_dir(&workspace)
        .args(["init", "--quiet"])
        .status()?
        .success());
    assert!(Command::new("git")
        .current_dir(&workspace)
        .args([
            "-c",
            "user.name=ThreadTote",
            "-c",
            "user.email=threadtote@example.test",
            "commit",
            "--allow-empty",
            "--no-gpg-sign",
            "--quiet",
            "-m",
            "fixture",
        ])
        .status()?
        .success());
    let sessions = f.codex.join("sessions");
    let claude = f.home.join("claude");
    let project_dir = claude.join("projects/workspace");
    fs::create_dir_all(&sessions)?;
    fs::create_dir_all(&project_dir)?;
    for index in 0..64 {
        let id = uuid::Uuid::from_u128(index + 1);
        let codex_name = format!("rollout-2026-01-01T00-00-00-{id}.jsonl");
        fs::write(
            sessions.join(codex_name),
            json!({"type": "session_meta", "payload": {"id": id.to_string(), "cwd": workspace}})
                .to_string()
                + "\n",
        )?;
        fs::write(
            project_dir.join(format!("{id}.jsonl")),
            json!({
                "type": "user", "sessionId": id.to_string(), "cwd": workspace,
                "message": {"content": "Synthetic conversation"},
            })
            .to_string()
                + "\n",
        )?;
    }
    fs::write(project_dir.join("not-a-session.jsonl"), "{}\n")?;
    let trace = f.home.join("git-trace.txt");
    let tools = f.home.join("bin");
    fs::create_dir(&tools)?;
    let git = tools.join("git");
    fs::write(
        &git,
        "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$THREADTOTE_TEST_GIT_TRACE\"\nPATH=\"$THREADTOTE_TEST_GIT_PATH\" exec git \"$@\"\n",
    )?;
    fs::set_permissions(&git, fs::Permissions::from_mode(0o755))?;
    let system_path = std::env::var_os("PATH").unwrap_or_default();
    let path =
        std::env::join_paths(std::iter::once(tools).chain(std::env::split_paths(&system_path)))?;
    let run = |args: &[&str]| -> migration::Result<Value> {
        let output = Command::new(env!("CARGO_BIN_EXE_threadtote"))
            .current_dir(&f.home)
            .env("THREADTOTE_SYNC_CONFIG", &sync_config)
            .env("THREADTOTE_HOOKS_CONFIG", f.home.join("hooks.toml"))
            .env("THREADTOTE_TEST_GIT_TRACE", &trace)
            .env("THREADTOTE_TEST_GIT_PATH", &system_path)
            .env("PATH", &path)
            .arg("--codex-home")
            .arg(&f.codex)
            .arg("--skills-root")
            .arg(&f.skills)
            .arg("--claude-home")
            .arg(&claude)
            .args(args)
            .output()?;
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        Ok(serde_json::from_slice(&output.stdout)?)
    };

    let inventory = run(&["inventory"])?;
    assert_eq!(
        inventory["workspace_object_sizes"]
            .as_object()
            .unwrap()
            .len(),
        1
    );
    assert!(fs::read_to_string(&trace)?.contains("count-objects"));
    fs::remove_file(&trace)?;

    let first = run(&["auto-sync", "run", "--push-only"])?;
    assert_eq!(first["pushed_added"], 130);
    let plans = claude.join("plans");
    fs::create_dir(&plans)?;
    for index in 0..16 {
        fs::write(plans.join(format!("plan-{index}.md")), "# A new plan\n")?;
    }
    let status = run(&["auto-sync", "status", "--files"])?;
    assert_eq!(status["snapshot"]["pending_new"], 16);
    assert_eq!(status["snapshot"]["synced"], 130);
    let second = run(&["auto-sync", "run", "--push-only"])?;
    assert_eq!(second["pushed_added"], 16);
    assert_eq!(second["pushed_unchanged"], 130);
    assert!(
        !trace.exists(),
        "Folder sync must not invoke Git for workspace inventory"
    );
    Ok(())
}

#[cfg(unix)]
#[test]
fn workspace_cli_clones_reviewed_origin_then_restores_selected_changes() -> migration::Result<()> {
    // A local Git upload-pack fixture exercises the SSH clone path without a network or credentials.
    use std::os::unix::fs::PermissionsExt;
    let a = Fixture::new()?;
    let b = Fixture::new()?;
    let repo = a.home.join("demo");
    let store = a.home.join("sync.git");
    fs::create_dir(&repo)?;
    fs::write(repo.join("tracked"), "initial\n")?;
    git_fixture(
        &repo,
        &[
            &["init", "-q", "-b", "work"],
            &["add", "tracked"],
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "-qm",
                "seed",
                "--no-gpg-sign",
            ],
            &[
                "remote",
                "add",
                "origin",
                "git@example.invalid:org/demo.git",
            ],
            &[
                "init",
                "-q",
                "--bare",
                "-b",
                "main",
                store.to_str().unwrap(),
            ],
        ],
    )?;
    fs::write(repo.join("tracked"), "edits\n")?;
    fs::write(repo.join("extra"), "untracked")?;
    let session = "sessions/rollout-2026-01-01T00-00-00-00000000-0000-4000-8000-000000000001.jsonl";
    fs::create_dir_all(a.codex.join("sessions"))?;
    fs::write(a.codex.join(session),json!({"type":"session_meta","payload":{"id":"00000000-0000-4000-8000-000000000001","cwd":repo}}).to_string())?;
    let ssh = b.home.join("fixture-ssh");
    fs::write(
        &ssh,
        "#!/bin/sh\nexec git upload-pack \"$FIXTURE_REPOSITORY\"\n",
    )?;
    fs::set_permissions(&ssh, fs::Permissions::from_mode(0o755))?;
    let run = |fixture: &Fixture, args: &[&str]| -> migration::Result<Value> {
        let result = fixture
            .sync_cli()
            .env("GIT_SSH", &ssh)
            .env("GIT_SSH_VARIANT", "ssh")
            .env_remove("GIT_SSH_COMMAND")
            .env("FIXTURE_REPOSITORY", &repo)
            .env("GIT_CONFIG_GLOBAL", b.home.join("empty"))
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .args(args)
            .output()?;
        assert!(
            result.status.success(),
            "{args:?} {}",
            String::from_utf8_lossy(&result.stderr)
        );
        Ok(serde_json::from_slice(&result.stdout)?)
    };
    for (f, id) in [(&a, "mac"), (&b, "receiver")] {
        run(
            f,
            &["init", "--repo", store.to_str().unwrap(), "--device", id],
        )?;
    }
    run(&a, &["run", "--push-only"])?;
    let path = repo.to_str().unwrap();
    let preview = run(&a, &["workspace", "preview", path, "--include", "extra"])?;
    run(
        &a,
        &[
            "workspace",
            "share",
            path,
            "--include",
            "extra",
            "--plan",
            preview["plan"].as_str().unwrap(),
        ],
    )?;
    let list = run(&b, &["workspace", "list"])?;
    let item = &list["remote"][0];
    assert_eq!(item["origin"], "git@example.invalid:org/demo.git");
    assert_eq!(item["branch"], "work");
    assert!(item["matched"].is_null());
    let batch_receiver = Fixture::new()?;
    run(
        &batch_receiver,
        &[
            "init",
            "--repo",
            store.to_str().unwrap(),
            "--device",
            "batch",
        ],
    )?;
    let folder = batch_receiver.home.join("projects");
    fs::create_dir(&folder)?;
    let parent = folder.to_str().unwrap();
    let plan = run(&batch_receiver, &["restore-projects", parent])?;
    let row = &plan["rows"][0];
    assert_eq!(row["link"], false);
    assert_eq!(row["project"]["origin"], item["origin"]);
    assert!(!folder.join("demo").exists());
    batch_receiver.refuse_sync(&["restore-projects", parent, "--apply", "invalid"]);
    assert!(!folder.join("demo").exists());
    let restored = run(
        &batch_receiver,
        &[
            "restore-projects",
            parent,
            "--apply",
            row["row_id"].as_str().unwrap(),
        ],
    )?;
    assert_eq!(restored["failed"], json!([]));
    assert_eq!(
        fs::read_to_string(folder.join("demo/tracked"))?,
        "initial\n"
    );
    assert!(!folder.join("demo/extra").exists());
    assert_eq!(
        run(&batch_receiver, &["restore-projects", parent])?["rows"],
        json!([])
    );
    let dest = b.home.join("restored");
    run(
        &b,
        &[
            "workspace",
            "clone",
            "mac",
            item["token"].as_str().unwrap(),
            dest.to_str().unwrap(),
            "--changes",
        ],
    )?;
    assert_eq!(fs::read_to_string(dest.join("tracked"))?, "edits\n");
    assert_eq!(fs::read_to_string(dest.join("extra"))?, "untracked");
    run(&b, &["run", "--pull-only"])?;
    let received: Value = serde_json::from_slice(&fs::read(b.codex.join(session))?)?;
    assert_eq!(received["payload"]["cwd"], json!(dest));
    Ok(())
}

impl Fixture {
    fn sync_json(&self, args: &[&str]) -> Value {
        let out = self.sync_cli().args(args).output().unwrap();
        assert!(out.status.success(), "{args:?} {out:?}");
        serde_json::from_slice(&out.stdout).unwrap()
    }
    fn refuse_sync(&self, args: &[&str]) {
        let out = self.sync_cli().args(args).output().unwrap();
        assert_eq!(out.status.code(), Some(1), "{args:?} {out:?}");
    }
    fn share_folder(&self, folder: &Path, device: &str) {
        self.sync_json(&[
            "init",
            "--transport",
            "folder",
            "--folder",
            folder.to_str().unwrap(),
            "--device",
            device,
        ]);
    }
}

#[test]
fn cli_conflict_protection_checks_reviewed_versions_and_batch_decisions() -> migration::Result<()> {
    let source = Fixture::new()?;
    let target = Fixture::new()?;
    let folder = source.home.join("shared");
    source.share_folder(&folder, "sender");
    target.share_folder(&folder, "receiver");
    let local = target.codex.join("AGENTS.md");
    let remote = source.codex.join("AGENTS.md");
    for (fixture, version) in [(&source, "remote"), (&target, "local")] {
        fs::write(
            fixture.codex.join("AGENTS.md"),
            format!("unchanged\n{version}\n"),
        )?;
        fs::write(
            fixture.codex.join("config.toml"),
            format!("model = \"{version}\"\n"),
        )?;
    }
    let one = [
        "resolve",
        "--device",
        "sender",
        "--agent",
        "codex",
        "--category",
        "guidance",
        "--path",
        "AGENTS.md",
    ];
    let single = |arg| [one.as_slice(), &[arg]].concat();
    source.sync_json(&["run", "--push-only"]);
    target.refuse_sync(&single("--use-remote"));
    let pull = || target.sync_json(&["run", "--pull-only"]);
    assert_eq!(pull()["conflicts"].as_array().unwrap().len(), 2);
    let state = target.home.join("sync-state.json");
    let original = fs::read(&state)?;
    let mut legacy: Value = serde_json::from_slice(&original)?;
    for item in legacy["pending_conflicts"].as_array_mut().unwrap() {
        item.as_object_mut().unwrap().remove("review_hash");
    }
    fs::write(&state, serde_json::to_vec(&legacy)?)?;
    target.refuse_sync(&single("--use-remote"));
    target.refuse_sync(&["resolve-all", "--keep-local"]);
    assert_eq!(fs::read_to_string(&local)?, "unchanged\nlocal\n");
    fs::write(&state, original)?;
    let preview = target.sync_json(&single("--preview"));
    assert_eq!(preview["diff"]["lines"][0]["local"], 2);
    assert_eq!(preview["diff"]["lines"][1]["text"], "remote");
    let hash = preview["review_hash"].as_str().unwrap();
    let reviewed = [one.as_slice(), &["--use-remote", "--review-hash", hash]].concat();
    let batch = target.sync_json(&["resolve-all", "--use-remote"]);
    assert_eq!(batch["replace"], 2);
    let plan = batch["plan"].as_str().unwrap();
    target.refuse_sync(&["resolve-all", "--keep-local", "--apply", plan]);
    fs::write(&local, "new local edit")?;
    target.refuse_sync(&single("--preview"));
    target.refuse_sync(&single("--keep-local"));
    target.refuse_sync(&reviewed);
    target.refuse_sync(&["resolve-all", "--use-remote", "--apply", plan]);
    assert_eq!(fs::read_to_string(&local)?, "new local edit");
    pull();
    target.refuse_sync(&reviewed);
    target.refuse_sync(&["resolve-all", "--use-remote", "--apply", plan]);
    fs::write(&remote, "new peer edit")?;
    source.sync_json(&["run", "--push-only"]);
    target.refuse_sync(&single("--use-remote"));
    assert_eq!(fs::read_to_string(&local)?, "new local edit");
    pull();
    let fresh = target.sync_json(&["resolve-all", "--use-remote"]);
    let approved = [
        "resolve-all",
        "--use-remote",
        "--apply",
        fresh["plan"].as_str().unwrap(),
    ];
    let result = target.sync_json(&approved);
    let saved = Path::new(result["backup_path"].as_str().unwrap());
    assert_eq!(
        fs::read_to_string(saved.join("codex/guidance/AGENTS.md"))?,
        "new local edit"
    );
    assert_eq!(fs::read_to_string(&local)?, "new peer edit");
    assert_eq!(result["remaining_conflicts"], json!([]));
    target.refuse_sync(&approved);
    target.refuse_sync(&single("--use-remote"));
    fs::write(&local, "kept local")?;
    fs::write(&remote, "later remote")?;
    source.sync_json(&["run", "--push-only"]);
    pull();
    let keep = target.sync_json(&["resolve-all", "--keep-local"]);
    assert_eq!(keep["items"].as_array().unwrap().len(), 1);
    target.sync_json(&[
        "resolve-all",
        "--keep-local",
        "--apply",
        keep["plan"].as_str().unwrap(),
    ]);
    assert_eq!(fs::read_to_string(&local)?, "kept local");
    assert_eq!(
        target.sync_json(&["history"])["pending_conflicts"],
        json!([])
    );
    Ok(())
}

#[test]
fn cli_maintenance_reuses_verified_history_and_preserves_cache_backups() -> migration::Result<()> {
    let f = Fixture::new()?;
    let repo = f._temp.path().join("remote.git");
    assert!(Command::new("git")
        .args(["init", "--bare", "-q", "-b", "main"])
        .arg(&repo)
        .status()?
        .success());
    f.sync_json(&[
        "init",
        "--repo",
        repo.to_str().unwrap(),
        "--device",
        "sender",
    ]);
    for version in ["first", "second"] {
        fs::write(f.codex.join("AGENTS.md"), version)?;
        f.sync_json(&["run", "--push-only"]);
    }
    let git = |name: &str| {
        String::from_utf8(
            Command::new("git")
                .current_dir(&repo)
                .args(["rev-parse", name])
                .output()
                .unwrap()
                .stdout,
        )
        .unwrap()
    };
    let original = git("main");
    let tree = git("main^{tree}");
    assert!(!original.trim().is_empty());
    let preview = f.sync_json(&["cleanup", "preview"]);
    assert!(preview["rows"].is_array());
    f.refuse_sync(&["cleanup", "apply", "bad-plan"]);
    f.sync_json(&["cleanup", "preview-storage"]);
    f.refuse_sync(&["cleanup", "migrate", "bad-plan"]);
    f.refuse_sync(&["cleanup", "undo", "bad-revision"]);
    let plan = f.sync_json(&["compact", "prepare"]);
    assert!(Path::new(plan["backup"].as_str().unwrap()).is_file());
    f.refuse_sync(&["compact", "apply", "wrong"]);
    assert_eq!(git("main"), original);
    let changed = f.sync_json(&["compact", "apply", plan["plan"].as_str().unwrap()]);
    assert_eq!(git("main^{tree}"), tree);
    assert_ne!(git("main"), original);
    f.sync_json(&["compact", "restore", changed["compacted"].as_str().unwrap()]);
    assert_eq!(git("main"), original);
    let cache = f.sync_json(&["repair-cache"]);
    assert_eq!(cache["can_repair_cache"], false);
    f.refuse_sync(&["repair-cache", "--apply"]);
    let path = Path::new(cache["cache"].as_str().unwrap());
    assert!(path.starts_with(&f.home));
    fs::rename(path.join(".git"), f.home.join("detached-git"))?;
    assert_eq!(f.sync_json(&["repair-cache"])["can_repair_cache"], true);
    let repair = f.sync_json(&["repair-cache", "--apply"]);
    assert!(Path::new(repair["backup_path"].as_str().unwrap()).is_dir());
    assert!(path.join(".git").is_dir());
    Ok(())
}

#[test]
fn cli_legacy_cleanup_and_cas_upgrade_both_require_review_and_support_undo() -> migration::Result<()>
{
    let a = Fixture::new()?;
    let b = Fixture::new()?;
    let repo = a.home.join("legacy");
    fs::create_dir(&repo)?;
    for (f, device) in [(&a, "alpha"), (&b, "beta")] {
        f.share_folder(&repo, device);
        fs::write(f.codex.join("AGENTS.md"), "shared text\n")?;
        fs::create_dir_all(f.codex.join("sessions"))?;
        fs::write(f.codex.join("sessions/rollout-example.jsonl"),
            json!({"type":"session_meta","payload":{"id":"33333333-3333-4333-8333-333333333333","cwd":f.home.join("project")}}).to_string()+"\n")?;
        f.sync_json(&["run", "--push-only"]);
    }
    git_fixture(
        &repo,
        &[
            &["init", "-q", "-b", "main"],
            &["-c", "core.autocrlf=false", "add", "devices"],
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "-qm",
                "legacy",
                "--no-gpg-sign",
            ],
        ],
    )?;
    let bare = a._temp.path().join("remote.git");
    git_fixture(
        &repo,
        &[&["clone", "--bare", "-q", ".", bare.to_str().unwrap()]],
    )?;
    a.sync_json(&[
        "init",
        "--repo",
        bare.to_str().unwrap(),
        "--device",
        "alpha",
    ]);
    let tree = || {
        Command::new("git")
            .current_dir(&bare)
            .args(["rev-parse", "main^{tree}"])
            .output()
            .unwrap()
            .stdout
    };
    let old = tree();
    for (preview, action, count) in [
        ("preview", "apply", "removed"),
        ("preview-storage", "migrate", "migrated"),
    ] {
        let plan = a.sync_json(&["cleanup", preview]);
        assert_eq!(tree(), old);
        let result = a.sync_json(&["cleanup", action, plan["plan"].as_str().unwrap()]);
        assert!(result[count].as_u64().unwrap() > 0);
        assert_ne!(tree(), old);
        a.refuse_sync(&["cleanup", action, plan["plan"].as_str().unwrap()]);
        a.sync_json(&[
            "cleanup",
            "undo",
            result["undo"]["revision"].as_str().unwrap(),
        ]);
        assert_eq!(tree(), old);
    }
    Ok(())
}

#[test]
fn cli_configuration_and_overview_do_not_run_sync_or_hooks() -> migration::Result<()> {
    let fixture = Fixture::new()?;
    let shared = fixture.home.join("shared");
    fs::create_dir_all(&shared)?;
    fixture.share_folder(&shared, "test");
    let mut config = fixture.sync_json(&["status"])["config"].clone();
    config["share_workspaces"] = json!(true);
    fs::write(
        fixture.home.join("settings.json"),
        serde_json::to_vec(&config)?,
    )?;
    fixture.sync_json(&["configure", "settings.json"]);
    assert_eq!(
        fixture.sync_json(&["status"])["config"]["share_workspaces"],
        true
    );
    let report = fixture.sync_json(&["overview"]);
    assert_eq!(report["incoming"]["items"], json!([]));
    assert_eq!(report["local"]["configured"], true);
    assert_eq!(
        fixture.sync_json(&["workspace", "local"])["local"],
        json!([])
    );
    assert!(!shared.join("devices").exists());
    let hook_file = fixture.home.join("hook.json");
    let save = || {
        Command::new(env!("CARGO_BIN_EXE_threadtote"))
            .env("HOME", &fixture.home)
            .env("USERPROFILE", &fixture.home)
            .env("THREADTOTE_CLI_HOME", &fixture.home)
            .env("THREADTOTE_HOOKS_CONFIG", fixture.home.join("hooks.toml"))
            .args(["hooks", "save"])
            .arg(&hook_file)
            .output()
            .unwrap()
    };
    fs::write(&hook_file, "{}")?;
    assert!(!save().status.success());
    fs::write(&hook_file, r#"{"hooks":[]}"#)?;
    assert!(save().status.success());
    assert!(fixture.home.join("hooks.toml").is_file());
    Ok(())
}
