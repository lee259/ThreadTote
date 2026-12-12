use super::{config, disk_file, parent, parts, relative_name, split_absolute, Result};
use serde_json::{json, Map, Value};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};
use walkdir::WalkDir;
pub(crate) const SCAN_LIMIT: u64 = 8 * 1024 * 1024;

pub(crate) const ARTIFACT_ROOTS: [&str; 2] = ["plans", "paste-cache"];

pub(crate) fn session_id(name: &str) -> Result<uuid::Uuid> {
    let segments = parts(name)?;
    let ["projects", _, leaf] = segments.as_slice() else {
        return Err("Invalid Claude Code session path".into());
    };
    let id = leaf
        .strip_suffix(".jsonl")
        .ok_or("Invalid Claude Code session path")?;
    let parsed = uuid::Uuid::parse_str(id)?;
    if parsed.to_string() != id {
        return Err("Invalid Claude Code session path".into());
    }
    Ok(parsed)
}

pub(crate) struct Metadata {
    pub(crate) cwd: String,
    pub(crate) timestamp: Option<String>,
    pub(crate) text: Option<String>,
    pub(crate) slug: Option<String>,
}

pub(crate) fn metadata(source: impl Read, name: &str, find_text: bool) -> Result<Metadata> {
    let id = session_id(name)?.to_string();
    let mut first: Option<Metadata> = None;
    let mut found_slug: Option<String> = None;
    let mut reader = BufReader::new(source.take(SCAN_LIMIT));
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line)? != 0 {
        if let Ok(row) = serde_json::from_slice::<Value>(&line) {
            if found_slug.is_none() {
                found_slug = row["slug"]
                    .as_str()
                    .filter(|slug| !slug.trim().is_empty())
                    .map(str::to_owned);
            }
            if row["sessionId"].as_str() == Some(&id)
                && matches!(row["type"].as_str(), Some("user" | "assistant"))
                && row["isSidechain"] != true
            {
                if let Some(cwd) = row["cwd"]
                    .as_str()
                    .filter(|cwd| split_absolute(cwd).is_some())
                {
                    let timestamp = row["timestamp"].as_str().map(str::to_owned);
                    if !find_text {
                        return Ok(Metadata {
                            cwd: cwd.into(),
                            timestamp,
                            text: None,
                            slug: found_slug,
                        });
                    }
                    first.get_or_insert_with(|| Metadata {
                        cwd: cwd.into(),
                        timestamp,
                        text: None,
                        slug: found_slug.clone(),
                    });
                    if row["type"] == "user" && row["isMeta"] != true {
                        let content = &row["message"]["content"];
                        let text = content.as_str().or_else(|| {
                            content.as_array()?.iter().find_map(|item| {
                                (item["type"] == "text")
                                    .then(|| item["text"].as_str())
                                    .flatten()
                            })
                        });
                        if let Some(text) = text.filter(|text| !text.trim().is_empty()) {
                            let mut found = first.take().unwrap();
                            found.text = Some(text.chars().take(4_000).collect());
                            if found.slug.is_none() {
                                found.slug = found_slug;
                            }
                            return Ok(found);
                        }
                    }
                }
            }
        }
        line.clear();
    }
    first
        .map(|mut item| {
            if item.slug.is_none() {
                item.slug = found_slug;
            }
            item
        })
        .ok_or_else(|| "No readable Claude Code message with a working directory was found".into())
}

pub(crate) fn visit_project_files(
    home: &Path,
    mut visit: impl FnMut(&str, String, PathBuf) -> Result<()>,
) -> Result<()> {
    if !home.is_dir() {
        return Ok(());
    }
    let home = home.canonicalize()?;
    let projects = home.join("projects");
    if !projects.is_dir() || projects.canonicalize()? != projects {
        return Ok(());
    }
    for folder in fs::read_dir(projects)? {
        let folder = folder?;
        if !folder.file_type()?.is_dir() {
            continue;
        }
        let folder_name = folder.file_name();
        let folder_key = folder_name.to_string_lossy();
        for file in fs::read_dir(folder.path())? {
            let file = file?;
            if !file.file_type()?.is_file() {
                continue;
            }
            let path = file.path();
            if let Ok(name) = super::relative_name(&path, &home) {
                visit(&folder_key, name, path)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn sync_session_paths(
    home: &Path,
    is_confirmed: impl Fn(&str, &Path) -> bool,
) -> Result<Vec<String>> {
    let mut sessions = Vec::new();
    visit_project_files(home, |_, name, path| {
        if session_id(&name).is_ok()
            && (is_confirmed(&name, &path)
                || File::open(&path)
                    .map_err(Into::into)
                    .and_then(|file| metadata(file, &name, false))
                    .is_ok())
        {
            sessions.push(name);
        }
        Ok(())
    })?;
    sessions.sort();
    Ok(sessions)
}

pub(crate) fn project_key(cwd: &str) -> String {
    // Claude Code 2.1 uses a UTF-16 path key and a signed 31-based hash for long paths.
    let mut key: String = cwd
        .encode_utf16()
        .map(|unit| {
            let ascii = (unit <= 127)
                .then_some(unit as u8)
                .filter(u8::is_ascii_alphanumeric);
            ascii.map_or('-', char::from)
        })
        .collect();
    if key.len() > 200 {
        let hash = cwd.encode_utf16().fold(0i32, |hash, unit| {
            hash.wrapping_mul(31).wrapping_add(i32::from(unit))
        });
        let mut number = hash.unsigned_abs();
        let mut digits = Vec::new();
        loop {
            digits.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(number % 36) as usize] as char);
            number /= 36;
            if number == 0 {
                break;
            }
        }
        key.truncate(200);
        key.push('-');
        key.extend(digits.into_iter().rev());
    }
    key
}

pub(crate) const USER_CONFIG: &str = ".claude.json";

const LIBRARY_FOLDERS: [&str; 4] = ["agents", "commands", "output-styles", "rules"];

pub(crate) fn library_file(path: &[&str]) -> bool {
    matches!(path, [folder, files @ ..]
        if LIBRARY_FOLDERS.contains(folder)
            && files.last().is_some_and(|name| name.ends_with(".md"))
            && files.iter().all(|name| !name.starts_with('.')))
}

pub(crate) fn key_supported(key: &str) -> bool {
    !key.is_empty()
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

pub(crate) fn memory_file(path: &[&str]) -> bool {
    matches!(path, ["projects", key, "memory", rest @ ..]
        if key_supported(key) && rest.last().is_some_and(|file| file.ends_with(".md")))
}

pub(crate) fn sanitized_mcp(raw: &str) -> Result<String> {
    let config: Value =
        serde_json::from_str(raw).map_err(|_| "Invalid Claude Code user configuration JSON")?;
    let servers = config["mcpServers"]
        .as_object()
        .ok_or("No portable Claude Code MCP servers were found")?;
    let portable: Map<String, Value> = servers
        .iter()
        .filter_map(|(name, server)| {
            let entry = server.as_object()?;
            if !config::identifier(name)
                || entry.len() != 2
                || entry.get("type")?.as_str()? != "http"
            {
                return None;
            }
            let url = config::portable_https_url(entry.get("url")?.as_str()?)?;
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
    if text.len() as u64 > config::LIMIT {
        return Err("A configuration file is too large".into());
    }
    Ok(text)
}

pub(crate) fn user_mcp_text(path: &Path) -> Result<String> {
    let path = disk_file(&parent(path).canonicalize()?, USER_CONFIG)?;
    sanitized_mcp(&config::read_text(&path)?)
}

pub(crate) fn memory_files(home: &Path, root: &Path) -> Result<BTreeMap<String, u64>> {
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

pub(crate) fn inventory(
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
