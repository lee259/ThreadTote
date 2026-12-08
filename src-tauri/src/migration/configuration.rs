use super::{claude_profile, disk_file, parts, plan_id, Agent, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

pub(super) const LIMIT: u64 = 1024 * 1024;
const STATE: &str = "configuration/.rollback.json";

#[derive(Clone, Copy, Deserialize)]
#[cfg_attr(feature = "cli", derive(clap::ValueEnum))]
#[serde(rename_all = "snake_case")]
pub enum ConfigurationAction {
    Activate,
    Rollback,
}

pub(super) fn supported(path: &[&str]) -> bool {
    let visible = |name: &str| !name.starts_with('.');
    match path {
        ["config.toml"] => true,
        [name] => visible(name) && name.ends_with(".config.toml"),
        ["agents", name] => visible(name) && name.ends_with(".toml"),
        ["prompts", name] => visible(name) && name.ends_with(".md"),
        ["rules", name] => visible(name) && name.ends_with(".rules"),
        _ => false,
    }
}

pub(super) fn inventory(home: &Path) -> Result<Vec<String>> {
    let mut files = Vec::new();
    for (directory, prefix) in [
        (home.to_path_buf(), ""),
        (home.join("agents"), "agents/"),
        (home.join("prompts"), "prompts/"),
        (home.join("rules"), "rules/"),
    ] {
        if !directory.is_dir() || fs::symlink_metadata(&directory)?.file_type().is_symlink() {
            continue;
        }
        for entry in fs::read_dir(directory)? {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().into_string().ok() else {
                continue;
            };
            let relative = format!("{prefix}{name}");
            if parts(&relative).is_ok_and(|path| supported(&path)) {
                files.push(relative);
            }
        }
    }
    files.sort();
    Ok(files)
}

pub(super) fn read_text(path: &Path) -> Result<String> {
    let mut text = String::new();
    File::open(path)?
        .take(LIMIT + 1)
        .read_to_string(&mut text)?;
    if text.len() as u64 > LIMIT {
        return Err("A configuration file is too large".into());
    }
    Ok(text)
}

fn preferences(value: &mut toml::Table, with_profiles: bool) {
    value.retain(|key, item| match key {
        "model"
        | "review_model"
        | "model_reasoning_effort"
        | "model_reasoning_summary"
        | "model_verbosity"
        | "personality" => item.is_str(),
        "project_doc_max_bytes" => item.as_integer().is_some_and(|number| number >= 0),
        "project_doc_fallback_filenames" => item.as_array().is_some_and(|entries| {
            entries.iter().all(|item| {
                item.as_str()
                    .is_some_and(|name| parts(name).is_ok_and(|path| path.len() == 1))
            })
        }),
        "profiles" if with_profiles => {
            if let Some(profiles) = item.as_table_mut() {
                profiles.retain(|_, profile| {
                    if let Some(table) = profile.as_table_mut() {
                        preferences(table, false);
                        !table.is_empty()
                    } else {
                        false
                    }
                });
                !profiles.is_empty()
            } else {
                false
            }
        }
        _ => false,
    });
}

pub(super) fn portable_https_url(raw: &str) -> Option<url::Url> {
    let url = url::Url::parse(raw).ok()?;
    let domain = url.domain()?.trim_end_matches('.');
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || !domain.contains('.')
        || domain.ends_with(".localhost")
        || domain.ends_with(".local")
    {
        return None;
    }
    Some(url)
}

fn portable_mcp_servers(value: toml::Value) -> toml::Table {
    fn env_name(name: &str) -> bool {
        let mut bytes = name.bytes();
        bytes
            .next()
            .is_some_and(|first| first.is_ascii_alphabetic() || first == b'_')
            && bytes.all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    }

    let toml::Value::Table(servers) = value else {
        return toml::Table::new();
    };
    servers
        .into_iter()
        .filter_map(|(name, mut server)| {
            if !super::reconnect::identifier(&name) {
                return None;
            }
            let config = server.as_table_mut()?;
            if !config.iter().all(|(key, value)| match key.as_str() {
                "url" => value.is_str(),
                "enabled" | "required" => value.is_bool(),
                "startup_timeout_sec" | "tool_timeout_sec" => {
                    value.as_integer().is_some_and(|seconds| seconds > 0)
                }
                "bearer_token_env_var" => value.as_str().is_some_and(env_name),
                "env_http_headers" => value.as_table().is_some_and(|headers| {
                    headers.iter().all(|(header, name)| {
                        super::reconnect::identifier(header) && name.as_str().is_some_and(env_name)
                    })
                }),
                "enabled_tools" | "disabled_tools" => value.as_array().is_some_and(|tools| {
                    tools
                        .iter()
                        .all(|tool| tool.as_str().is_some_and(super::reconnect::identifier))
                }),
                _ => false,
            }) {
                return None;
            }
            let url = portable_https_url(config.get("url")?.as_str()?)?;
            config.insert("url".into(), toml::Value::String(url.into()));
            Some((name, server))
        })
        .collect()
}

pub(super) fn sanitized(name: &str, text: String) -> Result<String> {
    if name.starts_with("rules/") || name.starts_with("prompts/") {
        return Ok(text);
    }
    let mut value: toml::Table =
        toml::from_str(&text).map_err(|_| format!("Invalid TOML configuration: {name}"))?;
    if name.starts_with("agents/") {
        value.retain(|key, item| {
            matches!(
                key,
                "name"
                    | "description"
                    | "developer_instructions"
                    | "model"
                    | "model_reasoning_effort"
                    | "model_verbosity"
            ) && item.is_str()
        });
        if ["name", "description", "developer_instructions"]
            .iter()
            .any(|key| {
                value
                    .get(*key)
                    .and_then(toml::Value::as_str)
                    .is_none_or(|text| text.trim().is_empty())
            })
        {
            return Err(format!(
                "A custom agent needs a name, description, and instructions: {name}"
            )
            .into());
        }
    } else {
        let servers = (name == "config.toml")
            .then(|| value.remove("mcp_servers"))
            .flatten();
        preferences(&mut value, name == "config.toml");
        if let Some(servers) = servers {
            let servers = portable_mcp_servers(servers);
            if !servers.is_empty() {
                value.insert("mcp_servers".into(), toml::Value::Table(servers));
            }
        }
    }
    Ok(toml::to_string_pretty(&value)?)
}

pub(super) fn preview(home: &Path, name: &str) -> Result<Value> {
    if !supported(&parts(name)?) {
        return Err("This item cannot be previewed".into());
    }
    let mut text = sanitized(name, read_text(&disk_file(&home.canonicalize()?, name)?)?)?;
    let truncated = text.len() > 64 * 1024;
    if truncated {
        text.truncate(text.floor_char_boundary(64 * 1024));
    }
    Ok(json!({ "kind": "text", "text": text, "truncated": truncated }))
}

pub(super) fn collect(
    home: &Path,
    names: Vec<String>,
    cache: &Path,
    files: &mut BTreeMap<String, PathBuf>,
) -> Result<()> {
    for name in names {
        if !supported(&parts(&name)?) {
            return Err(format!("Unsupported Codex configuration path: {name}").into());
        }
        let content = sanitized(&name, read_text(&disk_file(home, &name)?)?)?;
        let path = cache.join("configuration").join(&name);
        fs::create_dir_all(super::parent(&path))?;
        fs::write(&path, content)?;
        files.insert(format!("configuration/{name}"), path);
    }
    Ok(())
}

#[derive(Serialize)]
struct Item {
    path: String,
    status: &'static str,
    sha256: String,
    preview: Option<String>,
}

fn hash(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

fn current(home: &Path, relative: &str) -> Result<Option<String>> {
    let file = home.join(relative);
    let directory = super::parent(&file);
    match fs::symlink_metadata(directory) {
        Ok(meta) if !meta.is_dir() || directory.canonicalize()? != directory => {
            return Ok(Some(String::new()))
        }
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    }
    match fs::symlink_metadata(&file) {
        Ok(meta) if meta.is_file() && meta.len() <= LIMIT => {
            Ok(Some(format!("{:x}", Sha256::digest(fs::read(&file)?))))
        }
        Ok(_) => Ok(Some(String::new())),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn write_state(state_path: &Path, state: &BTreeMap<String, String>) -> Result<()> {
    let mut scratch = NamedTempFile::new_in(super::parent(state_path))?;
    serde_json::to_writer_pretty(&mut scratch, state)?;
    scratch.as_file().sync_all()?;
    scratch.persist(state_path)?;
    Ok(())
}

pub fn manage(dest: PathBuf, action: ConfigurationAction, approved: Option<&str>) -> Result<Value> {
    let dest = dest.canonicalize()?;
    let report_path = disk_file(&dest, "restore-report.json")?;
    let report_file = fs::OpenOptions::new()
        .read(true)
        .write(approved.is_some())
        .open(report_path)?;
    if approved.is_some() {
        report_file.try_lock()?;
    } else {
        report_file.try_lock_shared()?;
    }
    let report: Value = serde_json::from_reader(&report_file)?;
    if report["destination"].as_str().map(Path::new) != Some(dest.as_path()) {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    let agent = if report["agent"].is_null() {
        Agent::Codex
    } else {
        serde_json::from_value(report["agent"].clone())?
    };
    let supported_path = |path: &[&str]| match agent {
        Agent::Codex => supported(path),
        Agent::ClaudeCode => matches!(path, [claude_profile::USER_CONFIG]),
    };
    let home = dest.join(match agent {
        Agent::Codex => "codex",
        Agent::ClaudeCode => "claude",
    });
    if home.canonicalize()? != home {
        return Err("The configuration destination must be a regular directory".into());
    }
    let state_path = dest.join(STATE);
    let mut state: BTreeMap<String, String> = match fs::symlink_metadata(&state_path) {
        Ok(_) => serde_json::from_reader(File::open(disk_file(&dest, STATE)?)?)?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => BTreeMap::new(),
        Err(error) => return Err(error.into()),
    };
    let mut items = Vec::new();
    let mut observed = BTreeMap::new();
    match action {
        ConfigurationAction::Activate => {
            for path in report["configuration"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if !supported_path(&parts(path)?) {
                    return Err("Invalid restored configuration path".into());
                }
                let raw = read_text(&disk_file(&dest, &format!("configuration/{path}"))?)?;
                let text = match agent {
                    Agent::Codex => sanitized(path, raw)?,
                    Agent::ClaudeCode => claude_profile::sanitized_mcp(&raw)?,
                };
                let sha256 = hash(&text);
                let existing = current(&home, path)?;
                let status = match &existing {
                    None => "create",
                    Some(existing) if existing == &sha256 => "unchanged",
                    Some(_) => "conflict_skipped",
                };
                observed.insert(path.to_owned(), existing);
                items.push(Item {
                    path: path.into(),
                    status,
                    sha256,
                    preview: Some(text),
                });
            }
        }
        ConfigurationAction::Rollback => {
            for (path, sha256) in &state {
                if !supported_path(&parts(path)?) {
                    return Err("Invalid restored configuration path".into());
                }
                let existing = current(&home, path)?;
                let status = match &existing {
                    None => "already_missing",
                    Some(existing) if existing == sha256 => "remove",
                    Some(_) => "edited_skipped",
                };
                observed.insert(path.to_owned(), existing);
                items.push(Item {
                    path: path.clone(),
                    status,
                    sha256: sha256.clone(),
                    preview: None,
                });
            }
        }
    }
    let mode = match action {
        ConfigurationAction::Activate => "activate",
        ConfigurationAction::Rollback => "rollback",
    };
    let id = plan_id(json!([&home, mode, items, state, observed]))?;
    if approved.is_some_and(|approved| approved != id) {
        return Err("The configuration changed. Refresh the preview.".into());
    }
    let mut changed = Vec::new();
    if approved.is_some() {
        for item in &items {
            let path = home.join(&item.path);
            if current(&home, &item.path)? != observed[&item.path] {
                return Err("The configuration changed. Refresh the preview.".into());
            }
            match item.status {
                "create" => {
                    let directory = super::parent(&path);
                    fs::create_dir_all(directory)?;
                    if directory.canonicalize()? != directory {
                        return Err(
                            "The configuration destination must be a regular directory".into()
                        );
                    }
                    let mut scratch = NamedTempFile::new_in(directory)?;
                    scratch.write_all(item.preview.as_deref().unwrap_or_default().as_bytes())?;
                    scratch.as_file().sync_all()?;
                    // Journal before committing so an interrupted activation remains recoverable.
                    let previous = state.insert(item.path.clone(), item.sha256.clone());
                    write_state(&state_path, &state)?;
                    if let Err(error) = scratch.persist_noclobber(&path) {
                        state.remove(&item.path);
                        if let Some(previous) = previous {
                            state.insert(item.path.clone(), previous);
                        }
                        write_state(&state_path, &state)?;
                        return Err(error.into());
                    }
                    changed.push(&item.path);
                }
                "remove" | "already_missing" => {
                    if item.status == "remove" {
                        fs::remove_file(path)?;
                    }
                    state.remove(&item.path);
                    write_state(&state_path, &state)?;
                    changed.push(&item.path);
                }
                _ => {}
            }
        }
    }
    Ok(
        json!({"plan_id": id, "action": mode, "items": items, "changed": changed, "rollback_available": !state.is_empty()}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_and_preserves_codex_prompt_markdown_files() {
        let dir = tempfile::tempdir().unwrap();
        let prompts = dir.path().join("prompts");
        fs::create_dir_all(&prompts).unwrap();
        fs::write(prompts.join("review.md"), "# Review\nCheck diff.\n").unwrap();
        fs::write(prompts.join(".hidden.md"), "skip").unwrap();
        fs::write(prompts.join("notes.txt"), "skip").unwrap();

        let items = inventory(dir.path()).unwrap();
        assert_eq!(items, vec!["prompts/review.md"]);
        assert_eq!(
            sanitized("prompts/review.md", "# Review\nCheck diff.\n".into()).unwrap(),
            "# Review\nCheck diff.\n"
        );
    }
}
