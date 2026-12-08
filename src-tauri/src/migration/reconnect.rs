use super::{disk_file, path_name, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

pub(super) const FILE: &str = "reconnect/dependencies.json";
const LIMIT: u64 = 1024 * 1024;

#[derive(Clone, Deserialize, Serialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Checklist {
    pub entries: Vec<Dependency>,
    pub unreadable: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Dependency {
    kind: Kind,
    name: String,
    workspace: Option<usize>,
    enabled: bool,
    marketplace: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    marketplace_source: Option<String>,
    version: Option<String>,
    transport: Option<Transport>,
    environment: Vec<String>,
}

impl Dependency {
    pub(super) fn key(&self) -> String {
        let kind = match self.kind {
            Kind::Plugin => "plugin",
            Kind::Mcp => "mcp",
            Kind::Hook => "hook",
        };
        match &self.marketplace {
            Some(market) => format!("{kind}/{name}@{market}", name = self.name),
            None => format!("{kind}/{name}", name = self.name),
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Plugin,
    Mcp,
    Hook,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Transport {
    Stdio,
    Http,
}

pub(super) fn identifier(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !matches!(name, "." | "..")
}

fn new(kind: Kind, name: &str, workspace: Option<usize>, enabled: bool) -> Dependency {
    Dependency {
        kind,
        name: name.into(),
        workspace,
        enabled,
        marketplace: None,
        marketplace_source: None,
        version: None,
        transport: None,
        environment: Vec::new(),
    }
}

fn read(home: &Path, relative: &str) -> Result<Option<String>> {
    match fs::symlink_metadata(home.join(relative)) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
        Ok(_) => {}
    }
    let mut text = String::new();
    File::open(disk_file(home, relative)?)?
        .take(LIMIT + 1)
        .read_to_string(&mut text)?;
    if text.len() as u64 > LIMIT {
        return Err("Codex dependency metadata is too large".into());
    }
    Ok(Some(text))
}

fn plugin_version(home: &Path, market: &str, plugin: &str) -> Option<String> {
    let cache = home.join("plugins/cache").join(market).join(plugin);
    if cache.canonicalize().ok()? != cache {
        return None;
    }
    let mut versions = fs::read_dir(cache).ok()?.filter_map(|entry| {
        let entry = entry.ok()?;
        let name = entry.file_name().into_string().ok()?;
        if !entry.file_type().ok()?.is_dir()
            || !(name == "local" || semver::Version::parse(&name).is_ok())
        {
            return None;
        }
        let manifest = read(&entry.path(), ".codex-plugin/plugin.json").ok()??;
        let content: Value = serde_json::from_str(&manifest).ok()?;
        let version = content["version"]
            .as_str()
            .filter(|version| semver::Version::parse(version).is_ok());
        Some(version.unwrap_or(&name).to_owned())
    });
    let version = versions.next()?;
    versions.next().is_none().then_some(version)
}

fn github_marketplace_source(source: &str) -> Option<String> {
    let url = url::Url::parse(source).ok()?;
    if url.scheme() != "https"
        || url.domain() != Some("github.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let parts = url.path_segments()?.collect::<Vec<_>>();
    let [owner, repo] = parts.as_slice() else {
        return None;
    };
    (identifier(owner) && identifier(repo.strip_suffix(".git").unwrap_or(repo))).then(|| url.into())
}

fn inspect_layer(home: &Path, workspace: Option<usize>, list: &mut Checklist) {
    let Ok(home) = home.canonicalize() else {
        return;
    };
    let layer = workspace.map_or("user".to_owned(), |index| format!("workspace/{index}"));
    let mut hook_events = BTreeSet::new();
    let events = |value: &Value, hook_events: &mut BTreeSet<String>| {
        if let Some(hooks) = value.as_object() {
            for (name, handlers) in hooks {
                if identifier(name)
                    && handlers
                        .as_array()
                        .is_some_and(|handlers| !handlers.is_empty())
                {
                    hook_events.insert(name.to_owned());
                }
            }
        }
    };
    match read(&home, "config.toml").and_then(|text| {
        text.map(|text| toml::from_str::<toml::Table>(&text))
            .transpose()
            .map_err(Into::into)
    }) {
        Ok(Some(config)) => {
            if let Some(plugins) = config.get("plugins").and_then(toml::Value::as_table) {
                for (id, entry) in plugins {
                    let Some((plugin, market)) = id.split_once('@') else {
                        continue;
                    };
                    if !identifier(plugin) || !identifier(market) {
                        continue;
                    }
                    let mut item = new(
                        Kind::Plugin,
                        plugin,
                        workspace,
                        entry
                            .get("enabled")
                            .and_then(toml::Value::as_bool)
                            .unwrap_or(true),
                    );
                    item.marketplace = Some(market.to_owned());
                    item.marketplace_source = config
                        .get("marketplaces")
                        .and_then(|markets| markets.get(market))
                        .filter(|entry| {
                            entry.get("source_type").and_then(toml::Value::as_str) == Some("git")
                        })
                        .and_then(|entry| entry.get("source"))
                        .and_then(toml::Value::as_str)
                        .and_then(github_marketplace_source);
                    if workspace.is_none() {
                        item.version = plugin_version(&home, market, plugin);
                    }
                    list.entries.push(item);
                }
            }
            if let Some(servers) = config.get("mcp_servers").and_then(toml::Value::as_table) {
                for (name, server) in servers {
                    if !identifier(name) || !server.is_table() {
                        continue;
                    }
                    let mut item = new(
                        Kind::Mcp,
                        name,
                        workspace,
                        server
                            .get("enabled")
                            .and_then(toml::Value::as_bool)
                            .unwrap_or(true),
                    );
                    item.transport = if server.get("url").is_some() {
                        Some(Transport::Http)
                    } else if server.get("command").is_some() {
                        Some(Transport::Stdio)
                    } else {
                        None
                    };
                    let mut names = BTreeSet::new();
                    for key in ["env", "env_http_headers"] {
                        if let Some(values) = server.get(key).and_then(toml::Value::as_table) {
                            for (name, value) in values {
                                let name = if key == "env" {
                                    Some(name.as_str())
                                } else {
                                    value.as_str()
                                };
                                if let Some(name) = name.filter(|name| identifier(name)) {
                                    names.insert(name.to_owned());
                                }
                            }
                        }
                    }
                    if let Some(values) = server.get("env_vars").and_then(toml::Value::as_array) {
                        names.extend(
                            values
                                .iter()
                                .filter_map(toml::Value::as_str)
                                .filter(|s| identifier(s))
                                .map(str::to_owned),
                        );
                    }
                    if let Some(name) = server
                        .get("bearer_token_env_var")
                        .and_then(toml::Value::as_str)
                        .filter(|s| identifier(s))
                    {
                        names.insert(name.to_owned());
                    }
                    item.environment = names.into_iter().collect();
                    list.entries.push(item);
                }
            }
            if let Some(hooks) = config
                .get("hooks")
                .and_then(|value| serde_json::to_value(value).ok())
            {
                events(&hooks, &mut hook_events);
            }
        }
        Ok(None) => {}
        Err(_) => list.unreadable.push(format!("{layer}/config.toml")),
    }
    match read(&home, "hooks.json").and_then(|text| {
        text.map(|text| serde_json::from_str::<Value>(&text))
            .transpose()
            .map_err(Into::into)
    }) {
        Ok(Some(hooks)) => events(&hooks["hooks"], &mut hook_events),
        Ok(None) => {}
        Err(_) => list.unreadable.push(format!("{layer}/hooks.json")),
    }
    list.entries.extend(
        hook_events
            .into_iter()
            .map(|event| new(Kind::Hook, &event, workspace, true)),
    );
}

pub(super) fn inspect(home: &Path, projects: &[PathBuf]) -> Checklist {
    let mut list = Checklist::default();
    inspect_layer(home, None, &mut list);
    for (index, project) in projects.iter().enumerate() {
        let root = project.join(".codex");
        if root.canonicalize().is_ok_and(|path| path == root) {
            inspect_layer(&root, Some(index), &mut list);
        }
    }
    list.entries.sort_by(|a, b| {
        (a.workspace, a.kind, &a.name, &a.marketplace).cmp(&(
            b.workspace,
            b.kind,
            &b.name,
            &b.marketplace,
        ))
    });
    list
}

fn claude_marketplace_source(entry: &Value) -> Option<String> {
    let source = entry.get("source")?;
    if let Some(kind) = source.get("source").and_then(Value::as_str) {
        if kind == "github" {
            let repo = source.get("repo").and_then(Value::as_str)?;
            return github_marketplace_source(&format!("https://github.com/{repo}"));
        }
        if kind == "git" {
            return source
                .get("url")
                .and_then(Value::as_str)
                .and_then(github_marketplace_source);
        }
    }
    None
}

fn claude_mcp_entries(
    servers: &serde_json::Map<String, Value>,
    workspace: Option<usize>,
    list: &mut Checklist,
) {
    for (name, server) in servers {
        let Some(entry) = server.as_object() else {
            continue;
        };
        if !identifier(name) {
            continue;
        }
        let mut item = new(
            Kind::Mcp,
            name,
            workspace,
            entry
                .get("disabled")
                .and_then(Value::as_bool)
                .map_or(true, |disabled| !disabled),
        );
        let transport_type = entry.get("type").and_then(Value::as_str);
        item.transport =
            if matches!(transport_type, Some("http" | "sse")) || entry.get("url").is_some() {
                Some(Transport::Http)
            } else if transport_type == Some("stdio") || entry.get("command").is_some() {
                Some(Transport::Stdio)
            } else {
                None
            };
        let mut names = BTreeSet::new();
        if let Some(env) = entry.get("env").and_then(Value::as_object) {
            for key in env.keys() {
                if identifier(key) {
                    names.insert(key.to_owned());
                }
            }
        }
        item.environment = names.into_iter().collect();
        list.entries.push(item);
    }
}

fn inspect_claude_layer(
    home: &Path,
    user_config: Option<&Path>,
    workspace: Option<usize>,
    list: &mut Checklist,
) {
    let Ok(home) = home.canonicalize() else {
        return;
    };
    let layer = workspace.map_or("user".to_owned(), |index| format!("workspace/{index}"));
    let mut hook_events = BTreeSet::new();
    let mut seen_plugins = BTreeSet::new();

    let known_markets: serde_json::Map<String, Value> = if workspace.is_none() {
        read(&home, "plugins/known_marketplaces.json")
            .ok()
            .flatten()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|val| val.as_object().cloned())
            .unwrap_or_default()
    } else {
        serde_json::Map::new()
    };

    let installed_versions: std::collections::BTreeMap<String, Option<String>> =
        if workspace.is_none() {
            match read(&home, "plugins/installed_plugins.json").and_then(|text| {
                text.map(|text| serde_json::from_str::<Value>(&text))
                    .transpose()
                    .map_err(Into::into)
            }) {
                Ok(Some(value)) => value
                    .get("plugins")
                    .and_then(Value::as_object)
                    .map(|plugins| {
                        plugins
                            .iter()
                            .map(|(id, entries)| {
                                let version = entries
                                    .as_array()
                                    .and_then(|arr| arr.first())
                                    .and_then(|entry| entry.get("version"))
                                    .and_then(Value::as_str)
                                    .filter(|v| *v == "local" || semver::Version::parse(v).is_ok())
                                    .map(str::to_owned);
                                (id.clone(), version)
                            })
                            .collect()
                    })
                    .unwrap_or_default(),
                Ok(None) => Default::default(),
                Err(_) => {
                    list.unreadable
                        .push(format!("{layer}/plugins/installed_plugins.json"));
                    Default::default()
                }
            }
        } else {
            Default::default()
        };

    let push_plugin =
        |id: &str, enabled: bool, list: &mut Checklist, seen: &mut BTreeSet<String>| {
            let Some((plugin, market)) = id.split_once('@') else {
                return;
            };
            if !identifier(plugin) || !identifier(market) || !seen.insert(id.to_owned()) {
                return;
            }
            let mut item = new(Kind::Plugin, plugin, workspace, enabled);
            item.marketplace = Some(market.to_owned());
            item.marketplace_source = known_markets
                .get(market)
                .and_then(claude_marketplace_source);
            if workspace.is_none() {
                item.version = installed_versions.get(id).cloned().flatten();
            }
            list.entries.push(item);
        };

    match read(&home, "settings.json").and_then(|text| {
        text.map(|text| serde_json::from_str::<Value>(&text))
            .transpose()
            .map_err(Into::into)
    }) {
        Ok(Some(settings)) => {
            if let Some(enabled) = settings.get("enabledPlugins").and_then(Value::as_object) {
                for (id, value) in enabled {
                    push_plugin(id, value.as_bool().unwrap_or(true), list, &mut seen_plugins);
                }
            }
            if let Some(hooks) = settings.get("hooks").and_then(Value::as_object) {
                for (name, handlers) in hooks {
                    if identifier(name)
                        && handlers
                            .as_array()
                            .is_some_and(|handlers| !handlers.is_empty())
                    {
                        hook_events.insert(name.to_owned());
                    }
                }
            }
        }
        Ok(None) => {}
        Err(_) => list.unreadable.push(format!("{layer}/settings.json")),
    }

    if workspace.is_none() {
        for id in installed_versions.keys() {
            push_plugin(id, true, list, &mut seen_plugins);
        }
        if let Some(config_path) = user_config {
            if let Ok(parent) = config_path
                .parent()
                .ok_or("")
                .and_then(|p| p.canonicalize().map_err(|_| ""))
            {
                if let Some(file_name) = config_path.file_name().and_then(|n| n.to_str()) {
                    match read(&parent, file_name).and_then(|text| {
                        text.map(|text| serde_json::from_str::<Value>(&text))
                            .transpose()
                            .map_err(Into::into)
                    }) {
                        Ok(Some(config)) => {
                            if let Some(servers) =
                                config.get("mcpServers").and_then(Value::as_object)
                            {
                                claude_mcp_entries(servers, None, list);
                            }
                        }
                        Ok(None) => {}
                        Err(_) => list.unreadable.push("user/.claude.json".to_owned()),
                    }
                }
            }
        }
    }

    list.entries.extend(
        hook_events
            .into_iter()
            .map(|event| new(Kind::Hook, &event, workspace, true)),
    );
}

pub(super) fn inspect_claude(home: &Path, user_config: &Path, projects: &[PathBuf]) -> Checklist {
    let mut list = Checklist::default();
    inspect_claude_layer(home, Some(user_config), None, &mut list);
    for (index, project) in projects.iter().enumerate() {
        let root = project.join(".claude");
        if root.canonicalize().is_ok_and(|path| path == root) {
            inspect_claude_layer(&root, None, Some(index), &mut list);
        }
        if let Ok(project_root) = project.canonicalize() {
            match read(&project_root, ".mcp.json").and_then(|text| {
                text.map(|text| serde_json::from_str::<Value>(&text))
                    .transpose()
                    .map_err(Into::into)
            }) {
                Ok(Some(mcp)) => {
                    if let Some(servers) = mcp.get("mcpServers").and_then(Value::as_object) {
                        claude_mcp_entries(servers, Some(index), &mut list);
                    }
                }
                Ok(None) => {}
                Err(_) => list.unreadable.push(format!("workspace/{index}/.mcp.json")),
            }
        }
    }
    list.entries.sort_by(|a, b| {
        (a.workspace, a.kind, &a.name, &a.marketplace).cmp(&(
            b.workspace,
            b.kind,
            &b.name,
            &b.marketplace,
        ))
    });
    list
}

pub fn dependency_inventory(roots: super::Roots, projects: Vec<PathBuf>) -> Result<Value> {
    dependency_inventory_for(roots, super::Agent::Codex, projects)
}

pub fn dependency_inventory_for(
    roots: super::Roots,
    agent: super::Agent,
    projects: Vec<PathBuf>,
) -> Result<Value> {
    let projects = projects
        .into_iter()
        .map(fs::canonicalize)
        .collect::<std::io::Result<Vec<_>>>()?;
    let list = match agent {
        super::Agent::Codex => inspect(&roots.codex, &projects),
        super::Agent::ClaudeCode => {
            inspect_claude(&roots.claude, &roots.claude_user_config, &projects)
        }
    };
    Ok(serde_json::to_value(list)?)
}

pub(super) fn decode(reader: impl Read) -> Result<Checklist> {
    let list: Checklist = serde_json::from_reader(reader.take(LIMIT + 1))?;
    if list.entries.iter().any(|item| {
        !identifier(&item.name)
            || item
                .marketplace
                .as_deref()
                .is_some_and(|value| !identifier(value))
            || item.marketplace_source.as_deref().is_some_and(|value| {
                item.kind != Kind::Plugin
                    || github_marketplace_source(value).as_deref() != Some(value)
            })
            || item
                .version
                .as_deref()
                .is_some_and(|value| value != "local" && semver::Version::parse(value).is_err())
            || item.environment.iter().any(|name| !identifier(name))
    }) || list.unreadable.iter().any(|value| {
        let parts = value.split('/').collect::<Vec<_>>();
        match parts.as_slice() {
            ["user", "config.toml" | "hooks.json" | "settings.json" | ".claude.json"] => false,
            ["user", "plugins", "installed_plugins.json"] => false,
            ["workspace", index, "config.toml" | "hooks.json" | "settings.json" | ".mcp.json"] => {
                index.parse::<usize>().is_err()
            }
            _ => true,
        }
    }) {
        return Err("Invalid Codex dependency checklist".into());
    }
    Ok(list)
}

pub fn check_reconnection(dest: PathBuf) -> Result<Value> {
    let dest = dest.canonicalize()?;
    let report = super::load_restore_report(&dest)?;
    let Ok(checklist) = disk_file(&dest, FILE) else {
        return Ok(serde_json::json!({"items": [], "unreadable": []}));
    };
    let expected = decode(File::open(checklist)?)?;
    let is_claude = report["agent"].as_str() == Some("claude-code");
    let home = dest.join(if is_claude { "claude" } else { "codex" });
    if home.canonicalize()? != home {
        return Err("Choose a restore folder created by ThreadTote".into());
    }
    let mut found = Checklist::default();
    if is_claude {
        let user_config = home.join(".claude.json");
        inspect_claude_layer(&home, Some(&user_config), None, &mut found);
        for (index, _) in report["workspaces"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            if let Ok(project) = super::restored_project_directory(&dest, index) {
                let path = project.join(".claude");
                if path.canonicalize().is_ok_and(|actual| actual == path) {
                    inspect_claude_layer(&path, None, Some(index), &mut found);
                }
                if let Ok(Some(mcp)) = read(&project, ".mcp.json").and_then(|text| {
                    text.map(|text| serde_json::from_str::<Value>(&text))
                        .transpose()
                        .map_err(Into::into)
                }) {
                    if let Some(servers) = mcp.get("mcpServers").and_then(Value::as_object) {
                        claude_mcp_entries(servers, Some(index), &mut found);
                    }
                }
            }
        }
    } else {
        inspect_layer(&home, None, &mut found);
        for (index, _) in report["workspaces"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            if let Ok(project) = super::restored_project_directory(&dest, index) {
                let path = project.join(".codex");
                if path.canonicalize().is_ok_and(|actual| actual == path) {
                    inspect_layer(&path, Some(index), &mut found);
                }
            }
        }
    }
    let items = expected
        .entries
        .iter()
        .map(|entry| {
            let matches = found.entries.iter().find(|item| {
                item.kind == entry.kind
                    && item.name == entry.name
                    && item.workspace == entry.workspace
                    && item.marketplace == entry.marketplace
            });
            let status = match matches {
                _ if !entry.enabled => "disabled_at_source",
                Some(item) if !item.enabled => "disabled_at_destination",
                Some(item) if entry.kind == Kind::Plugin && item.version.is_some() => "installed",
                Some(_) if entry.kind == Kind::Hook => "review_hook",
                Some(_) => "configured",
                None => "needs_setup",
            };
            serde_json::json!({"entry": entry, "status": status})
        })
        .collect::<Vec<_>>();
    Ok(serde_json::json!({
        "items": items,
        "unreadable": found.unreadable,
        "codex_home": path_name(&home)?,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspects_claude_plugins_mcp_and_hooks_without_secret_values() {
        let dir = tempfile::tempdir().unwrap();
        let claude = dir.path().join(".claude");
        fs::create_dir_all(claude.join("plugins")).unwrap();
        fs::write(
            claude.join("settings.json"),
            serde_json::json!({
                "enabledPlugins": {
                    "figma@claude-plugins-official": true,
                    "disabled-plug@custom-market": false
                },
                "hooks": {
                    "PreToolUse": [{"matcher": "Bash", "hooks": []}]
                }
            })
            .to_string(),
        )
        .unwrap();
        fs::write(
            claude.join("plugins/installed_plugins.json"),
            serde_json::json!({
                "version": 2,
                "plugins": {
                    "figma@claude-plugins-official": [{"version": "1.2.3"}]
                }
            })
            .to_string(),
        )
        .unwrap();
        fs::write(
            claude.join("plugins/known_marketplaces.json"),
            serde_json::json!({
                "claude-plugins-official": {
                    "source": {"source": "github", "repo": "anthropics/claude-plugins-official"}
                }
            })
            .to_string(),
        )
        .unwrap();
        let user_config = dir.path().join(".claude.json");
        fs::write(
            &user_config,
            serde_json::json!({
                "mcpServers": {
                    "github": {
                        "type": "http",
                        "url": "https://api.githubcopilot.com/mcp",
                        "env": {"GITHUB_TOKEN": "ghp_super_secret"}
                    }
                }
            })
            .to_string(),
        )
        .unwrap();

        let list = inspect_claude(&claude, &user_config, &[]);
        let encoded = serde_json::to_string(&list).unwrap();
        assert!(!encoded.contains("ghp_super_secret"));
        let decoded = decode(encoded.as_bytes()).unwrap();
        assert_eq!(decoded.entries.len(), 4);
        assert!(decoded.entries.iter().any(|item| {
            item.kind == Kind::Plugin
                && item.name == "figma"
                && item.marketplace.as_deref() == Some("claude-plugins-official")
                && item.marketplace_source.as_deref()
                    == Some("https://github.com/anthropics/claude-plugins-official")
                && item.version.as_deref() == Some("1.2.3")
                && item.enabled
        }));
        assert!(decoded.entries.iter().any(|item| {
            item.kind == Kind::Mcp
                && item.name == "github"
                && item.environment == vec!["GITHUB_TOKEN".to_owned()]
        }));
        assert!(decoded
            .entries
            .iter()
            .any(|item| item.kind == Kind::Hook && item.name == "PreToolUse"));
    }
}
