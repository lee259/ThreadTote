use super::{
    continuation::codex_command_with_config, disk_file, parent, parts, relative_name,
    session_verification::AppServer, Entry, Result,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;
use zip::ZipArchive;

pub(super) const DIRECTORIES: [&str; 2] = ["memories", "memories_v2"];
const SUMMARY: &str = "memory_summary.md";
const SUMMARY_LIMIT: u64 = 64 * 1024;
const SUPPORT_DIRECTORIES: [&str; 3] = ["rollout_summaries", "extensions", "skills"];

#[derive(Clone, Copy)]
struct Store {
    version: &'static str,
    directory: &'static str,
}

const STORES: [Store; 2] = [
    Store {
        version: "v1",
        directory: DIRECTORIES[0],
    },
    Store {
        version: "v2",
        directory: DIRECTORIES[1],
    },
];

impl Store {
    fn summary(self) -> String {
        format!("{}/{SUMMARY}", self.directory)
    }

    fn config(self) -> BTreeMap<&'static str, Value> {
        BTreeMap::from([
            ("features.memories", json!(true)),
            ("memories.use_memories", json!(true)),
            ("memories.generate_memories", json!(false)),
            ("memories.dual_write", json!(false)),
            ("memories.version", json!(self.version)),
        ])
    }

    fn launch_command(self, home: &Path, cwd: &Path, executable: Option<&Path>) -> Result<String> {
        let settings = self
            .config()
            .into_iter()
            .map(|(key, value)| format!("{key}={value}"))
            .collect::<Vec<_>>();
        let args = settings.iter().map(String::as_str).collect::<Vec<_>>();
        codex_command_with_config(home, cwd, None, executable, &args)
    }
}

pub(super) fn supported(path: &[&str]) -> bool {
    let [directory, folder, ..] = path else {
        return false;
    };
    if !DIRECTORIES.contains(directory) || path.iter().any(|part| part.starts_with('.')) {
        return false;
    }
    match path.len() {
        2 => matches!(*folder, SUMMARY | "MEMORY.md" | "raw_memories.md"),
        _ => {
            SUPPORT_DIRECTORIES.contains(folder)
                && path.last().is_some_and(|name| name.ends_with(".md"))
        }
    }
}

fn store_files(home: &Path, directory: &str) -> Result<Vec<String>> {
    let root = home.join(directory);
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    let entries = WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0
                || entry.file_name().to_str().is_some_and(|name| {
                    !name.starts_with('.')
                        && (entry.depth() != 1
                            || !entry.file_type().is_dir()
                            || SUPPORT_DIRECTORIES.contains(&name))
                })
        });
    for entry in entries {
        let entry = entry?;
        if entry.file_type().is_file() {
            let name = relative_name(entry.path(), home)?;
            if parts(&name).is_ok_and(|path| supported(&path)) {
                files.push(name);
            }
        }
    }
    files.sort();
    Ok(files)
}

pub(super) fn inventory(home: &Path) -> Result<(Vec<String>, BTreeMap<String, u64>)> {
    let mut files = Vec::new();
    let mut sizes = BTreeMap::new();
    for directory in DIRECTORIES {
        for name in store_files(home, directory)? {
            sizes.insert(name.clone(), fs::symlink_metadata(home.join(&name))?.len());
            files.push(name);
        }
    }
    Ok((files, sizes))
}

pub(super) fn chosen_files(home: &Path, requested: Vec<String>) -> Result<Vec<String>> {
    if requested.is_empty() {
        return Ok(requested);
    }
    let mut files = Vec::new();
    for name in requested {
        if DIRECTORIES.contains(&name.as_str()) {
            let selected = store_files(home, &name)?;
            if selected.is_empty() {
                return Err(format!("No supported Codex memory files in {name}").into());
            }
            files.extend(selected);
        } else if supported(&parts(&name)?) {
            files.push(name);
        } else {
            return Err(format!("Unsupported Codex memory path: {name}").into());
        }
    }
    Ok(files)
}

#[derive(Serialize)]
pub(super) struct MemoryReport {
    version: &'static str,
    directory: &'static str,
    files: usize,
    bytes: u64,
    status: &'static str,
    path: PathBuf,
    launch_command: Option<String>,
}

impl MemoryReport {
    pub(super) fn can_launch(&self) -> bool {
        self.launch_command.is_some()
    }
}

fn read_summary(store: Store, reader: impl Read) -> Result<Option<String>> {
    let mut bytes = Vec::new();
    reader.take(SUMMARY_LIMIT + 1).read_to_end(&mut bytes)?;
    let Ok(summary) = String::from_utf8(bytes) else {
        return Ok(None);
    };
    if summary.len() as u64 > SUMMARY_LIMIT
        || summary.trim().is_empty()
        || (store.version == "v2" && summary.lines().next() != Some("v1"))
        || summary.trim() == "v1"
    {
        return Ok(None);
    }
    Ok(Some(summary))
}

pub(super) fn bundle_report(
    archive: &mut ZipArchive<File>,
    files: &BTreeMap<String, Entry>,
    dest: &Path,
    cwd: &Path,
    applied: bool,
) -> Result<Vec<MemoryReport>> {
    let mut reports = Vec::new();
    for store in STORES {
        let prefix = format!("codex/{}/", store.directory);
        let mut matching = files
            .iter()
            .filter(|(name, _)| name.starts_with(&prefix))
            .peekable();
        if matching.peek().is_none() {
            continue;
        }
        let (count, bytes) = matching.fold((0, 0_u64), |(count, bytes), (_, entry)| {
            (count + 1, bytes.saturating_add(entry.bytes))
        });
        let (status, launch_command) = match files.get(&format!("codex/{}", store.summary())) {
            None => ("summary_missing", None),
            Some(entry) if read_summary(store, archive.by_name(&entry.member)?)?.is_none() => {
                ("summary_unsupported", None)
            }
            Some(_) if applied => (
                "restored_unverified",
                Some(store.launch_command(&dest.join("codex"), cwd, None)?),
            ),
            Some(_) => ("will_restore", None),
        };
        reports.push(MemoryReport {
            version: store.version,
            directory: store.directory,
            files: count,
            bytes,
            status,
            path: if matches!(status, "summary_missing" | "summary_unsupported") {
                dest.join("original/memory").join(store.directory)
            } else {
                dest.join("codex").join(store.directory)
            },
            launch_command,
        });
    }
    Ok(reports)
}

pub(super) fn archive_inactive(stage: &Path, reports: &[MemoryReport]) -> Result<()> {
    for store in reports.iter().filter(|store| !store.can_launch()) {
        let archive = stage.join("original/memory").join(store.directory);
        fs::create_dir_all(parent(&archive))?;
        fs::rename(stage.join("codex").join(store.directory), archive)?;
    }
    Ok(())
}

pub(super) fn refresh_launch_commands(report: &mut Value, dest: &Path, cwd: &Path) -> Result<()> {
    for item in report["memory_stores"].as_array_mut().into_iter().flatten() {
        let Some(object) = item.as_object_mut() else {
            continue;
        };
        object.remove("launch_command");
        let Some(store) = STORES
            .iter()
            .find(|store| object.get("version").and_then(Value::as_str) == Some(store.version))
        else {
            continue;
        };
        if object.get("status").and_then(Value::as_str) == Some("restored_unverified")
            && disk_file(dest, &format!("codex/{}", store.summary())).is_ok()
        {
            object.insert(
                "launch_command".into(),
                json!(store.launch_command(&dest.join("codex"), cwd, None)?),
            );
        }
    }
    Ok(())
}

pub fn verify_restored_memories(dest: PathBuf, codex_bin: Option<PathBuf>) -> Result<Value> {
    let dest = dest.canonicalize()?;
    let report: Value =
        serde_json::from_reader(File::open(disk_file(&dest, "restore-report.json")?)?)?;
    if report["destination"].as_str().map(Path::new) != Some(dest.as_path()) {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    let executable = codex_bin.map(fs::canonicalize).transpose()?;
    let project = dest.join("project");
    let cwd = if report["project"].is_string()
        && project.canonicalize().is_ok_and(|path| path == project)
    {
        &project
    } else {
        &dest
    };
    let mut verified = Vec::new();
    let mut failed = Vec::new();
    let mut archived = Vec::new();
    for store in STORES {
        let Some(entry) = report["memory_stores"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|entry| entry["version"] == store.version)
        else {
            continue;
        };
        if matches!(
            entry["status"].as_str(),
            Some("summary_missing" | "summary_unsupported")
        ) {
            archived.push(json!({"version": store.version, "status": entry["status"]}));
            continue;
        }
        match verify_store(store, &dest, executable.as_deref()) {
            Ok(()) => verified.push(json!({
                "version": store.version, "status": "summary_readable",
                "launch_command": store.launch_command(&dest.join("codex"), cwd, executable.as_deref())?,
            })),
            Err(error) => failed.push(json!({"version": store.version, "reason": error.to_string()})),
        }
    }
    Ok(json!({"verified": verified, "failed": failed, "archived": archived}))
}

fn verify_store(store: Store, dest: &Path, executable: Option<&Path>) -> Result<()> {
    let relative = store.summary();
    let source = disk_file(dest, &format!("codex/{relative}"))
        .map_err(|_| "The restored memory summary is missing")?;
    let summary = read_summary(store, File::open(source)?)?
        .ok_or("The restored memory summary is empty or unsupported")?;
    let scratch = tempfile::tempdir()?;
    let home = scratch.path().canonicalize()?;
    let target = home.join(relative);
    fs::create_dir_all(parent(&target))?;
    fs::write(target, &summary)?;
    let mut server = AppServer::start(&home, executable, true)?;
    let response = server.request(
        "thread/start",
        json!({
            "ephemeral": true, "cwd": home, "approvalPolicy": "never",
            "config": store.config()
        }),
    )?;
    let id = response["result"]["thread"]["id"]
        .as_str()
        .ok_or("Codex could not start an isolated memory check")?;
    let response = server.request("thread/memory/read", json!({ "threadId": id }))?;
    if response.get("error").is_some() {
        return Err("This Codex CLI could not check the restored memory format".into());
    }
    if response["result"]["summary"].as_str() != Some(summary.as_str()) {
        return Err("Codex did not read the restored memory summary".into());
    }
    Ok(())
}
