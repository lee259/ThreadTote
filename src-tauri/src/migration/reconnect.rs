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
        let version = content["version"].as_str().filter(|version| semver::Version::parse(version).is_ok());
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

pub fn dependency_inventory(roots: super::Roots, projects: Vec<PathBuf>) -> Result<Value> {
    let projects = projects
        .into_iter()
        .map(fs::canonicalize)
        .collect::<std::io::Result<Vec<_>>>()?;
    Ok(serde_json::to_value(inspect(&roots.codex, &projects))?)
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
            ["user", "config.toml" | "hooks.json"] => false,
            ["workspace", index, "config.toml" | "hooks.json"] => index.parse::<usize>().is_err(),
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
    let home = dest.join("codex");
    if home.canonicalize()? != home {
        return Err("Choose a restore folder created by ThreadTote".into());
    }
    let mut found = Checklist::default();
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
    Ok(
        serde_json::json!({"items": items, "unreadable": found.unreadable, "codex_home": path_name(&home)?}),
    )
}
