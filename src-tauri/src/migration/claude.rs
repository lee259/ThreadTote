use super::{
    continuation, disk_file, parent, parts, path_name, rebase_source_path, split_absolute,
    Manifest, Result,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File},
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
};
use zip::ZipArchive;

pub(super) const ORIGINAL: &str = "original/claude/";
pub(super) const ARTIFACT_ROOTS: [&str; 2] = ["plans", "paste-cache"];
const SCAN_LIMIT: u64 = 8 * 1024 * 1024;
const RECORD_LIMIT: u64 = 32 * 1024 * 1024;

pub(super) fn session_id(name: &str) -> Result<uuid::Uuid> {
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

struct Metadata {
    cwd: String,
    timestamp: Option<String>,
    text: Option<String>,
    slug: Option<String>,
}

fn metadata(source: impl Read, name: &str, find_text: bool) -> Result<Metadata> {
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

pub(super) fn session_meta(file: &Path, name: &str) -> Result<(String, String)> {
    let data = metadata(File::open(file)?, name, false)?;
    Ok((session_id(name)?.to_string(), data.cwd))
}

pub(super) fn preview_session(file: &Path, name: &str, limit: Option<usize>) -> Result<Value> {
    const DEFAULT_PREVIEW_MESSAGES: usize = 20;
    const MAX_PREVIEW_MESSAGES: usize = 500;
    const TURN_TEXT_LIMIT: usize = 1_600;
    const EXTENDED_TURN_TEXT_LIMIT: usize = 4_000;
    const THINKING_LIMIT: usize = 800;
    const MAX_TOOLS_PER_TURN: usize = 12;

    let max_messages = limit
        .map(|n| n.clamp(1, MAX_PREVIEW_MESSAGES))
        .unwrap_or(DEFAULT_PREVIEW_MESSAGES);
    let extended = max_messages > DEFAULT_PREVIEW_MESSAGES;
    let scan_limit = if extended { RECORD_LIMIT } else { SCAN_LIMIT };
    let turn_text_limit = if extended {
        EXTENDED_TURN_TEXT_LIMIT
    } else {
        TURN_TEXT_LIMIT
    };

    let id = session_id(name)?.to_string();
    let opened = File::open(file)?;
    let bytes = opened.metadata()?.len();
    let scan_limited = bytes > scan_limit;

    let mut cwd: Option<String> = None;
    let mut session_timestamp: Option<String> = None;
    let mut model: Option<String> = None;
    let mut first_user: Option<(String, bool)> = None;
    let mut messages: Vec<Value> = Vec::new();
    let mut message_count: usize = 0;
    let mut tool_count: usize = 0;
    let mut last_turn: Option<(&'static str, String)> = None;
    let mut pending_thinking: Option<String> = None;
    let mut pending_tools: Vec<Value> = Vec::new();

    let flush_pending = |messages: &mut Vec<Value>,
                         message_count: &mut usize,
                         pending_thinking: &mut Option<String>,
                         pending_tools: &mut Vec<Value>,
                         timestamp: Option<&str>| {
        if pending_thinking.is_none() && pending_tools.is_empty() {
            return;
        }
        *message_count += 1;
        if messages.len() < max_messages {
            messages.push(json!({
                "role": "assistant",
                "text": "",
                "timestamp": timestamp,
                "truncated": false,
                "thinking": pending_thinking.take(),
                "tools": std::mem::take(pending_tools),
            }));
        } else {
            *pending_thinking = None;
            pending_tools.clear();
        }
    };

    let mut reader = BufReader::new(opened.take(scan_limit));
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line)? != 0 {
        if let Ok(row) = serde_json::from_slice::<Value>(&line) {
            if row["sessionId"].as_str() == Some(&id)
                && matches!(row["type"].as_str(), Some("user" | "assistant"))
                && row["isSidechain"] != true
            {
                if cwd.is_none() {
                    if let Some(found_cwd) = row["cwd"]
                        .as_str()
                        .filter(|value| split_absolute(value).is_some())
                    {
                        cwd = Some(found_cwd.to_owned());
                        session_timestamp = row["timestamp"].as_str().map(str::to_owned);
                    }
                }
                if model.is_none() {
                    if let Some(found_model) = row["message"]["model"]
                        .as_str()
                        .filter(|m| !m.trim().is_empty())
                    {
                        model = Some(found_model.to_owned());
                    }
                }
                if row["isMeta"] != true {
                    let role = if row["type"] == "user" {
                        "user"
                    } else {
                        "assistant"
                    };
                    let content = &row["message"]["content"];
                    if role == "assistant" {
                        if let Some(blocks) = content.as_array() {
                            for block in blocks {
                                match block["type"].as_str() {
                                    Some("thinking") if pending_thinking.is_none() => {
                                        if let Some(thought) = block["thinking"]
                                            .as_str()
                                            .map(str::trim)
                                            .filter(|s| !s.is_empty())
                                        {
                                            let snippet: String =
                                                thought.chars().take(THINKING_LIMIT).collect();
                                            pending_thinking = Some(snippet);
                                        }
                                    }
                                    Some("tool_use") => {
                                        if let Some(tool_name) =
                                            block["name"].as_str().filter(|n| !n.is_empty())
                                        {
                                            tool_count += 1;
                                            if pending_tools.len() < MAX_TOOLS_PER_TURN {
                                                let summary =
                                                    super::item_preview::summarize_tool_args(
                                                        &block["input"],
                                                    );
                                                pending_tools.push(json!({
                                                    "name": tool_name,
                                                    "summary": summary,
                                                }));
                                            }
                                        }
                                    }
                                    _ => {}
                                }
                            }
                        }
                    }

                    let extracted =
                        content
                            .as_str()
                            .map(|text| text.trim().to_owned())
                            .or_else(|| {
                                let joined = content
                                    .as_array()?
                                    .iter()
                                    .filter(|item| item["type"] == "text")
                                    .filter_map(|item| item["text"].as_str().map(str::trim))
                                    .filter(|text| !text.is_empty())
                                    .collect::<Vec<_>>()
                                    .join("\n");
                                (!joined.is_empty()).then_some(joined)
                            });
                    if let Some(text) = extracted.filter(|text| !text.is_empty()) {
                        let duplicate = last_turn.as_ref().is_some_and(|(prev_role, prev_text)| {
                            *prev_role == role && *prev_text == text
                        });
                        if !duplicate {
                            if role == "user" {
                                flush_pending(
                                    &mut messages,
                                    &mut message_count,
                                    &mut pending_thinking,
                                    &mut pending_tools,
                                    row["timestamp"].as_str(),
                                );
                                if first_user.is_none() {
                                    let (snippet, truncated) = match text.char_indices().nth(4_000)
                                    {
                                        Some((end, _)) => (text[..end].to_owned(), true),
                                        None => (text.clone(), false),
                                    };
                                    first_user = Some((snippet, truncated));
                                }
                            }
                            message_count += 1;
                            if messages.len() < max_messages {
                                let (snippet, truncated) =
                                    match text.char_indices().nth(turn_text_limit) {
                                        Some((end, _)) => (text[..end].to_owned(), true),
                                        None => (text.clone(), false),
                                    };
                                let thinking = if role == "assistant" {
                                    pending_thinking.take()
                                } else {
                                    None
                                };
                                let tools = if role == "assistant" {
                                    std::mem::take(&mut pending_tools)
                                } else {
                                    Vec::new()
                                };
                                messages.push(json!({
                                    "role": role,
                                    "text": snippet,
                                    "timestamp": row["timestamp"].as_str(),
                                    "truncated": truncated,
                                    "thinking": thinking,
                                    "tools": tools,
                                }));
                            } else if role == "assistant" {
                                pending_thinking = None;
                                pending_tools.clear();
                            }
                            last_turn = Some((role, text));
                        }
                    }
                }
            }
        }
        line.clear();
    }

    flush_pending(
        &mut messages,
        &mut message_count,
        &mut pending_thinking,
        &mut pending_tools,
        None,
    );

    let cwd = cwd.ok_or("No readable Claude Code message with a working directory was found")?;
    Ok(json!({
        "kind": "session",
        "cwd": cwd,
        "model": model,
        "text": first_user.as_ref().map(|(text, _)| text),
        "timestamp": session_timestamp,
        "scanLimited": scan_limited,
        "truncated": first_user.is_some_and(|(_, truncated)| truncated),
        "bytes": bytes,
        "messages": messages,
        "messageCount": message_count,
        "messagesTruncated": message_count > messages.len(),
        "toolCount": tool_count,
    }))
}

fn visit_project_files(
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

pub(super) fn sync_session_paths(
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

pub(super) fn inventory(home: &Path, user_config: &Path) -> Result<Value> {
    let mut sessions = Vec::new();
    let mut groups = BTreeMap::<String, Vec<String>>::new();
    let mut locations = BTreeMap::new();
    let mut session_sizes = BTreeMap::new();
    let mut roots = BTreeMap::new();
    let mut dates = BTreeMap::new();
    let mut titles = BTreeMap::new();
    let mut activity = BTreeMap::new();
    let mut folder_workspaces = BTreeMap::<String, String>::new();
    let mut folder_sessions = BTreeMap::<String, Vec<String>>::new();
    let mut slug_sessions = BTreeMap::<String, Vec<String>>::new();
    let mut slug_workspaces = BTreeMap::<String, String>::new();
    visit_project_files(home, |folder_key, name, path| {
        let Ok(data) = File::open(&path)
            .map_err(Into::into)
            .and_then(|file| metadata(file, &name, true))
        else {
            return Ok(());
        };
        let cwd = data.cwd;
        let git_root = roots
            .entry(cwd.clone())
            .or_insert_with(|| continuation::git_root(&cwd));
        let git_root_str = git_root.as_deref().map(path_name).transpose()?;
        let group = git_root_str.clone().unwrap_or(cwd);
        if let Some(root_str) = git_root_str.as_ref() {
            folder_workspaces
                .entry(folder_key.to_owned())
                .or_insert_with(|| root_str.clone());
        }
        folder_sessions
            .entry(folder_key.to_owned())
            .or_default()
            .push(name.clone());
        if let Some(slug) = data.slug {
            slug_sessions
                .entry(slug.clone())
                .or_default()
                .push(name.clone());
            if let Some(root_str) = git_root_str.as_ref() {
                slug_workspaces
                    .entry(slug)
                    .or_insert_with(|| root_str.clone());
            }
        }
        groups.entry(group).or_default().push(name.clone());
        locations.insert(
            name.clone(),
            json!({"git_root": git_root, "within_codex_home": false}),
        );
        dates.insert(name.clone(), data.timestamp);
        if let Ok(metadata) = fs::metadata(&path) {
            session_sizes.insert(name.clone(), metadata.len());
        }
        if let Some(title) = data.text.as_deref().and_then(super::session_label) {
            titles.insert(name.clone(), title);
        }
        if let Some(modified) = super::session_modified(&path) {
            activity.insert(name.clone(), modified);
        }
        sessions.push(name);
        Ok(())
    })?;
    sessions.sort();
    let session_projects = groups
        .into_iter()
        .map(|(project, mut sessions)| {
            sessions.sort();
            json!({"project": project, "sessions": sessions})
        })
        .collect::<Vec<_>>();
    let (memories, settings) = super::claude_profile::inventory(home, user_config)?;
    let artifacts = super::discover(home, &ARTIFACT_ROOTS, false)?;
    let mut memory_workspaces = BTreeMap::<String, String>::new();
    let mut memory_sessions = BTreeMap::<String, Vec<String>>::new();
    for memory_path in memories.keys() {
        if let Ok(segments) = parts(memory_path) {
            if let ["projects", folder_key, "memory", ..] = segments.as_slice() {
                if let Some(root) = folder_workspaces.get(*folder_key) {
                    memory_workspaces.insert(memory_path.clone(), root.clone());
                }
                if let Some(linked) = folder_sessions.get(*folder_key) {
                    let mut linked = linked.clone();
                    linked.sort();
                    memory_sessions.insert(memory_path.clone(), linked);
                }
            }
        }
    }
    let mut artifact_sessions = BTreeMap::<String, Vec<String>>::new();
    let mut artifact_workspaces = BTreeMap::<String, String>::new();
    for artifact_path in &artifacts {
        if let Some(slug) = artifact_path
            .strip_prefix("plans/")
            .and_then(|rest| rest.strip_suffix(".md"))
        {
            if let Some(linked) = slug_sessions.get(slug) {
                let mut linked = linked.clone();
                linked.sort();
                artifact_sessions.insert(artifact_path.clone(), linked);
            }
            if let Some(root) = slug_workspaces.get(slug) {
                artifact_workspaces.insert(artifact_path.clone(), root.clone());
            }
        }
    }
    Ok(json!({
        "agent": "claude-code", "sessions": sessions, "session_projects": session_projects,
        "session_root": home.join("projects"),
        "session_locations": locations, "session_dates": dates,
        "session_sizes": session_sizes,
        "workspace_object_sizes": super::workspace::object_sizes(roots.values().flatten()),
        "session_titles": titles, "session_activity_ms": activity,
        "skills": super::available_skills(&home.join("skills"))?,
        "guidance": super::guidance_files(home, "CLAUDE.md"),
        "memories": memories.keys().collect::<Vec<_>>(), "memory_sizes": memories,
        "memory_workspaces": memory_workspaces, "memory_sessions": memory_sessions,
        "configuration": settings, "artifacts": artifacts,
        "artifact_sessions": artifact_sessions, "artifact_workspaces": artifact_workspaces,
        "dependencies": super::reconnect::inspect_claude(home, user_config, &[]),
    }))
}

pub(super) fn allowed(path: &[&str]) -> bool {
    match path {
        ["original", "claude", rest @ ..] => session_id(&rest.join("/")).is_ok(),
        ["claude", "CLAUDE.md" | "settings.json"]
        | ["claude", "skills", _, _, ..]
        | ["claude", "plans" | "paste-cache", _, ..] => true,
        _ => super::claude_profile::bundle_memory(path),
    }
}

pub(super) fn mapped_cwd(
    path: &str,
    projects: &continuation::ProjectPaths,
    source_os: &str,
) -> Option<PathBuf> {
    projects
        .iter()
        .filter_map(|(root, dest)| {
            rebase_source_path(path, root, dest, source_os).map(|cwd| (root.len(), cwd))
        })
        .max_by_key(|(len, _)| *len)
        .map(|(_, path)| PathBuf::from(path))
}

pub(super) fn export_sessions(
    selected: &super::Selected,
    records: Vec<(&str, String, String)>,
) -> Result<Vec<Value>> {
    let projects = selected
        .projects
        .iter()
        .enumerate()
        .map(|(index, project)| {
            Ok((
                path_name(project)?,
                Path::new(&super::workspace_prefix(index)).join("project"),
            ))
        })
        .collect::<Result<continuation::ProjectPaths>>()?;
    Ok(records
        .into_iter()
        .map(|(path, id, cwd)| {
            let mapped = mapped_cwd(&cwd, &projects, std::env::consts::OS).is_some();
            let suggested = if mapped {
                None
            } else {
                continuation::git_root(&cwd)
            };
            json!({
                "id": id, "path": path, "cwd": cwd,
                "status": if mapped { "pending_native_verification" } else { "archive_only" },
                "suggested_project": suggested,
            })
        })
        .collect())
}

#[derive(Deserialize, Serialize)]
pub(super) struct Session {
    id: String,
    source: String,
    cwd: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    resume_command: Option<String>,
}

pub(super) fn plan(
    archive: &mut ZipArchive<File>,
    manifest: &Manifest,
    projects: &continuation::ProjectPaths,
    dest: &Path,
    workspace_stage: Option<&Path>,
) -> Result<Vec<Session>> {
    let mut ids = BTreeSet::new();
    let mut sessions = Vec::new();
    for (name, entry) in &manifest.files {
        let Some(relative) = name.strip_prefix(ORIGINAL) else {
            continue;
        };
        let id = session_id(relative)?.to_string();
        if !ids.insert(id.clone()) {
            return Err("The bundle contains duplicate Claude Code session IDs".into());
        }
        let data = metadata(archive.by_name(&entry.member)?, relative, false)?;
        sessions.push(Session {
            id,
            source: name.into(),
            cwd: mapped_cwd(&data.cwd, projects, &manifest.source_os)
                .filter(|cwd| working_directory_exists(cwd, dest, workspace_stage)),
            resume_command: None,
        });
    }
    Ok(sessions)
}

pub(super) fn session_status(sessions: &[Session]) -> (Vec<&str>, Vec<&str>) {
    let (mapped, archived): (Vec<_>, Vec<_>) = sessions.iter().partition(|item| item.cwd.is_some());
    (
        mapped.into_iter().map(|item| item.id.as_str()).collect(),
        archived.into_iter().map(|item| item.id.as_str()).collect(),
    )
}

pub(super) fn project_key(cwd: &str) -> String {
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

pub(super) fn relative_native_path(cwd: &Path, id: &str) -> Result<String> {
    Ok(format!(
        "projects/{}/{id}.jsonl",
        project_key(&path_name(cwd)?)
    ))
}

fn native_path(cwd: &Path, id: &str) -> Result<PathBuf> {
    Ok(Path::new("claude").join(relative_native_path(cwd, id)?))
}

pub(super) fn rewrite_session_file(
    source: &Path,
    target: &Path,
    projects: &continuation::ProjectPaths,
    source_os: &str,
) -> Result<()> {
    let mut output = fs::File::options()
        .write(true)
        .create_new(true)
        .open(target)?;
    let mut input = BufReader::new(File::open(source)?);
    let mut line = Vec::new();
    loop {
        line.clear();
        let bytes = (&mut input)
            .take(RECORD_LIMIT + 1)
            .read_until(b'\n', &mut line)?;
        if bytes == 0 {
            break;
        }
        if bytes as u64 > RECORD_LIMIT {
            return Err("A Claude Code session record is too large".into());
        }
        if let Ok(mut row) = serde_json::from_slice::<Value>(&line) {
            if let Some(mapped) = row["cwd"]
                .as_str()
                .and_then(|path| mapped_cwd(path, projects, source_os))
            {
                row["cwd"] = json!(mapped);
                serde_json::to_writer(&mut output, &row)?;
                output.write_all(b"\n")?;
                continue;
            }
        }
        output.write_all(&line)?;
    }
    Ok(())
}

fn working_directory_exists(cwd: &Path, dest: &Path, workspace_stage: Option<&Path>) -> bool {
    let directory = match cwd.strip_prefix(dest) {
        Ok(relative) => {
            let Some(stage) = workspace_stage else {
                return false;
            };
            stage.join(relative)
        }
        Err(_) => cwd.to_path_buf(),
    };
    directory.is_dir() && directory.canonicalize().is_ok_and(|path| path == directory)
}

pub(super) fn restore(
    stage: &Path,
    dest: &Path,
    manifest: &Manifest,
    projects: &continuation::ProjectPaths,
    sessions: &mut [Session],
) -> Result<()> {
    let home = dest.join("claude");
    fs::create_dir_all(stage.join("claude"))?;
    for item in sessions {
        let Some(cwd) = item.cwd.as_deref() else {
            continue;
        };
        if !working_directory_exists(cwd, dest, Some(stage)) {
            item.cwd = None;
            continue;
        }
        let target = stage.join(native_path(cwd, &item.id)?);
        fs::create_dir_all(parent(&target))?;
        rewrite_session_file(
            &disk_file(stage, &item.source)?,
            &target,
            projects,
            &manifest.source_os,
        )?;
        item.resume_command = Some(command(&home, cwd, Some(&item.id))?);
    }
    Ok(())
}

pub(super) fn refresh_report(
    dest: &Path,
    report: &mut Value,
    project: Option<&Path>,
) -> Result<()> {
    let home = dest.join("claude");
    if home.canonicalize()? != home {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    let mut sessions: Vec<Session> = serde_json::from_value(report["claude_sessions"].take())?;
    let workspaces = report["workspaces"]
        .as_array()
        .ok_or("Invalid Claude Code restore report")?;
    for item in &mut sessions {
        item.resume_command = None;
        let Some(cwd) = item.cwd.as_deref() else {
            continue;
        };
        let Some(relative) = item.source.strip_prefix(ORIGINAL) else {
            return Err("Invalid Claude Code restore report".into());
        };
        let declared = workspaces.iter().any(|workspace| {
            workspace["destination"]
                .as_str()
                .map(Path::new)
                .is_some_and(|root| {
                    (root.starts_with(dest) || Some(root) == project) && cwd.starts_with(root)
                })
        });
        let native = super::relative_name(&native_path(cwd, &item.id)?, Path::new(""))?;
        if session_id(relative)?.to_string() == item.id
            && declared
            && cwd.is_dir()
            && cwd.canonicalize().is_ok_and(|path| path == cwd)
            && disk_file(dest, &native)
                .ok()
                .and_then(|file| session_meta(&file, relative).ok())
                .is_some_and(|(_, saved_cwd)| Path::new(&saved_cwd) == cwd)
        {
            item.resume_command = Some(command(&home, cwd, Some(&item.id))?);
        } else {
            item.cwd = None;
        }
    }
    let (mapped, archive) = session_status(&sessions);
    report["native_candidates"] = json!(mapped);
    report["archive_only"] = json!(archive);
    report["session_status"] = json!(if !mapped.is_empty() {
        "resume_command_ready"
    } else if !archive.is_empty() {
        "archive_only"
    } else {
        "no_sessions"
    });
    report["next_step"] = json!(if !mapped.is_empty() {
        "resume_in_claude_code"
    } else if project.is_some() {
        "open_restored_project"
    } else {
        "review_restored_files"
    });
    report["claude_sessions"] = json!(sessions);
    report["claude_home"] = json!(home);
    if project.is_some() || !report["linked_checkout"].is_object() {
        report["continue_command"] = json!(command(&home, project.unwrap_or(dest), None)?);
    } else if let Some(object) = report.as_object_mut() {
        object.remove("continue_command");
    }
    Ok(())
}

pub(super) fn command(home: &Path, cwd: &Path, id: Option<&str>) -> Result<String> {
    let home = path_name(home)?;
    let cwd = path_name(cwd)?;
    if cfg!(windows) {
        let quote = |value: &str| {
            format!(
                "'{}'",
                value
                    .replace('\'', "''")
                    .replace('‘', "‘‘")
                    .replace('’', "’’")
            )
        };
        let args = id.map_or_else(String::new, |id| format!(" --resume {}", quote(id)));
        Ok(format!(
            "& {{ $previous = $env:CLAUDE_CONFIG_DIR; Push-Location -LiteralPath {} -ErrorAction Stop; try {{ $env:CLAUDE_CONFIG_DIR = {}; & claude{} }} finally {{ $env:CLAUDE_CONFIG_DIR = $previous; Pop-Location }} }}",
            quote(&cwd), quote(&home), args
        ))
    } else {
        let quote = |value: &str| format!("'{}'", value.replace('\'', "'\\''"));
        let args = id.map_or_else(String::new, |id| format!(" --resume {}", quote(id)));
        Ok(format!(
            "(cd -- {} && CLAUDE_CONFIG_DIR={} claude{})",
            quote(&cwd),
            quote(&home),
            args
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_and_allows_claude_plans_and_paste_cache_artifacts() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path().join(".claude");
        fs::create_dir_all(claude.join("plans")).unwrap();
        fs::create_dir_all(claude.join("paste-cache")).unwrap();
        fs::write(claude.join("plans/launch-plan.md"), "# Launch plan\n").unwrap();
        fs::write(claude.join("paste-cache/snippet.txt"), "pasted context\n").unwrap();
        let user_config = dir.path().join(".claude.json");

        let inv = inventory(&claude, &user_config).unwrap();
        let artifacts: Vec<&str> = inv["artifacts"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert_eq!(
            artifacts,
            vec!["paste-cache/snippet.txt", "plans/launch-plan.md"]
        );
        assert!(allowed(&["claude", "plans", "launch-plan.md"]));
        assert!(allowed(&["claude", "paste-cache", "snippet.txt"]));
        assert!(!allowed(&["claude", "plans"]));
    }

    #[test]
    fn links_claude_plans_and_memories_to_sessions_and_workspaces() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path().join(".claude");
        let repo = dir.path().join("repo");
        fs::create_dir_all(&repo).unwrap();
        let status = std::process::Command::new("git")
            .args(["init", "-q"])
            .current_dir(&repo)
            .status()
            .unwrap();
        assert!(status.success());
        let commit = std::process::Command::new("git")
            .args([
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "init",
                "-q",
            ])
            .current_dir(&repo)
            .status()
            .unwrap();
        assert!(commit.success());

        let project_dir = claude.join("projects/-repo");
        fs::create_dir_all(project_dir.join("memory")).unwrap();
        fs::create_dir_all(claude.join("plans")).unwrap();
        let session_id = "11111111-1111-4111-8111-111111111111";
        let session_line = serde_json::json!({
            "sessionId": session_id,
            "type": "user",
            "slug": "launch-plan",
            "cwd": repo.to_string_lossy(),
            "timestamp": "2026-04-01T10:00:00Z",
            "message": { "content": "Ship v0.4.6" }
        });
        fs::write(
            project_dir.join(format!("{session_id}.jsonl")),
            format!("{session_line}\n"),
        )
        .unwrap();
        fs::write(project_dir.join("memory/MEMORY.md"), "# Memory\n").unwrap();
        fs::write(claude.join("plans/launch-plan.md"), "# Plan\n").unwrap();

        let inv = inventory(&claude, &dir.path().join(".claude.json")).unwrap();
        let session_rel = format!("projects/-repo/{session_id}.jsonl");
        let repo_str = repo.canonicalize().unwrap().to_string_lossy().into_owned();
        assert_eq!(
            inv["memory_workspaces"]["projects/-repo/memory/MEMORY.md"].as_str(),
            Some(repo_str.as_str())
        );
        assert_eq!(
            inv["memory_sessions"]["projects/-repo/memory/MEMORY.md"][0].as_str(),
            Some(session_rel.as_str())
        );
        assert_eq!(
            inv["artifact_sessions"]["plans/launch-plan.md"][0].as_str(),
            Some(session_rel.as_str())
        );
        assert_eq!(
            inv["artifact_workspaces"]["plans/launch-plan.md"].as_str(),
            Some(repo_str.as_str())
        );
    }
}
