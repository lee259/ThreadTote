use super::{
    claude::project_key, configuration, continuation::ProjectPaths, disk_file, parent, parts,
    path_name, relative_name, Manifest, Result,
};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};
use walkdir::WalkDir;
use zip::ZipArchive;

pub(super) const SETTINGS: &str = "claude/settings.json";
pub(super) const MEMORY: &str = "original/claude-memory/";
pub(super) const USER_CONFIG: &str = ".claude.json";
pub(super) const STAGED_MCP: &str = "configuration/.claude.json";
const INDEX: &str = "MEMORY.md";
const LIBRARY_FOLDERS: [&str; 4] = ["agents", "commands", "output-styles", "rules"];
pub(super) const LIBRARY_LIMIT: u64 = 1024 * 1024;

pub(super) fn library_file(path: &[&str]) -> bool {
    matches!(path, [folder, files @ ..]
        if LIBRARY_FOLDERS.contains(folder)
            && files.last().is_some_and(|name| name.ends_with(".md"))
            && files.iter().all(|name| !name.starts_with('.')))
}

pub(super) fn bundle_library_file(path: &[&str]) -> bool {
    matches!(path, ["claude", relative @ ..] if library_file(relative))
}

pub(super) fn workspace_key(workspace: &Path) -> Result<String> {
    let listing = super::git(workspace, &["worktree", "list", "--porcelain", "-z"])?;
    let root = listing
        .split(|byte| *byte == 0)
        .next()
        .and_then(|entry| entry.strip_prefix(b"worktree "))
        .and_then(|path| std::str::from_utf8(path).ok())
        .filter(|path| Path::new(path).is_absolute())
        .ok_or("Could not locate the primary Git worktree for Claude Code memory")?;
    let root = Path::new(root).canonicalize()?;
    Ok(project_key(&path_name(&root)?))
}

fn key_supported(key: &str) -> bool {
    !key.is_empty()
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

pub(super) fn memory_file(path: &[&str]) -> bool {
    matches!(path, ["projects", key, "memory", rest @ ..]
        if key_supported(key) && rest.last().is_some_and(|file| file.ends_with(".md")))
}

pub(super) fn bundle_memory(path: &[&str]) -> bool {
    matches!(path, ["original", "claude-memory", rest @ ..] if memory_file(rest))
}

fn settings(input: &str) -> Result<Map<String, Value>> {
    let mut parsed: Map<String, Value> =
        serde_json::from_str(input).map_err(|_| "Invalid Claude Code settings object")?;
    parsed.retain(|key, value| match key.as_str() {
        "model" => value.as_str().is_some_and(|model| {
            matches!(
                model,
                "opus" | "sonnet" | "haiku" | "fable" | "opusplan" | "sonnet[1m]" | "opus[1m]"
            ) || (model.starts_with("claude-")
                && model.len() <= 100
                && model
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.')))
        }),
        "effortLevel" => matches!(
            value.as_str(),
            Some("low" | "medium" | "high" | "xhigh" | "max")
        ),
        "alwaysThinkingEnabled"
        | "autoMemoryEnabled"
        | "spinnerTipsEnabled"
        | "showTurnDuration" => value.is_boolean(),
        _ => false,
    });
    Ok(parsed)
}

fn settings_text(home: &Path) -> Result<String> {
    let raw = configuration::read_text(&disk_file(home, "settings.json")?)?;
    Ok(format!(
        "{}\n",
        serde_json::to_string_pretty(&settings(&raw)?)?
    ))
}

pub(super) fn sanitized_mcp(raw: &str) -> Result<String> {
    let config: Value =
        serde_json::from_str(raw).map_err(|_| "Invalid Claude Code user configuration JSON")?;
    let servers = config["mcpServers"]
        .as_object()
        .ok_or("No portable Claude Code MCP servers were found")?;
    let portable: Map<String, Value> = servers
        .iter()
        .filter_map(|(name, server)| {
            let entry = server.as_object()?;
            if !super::reconnect::identifier(name)
                || entry.len() != 2
                || entry.get("type")?.as_str()? != "http"
            {
                return None;
            }
            let url = configuration::portable_https_url(entry.get("url")?.as_str()?)?;
            Some((name.clone(), json!({"type": "http", "url": url.as_str()})))
        })
        .collect();
    if portable.is_empty() {
        return Err("No portable Claude Code MCP servers were found".into());
    }
    let text = format!(
        "{}\n",
        serde_json::to_string_pretty(&json!({"mcpServers": portable}))?
    );
    if text.len() as u64 > configuration::LIMIT {
        return Err("A configuration file is too large".into());
    }
    Ok(text)
}

fn user_mcp_text(path: &Path) -> Result<String> {
    let path = disk_file(&parent(path).canonicalize()?, USER_CONFIG)?;
    sanitized_mcp(&configuration::read_text(&path)?)
}

fn configuration_text(home: &Path, user_config: &Path, name: &str) -> Result<String> {
    if name == USER_CONFIG {
        return user_mcp_text(user_config);
    }
    let home = home.canonicalize()?;
    if name == "settings.json" {
        settings_text(&home)
    } else if library_file(&parts(name)?) {
        configuration::read_text(&disk_file(&home, name)?)
    } else {
        Err(format!("Unsupported Claude Code configuration path: {name}").into())
    }
}

pub(super) fn preview_settings(home: &Path, user_config: &Path, name: &str) -> Result<Value> {
    let mut text = configuration_text(home, user_config, name)?;
    let truncated = text.len() > 64 * 1024;
    if truncated {
        text.truncate(text.floor_char_boundary(64 * 1024));
    }
    Ok(json!({"kind": "text", "text": text, "truncated": truncated}))
}

fn memory_files(home: &Path, root: &Path) -> Result<BTreeMap<String, u64>> {
    let mut files = BTreeMap::new();
    if !fs::symlink_metadata(root).is_ok_and(|meta| meta.is_dir()) || root.canonicalize()? != root {
        return Ok(files);
    }
    for entry in WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
    {
        let entry = entry?;
        if entry.file_type().is_file() {
            let name = relative_name(entry.path(), home)?;
            if parts(&name).is_ok_and(|path| memory_file(&path)) {
                files.insert(name, entry.metadata()?.len());
            }
        }
    }
    Ok(files)
}

pub(super) fn inventory(
    home: &Path,
    user_config: &Path,
) -> Result<(BTreeMap<String, u64>, Vec<String>)> {
    let mut config = Vec::new();
    if user_mcp_text(user_config).is_ok() {
        config.push(USER_CONFIG.into());
    }
    if !home.is_dir() {
        return Ok((BTreeMap::new(), config));
    }
    let home = home.canonicalize()?;
    let projects = home.join("projects");
    let mut files = BTreeMap::new();
    if projects.is_dir() && projects.canonicalize()? == projects {
        for entry in fs::read_dir(projects)? {
            let entry = entry?;
            if entry.file_type()?.is_dir() {
                files.extend(memory_files(&home, &entry.path().join("memory"))?);
            }
        }
    }
    config.extend(
        super::discover(&home, &LIBRARY_FOLDERS, false)?
            .into_iter()
            .filter(|name| parts(name).is_ok_and(|path| library_file(&path))),
    );
    if disk_file(&home, "settings.json").is_ok() {
        config.push("settings.json".into());
    }
    Ok((files, config))
}

pub(super) fn collect(
    home: &Path,
    user_config: &Path,
    memories: Vec<String>,
    config: Vec<String>,
    cache: &Path,
    files: &mut BTreeMap<String, PathBuf>,
) -> Result<()> {
    for name in memories {
        let path = parts(&name)?;
        if memory_file(&path) {
            files.insert(format!("{MEMORY}{name}"), disk_file(home, &name)?);
        } else if matches!(path.as_slice(), ["projects", key, "memory"] if key_supported(key)) {
            let selected = memory_files(home, &home.join(&name))?;
            if selected.is_empty() {
                return Err("No Claude Code Markdown memory files were found".into());
            }
            for item in selected.into_keys() {
                files.insert(format!("{MEMORY}{item}"), disk_file(home, &item)?);
            }
        } else {
            return Err("Unsupported Claude Code memory path".into());
        }
    }
    for name in config {
        let content = configuration_text(home, user_config, &name)?;
        let member = if name == USER_CONFIG {
            STAGED_MCP.into()
        } else {
            format!("claude/{name}")
        };
        let target = cache.join(&member);
        fs::create_dir_all(parent(&target))?;
        fs::write(&target, content)?;
        files.insert(member, target);
    }
    Ok(())
}

#[derive(Serialize)]
pub(super) struct ProfilePlan {
    memories: Vec<MemoryPlan>,
    settings: Option<PathBuf>,
}

#[derive(Serialize)]
struct MemoryPlan {
    source: String,
    destination: Option<PathBuf>,
    files: Vec<String>,
    index_included: bool,
}

impl ProfilePlan {
    pub(super) fn restore(&self, stage: &Path, dest: &Path) -> Result<()> {
        for memory in &self.memories {
            let Some(directory) = &memory.destination else {
                continue;
            };
            let directory = stage.join(directory.strip_prefix(dest)?);
            for name in &memory.files {
                let source = disk_file(stage, &format!("{MEMORY}{}/{name}", memory.source))?;
                let target = directory.join(name);
                fs::create_dir_all(parent(&target))?;
                let mut output = fs::File::options()
                    .write(true)
                    .create_new(true)
                    .open(target)?;
                io::copy(&mut File::open(source)?, &mut output)?;
            }
        }
        Ok(())
    }
}

pub(super) fn plan(
    archive: &mut ZipArchive<File>,
    manifest: &Manifest,
    projects: &ProjectPaths,
    dest: &Path,
) -> Result<ProfilePlan> {
    let settings_path = if let Some(entry) = manifest.files.get(SETTINGS) {
        let mut raw = String::new();
        archive
            .by_name(&entry.member)?
            .take(64 * 1024 + 1)
            .read_to_string(&mut raw)?;
        if raw.len() > 64 * 1024
            || settings(&raw)? != serde_json::from_str::<Map<String, Value>>(&raw)?
        {
            return Err("The bundle contains nonportable Claude Code settings".into());
        }
        Some(dest.join(SETTINGS))
    } else {
        None
    };

    let mut stores = BTreeMap::<_, Vec<_>>::new();
    for name in manifest
        .files
        .keys()
        .filter_map(|name| name.strip_prefix(MEMORY))
    {
        let (key, file) = name
            .strip_prefix("projects/")
            .and_then(|name| name.split_once("/memory/"))
            .ok_or("Unsupported Claude Code memory path")?;
        stores.entry(key).or_default().push(file.to_owned());
    }
    let mut targets = BTreeSet::new();
    let mut memories = Vec::new();
    for (key, files) in stores {
        let mut candidates =
            manifest
                .project
                .iter()
                .chain(&manifest.workspaces)
                .filter(|workspace| {
                    workspace
                        .claude_memory_key
                        .as_deref()
                        .map_or_else(|| project_key(&workspace.cwd) == key, |name| name == key)
                });
        let target = candidates
            .next()
            .and_then(|workspace| projects.get(&workspace.cwd));
        if candidates.next().is_some() {
            return Err("The Claude Code memory store matches more than one workspace".into());
        }
        let destination = if let Some(target) = target {
            let key = if target.starts_with(dest) {
                project_key(&path_name(target)?)
            } else {
                workspace_key(target)?
            };
            let path = dest.join("claude/projects").join(key).join("memory");
            if !targets.insert(path.clone()) {
                return Err("Claude Code memory workspace destinations overlap".into());
            }
            Some(path)
        } else {
            None
        };
        memories.push(MemoryPlan {
            source: format!("projects/{key}/memory"),
            destination,
            index_included: files.iter().any(|name| name == INDEX),
            files,
        });
    }
    Ok(ProfilePlan {
        memories,
        settings: settings_path,
    })
}
