//! Publish workspace identity, never a repository or working diff implicitly.
pub mod batch;
mod changes;
mod discovery;
mod restore;

use super::{
    config_path, decrypt_bytes, encrypt_bytes, logical_key, paths, read_state, sanitize_device_id,
    sha256_hex,
    state::{lock_state, save_state, LocalSyncState},
    state_path, transport, AutoSyncConfig, DeviceIndex, LocalSyncFile, SyncTransport,
};
use crate::{
    agents::Roots,
    migration::{git_path_name, sync_session_cwd, workspace_git},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(super) struct Catalog {
    digest: String,
    recipient_id: Option<String>,
    versions: BTreeSet<String>,
    encrypted: bool,
    data: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct ChangeRef {
    recipient_id: Option<String>,
    digest: String,
    encrypted: bool,
    bytes: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Project {
    source: String,
    origin: Option<String>,
    branch: String,
    head: String,
    sessions: BTreeSet<String>,
}

fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
    String::from_utf8(workspace_git(repo, args).map_err(|e| e.to_string())?)
        .map(|s| s.trim_end().to_owned())
        .map_err(|e| e.to_string())
}

// Earlier readers reject the entire catalog if origin contains HTTP.
// Keep that field empty for them while authenticating the extension inside
// the same digest and optional encryption envelope.
#[derive(Serialize, Deserialize)]
struct CatalogProject {
    #[serde(flatten)]
    project: Project,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    http_origin: Option<String>,
}

impl From<Project> for CatalogProject {
    fn from(mut project: Project) -> Self {
        let http_origin = project.origin.take_if(|s| s.starts_with("http://"));
        Self {
            project,
            http_origin,
        }
    }
}

fn origin(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.chars().any(|c| c.is_control() || c.is_whitespace()) || raw.contains(['?', '#', '\\']) {
        return None;
    }
    let scp = raw.strip_prefix("git@").and_then(|s| s.split_once(':'));
    let mut url = match scp {
        Some((host, path)) => url::Url::parse(&format!("ssh://git@{host}/{path}")).ok()?,
        None => url::Url::parse(raw).ok()?,
    };
    if !matches!(url.scheme(), "https" | "http" | "ssh")
        || !url.has_host()
        || url.path().trim_matches('/').is_empty()
        || url.host_str().is_some_and(|host| host.starts_with('-'))
    {
        return None;
    }
    url.set_password(None).ok()?;
    if matches!(url.scheme(), "http" | "https") {
        url.set_username("").ok()?;
    } else if !matches!(url.username(), "" | "git") {
        return None;
    }
    if !url
        .path()
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"/_.-~".contains(&b))
    {
        return None;
    }
    if scp.is_some() {
        return Some(format!(
            "git@{}:{}",
            url.host_str()?,
            url.path().trim_start_matches('/')
        ));
    }
    Some(url.to_string())
}

fn identity(remote: &str) -> Option<String> {
    let safe = origin(remote)?;
    let target =
        if let Some((host, path)) = safe.strip_prefix("git@").and_then(|s| s.split_once(':')) {
            format!("{}/{path}", host.to_ascii_lowercase())
        } else {
            let url = url::Url::parse(&safe).ok()?;
            let host = url.host_str()?.to_ascii_lowercase();
            let port = url
                .port()
                .filter(|p| url.scheme() != "ssh" || *p != 22)
                .map(|p| format!(":{p}"))
                .unwrap_or_default();
            format!("{host}{port}{}", url.path())
        };
    Some(
        target
            .trim_end_matches('/')
            .trim_end_matches(".git")
            .to_owned(),
    )
}

impl Project {
    fn read(repo: &Path) -> Result<Self, String> {
        discovery::read(repo, false)
    }

    // Before HTTP support these projects were serialized without an origin.
    // Keep the real identity for new approvals, and only probe the old key
    // for a verified upgrade, never for a switch between two known remotes.
    fn before_http(&self) -> Option<Self> {
        self.origin
            .as_deref()?
            .starts_with("http://")
            .then(|| Self {
                origin: None,
                sessions: BTreeSet::new(),
                source: self.source.clone(),
                branch: self.branch.clone(),
                head: self.head.clone(),
            })
    }

    fn id(&self) -> String {
        sha256_hex(&serde_json::to_vec(&(&self.source, &self.origin)).unwrap())
    }
    fn version(&self) -> String {
        sha256_hex(&serde_json::to_vec(&(self.id(), &self.head, &self.branch)).unwrap())
    }
    fn key(&self) -> Option<String> {
        self.origin.as_deref().and_then(identity)
    }
}

pub(super) fn discover(
    files: &[LocalSyncFile],
    cancel: &AtomicBool,
) -> Result<Vec<Project>, String> {
    let mut roots = BTreeMap::new();
    let mut projects = BTreeMap::<PathBuf, Option<Project>>::new();
    for (agent, cat, name, path) in files {
        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        if cat != "sessions" {
            continue;
        }
        let Some(cwd) = sync_session_cwd(*agent, path, name) else {
            continue;
        };
        if cwd.starts_with("//") || cwd.starts_with(r"\\") {
            continue;
        }
        let Some(repo) = roots
            .entry(cwd.clone())
            .or_insert_with(|| discovery::root(&cwd))
        else {
            continue;
        };
        if let Some(project) = projects
            .entry(repo.clone())
            .or_insert_with(|| discovery::read(repo, true).ok())
        {
            project.sessions.insert(logical_key(*agent, cat, name));
        }
    }
    Ok(projects
        .into_values()
        .flatten()
        .filter(|project| {
            crate::agents::split_absolute(&project.source)
                .is_some_and(|(_, parts)| !parts.is_empty())
                && !project.source.chars().any(char::is_control)
        })
        .collect())
}

fn recipient(config: &AutoSyncConfig) -> Option<&str> {
    config
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn decode(bytes: Vec<u8>, encrypted: bool, config: &AutoSyncConfig) -> Result<Vec<u8>, String> {
    if encrypted {
        decrypt_bytes(
            &bytes,
            config
                .identity
                .as_deref()
                .ok_or("Remote sync files are encrypted. Configure your private key path first.")?,
        )
    } else {
        Ok(bytes)
    }
}

fn projects(index: &DeviceIndex, config: &AutoSyncConfig) -> Result<Vec<Project>, String> {
    let Some(c) = &index.workspaces else {
        return Ok(vec![]);
    };
    let raw = decode(
        STANDARD.decode(&c.data).map_err(|e| e.to_string())?,
        c.encrypted,
        config,
    )?;
    if sha256_hex(&raw) != c.digest {
        return Err("Workspace metadata failed verification.".into());
    }
    let entries: Vec<CatalogProject> = serde_json::from_slice(&raw).map_err(|e| e.to_string())?;
    let mut list = Vec::with_capacity(entries.len());
    for CatalogProject {
        mut project,
        http_origin,
    } in entries
    {
        if let Some(http) = http_origin {
            if project.origin.is_some() || !http.starts_with("http://") {
                return Err("Invalid workspace metadata.".into());
            }
            project.origin = Some(http);
        }
        list.push(project);
    }
    let mut sources = BTreeSet::new();
    for p in &mut list {
        if !sources.insert(p.source.clone()) {
            return Err("Invalid workspace metadata.".into());
        }
        if crate::agents::split_absolute(&p.source).is_none_or(|(_, parts)| {
            parts.is_empty() || parts.iter().any(|part| matches!(*part, "." | ".."))
        }) || p.source.chars().any(char::is_control)
            || p.branch.chars().any(char::is_control)
            || !matches!(p.head.len(), 40 | 64)
            || !p.head.bytes().all(|b| b.is_ascii_hexdigit())
            || p.origin
                .as_ref()
                .is_some_and(|s| origin(s).as_ref() != Some(s))
        {
            return Err("Invalid workspace metadata.".into());
        }
        p.sessions.retain(|k| {
            index
                .files
                .get(k)
                .is_some_and(|f| f.category == "sessions" && config.agents.contains(&f.agent))
        });
    }
    list.retain(|p| !p.sessions.is_empty());
    Ok(list)
}

// The overview only needs the published association, never a second Git scan.
pub(super) fn shared_origins(
    index: &DeviceIndex,
    config: &AutoSyncConfig,
) -> Option<BTreeMap<String, bool>> {
    projects(index, config).ok().map(|list| {
        list.into_iter()
            .map(|p| (p.source, p.origin.is_some()))
            .collect()
    })
}

pub(super) fn linked_sessions(
    index: &DeviceIndex,
    config: &AutoSyncConfig,
) -> Result<BTreeSet<String>, String> {
    Ok(projects(index, config)?
        .into_iter()
        .flat_map(|p| p.sessions)
        .collect())
}

pub(super) fn update_catalog(
    index: &mut DeviceIndex,
    mut list: Vec<Project>,
    config: &AutoSyncConfig,
    selected: bool,
) -> Result<(), String> {
    if selected {
        // A partial export must not discard other workspace links. An encrypt-only
        // sender can leave its existing sealed catalog intact until a full sync.
        let Ok(old) = projects(index, config) else {
            return Ok(());
        };
        let reassigned: BTreeSet<_> = list
            .iter()
            .flat_map(|p| p.sessions.iter().cloned())
            .collect();
        for mut p in old {
            p.sessions.retain(|k| !reassigned.contains(k));
            if let Some(current) = list.iter_mut().find(|w| w.source == p.source) {
                if current.origin == p.origin
                    || (p.origin.is_none() && current.before_http().is_some())
                {
                    current.sessions.extend(p.sessions);
                }
            } else {
                list.push(p);
            }
        }
    }
    for p in &mut list {
        p.sessions.retain(|k| index.files.contains_key(k));
    }
    list.retain(|w| !w.sessions.is_empty());
    list.sort_by(|a, b| a.source.cmp(&b.source));
    if list.is_empty() {
        index.workspaces = None;
        index.changes.clear();
        return Ok(());
    }
    // Version hashes bind source, branch and exact commit. Never carry a
    // patch to a different base, remote or encryption recipient.
    if let Some(old) = &index.workspaces {
        for project in &list {
            if let Some(legacy) = project.before_http() {
                let before = legacy.version();
                if old.versions.contains(&before) {
                    if let Some(snapshot) = index.changes.remove(&before) {
                        index.changes.entry(project.version()).or_insert(snapshot);
                    }
                }
            }
        }
    }
    let versions: BTreeSet<_> = list.iter().map(Project::version).collect();
    let entries: Vec<_> = list.into_iter().map(CatalogProject::from).collect();
    let raw = serde_json::to_vec(&entries).map_err(|e| e.to_string())?;
    let dest = recipient(config);
    let digest = sha256_hex(&raw);
    let recipient_id = dest.map(|key| sha256_hex(key.as_bytes()));
    index.changes.retain(|version, change| {
        versions.contains(version) && change.recipient_id == recipient_id
    });
    if index.workspaces.as_ref().is_some_and(|old| {
        old.digest == digest && old.recipient_id == recipient_id && old.versions == versions
    }) {
        return Ok(());
    }
    let bytes = if let Some(key) = dest {
        encrypt_bytes(&raw, key)?
    } else {
        raw
    };
    index.workspaces = Some(Catalog {
        digest,
        recipient_id,
        versions,
        encrypted: dest.is_some(),
        data: STANDARD.encode(bytes),
    });
    Ok(())
}

fn link_key(config: &AutoSyncConfig, device: &str, p: &Project) -> String {
    sha256_hex(&serde_json::to_vec(&(&config.transport, device, p.id())).unwrap())
}

fn candidate(path: &Path) -> Option<Project> {
    if !path.join(".git").exists() {
        return None;
    }
    Project::read(&path.canonicalize().ok()?).ok()
}

fn matches(p: &Project, local: &Project) -> bool {
    match p.key() {
        Some(key) => local.key().as_ref() == Some(&key),
        None => p.head == local.head,
    }
}

fn matching(
    home: &Path,
    index: &DeviceIndex,
    p: &Project,
    config: &AutoSyncConfig,
    state: &LocalSyncState,
    device: &str,
    locals: &[Project],
) -> Option<Project> {
    if let Some(root) = state.workspace_links.get(&link_key(config, device, p)) {
        return candidate(root).filter(|l| matches(p, l));
    }
    if let Some(old) = p.before_http() {
        if let Some(path) = state.workspace_links.get(&link_key(config, device, &old)) {
            if let Some(local) = candidate(path) {
                if matches(p, &local) || (local.origin.is_none() && local.head == p.head) {
                    return Some(local);
                }
            }
        }
    }
    let key = p.key()?;
    let mappings = paths::build_path_mappings(config, index.home_dir.as_deref(), home);
    if let Some(path) = paths::remap_path_string(&p.source, &mappings) {
        let path = Path::new(&path);
        if path.is_absolute()
            && !path
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
            && (path.starts_with(paths::trim_trailing_separator(&home.to_string_lossy()))
                || config.path_mappings.iter().any(|m| {
                    !m.local_prefix.trim().is_empty()
                        && path.starts_with(paths::trim_trailing_separator(&m.local_prefix))
                }))
        {
            if let Some(repo) = candidate(path).filter(|l| matches(p, l)) {
                return Some(repo);
            }
        }
    }
    let mut candidates = locals.iter().filter(|l| l.key().as_ref() == Some(&key));
    let first = candidates.next()?;
    candidates.next().is_none().then(|| first.clone())
}

pub(super) fn local(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
) -> Result<Vec<Project>, String> {
    let files = super::collect_local_files(roots, &config.agents, &DeviceIndex::default(), None)?;
    let mut projects = discover(&files, &AtomicBool::new(false))?;
    for repo in [
        home.join("Projects"),
        home.join("Desktop/project"),
        home.join("Desktop/Projects"),
        home.join("Desktop/项目"),
        home.join("Documents/GitHub"),
        home.join("source/repos"),
        home.join("src"),
        home.join("repos"),
    ] {
        if repo.is_dir() {
            scan(&repo, &mut projects, 3);
        }
    }
    Ok(projects)
}

fn scan(root: &Path, projects: &mut Vec<Project>, depth: usize) {
    let mut known: BTreeSet<_> = projects.iter().map(|p| p.source.clone()).collect();
    let mut walk = walkdir::WalkDir::new(root)
        .max_depth(depth)
        .follow_links(false)
        .into_iter();
    while let Some(entry) = walk.next() {
        let Ok(entry) = entry else {
            continue;
        };
        if !entry.file_type().is_dir() {
            continue;
        }
        if entry.depth() > 0
            && (entry.file_name().to_string_lossy().starts_with('.')
                || matches!(
                    entry.file_name().to_str(),
                    Some("node_modules" | "target" | "dist")
                ))
        {
            walk.skip_current_dir();
            continue;
        }
        if entry.path().join(".git").exists() {
            walk.skip_current_dir();
            let Ok(path) = entry.path().canonicalize() else {
                continue;
            };
            if git_path_name(&path).is_ok_and(|name| known.contains(&name)) {
                continue;
            }
            if let Ok(repo) = discovery::read(&path, true) {
                if known.insert(repo.source.clone()) {
                    projects.push(repo);
                }
            }
        }
    }
}

pub(super) struct Bindings {
    pub paths: Vec<(String, String)>,
    pub previous_paths: Vec<(String, String)>,
    pub targets: BTreeMap<String, String>,
}

pub(super) fn mappings(
    home: &Path,
    roots: &Roots,
    device: &str,
    index: &DeviceIndex,
    config: &AutoSyncConfig,
    state: &LocalSyncState,
    locals: &mut Option<Vec<Project>>,
) -> Result<Bindings, String> {
    map_projects(home, roots, device, index, config, state, locals, None)
}

// The overview already visits each peer and resolves checkout mappings.
// Return the same verified associations without a second scan or Git fetch.
pub(super) fn map_projects(
    home: &Path,
    roots: &Roots,
    device: &str,
    index: &DeviceIndex,
    config: &AutoSyncConfig,
    state: &LocalSyncState,
    locals: &mut Option<Vec<Project>>,
    mut summaries: Option<&mut Vec<Value>>,
) -> Result<Bindings, String> {
    let mut values = paths::build_path_mappings(config, index.home_dir.as_deref(), home);
    let mut targets = BTreeMap::new();
    let mut previous_paths = values.clone();
    for p in projects(index, config)? {
        // Explicit links and mapped checkouts need no profile-wide discovery.
        let mut repo = matching(
            home,
            index,
            &p,
            config,
            state,
            device,
            locals.as_deref().unwrap_or_default(),
        );
        if repo.is_none()
            && locals.is_none()
            && p.key().is_some()
            && !state
                .workspace_links
                .contains_key(&link_key(config, device, &p))
        {
            let discovered = local(home, roots, config)?;
            repo = matching(home, index, &p, config, state, device, &discovered);
            *locals = Some(discovered);
        }
        if let Some(rows) = summaries.as_mut() {
            let mut summary = peer_summary(config, device, index, &p, repo.as_ref());
            summary["session_keys"] = json!(p.sessions);
            summary["memory_prefix"] = json!(format!(
                "projects/{}/memory/",
                crate::agents::claude::project_key(&p.source)
            ));
            rows.push(summary);
        }
        if let Some(repo) = repo {
            if let Some(old) = p
                .sessions
                .iter()
                .find_map(|key| state.applied_workspaces.get(&format!("{device}:{key}")))
            {
                previous_paths.insert(0, (p.source.clone(), old.clone()));
            }
            for key in &p.sessions {
                targets.insert(key.clone(), repo.source.clone());
            }
            let memory_prefix = format!(
                "projects/{}/memory/",
                crate::agents::claude::project_key(&p.source)
            );
            for (key, file) in &index.files {
                if file.category == "memories" && file.relative_path.starts_with(&memory_prefix) {
                    targets.insert(key.clone(), repo.source.clone());
                }
            }
            values.insert(0, (p.source, repo.source));
        }
    }
    values.sort_by_key(|m| std::cmp::Reverse(m.0.len()));
    previous_paths.sort_by_key(|m| std::cmp::Reverse(m.0.len()));
    Ok(Bindings {
        paths: values,
        previous_paths,
        targets,
    })
}

#[derive(Deserialize, Debug)]
#[serde(tag = "action", rename_all = "snake_case")]
#[cfg_attr(feature = "cli", derive(clap::Subcommand))]
pub enum Request {
    /// Choose whether to include repository metadata on subsequent pushes.
    Configure {
        #[cfg_attr(feature="cli",arg(long,action=clap::ArgAction::Set))]
        enabled: bool,
    },
    /// List local and remote workspaces, optionally searching another projects directory.
    List {
        #[cfg_attr(feature = "cli", arg(long))]
        search: Option<PathBuf>,
    },
    /// Read only repositories tied to local sessions, without a remote check.
    #[cfg_attr(feature = "cli", command(skip))]
    Local,
    /// Preview tracked modifications and explicitly selected untracked paths.
    Preview {
        root: PathBuf,
        #[serde(default)]
        #[cfg_attr(feature = "cli", arg(long = "include"))]
        include: Vec<String>,
    },
    /// Publish the exact changes approved in Preview.
    Share {
        root: PathBuf,
        #[cfg_attr(feature = "cli", arg(long))]
        plan: String,
        #[serde(default)]
        #[cfg_attr(feature = "cli", arg(long = "include"))]
        include: Vec<String>,
    },
    /// Associate an existing checkout without switching branches or writing code.
    Link {
        device: String,
        token: String,
        path: PathBuf,
    },
    /// Create an isolated checkout and optionally restore the shared changes.
    Clone {
        device: String,
        token: String,
        path: PathBuf,
        #[cfg_attr(feature = "cli", arg(long))]
        from: Option<PathBuf>,
        #[serde(default)]
        #[cfg_attr(feature = "cli", arg(long))]
        changes: bool,
    },
}

fn token(config: &AutoSyncConfig, device: &str, p: &Project, index: &DeviceIndex) -> String {
    sha256_hex(
        &serde_json::to_vec(&(
            &config.transport,
            device,
            p,
            index.changes.get(&p.version()),
        ))
        .unwrap(),
    )
}

fn peer_summary(
    config: &AutoSyncConfig,
    device: &str,
    index: &DeviceIndex,
    project: &Project,
    found: Option<&Project>,
) -> Value {
    json!({
        "device": device, "token": token(config, device, project, index),
        "source": project.source, "origin": project.origin, "branch": project.branch, "head": project.head,
        "sessions": project.sessions.len(), "matched": found.map(|p| &p.source),
        "local_head": found.map(|p| &p.head),
        "changes": index.changes.get(&project.version()).map(|c| c.bytes),
    })
}

fn local_summaries(locals: &[Project]) -> Vec<Value> {
    locals
        .iter()
        .filter(|p| !p.sessions.is_empty())
        .map(|p| {
            json!({
                "source": p.source, "origin": p.origin, "branch": p.branch,
                "head": p.head, "sessions": p.sessions.len()
            })
        })
        .collect()
}

fn list(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
    search: Option<PathBuf>,
) -> Result<Value, String> {
    let mut locals = local(home, roots, config)?;
    let mine = local_summaries(&locals);
    if let Some(dir) = search {
        if !dir.is_dir() {
            return Err("Choose an existing projects folder.".into());
        }
        scan(&dir, &mut locals, 5);
    }
    let state = read_state(&state_path(&config_path(home)))?;
    let mut remote = Vec::new();
    let mut legacy = Vec::new();
    let remote_result = super::incoming::visit_peers(home, config, |device, index| {
        if index.workspaces.is_none() {
            legacy.push(device.clone());
        }
        for project in projects(&index, config)? {
            let found = matching(home, &index, &project, config, &state, &device, &locals);
            remote.push(peer_summary(
                config,
                &device,
                &index,
                &project,
                found.as_ref(),
            ));
        }
        Ok(())
    });
    Ok(
        json!({"enabled":config.shares_workspaces(),"local":mine,"remote":remote,"legacy":legacy,"remote_error":remote_result.err()}),
    )
}

pub fn execute(
    home: &Path,
    roots: &Roots,
    config: &AutoSyncConfig,
    request: Request,
) -> Result<Value, String> {
    if !config.has_destination() {
        return Err("Configure a sync destination first.".into());
    }
    let (device, approval, path, clone) = match request {
        Request::Configure { enabled } => {
            let _guard = lock_state(&state_path(&config_path(home)))?;
            let mut updated = config.clone();
            updated.share_workspaces = Some(enabled);
            super::save_config(home, &updated)?;
            return Ok(json!({"enabled":enabled}));
        }
        Request::List { search } => return list(home, roots, config, search),
        Request::Local => {
            let files =
                super::collect_local_files(roots, &config.agents, &DeviceIndex::default(), None)?;
            let projects = discover(&files, &AtomicBool::new(false))?;
            return Ok(json!({
                "enabled": config.shares_workspaces(), "local": local_summaries(&projects),
                "remote": [], "legacy": []
            }));
        }
        Request::Preview { root, include } => {
            return changes::publish(home, config, &root, &include, None)
        }
        Request::Share {
            root,
            include,
            plan,
        } => return changes::publish(home, config, &root, &include, Some(&plan)),
        Request::Link {
            device,
            token,
            path,
        } => (device, token, path, None),
        Request::Clone {
            device,
            token,
            path,
            from,
            changes,
        } => (device, token, path, Some((from, changes))),
    };
    if device.is_empty()
        || sanitize_device_id(&device) != device
        || device == sanitize_device_id(&config.device_id)
    {
        return Err("Invalid workspace device.".into());
    }
    let file = state_path(&config_path(home));
    let _state = lock_state(&file)?;
    let mut state = read_state(&file)?;
    // Linking a checkout or cloning the original remote needs only the
    // reviewed peer index. Open the transfer mirror only for a requested patch.
    let mirror = if matches!(clone, Some((_, true))) {
        Some(transport::open_sync_transport(
            home,
            &config.transport,
            &AtomicBool::new(false),
        )?)
    } else {
        None
    };
    let directory = mirror
        .as_ref()
        .map(|(dir, _)| dir.join("devices").join(&device));
    let index: DeviceIndex = if let Some(dir) = &directory {
        serde_json::from_slice(&fs::read(dir.join("index.json")).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?
    } else {
        let mut peer = None;
        super::incoming::visit_peers(home, config, |id, index| {
            if id == device {
                peer = Some(index);
            }
            Ok(())
        })?;
        peer.ok_or("Workspace changed. Refresh the workspace list.")?
    };
    let project = projects(&index, config)?
        .into_iter()
        .find(|p| token(config, &device, p, &index) == approval)
        .ok_or("Workspace changed. Refresh the workspace list.")?;
    let repo = if let Some((from, apply)) = clone {
        let patch = if apply {
            Some((
                directory.as_deref().ok_or("Invalid workspace device.")?,
                index
                    .changes
                    .get(&project.version())
                    .ok_or("No changes were shared for this commit.")?,
            ))
        } else {
            None
        };
        restore::clone(&project, &path, from.as_deref(), patch, config, home)?
    } else {
        let repo = candidate(&path).ok_or("Choose the root of an existing Git checkout.")?;
        if !matches(&project, &repo) {
            return Err("Repository identity does not match this workspace.".into());
        }
        path.canonicalize().map_err(|e| e.to_string())?
    };
    state
        .workspace_links
        .insert(link_key(config, &device, &project), repo.clone());
    save_state(&file, &state)
        .map_err(|e| format!("Could not save workspace link for {}: {e}", repo.display()))?;
    Ok(json!({"path":repo,"sessions":project.sessions.len()}))
}

#[cfg(test)]
mod tests;
