use age::x25519;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::{self, BufRead, BufReader, Read, Seek, Write},
    path::{Path, PathBuf},
};
use tempfile::{tempdir_in, tempfile, TempDir};
use unicode_normalization::UnicodeNormalization;
use walkdir::WalkDir;

mod bundle;
mod bundle_set;
mod claude;
mod claude_profile;
mod configuration;
mod continuation;
mod history;
mod item_preview;
mod linked_project;
mod memory;
mod reconnect;
mod references;
mod session_sync;
mod session_verification;
mod workspace;

pub use bundle::{bundle_encrypted, generate_key};
use bundle::{export_entry, export_recipient, Entry, Manifest, VerifiedBundle};
pub use bundle_set::{export_set, preview_export_set, preview_export_set_cancellable};
pub use configuration::{manage as manage_configuration, ConfigurationAction};
pub use continuation::restored_project_directory;
pub use history::{restore_history, rollback_sync};
pub use item_preview::{
    preview_item, preview_item_for, preview_item_with_options, PreviewCategory, PreviewOptions,
};
pub use memory::verify_restored_memories;
pub use reconnect::{check_reconnection, dependency_inventory, dependency_inventory_for};
pub use session_sync::{sync_sessions, sync_with_options, SyncOptions};
pub use session_verification::verify_restored_sessions;
use workspace::{
    git, restore_workspaces, snapshot_projects, workspace_prefix, Project, WorkspaceSnapshots,
};

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const SESSION_ROOTS: [&str; 2] = ["sessions", "archived_sessions"];
const ARTIFACT_ROOTS: [&str; 2] = ["attachments", "generated_images"];
const CODEX_ARCHIVE_ONLY_FORMAT: u32 = 7;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(feature = "cli", derive(clap::ValueEnum))]
#[serde(rename_all = "kebab-case")]
pub enum Agent {
    #[default]
    Codex,
    #[cfg_attr(feature = "cli", value(alias = "claude", alias = "claude_code"))]
    ClaudeCode,
}

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    #[serde(default)]
    pub agent: Agent,
    pub sessions: Vec<String>,
    pub artifacts: Vec<String>,
    pub skills: Vec<String>,
    pub guidance: bool,
    #[serde(default)]
    pub memories: Vec<String>,
    pub project: Option<PathBuf>,
    #[serde(default)]
    pub workspaces: Vec<PathBuf>,
    #[serde(default)]
    pub knowledge: Vec<PathBuf>,
    #[serde(default)]
    pub configuration: Vec<String>,
    #[serde(default)]
    pub include_dependencies: bool,
    #[serde(default)]
    pub dependencies: Option<Vec<String>>,
    pub project_files: Vec<String>,
}

#[derive(Clone)]
pub struct Roots {
    pub(crate) codex: PathBuf,
    pub(crate) skills: PathBuf,
    pub(crate) claude: PathBuf,
    pub(crate) claude_user_config: PathBuf,
}

impl Roots {
    pub fn new(home: &Path) -> Self {
        let claude_override = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from);
        Self {
            codex: env::var_os("CODEX_HOME").map_or_else(|| home.join(".codex"), PathBuf::from),
            skills: home.join(".agents/skills"),
            claude_user_config: claude_override
                .as_deref()
                .unwrap_or(home)
                .join(claude_profile::USER_CONFIG),
            claude: claude_override.unwrap_or_else(|| home.join(".claude")),
        }
    }

    pub fn with_overrides(mut self, codex: Option<PathBuf>, skills: Option<PathBuf>) -> Self {
        if let Some(codex) = codex {
            self.codex = codex;
        }
        if let Some(skills) = skills {
            self.skills = skills;
        }
        self
    }

    pub fn with_claude_home(mut self, home: Option<PathBuf>) -> Self {
        if let Some(home) = home {
            self.claude_user_config = home.join(claude_profile::USER_CONFIG);
            self.claude = home;
        }
        self
    }

    pub fn claude_home(&self) -> &Path {
        &self.claude
    }

    pub fn codex_home(&self) -> &Path {
        &self.codex
    }
}

fn parts(name: &str) -> Result<Vec<&str>> {
    name.split('/')
        .map(|part| {
            let device = part
                .split('.')
                .next()
                .unwrap_or("")
                .trim_end()
                .to_uppercase();
            let numbered_device = ["COM", "LPT"].into_iter().any(|prefix| {
                device
                    .strip_prefix(prefix)
                    .is_some_and(|n| n.chars().count() == 1 && "123456789¹²³".contains(n))
            });
            if part.is_empty()
                || matches!(part, "." | "..")
                || part.eq_ignore_ascii_case(".git")
                || part.ends_with(['.', ' '])
                || part
                    .chars()
                    .any(|ch| ch.is_control() || "<>:\"\\|?*".contains(ch))
                || matches!(
                    device.as_str(),
                    "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
                )
                || numbered_device
            {
                return Err(format!("Path is not portable across platforms: {name}").into());
            }
            Ok(part)
        })
        .collect()
}

fn validate_names<'a>(items: impl IntoIterator<Item = &'a str>) -> Result<()> {
    let mut prefixes = BTreeMap::new();
    let mut files = BTreeSet::new();
    for item in items {
        let path = parts(item)?;
        let key: Vec<_> = path
            .iter()
            .map(|component| component.nfc().collect::<String>().to_lowercase())
            .collect();
        if !files.insert(key.clone()) {
            return Err(format!("File path conflict: {item}").into());
        }
        for i in 1..=key.len() {
            let prefix = path[..i].join("/");
            let other = prefixes
                .entry(key[..i].to_vec())
                .or_insert_with(|| prefix.clone());
            if other != &prefix {
                return Err(format!("Case or Unicode path conflict: {item}").into());
            }
        }
    }
    if files
        .iter()
        .any(|key| (1..key.len()).any(|i| files.contains(&key[..i])))
    {
        return Err("A file path overlaps a directory".into());
    }
    Ok(())
}

fn path_name(path: &Path) -> Result<String> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "The file path is not UTF-8".into())
}

fn relative_name(path: &Path, base: &Path) -> Result<String> {
    path.strip_prefix(base)?
        .iter()
        .map(|part| part.to_str().ok_or("The file path is not UTF-8"))
        .collect::<std::result::Result<Vec<_>, _>>()
        .map(|parts| parts.join("/"))
        .map_err(Into::into)
}

fn disk_file(base: &Path, name: &str) -> Result<PathBuf> {
    let path = parts(name)?
        .iter()
        .fold(base.to_path_buf(), |path, part| path.join(part));
    if !path.is_file() || path.canonicalize()? != path {
        return Err(
            format!("The selected path must be a regular file within the root: {name}").into(),
        );
    }
    Ok(path)
}

fn discover(base: &Path, folders: &[&str], session: bool) -> Result<Vec<String>> {
    let mut paths = Vec::new();
    for folder in folders {
        let root = base.join(folder);
        if !root.is_dir() {
            continue;
        }
        for file in WalkDir::new(root)
            .follow_links(false)
            .follow_root_links(false)
        {
            let file = file?;
            if file.file_type().is_file() {
                let name = relative_name(file.path(), base)?;
                if !session || is_rollout(&name) {
                    paths.push(name);
                }
            }
        }
    }
    paths.sort();
    Ok(paths)
}

fn available_skills(root: &Path) -> Result<Vec<String>> {
    let mut skills = Vec::new();
    if root.is_dir() {
        for skill in fs::read_dir(root)? {
            let skill = skill?;
            if skill.path().join("SKILL.md").is_file() {
                skills.push(
                    skill
                        .file_name()
                        .into_string()
                        .map_err(|_| "The skill name is not UTF-8")?,
                );
            }
        }
    }
    skills.sort();
    Ok(skills)
}

pub fn inventory_for(roots: Roots, agent: Agent) -> Result<Value> {
    match agent {
        Agent::Codex => inventory(roots),
        Agent::ClaudeCode => claude::inventory(&roots.claude, &roots.claude_user_config),
    }
}

fn codex_skill_names(roots: &Roots) -> Result<Vec<String>> {
    let mut skills = available_skills(&roots.skills)?;
    let legacy = roots.codex.join("skills");
    if fs::symlink_metadata(&legacy).is_ok_and(|metadata| metadata.is_dir()) {
        skills.extend(
            available_skills(&legacy)?
                .into_iter()
                .filter(|name| legacy_skill_directory(&roots.codex, name).is_ok()),
        );
        skills.sort();
        skills.dedup();
    }
    Ok(skills)
}

pub(crate) struct SyncSourcePaths {
    pub(crate) files: [(&'static str, Vec<String>); 5],
    pub(crate) skills: Vec<String>,
}

/// Discover sync inputs without loading export titles, workspaces, or Git object sizes.
pub(crate) fn sync_source_paths(
    roots: &Roots,
    agent: Agent,
    confirmed_claude_session: impl Fn(&str, &Path) -> bool,
) -> Result<SyncSourcePaths> {
    let paths = match agent {
        Agent::Codex => SyncSourcePaths {
            files: [
                ("sessions", discover(&roots.codex, &SESSION_ROOTS, true)?),
                ("memories", memory::inventory(&roots.codex)?.0),
                ("guidance", guidance_files(&roots.codex, "AGENTS.md")),
                ("configuration", configuration::inventory(&roots.codex)?),
                ("artifacts", Vec::new()),
            ],
            skills: codex_skill_names(roots)?,
        },
        Agent::ClaudeCode => {
            let (memories, configuration) =
                claude_profile::inventory(&roots.claude, &roots.claude_user_config)?;
            SyncSourcePaths {
                files: [
                    (
                        "sessions",
                        claude::sync_session_paths(&roots.claude, confirmed_claude_session)?,
                    ),
                    ("memories", memories.into_keys().collect()),
                    ("guidance", guidance_files(&roots.claude, "CLAUDE.md")),
                    ("configuration", configuration),
                    ("artifacts", discover(&roots.claude, &["plans"], false)?),
                ],
                skills: available_skills(&roots.claude.join("skills"))?,
            }
        }
    };
    Ok(paths)
}

fn guidance_files(home: &Path, name: &str) -> Vec<String> {
    if home.join(name).is_file() {
        vec![name.to_owned()]
    } else {
        Vec::new()
    }
}

pub fn inventory(roots: Roots) -> Result<Value> {
    let skills = codex_skill_names(&roots)?;
    let sessions = discover(&roots.codex, &SESSION_ROOTS, true)?;
    let state = local_project_state(&roots.codex).unwrap_or_default();
    let titles = codex_session_titles(&roots.codex).unwrap_or_default();
    let mut project_for_cwd = BTreeMap::new();
    let mut groups: BTreeMap<Option<String>, Vec<&str>> = BTreeMap::new();
    let mut locations = BTreeMap::new();
    let mut session_sizes = BTreeMap::new();
    let mut session_titles = BTreeMap::new();
    let mut activity = BTreeMap::new();
    let mut session_by_id = BTreeMap::<String, (String, Option<String>)>::new();
    let source_codex = roots
        .codex
        .canonicalize()
        .ok()
        .and_then(|root| path_name(&root).ok());
    for session in &sessions {
        let file = roots.codex.join(session);
        if let Ok(metadata) = fs::metadata(&file) {
            session_sizes.insert(session, metadata.len());
        }
        if let Some(modified) = session_modified(&file) {
            activity.insert(session, modified);
        }
        let project = session_meta(&file).ok().map(|(id, cwd)| {
            if let Some(title) = titles.get(&id) {
                session_titles.insert(session, title);
            }
            let git_root = project_for_cwd
                .entry(cwd.clone())
                .or_insert_with(|| continuation::git_root(&cwd));
            let within_codex_home = source_codex
                .as_deref()
                .is_some_and(|root| rebase_path(&cwd, root, Path::new("codex")).is_some());
            let git_root_str = (!within_codex_home)
                .then(|| git_root.as_ref().and_then(|root| path_name(root).ok()))
                .flatten();
            session_by_id.insert(id.clone(), (session.clone(), git_root_str));
            locations.insert(
                session,
                json!({
                    "git_root": git_root,
                    "within_codex_home": within_codex_home,
                }),
            );
            let assignment = &state["thread-project-assignments"][&id];
            if assignment["projectKind"] == "local" {
                if let Some(root) = assignment["projectId"].as_str().and_then(|id| {
                    state["local-projects"][id]["rootPaths"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(Value::as_str)
                        .find(|root| split_absolute(root).is_some())
                }) {
                    return root.to_owned();
                }
            }
            git_root
                .as_ref()
                .and_then(|root| path_name(root).ok())
                .unwrap_or(cwd)
        });
        groups.entry(project).or_default().push(session);
    }
    let session_projects = groups
        .into_iter()
        .map(|(project, sessions)| json!({ "project": project, "sessions": sessions }))
        .collect::<Vec<_>>();
    let (memories, memory_sizes) = memory::inventory(&roots.codex)?;
    let mut memory_workspaces = BTreeMap::<String, String>::new();
    let mut memory_sessions = BTreeMap::<String, Vec<String>>::new();
    for memory_path in &memories {
        if let Some((session_path, git_root)) = session_by_id
            .iter()
            .find(|(id, _)| memory_path.contains(id.as_str()))
            .map(|(_, entry)| entry)
        {
            memory_sessions.insert(memory_path.clone(), vec![session_path.clone()]);
            if let Some(root) = git_root {
                memory_workspaces.insert(memory_path.clone(), root.clone());
            }
        }
    }
    Ok(json!({
        "agent": Agent::Codex,
        "skills": skills,
        "sessions": sessions,
        "session_projects": session_projects,
        "session_locations": locations,
        "session_sizes": session_sizes,
        "workspace_object_sizes": workspace::object_sizes(project_for_cwd.values().flatten()),
        "session_titles": session_titles,
        "session_activity_ms": activity,
        "memories": memories,
        "memory_sizes": memory_sizes,
        "memory_workspaces": memory_workspaces,
        "memory_sessions": memory_sessions,
        "configuration": configuration::inventory(&roots.codex)?,
        "artifacts": discover(&roots.codex, &ARTIFACT_ROOTS, false)?,
        "guidance": guidance_files(&roots.codex, "AGENTS.md"),
        "dependencies": reconnect::inspect(&roots.codex, &[]),
    }))
}

fn codex_session_titles(codex: &Path) -> Result<BTreeMap<String, String>> {
    let root = codex.canonicalize()?;
    let file = fs::File::open(disk_file(&root, "session_index.jsonl")?)?;
    let mut titles = BTreeMap::new();
    let mut reader = BufReader::new(file.take(8 * 1024 * 1024));
    let mut line = Vec::new();
    while reader.read_until(b'\n', &mut line)? != 0 {
        let record = serde_json::from_slice::<Value>(&line);
        line.clear();
        let Ok(record) = record else {
            continue;
        };
        if let (Some(id), Some(title)) = (
            record["id"].as_str(),
            record["thread_name"].as_str().and_then(session_label),
        ) {
            titles.insert(id.to_owned(), title);
        }
    }
    Ok(titles)
}

fn session_label(text: &str) -> Option<String> {
    Some(
        text.lines()
            .find(|line| !line.trim().is_empty())?
            .trim()
            .chars()
            .take(160)
            .collect(),
    )
}

fn session_modified(path: &Path) -> Option<u64> {
    let elapsed = fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    elapsed.as_millis().try_into().ok()
}

fn local_project_state(codex: &Path) -> Result<Value> {
    let root = codex.canonicalize()?;
    let path = disk_file(&root, ".codex-global-state.json")?;
    let file = fs::File::open(path)?;
    Ok(serde_json::from_reader(BufReader::new(
        file.take(8 * 1024 * 1024),
    ))?)
}

fn is_rollout(name: &str) -> bool {
    let file = name.rsplit('/').next().unwrap_or("");
    file.starts_with("rollout-") && (file.ends_with(".jsonl") || file.ends_with(".jsonl.zst"))
}

pub(super) fn is_zstd_rollout(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.ends_with(".jsonl.zst"))
}

pub(super) fn open_session_reader(path: &Path) -> Result<Box<dyn BufRead>> {
    let file = fs::File::open(path)?;
    if is_zstd_rollout(path) {
        Ok(Box::new(BufReader::new(zstd::stream::read::Decoder::new(
            file,
        )?)))
    } else {
        Ok(Box::new(BufReader::new(file)))
    }
}

pub(super) fn open_session_reader_from_read<'a, R: Read + 'a>(
    name: &str,
    reader: R,
) -> Result<Box<dyn BufRead + 'a>> {
    if name.ends_with(".jsonl.zst") {
        Ok(Box::new(BufReader::new(zstd::stream::read::Decoder::new(
            reader,
        )?)))
    } else {
        Ok(Box::new(BufReader::new(reader)))
    }
}

fn session_meta(file: &Path) -> Result<(String, String)> {
    let mut line = String::new();
    open_session_reader(file)?.read_line(&mut line)?;
    let record: Value = serde_json::from_str(&line)?;
    session_meta_record(&record)
}

fn session_meta_record(record: &Value) -> Result<(String, String)> {
    if record["type"] != "session_meta" {
        return Err("The session does not start with session metadata".into());
    }
    let entry = &record["payload"];
    let id = entry["id"].as_str().ok_or("Session ID is missing")?;
    uuid::Uuid::parse_str(id)?;
    let cwd = entry["cwd"]
        .as_str()
        .filter(|cwd| split_absolute(cwd).is_some())
        .ok_or("The session has no absolute working directory")?;
    Ok((id.into(), cwd.into()))
}

fn session_id_matches(file: &Path, id: &str) -> bool {
    file.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            name.ends_with(&format!("-{id}.jsonl")) || name.ends_with(&format!("-{id}.jsonl.zst"))
        })
}

fn skill_directory(root: &Path, name: &str) -> Result<PathBuf> {
    if parts(name)?.len() != 1 {
        return Err("Choose a single skill".into());
    }
    let skill = root.join(name).canonicalize()?;
    if !skill.join("SKILL.md").is_file() {
        return Err(format!("Skill not found: {name}").into());
    }
    Ok(skill)
}

fn legacy_skill_directory(codex: &Path, name: &str) -> Result<PathBuf> {
    if parts(name)?.len() != 1 || name.starts_with('.') {
        return Err("Choose a user skill by name".into());
    }
    let entry = disk_file(&codex.canonicalize()?, &format!("skills/{name}/SKILL.md"))?;
    Ok(parent(&entry).to_path_buf())
}

fn codex_skill_directory(codex: &Path, shared: &Path, name: &str) -> Result<PathBuf> {
    if parts(name)?.len() != 1 {
        return Err("Choose a single skill".into());
    }
    // Keep existing name-based selections pointing at the shared copy when both exist.
    if shared.join(name).join("SKILL.md").is_file() {
        skill_directory(shared, name)
    } else {
        legacy_skill_directory(codex, name)
    }
}

struct Selected {
    agent: Agent,
    files: BTreeMap<String, PathBuf>,
    projects: Vec<PathBuf>,
    knowledge: BTreeMap<String, String>,
    codex: PathBuf,
    codex_has_mismatched_sessions: bool,
}

fn select(roots: Roots, chosen: Selection, cache: &TempDir) -> Result<Selected> {
    let is_claude = chosen.agent == Agent::ClaudeCode;
    let (home, skill_root) = match chosen.agent {
        Agent::Codex => (roots.codex, roots.skills),
        Agent::ClaudeCode => {
            let skills = roots.claude.join("skills");
            (roots.claude, skills)
        }
    };
    let codex = if home.is_dir() {
        home.canonicalize()?
    } else {
        home
    };
    let mut projects = Vec::new();
    for path in chosen.project.into_iter().chain(chosen.workspaces) {
        let path = path.canonicalize()?;
        if !projects.contains(&path) {
            projects.push(path);
        }
    }
    let mut knowledge = BTreeMap::new();
    let mut files = BTreeMap::new();
    let mut claude_ids = BTreeSet::new();
    let mut codex_has_mismatched_sessions = false;
    for name in chosen.sessions {
        if is_claude {
            let file = disk_file(&codex, &name)?;
            let (id, _) = claude::session_meta(&file, &name)?;
            if !claude_ids.insert(id) {
                return Err("The bundle contains duplicate Claude Code session IDs".into());
            }
            files.insert(format!("{}{name}", claude::ORIGINAL), file);
            continue;
        }
        if !SESSION_ROOTS.contains(&parts(&name)?[0]) || !is_rollout(&name) {
            return Err(format!("Unsupported session path: {name}").into());
        }
        let file = disk_file(&codex, &name)?;
        let (id, _) = session_meta(&file)?;
        codex_has_mismatched_sessions |= !session_id_matches(&file, &id);
        files.insert(format!("original/{name}"), file);
    }
    for name in chosen.artifacts {
        let allowed_roots = if is_claude {
            &claude::ARTIFACT_ROOTS[..]
        } else {
            &ARTIFACT_ROOTS[..]
        };
        if !allowed_roots.contains(&parts(&name)?[0]) {
            return Err(format!("Unsupported attachment path: {name}").into());
        }
        let target = if is_claude {
            format!("claude/{name}")
        } else {
            format!("codex/{name}")
        };
        files.insert(target, disk_file(&codex, &name)?);
    }
    if is_claude {
        claude_profile::collect(
            &codex,
            &roots.claude_user_config,
            chosen.memories,
            chosen.configuration,
            cache.path(),
            &mut files,
        )?;
    } else {
        for name in memory::chosen_files(&codex, chosen.memories)? {
            files.insert(format!("codex/{name}"), disk_file(&codex, &name)?);
        }
        configuration::collect(&codex, chosen.configuration, cache.path(), &mut files)?;
    }
    if chosen.guidance {
        let (target, name) = if is_claude {
            ("claude/CLAUDE.md", "CLAUDE.md")
        } else {
            ("codex/AGENTS.md", "AGENTS.md")
        };
        files.insert(target.into(), disk_file(&codex, name)?);
    }
    if chosen.include_dependencies {
        let mut list = if is_claude {
            reconnect::inspect_claude(&codex, &roots.claude_user_config, &projects)
        } else {
            reconnect::inspect(&codex, &projects)
        };
        if let Some(allowed) = chosen.dependencies {
            let allowed: BTreeSet<String> = allowed.into_iter().collect();
            list.entries.retain(|entry| allowed.contains(&entry.key()));
        }
        let file = cache.path().join("dependencies.json");
        fs::write(&file, serde_json::to_vec_pretty(&list)?)?;
        files.insert(reconnect::FILE.into(), file);
    }
    references::collect_knowledge(chosen.knowledge, &mut knowledge, &mut files)?;
    for name in chosen.project_files {
        let repo = projects
            .first()
            .ok_or("Choose a Git project before selecting untracked files")?;
        let path = disk_file(repo, &name)?;
        if !git(repo, &["--literal-pathspecs", "ls-files", "--", &name])?.is_empty() {
            return Err(format!("Additional files must be untracked: {name}").into());
        }
        files.insert(format!("worktree/{name}"), path);
    }
    for name in chosen.skills {
        let (skill, prefix) = if is_claude {
            (skill_directory(&skill_root, &name)?, "claude/skills")
        } else {
            (
                codex_skill_directory(&codex, &skill_root, &name)?,
                "shared/skills",
            )
        };
        // Installed Node dependencies can be recreated from the portable package files.
        for entry in WalkDir::new(&skill)
            .follow_links(false)
            .into_iter()
            .filter_entry(|entry| entry.depth() == 0 || entry.file_name() != "node_modules")
        {
            let entry = entry?;
            if entry.path_is_symlink() {
                return Err(
                    format!("Links within the skill must be handled separately: {name}").into(),
                );
            }
            if entry.file_type().is_file() {
                let relative = relative_name(entry.path(), &skill)?;
                files.insert(
                    format!("{prefix}/{name}/{relative}"),
                    disk_file(&skill, &relative)?,
                );
            }
        }
    }
    if files.is_empty() && projects.is_empty() {
        return Err("Select at least one item to export".into());
    }
    validate_names(files.keys().map(String::as_str))?;
    for project in &projects {
        let top = PathBuf::from(
            String::from_utf8(git(project, &["rev-parse", "--show-toplevel"])?)?.trim(),
        );
        if top.canonicalize()? != *project {
            return Err("Choose the root of a Git workspace".into());
        }
    }
    Ok(Selected {
        agent: chosen.agent,
        files,
        projects,
        knowledge,
        codex,
        codex_has_mismatched_sessions,
    })
}

#[derive(Clone, Debug, Serialize)]
pub struct ExportPreviewProgress {
    pub provider_index: usize,
    pub provider_total: usize,
    pub phase: String,
    pub completed: usize,
    pub total: usize,
    pub detail: Option<String>,
}

pub fn preview_export(roots: Roots, chosen: Selection, recipient: Option<&str>) -> Result<Value> {
    let mut noop = |_| {};
    preview_export_cancellable(
        roots,
        chosen,
        recipient,
        &std::sync::atomic::AtomicBool::new(false),
        &mut noop,
    )
}

fn preview_cache_dir() -> PathBuf {
    std::env::temp_dir().join("threadtote-preview-cache-v1")
}

fn file_stat_fingerprint(path: &Path) -> Option<(u64, u128)> {
    let meta = fs::metadata(path).ok()?;
    let modified = meta
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_nanos();
    Some((meta.len(), modified))
}

fn preview_cache_key(selected: &Selected, recipient: Option<&str>) -> Option<String> {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };

    let mut hasher = Sha256::new();
    hasher.update(b"export-preview-cache-v2\0");
    hasher.update(serde_json::to_vec(&selected.agent).ok()?);
    hasher.update(b"\0");
    if let Some(rec) = recipient {
        hasher.update(rec.as_bytes());
    }
    hasher.update(b"\0");
    hasher.update(selected.codex.to_string_lossy().as_bytes());
    hasher.update(b"\0");
    hasher.update(serde_json::to_vec(&selected.knowledge).ok()?);
    hasher.update(if selected.codex_has_mismatched_sessions {
        b"\x01"
    } else {
        b"\x00"
    });

    for (name, path) in &selected.files {
        hasher.update(name.as_bytes());
        hasher.update(b"\0");
        if name == reconnect::FILE {
            // Reconnect checklist is generated into a fresh temp file per call; hash its bytes.
            hasher.update(fs::read(path).ok()?);
        } else {
            let (len, modified) = file_stat_fingerprint(path)?;
            hasher.update(len.to_le_bytes());
            hasher.update(modified.to_le_bytes());
        }
        hasher.update(b"\0");
    }

    let total_projects = selected.projects.len();
    if total_projects > 0 {
        let projects_ref = &selected.projects;
        let next = AtomicUsize::new(0);
        let digests: Mutex<Vec<Option<Vec<u8>>>> =
            Mutex::new((0..total_projects).map(|_| None).collect());
        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .min(8)
            .min(total_projects);
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    if index >= total_projects {
                        break;
                    }
                    let repo = &projects_ref[index];
                    let state = (|| -> Option<Vec<u8>> {
                        let head = git(repo, &["rev-parse", "HEAD"]).ok()?;
                        let branch = git(repo, &["rev-parse", "--abbrev-ref", "HEAD"]).ok()?;
                        let status = git(repo, &["status", "--porcelain=v1", "-z"]).ok()?;
                        let mut buf = Vec::new();
                        buf.extend_from_slice(repo.to_string_lossy().as_bytes());
                        buf.push(0);
                        buf.extend_from_slice(&head);
                        buf.push(0);
                        buf.extend_from_slice(&branch);
                        buf.push(0);
                        buf.extend_from_slice(&status);
                        Some(buf)
                    })();
                    if let Ok(mut guard) = digests.lock() {
                        guard[index] = state;
                    }
                });
            }
        });
        let slots = digests.into_inner().ok()?;
        for slot in slots {
            let bytes = slot?;
            hasher.update(&bytes);
            hasher.update(b"\0");
        }
    }

    Some(format!("{:x}", hasher.finalize()))
}

fn read_preview_cache(key: &str) -> Option<Value> {
    let path = preview_cache_dir().join(format!("{key}.json"));
    let meta = fs::metadata(&path).ok()?;
    let age = meta.modified().ok()?.elapsed().ok()?;
    if age > std::time::Duration::from_secs(30 * 60) {
        let _ = fs::remove_file(&path);
        return None;
    }
    let bytes = fs::read(&path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn write_preview_cache(key: &str, value: &Value) {
    let dir = preview_cache_dir();
    if fs::create_dir_all(&dir).is_err() {
        return;
    }
    if let Ok(bytes) = serde_json::to_vec(value) {
        let target = dir.join(format!("{key}.json"));
        let tmp = dir.join(format!("{key}.{}.tmp", std::process::id()));
        if fs::write(&tmp, bytes).is_ok() {
            let _ = fs::rename(&tmp, &target);
        }
    }
    // Best-effort prune of expired cache files (> 30 minutes).
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            if let Ok(meta) = entry.metadata() {
                if meta
                    .modified()
                    .ok()
                    .and_then(|m| m.elapsed().ok())
                    .is_some_and(|age| age > std::time::Duration::from_secs(30 * 60))
                {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
}

pub fn preview_export_cancellable(
    roots: Roots,
    chosen: Selection,
    recipient: Option<&str>,
    cancel: &std::sync::atomic::AtomicBool,
    on_progress: &mut (dyn FnMut(ExportPreviewProgress) + Send),
) -> Result<Value> {
    if cancel.load(std::sync::atomic::Ordering::Relaxed) {
        return Err("Export preview cancelled.".into());
    }
    let recipient = export_recipient(recipient)?;
    let cache = tempfile::tempdir()?;
    let mut selected = select(roots, chosen, &cache)?;
    let recipient_str = recipient.as_ref().map(ToString::to_string);
    let cache_key = preview_cache_key(&selected, recipient_str.as_deref());
    if let Some(cached) = cache_key.as_deref().and_then(read_preview_cache) {
        on_progress(ExportPreviewProgress {
            provider_index: 0,
            provider_total: 1,
            phase: "files".into(),
            completed: 1,
            total: 1,
            detail: None,
        });
        return Ok(cached);
    }
    let dependencies = selected
        .files
        .get(reconnect::FILE)
        .map(|file| reconnect::decode(fs::File::open(file)?))
        .transpose()?;
    let explicit_files = selected.files.keys().cloned().collect::<Vec<_>>();
    let WorkspaceSnapshots {
        primary: project,
        additional: workspaces,
        preview: workspace_plan,
    } = workspace::snapshot_projects_cancellable(
        &mut selected,
        &cache,
        false,
        cancel,
        on_progress,
    )?;
    let primary = workspace_plan.first();
    let file_items: Vec<(&String, &PathBuf)> = selected.files.iter().collect();
    let total_files = file_items.len();
    let agent = selected.agent;

    let mut entries = BTreeMap::new();
    let mut sessions = Vec::new();

    if total_files > 0 {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Mutex,
        };

        let next_index = AtomicUsize::new(0);
        let completed = AtomicUsize::new(0);
        let progress_lock = Mutex::new(on_progress);
        let results: Mutex<Vec<Option<_>>> = Mutex::new((0..total_files).map(|_| None).collect());
        let first_error: Mutex<Option<String>> = Mutex::new(None);

        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .min(8)
            .min(total_files);

        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| loop {
                    if cancel.load(Ordering::Relaxed)
                        || first_error.lock().map(|e| e.is_some()).unwrap_or(true)
                    {
                        break;
                    }
                    let index = next_index.fetch_add(1, Ordering::Relaxed);
                    if index >= total_files {
                        break;
                    }
                    let (name, file) = file_items[index];
                    let step_result = (|| -> Result<_> {
                        let relative = if agent == Agent::Codex {
                            name.strip_prefix("original/")
                        } else {
                            None
                        };
                        let mut metadata = Vec::new();
                        let mut attempts = 0usize;
                        let entry = loop {
                            metadata.clear();
                            match export_entry(
                                file,
                                name,
                                String::new(),
                                &mut io::sink(),
                                relative
                                    .filter(|r| !r.ends_with(".jsonl.zst"))
                                    .map(|_| &mut metadata),
                            ) {
                                Ok(entry) => break entry,
                                Err(err)
                                    if attempts < 3
                                        && err.to_string().starts_with(
                                            "The source file changed during export:",
                                        ) =>
                                {
                                    attempts += 1;
                                    std::thread::sleep(std::time::Duration::from_millis(80));
                                }
                                Err(err) => return Err(err),
                            }
                        };
                        let mut session_info = None;
                        if let Some(relative) = relative {
                            let (id, cwd) = if relative.ends_with(".jsonl.zst") {
                                session_meta(file)?
                            } else {
                                session_meta_record(&serde_json::from_slice(&metadata)?)?
                            };
                            session_info = Some((relative, id, cwd));
                        } else if let Some(relative) = name.strip_prefix(claude::ORIGINAL) {
                            let (id, cwd) = claude::session_meta(file, relative)?;
                            session_info = Some((relative, id, cwd));
                        }
                        Ok((name.clone(), entry, session_info))
                    })();

                    match step_result {
                        Ok(item) => {
                            if let Ok(mut guard) = results.lock() {
                                guard[index] = Some(item);
                            }
                            let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                            if done == 1 || done % 25 == 0 || done == total_files {
                                if let Ok(mut cb) = progress_lock.lock() {
                                    (*cb)(ExportPreviewProgress {
                                        provider_index: 0,
                                        provider_total: 1,
                                        phase: "files".into(),
                                        completed: done,
                                        total: total_files,
                                        detail: None,
                                    });
                                }
                            }
                        }
                        Err(error) => {
                            if let Ok(mut guard) = first_error.lock() {
                                if guard.is_none() {
                                    *guard = Some(error.to_string());
                                }
                            }
                            break;
                        }
                    }
                });
            }
        });

        if cancel.load(Ordering::Relaxed) {
            return Err("Export preview cancelled.".into());
        }
        if let Some(error) = first_error.into_inner().ok().flatten() {
            return Err(error.into());
        }
        let slots = results
            .into_inner()
            .map_err(|_| "Export preview interrupted")?;
        for slot in slots {
            let (name, entry, session_info) = slot.ok_or("Export preview cancelled.")?;
            if let Some(info) = session_info {
                sessions.push(info);
            }
            entries.insert(name, entry);
        }
    }
    let session_plan = match selected.agent {
        Agent::Codex => continuation::export_sessions(&selected, sessions)?,
        Agent::ClaudeCode => claude::export_sessions(&selected, sessions)?,
    };
    let plan_id = export_plan_id(
        &selected,
        &project,
        &workspaces,
        &entries,
        recipient.as_ref(),
    )?;
    let result = json!({
        "agent": selected.agent,
        "plan_id": plan_id,
        "files": explicit_files,
        "file_fingerprints": planned_files(&entries)
            .map(|(name, entry)| (name, (&entry.sha256, entry.bytes, entry.mode)))
            .collect::<BTreeMap<_, _>>(),
        "project": selected.projects.first(),
        "workspaces": workspace_plan,
        "project_head": project.as_ref().map(|repo| &repo.head),
        "project_branch": project.as_ref().map(|repo| &repo.branch),
        "project_tracked_files": primary.map(|item| &item["tracked_files"]).cloned().unwrap_or(json!([])),
        "project_tracked_changes": primary.map(|item| &item["changes"]).cloned().unwrap_or(json!([])),
        "knowledge": selected.knowledge,
        "session_plan": session_plan,
        "encrypted": recipient.is_some(),
        "memory_files": memory_files(&entries),
        "dependencies": dependencies,
    });
    if let Some(key) = cache_key.as_deref() {
        write_preview_cache(key, &result);
    }
    Ok(result)
}

fn hash_copy(from: &mut impl Read, to: &mut impl Write) -> Result<(String, u64)> {
    hash_copy_with_buffer(from, to, &mut vec![0; 128 * 1024], |_| {})
}

fn hash_copy_with_buffer(
    from: &mut impl Read,
    to: &mut impl Write,
    buffer: &mut [u8],
    mut on_bytes: impl FnMut(u64),
) -> Result<(String, u64)> {
    let mut hash = Sha256::new();
    let mut total = 0;
    loop {
        let len = from.read(buffer)?;
        if len == 0 {
            break;
        }
        hash.update(&buffer[..len]);
        to.write_all(&buffer[..len])?;
        total += len as u64;
        on_bytes(len as u64);
    }
    Ok((format!("{:x}", hash.finalize()), total))
}

fn report_bytes(total: u64, mut on_percent: impl FnMut(u8)) -> impl FnMut(u64) {
    let mut processed = 0u64;
    let mut last = None;
    move |bytes| {
        processed = processed.saturating_add(bytes).min(total);
        let percent = ((u128::from(processed) * 100) / u128::from(total.max(1))) as u8;
        if last != Some(percent) {
            on_percent(percent);
            last = Some(percent);
        }
    }
}

fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

fn planned_files(entries: &BTreeMap<String, Entry>) -> impl Iterator<Item = (&str, &Entry)> {
    entries
        .iter()
        .filter(|(name, _)| {
            name.as_str() != "git/project.bundle"
                && !(name.starts_with("workspaces/") && name.ends_with("/git/project.bundle"))
        })
        .map(|(name, entry)| (name.as_str(), entry))
}

fn export_plan_id(
    selected: &Selected,
    project: &Option<Project>,
    workspaces: &[Project],
    entries: &BTreeMap<String, Entry>,
    recipient: Option<&x25519::Recipient>,
) -> Result<String> {
    // A bundle's pack encoding can vary. Its checked HEAD identifies the reachable Git history.
    let files = planned_files(entries)
        .map(|(name, entry)| (name, &entry.sha256, entry.bytes, entry.mode))
        .collect::<Vec<_>>();
    plan_id(json!([
        "export-v2",
        selected.agent,
        env::consts::OS,
        selected.codex,
        project,
        workspaces,
        selected.knowledge,
        files,
        recipient.map(ToString::to_string)
    ]))
}

fn plan_id(payload: Value) -> Result<String> {
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&payload)?)
    ))
}

pub fn export(
    roots: Roots,
    chosen: Selection,
    recipient: Option<&str>,
    output: PathBuf,
    approved_plan: &str,
) -> Result<Value> {
    let recipient = export_recipient(recipient)?;
    let cache = tempfile::tempdir()?;
    let mut selected = select(roots, chosen, &cache)?;
    let WorkspaceSnapshots {
        primary: project,
        additional: workspaces,
        ..
    } = snapshot_projects(&mut selected, &cache, true)?;
    let contains_claude_library =
        |name: &String| parts(name).is_ok_and(|path| claude_profile::bundle_library_file(&path));
    let format = match selected.agent {
        Agent::ClaudeCode if selected.files.contains_key(claude_profile::STAGED_MCP) => 6,
        Agent::ClaudeCode if selected.files.keys().any(contains_claude_library) => 5,
        Agent::ClaudeCode => 4,
        Agent::Codex if selected.codex_has_mismatched_sessions => CODEX_ARCHIVE_ONLY_FORMAT,
        Agent::Codex
            if !workspaces.is_empty()
                || selected.files.keys().any(|name| {
                    name.starts_with("configuration/")
                        || name.starts_with("knowledge/")
                        || name == reconnect::FILE
                }) =>
        {
            3
        }
        Agent::Codex if selected.files.keys().any(|name| is_memory_file(name)) => 2,
        Agent::Codex => 1,
    };
    let manifest = Manifest {
        format,
        agent: selected.agent,
        source_os: env::consts::OS.into(),
        codex_home: path_name(&selected.codex)?,
        project,
        workspaces,
        knowledge: selected.knowledge.clone(),
        files: BTreeMap::new(),
    };
    let manifest = bundle::write(
        &selected.files,
        manifest,
        &output,
        recipient.as_ref(),
        |manifest| {
            if export_plan_id(
                &selected,
                &manifest.project,
                &manifest.workspaces,
                &manifest.files,
                recipient.as_ref(),
            )? != approved_plan
            {
                return Err("The export inputs changed. Refresh the preview.".into());
            }
            Ok(())
        },
    )?;
    Ok(json!({
        "agent": manifest.agent, "bundle": output, "files": manifest.files.keys().collect::<Vec<_>>(),
        "memory_files": memory_files(&manifest.files),
        "bundle_bytes": fs::metadata(&output).ok().map(|metadata| metadata.len()),
    }))
}

fn is_memory_file(name: &str) -> bool {
    name.strip_prefix("codex/")
        .is_some_and(|name| parts(name).is_ok_and(|path| memory::supported(&path)))
}

fn memory_files(entries: &BTreeMap<String, Entry>) -> BTreeMap<&str, u64> {
    entries
        .iter()
        .filter(|(name, _)| is_memory_file(name))
        .map(|(name, entry)| (name.as_str(), entry.bytes))
        .collect()
}

fn split_absolute(path: &str) -> Option<(bool, Vec<&str>)> {
    let path = path.strip_prefix(r"\\?\").unwrap_or(path);
    let windows = path.starts_with("\\\\") || path.as_bytes().get(1) == Some(&b':');
    if !windows && !path.starts_with('/') {
        return None;
    }
    if windows && !path.starts_with("\\\\") && !matches!(path.as_bytes().get(2), Some(b'/' | b'\\'))
    {
        return None;
    }
    Some((
        windows,
        path.split(|ch| ch == '/' || (windows && ch == '\\'))
            .filter(|p| !p.is_empty())
            .collect(),
    ))
}

fn rebase_path(value: &str, old: &str, new: &Path) -> Option<String> {
    let (windows, path) = split_absolute(value)?;
    let (old_windows, prefix) = split_absolute(old)?;
    if windows != old_windows
        || path.len() < prefix.len()
        || !path.iter().zip(prefix.iter()).all(|(a, b)| {
            if windows {
                a.to_lowercase() == b.to_lowercase()
            } else {
                a == b
            }
        })
    {
        return None;
    }
    let mut dest = new.to_path_buf();
    for component in &path[prefix.len()..] {
        if matches!(*component, "." | "..") || component.contains(['\\', ':']) {
            return None;
        }
        dest.push(component);
    }
    path_name(&dest).ok()
}

fn rebase_source_path(value: &str, old: &str, new: &Path, source_os: &str) -> Option<String> {
    fn macos_private_alias(path: &str) -> &str {
        if let Some(alias) = path.strip_prefix("/private") {
            if matches!(
                alias
                    .strip_prefix('/')
                    .and_then(|path| path.split('/').next()),
                Some("tmp" | "var" | "etc")
            ) {
                return alias;
            }
        }
        path
    }

    if source_os == "macos" {
        // Resolve the source OS's system aliases without consulting the receiving filesystem.
        return rebase_path(macos_private_alias(value), macos_private_alias(old), new);
    }
    rebase_path(value, old, new)
}

fn restore_sessions(
    stage: &Path,
    dest: &Path,
    manifest: &Manifest,
    references: &references::Targets,
    projects: &continuation::ProjectPaths,
) -> Result<()> {
    let codex = dest.join("codex");
    let original = stage.join("original");
    for relative in discover(&original, &SESSION_ROOTS, true)? {
        let source = original.join(&relative);
        let target = stage.join("codex").join(relative);
        rewrite_session(
            &source,
            &target,
            |path| {
                continuation::map_session_cwd(
                    path,
                    &manifest.codex_home,
                    &codex,
                    projects,
                    &manifest.source_os,
                )
            },
            true,
            Some(references),
        )?;
    }
    Ok(())
}

fn rebase_session_settings(settings: &mut Value, map: impl Fn(&str) -> Option<String>) -> bool {
    let mut changed = false;
    if let Some(mapped) = settings["cwd"].as_str().and_then(&map) {
        settings["cwd"] = mapped.into();
        changed = true;
    }
    if let Some(items) = settings
        .get_mut("runtime_workspace_roots")
        .and_then(Value::as_array_mut)
    {
        for item in items {
            if let Some(mapped) = item.as_str().and_then(&map) {
                *item = mapped.into();
                changed = true;
            }
        }
    }
    changed
}

fn rewrite_session(
    source: &Path,
    target: &Path,
    map: impl Fn(&str) -> Option<String>,
    portable_history: bool,
    references: Option<&references::Targets>,
) -> Result<(String, bool)> {
    let (id, cwd) = session_meta(source)?;
    if !session_id_matches(source, &id) || map(&cwd).is_none() {
        return Ok((id, false));
    }
    fs::create_dir_all(parent(target))?;
    let mut output: Box<dyn Write> = if is_zstd_rollout(target) {
        Box::new(zstd::stream::write::Encoder::new(fs::File::create(target)?, 3)?.auto_finish())
    } else {
        Box::new(fs::File::create(target)?)
    };
    let mut input = open_session_reader(source)?;
    let mut line = Vec::new();
    while input.read_until(b'\n', &mut line)? > 0 {
        let mut record: Value = serde_json::from_slice(&line)?;
        let mut changed = false;
        let record_type = record["type"].as_str();
        if matches!(record_type, Some("session_meta" | "turn_context")) {
            let session_header = record_type == Some("session_meta");
            let payload = &mut record["payload"];
            if portable_history && session_header && payload["history_mode"] == "paginated" {
                // The native pagination database is shared across chats. Rebuild history
                // from this rollout on the receiving device and keep the original intact.
                payload["history_mode"] = "legacy".into();
                changed = true;
            }
            changed |= rebase_session_settings(payload, &map);
            // Keep the previous normal form for syncs into older restore folders.
            if !portable_history && payload.get("runtime_workspace_roots").is_none() {
                payload["runtime_workspace_roots"] = Value::Null;
            }
        }
        if portable_history
            && record["type"] == "event_msg"
            && record["payload"]["type"] == "thread_settings_applied"
        {
            if let Some(settings) = record.pointer_mut("/payload/thread_settings") {
                changed |= rebase_session_settings(settings, &map);
            }
        }
        if portable_history && record["type"] == "world_state" {
            if let Some(cwd) =
                record.pointer_mut("/payload/state/environments/environments/local/cwd")
            {
                if let Some(mapped) = cwd.as_str().and_then(&map) {
                    *cwd = mapped.into();
                    changed = true;
                }
            }
        }
        if let Some(references) = references {
            changed |= references.rewrite(&mut record);
        }
        if changed {
            serde_json::to_writer(&mut output, &record)?;
            output.write_all(b"\n")?;
        } else {
            output.write_all(&line)?;
        }
        line.clear();
    }
    Ok((id, true))
}

fn restore_skills(stage: &Path, report: &mut Value) -> Result<()> {
    let root = stage.join("shared/skills");
    let mut missing = Vec::new();
    if root.is_dir() {
        for skill in fs::read_dir(root)? {
            let name = skill?.file_name();
            let path = stage.join("codex/skills").join(&name);
            fs::create_dir_all(parent(&path))?;
            let relative = Path::new("../../shared/skills").join(&name);
            #[cfg(unix)]
            let result = std::os::unix::fs::symlink(relative, path);
            #[cfg(windows)]
            let result = std::os::windows::fs::symlink_dir(relative, path);
            if result.is_err() {
                missing.push(name.to_string_lossy().into_owned());
            }
        }
    }
    report["skills_need_link"] = json!(missing);
    Ok(())
}

pub fn restore(
    bundle: PathBuf,
    key: Option<PathBuf>,
    dest: PathBuf,
    approved_plan: Option<&str>,
) -> Result<Value> {
    restore_with_relinks(bundle, key, dest, approved_plan, BTreeMap::new(), None)
}

pub fn load_restore_report(dest: &Path) -> Result<Value> {
    let dest = dest.canonicalize()?;
    let mut report: Value = serde_json::from_reader(fs::File::open(
        disk_file(&dest, "restore-report.json")
            .map_err(|_| "Choose a restore folder created by ThreadTote")?,
    )?)?;
    if report["destination"].as_str().map(Path::new) != Some(dest.as_path()) {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    if report["providers"].is_array() {
        return Ok(report);
    }
    if report["agent"] == "claude-code" {
        let project = continuation::restored_project_directory(&dest, 0).ok();
        report["project_directory"] = json!(project);
        claude::refresh_report(&dest, &mut report, project.as_deref())?;
        return Ok(report);
    }
    let mut candidates = report["native_candidates"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for id in history::added_sessions(&dest)? {
        if !candidates.iter().any(|candidate| candidate == &id) {
            candidates.push(json!(id));
        }
    }
    report["native_candidates"] = json!(candidates);
    let codex_home = dest.join("codex");
    if codex_home.canonicalize()? != codex_home {
        return Err("The restore folder moved or does not match its restore report".into());
    }
    let project = continuation::restored_project_directory(&dest, 0).ok();
    report["project_directory"] = json!(project);
    let cwd = project.as_deref().unwrap_or(&dest);
    if project.is_none() && report["linked_checkout"].is_object() {
        if let Some(fields) = report.as_object_mut() {
            fields.remove("continue_command");
        }
    } else {
        report["continue_command"] =
            json!(continuation::codex_command(&codex_home, cwd, None, None)?);
    }
    memory::refresh_launch_commands(&mut report, &dest, cwd)?;
    Ok(report)
}

pub fn verify_restored(dest: PathBuf, codex_bin: Option<PathBuf>) -> Result<Value> {
    let report = load_restore_report(&dest)?;
    if let Some(providers) = report["providers"].as_array() {
        return bundle_set::verify(&dest.canonicalize()?, providers, codex_bin);
    }
    verify_provider(dest, &report, codex_bin)
}

fn verify_provider(dest: PathBuf, report: &Value, codex_bin: Option<PathBuf>) -> Result<Value> {
    if report["agent"] == "claude-code" {
        return Ok(json!({
            "agent": Agent::ClaudeCode,
            "verification": "local_files_only",
            "claude_sessions": report["claude_sessions"],
            "claude_profile": report["claude_profile"],
            "archive_only": report["archive_only"],
        }));
    }
    verify_restored_sessions(dest, codex_bin)
}

pub fn restore_with_relinks(
    bundle: PathBuf,
    key: Option<PathBuf>,
    dest: PathBuf,
    approved_plan: Option<&str>,
    relinks: BTreeMap<String, PathBuf>,
    existing_project: Option<PathBuf>,
) -> Result<Value> {
    restore_with_progress(
        bundle,
        key,
        dest,
        approved_plan,
        relinks,
        existing_project,
        |_| {},
    )
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub enum RestoreProgress {
    Reading { percent: u8 },
    Opening,
    Checking { agent: Agent, percent: u8 },
    Workspace { agent: Agent },
    Finishing,
}

pub fn restore_with_progress(
    bundle: PathBuf,
    key: Option<PathBuf>,
    dest: PathBuf,
    approved_plan: Option<&str>,
    relinks: BTreeMap<String, PathBuf>,
    existing_project: Option<PathBuf>,
    mut progress: impl FnMut(RestoreProgress),
) -> Result<Value> {
    let relinks = references::resolve_relinks(&relinks)?;
    let leaf = dest
        .file_name()
        .ok_or("Choose a new folder for the restore")?;
    let base = parent(&dest).canonicalize()?;
    let dest = base.join(leaf);
    if fs::symlink_metadata(&dest).is_ok() {
        return Err("The destination already exists. Choose a new folder.".into());
    }
    let bundle = bundle.canonicalize()?;
    let mut source = fs::File::open(&bundle)?;
    let mut snapshot = tempfile()?;
    let (digest, _) = {
        let mut report = report_bytes(source.metadata()?.len(), |percent| {
            progress(RestoreProgress::Reading { percent })
        });
        report(0);
        hash_copy_with_buffer(&mut source, &mut snapshot, &mut vec![0; 128 * 1024], report)?
    };
    snapshot.rewind()?;
    progress(RestoreProgress::Opening);
    let mut reader = bundle::open(snapshot, key)?;
    if let Some(providers) = bundle_set::providers(&mut reader)? {
        if !relinks.is_empty() || existing_project.is_some() {
            return Err("Restore a combined bundle into a new folder without checkout links or attachment replacements.".into());
        }
        return bundle_set::restore(
            reader,
            providers,
            dest,
            &bundle,
            &digest,
            approved_plan,
            &mut progress,
        );
    }
    let linked = existing_project
        .as_deref()
        .map(|path| linked_project::inspect(path, &dest))
        .transpose()?;
    let plan_id = if let Some(project) = &linked {
        plan_id(json!([
            "restore-linked-v1",
            bundle,
            dest,
            digest,
            relinks,
            project
        ]))?
    } else {
        plan_id(json!(["restore-v2", bundle, dest, digest, relinks]))?
    };
    if approved_plan.is_some_and(|approved| approved != plan_id) {
        return Err(if linked.is_some() {
            "The bundle, restore destination, or linked checkout changed. Refresh the preview."
        } else {
            "The bundle or restore destination changed. Refresh the preview."
        }
        .into());
    }
    let stage = approved_plan
        .is_some()
        .then(|| tempdir_in(&base))
        .transpose()?;
    let report = restore_member(
        reader,
        &dest,
        plan_id,
        stage.as_ref(),
        &base,
        relinks,
        linked.as_ref(),
        None,
        &mut progress,
    )?;
    if let Some(stage) = stage {
        publish_restore(&stage, &dest)?;
    }
    Ok(report)
}

fn restore_member(
    reader: bundle::BundleReader,
    dest: &Path,
    plan_id: String,
    stage: Option<&TempDir>,
    scratch_parent: &Path,
    relinks: BTreeMap<String, PathBuf>,
    linked: Option<&linked_project::Checkout>,
    expected: Option<Agent>,
    progress: &mut dyn FnMut(RestoreProgress),
) -> Result<Value> {
    let mut preview_workspace = None;
    let VerifiedBundle {
        manifest,
        mut archive,
    } = reader.verify(
        |manifest, path| {
            if let Some(stage) = stage {
                return Ok(Some(stage.path().to_path_buf()));
            }
            let workspace_entry = matches!(
                path,
                ["git" | "worktree", ..] | ["workspaces", _, "git", ..]
            );
            if manifest.agent != Agent::ClaudeCode || !workspace_entry || manifest.project.is_none()
            {
                return Ok(None);
            }
            if preview_workspace.is_none()
                && manifest
                    .files
                    .keys()
                    .any(|name| name.starts_with(claude::ORIGINAL))
            {
                preview_workspace = Some(tempdir_in(scratch_parent)?);
            }
            Ok(preview_workspace
                .as_ref()
                .map(|scratch| scratch.path().to_path_buf()))
        },
        |agent, percent| progress(RestoreProgress::Checking { agent, percent }),
    )?;
    if expected.is_some_and(|agent| agent != manifest.agent) {
        return Err("A provider bundle does not match its listed provider.".into());
    }
    let is_claude = manifest.agent == Agent::ClaudeCode;
    if is_claude && !relinks.is_empty() {
        return Err("Attachment relinking is currently available for Codex bundles".into());
    }
    if let Some(linked) = linked {
        let primary = manifest
            .project
            .as_ref()
            .ok_or("The bundle has no primary Git workspace to link")?;
        if linked.head != primary.head {
            return Err(
                "The existing checkout must be at the same commit as the bundled workspace.".into(),
            );
        }
    }
    let projects =
        continuation::project_paths(&manifest, dest, linked.map(|item| item.path.as_path()));
    let claude_profile = if is_claude {
        Some(claude_profile::plan(
            &mut archive,
            &manifest,
            &projects,
            dest,
        )?)
    } else {
        None
    };
    let workspace_stage = stage
        .or(preview_workspace.as_ref())
        .map(|stage| stage.path().canonicalize())
        .transpose()?;
    if let Some(root) = &workspace_stage {
        if manifest.project.is_some() {
            progress(RestoreProgress::Workspace {
                agent: manifest.agent,
            });
        }
        restore_workspaces(root, manifest.project.as_ref(), &manifest.workspaces)?;
    }
    progress(RestoreProgress::Finishing);
    let mut claude_sessions = Vec::new();
    let (native_candidates, archive_only) = if is_claude {
        claude_sessions = claude::plan(
            &mut archive,
            &manifest,
            &projects,
            dest,
            workspace_stage.as_deref(),
        )?;
        let (mapped, archived) = claude::session_status(&claude_sessions);
        (
            mapped.into_iter().map(str::to_owned).collect(),
            archived.into_iter().map(str::to_owned).collect(),
        )
    } else {
        continuation::bundle_sessions(&mut archive, &manifest, dest, &projects)?
    };
    let codex_home = dest.join("codex");
    let project_directory = manifest.project.as_ref().map(|_| {
        linked
            .map(|item| item.path.clone())
            .unwrap_or_else(|| dest.join("project"))
    });
    let memory_stores = memory::bundle_report(
        &mut archive,
        &manifest.files,
        dest,
        project_directory.as_deref().unwrap_or(dest),
        stage.is_some(),
    )?;
    let references = references::Targets::new(&manifest, dest, relinks);
    let reference_plan = if is_claude {
        Vec::new()
    } else {
        references.report(&mut archive, &manifest, &native_candidates)?
    };
    let configuration = manifest
        .files
        .keys()
        .filter_map(|name| name.strip_prefix("configuration/"))
        .collect::<Vec<_>>();
    let workspaces = manifest
        .project
        .iter()
        .chain(&manifest.workspaces)
        .enumerate()
        .map(|(index, project)| {
            json!({
                "source": project.cwd, "branch": project.branch, "head": project.head,
                "destination": if index == 0 { project_directory.clone() }
                    else { Some(dest.join(workspace_prefix(index)).join("project")) },
            })
        })
        .collect::<Vec<_>>();
    let dependencies = manifest
        .files
        .get(reconnect::FILE)
        .map(|entry| reconnect::decode(archive.by_name(&entry.member)?))
        .transpose()?;
    let mut report = json!({
        "agent": manifest.agent,
        "plan_id": plan_id,
        "restored_at": stage.is_some().then(|| std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()),
        "destination": dest, "selected_files": manifest.files.keys().collect::<Vec<_>>(),
        "project": manifest.project.as_ref().map(|repo| &repo.head),
        "source_project": manifest.project.as_ref().map(|repo| &repo.cwd),
        "session_rewrite_version": 2,
        "workspaces": workspaces,
        "linked_checkout": linked.map(|item| json!({
            "path": item.path, "head": item.head, "branch": item.branch,
            "changes": item.changes, "snapshot_directory": dest.join("project"),
        })),
        "configuration": configuration,
        "dependencies": dependencies,
        "references": reference_plan,
        "reference_source_home": manifest.codex_home,
        "reference_source_os": manifest.source_os,
        "reference_files": references.files(),
        "session_status": if !native_candidates.is_empty() { "pending_native_verification" }
            else if !archive_only.is_empty() { "archive_only" }
            else { "no_sessions" },
        "native_candidates": native_candidates,
        "archive_only": archive_only,
        "project_directory": project_directory,
        "memory_stores": memory_stores,
        "next_step": if stage.is_none() { "confirm_restore" }
            else if !native_candidates.is_empty() { "verify_restored_sessions" }
            else if memory_stores.iter().any(memory::MemoryReport::can_launch) { "verify_restored_memories" }
            else if project_directory.is_some() { "open_restored_project" }
            else { "review_restored_files" },
        "command_shell": if cfg!(windows) { "powershell" } else { "posix" },
    });
    if is_claude {
        report["claude_home"] = json!(dest.join("claude"));
        report["claude_sessions"] = json!(claude_sessions);
        report["claude_profile"] = json!(claude_profile);
    } else {
        report["codex_home"] = json!(codex_home);
    }
    if let Some(stage) = stage {
        let cwd = project_directory.as_deref().unwrap_or(dest);
        if is_claude {
            let stage_root = stage.path().canonicalize()?;
            claude::restore(
                &stage_root,
                dest,
                &manifest,
                &projects,
                &mut claude_sessions,
            )?;
            if let Some(profile) = &claude_profile {
                profile.restore(&stage_root, dest)?;
            }
            let (mapped, archived) = claude::session_status(&claude_sessions);
            report["native_candidates"] = json!(mapped);
            report["archive_only"] = json!(archived);
            report["session_status"] = json!(if !mapped.is_empty() {
                "resume_command_ready"
            } else if !archived.is_empty() {
                "archive_only"
            } else {
                "no_sessions"
            });
            report["next_step"] = json!(if !mapped.is_empty() {
                "resume_in_claude_code"
            } else if project_directory.is_some() {
                "open_restored_project"
            } else {
                "review_restored_files"
            });
            report["claude_sessions"] = json!(claude_sessions);
            report["continue_command"] = json!(claude::command(&dest.join("claude"), cwd, None)?);
        } else {
            report["continue_command"] =
                json!(continuation::codex_command(&codex_home, cwd, None, None)?);
            fs::create_dir_all(stage.path().join("codex"))?;
            restore_sessions(stage.path(), dest, &manifest, &references, &projects)?;
            references.restore_documents(stage.path(), &manifest)?;
            restore_skills(stage.path(), &mut report)?;
            memory::archive_inactive(stage.path(), &memory_stores)?;
        }
        fs::write(
            stage.path().join("restore-report.json"),
            serde_json::to_vec_pretty(&report)?,
        )?;
        if let Some(linked) = linked {
            if linked_project::inspect(&linked.path, dest)? != *linked {
                return Err("The bundle, restore destination, or linked checkout changed. Refresh the preview.".into());
            }
        }
    }
    Ok(report)
}

fn publish_restore(stage: &TempDir, dest: &Path) -> Result<()> {
    #[cfg(unix)]
    fs::create_dir(dest)?;
    if let Err(error) = fs::rename(stage.path(), dest) {
        #[cfg(unix)]
        let _ = fs::remove_dir(dest);
        return Err(error.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;
    use tempfile::tempdir;

    #[test]
    fn rejects_platform_collisions() {
        for invalid in [
            "../escape",
            "C:/escape",
            "x/NUL.txt",
            "folder/end.",
            "a/.GIT/b",
        ] {
            assert!(parts(invalid).is_err());
        }
        assert!(validate_names(["Skill/one", "skill/two"]).is_err());
        assert!(validate_names(["one", "one/two"]).is_err());
    }

    #[test]
    fn rebases_paths_in_both_directions() {
        assert_eq!(
            rebase_path(
                r"d:\Work\old\src",
                r"D:\WORK\old",
                Path::new("/Users/new/project")
            )
            .unwrap(),
            Path::new("/Users/new/project")
                .join("src")
                .to_string_lossy(),
        );
        assert_eq!(
            rebase_path(
                "/Users/old/project/src",
                "/Users/old/project",
                Path::new(r"D:\Work\new")
            )
            .unwrap(),
            Path::new(r"D:\Work\new").join("src").to_string_lossy(),
        );
        assert!(rebase_path(
            "/Users/old/project-copy",
            "/Users/old/project",
            Path::new("/new")
        )
        .is_none());
    }

    fn fixtures(temp: &Path) -> Result<Roots> {
        let codex = temp.join("source/.codex");
        let skills = temp.join("source/skills");
        for name in ["keep", "skip"] {
            fs::create_dir_all(skills.join(name))?;
            fs::write(skills.join(name).join("SKILL.md"), name)?;
        }
        fs::create_dir_all(codex.join("generated_images"))?;
        fs::write(
            codex.join("generated_images/skipped.txt"),
            "unselected artifact",
        )?;
        fs::write(codex.join("auth.json"), "unselected credentials")?;
        Ok(Roots {
            codex,
            skills,
            claude: temp.join(".claude"),
            claude_user_config: temp.join(claude_profile::USER_CONFIG),
        })
    }

    fn recipient(key: &Path) -> Result<String> {
        Ok(generate_key(key.into())?["recipient"]
            .as_str()
            .unwrap()
            .to_owned())
    }

    #[test]
    fn one_explicit_skill_and_wrong_key() -> Result<()> {
        let temp = tempdir()?;
        let root = temp.path().canonicalize()?;
        let key = root.join("correct.key");
        let wrong = root.join("wrong.key");
        let encrypted = root.join("selected.age");
        let restored = root.join("restored");
        let pubkey = recipient(&key)?;
        recipient(&wrong)?;
        assert!(preview_export(fixtures(&root)?, Selection::default(), None).is_err());
        let selection = || Selection {
            skills: vec!["keep".into()],
            ..Selection::default()
        };
        let preview = preview_export(fixtures(&root)?, selection(), Some(&pubkey))?;
        assert_eq!(preview["files"], json!(["shared/skills/keep/SKILL.md"]));
        assert!(!encrypted.exists());
        export(
            fixtures(&root)?,
            selection(),
            Some(&pubkey),
            encrypted.clone(),
            preview["plan_id"].as_str().unwrap(),
        )?;
        assert!(restore(encrypted.clone(), Some(wrong), restored.clone(), None).is_err());
        assert!(!restored.exists());
        let restore_preview =
            restore(encrypted.clone(), Some(key.clone()), restored.clone(), None)?;
        let plan = restore_preview["plan_id"].as_str();
        assert_eq!(restore_preview["selected_files"], preview["files"]);
        assert!(!restored.exists());
        restore(encrypted.clone(), Some(key.clone()), restored.clone(), plan)?;
        assert_eq!(
            fs::read_to_string(restored.join("shared/skills/keep/SKILL.md"))?,
            "keep"
        );
        assert!(!restored.join("shared/skills/skip").exists());
        assert!(!restored.join("codex/auth.json").exists());
        assert!(!restored.join("codex/generated_images").exists());
        assert!(restore(encrypted.clone(), Some(key.clone()), restored.clone(), plan).is_err());
        let mut bytes = fs::read(&encrypted)?;
        *bytes.last_mut().unwrap() ^= 1;
        fs::write(&encrypted, bytes)?;
        let failed = root.join("tampered");
        assert!(restore(encrypted, Some(key), failed.clone(), None).is_err());
        assert!(!failed.exists());
        Ok(())
    }

    #[test]
    fn restores_git_index_worktree_and_session() -> Result<()> {
        let temp = tempdir()?;
        let root = temp.path().canonicalize()?;
        let roots = fixtures(&root)?;
        let project = root.join("source/project");
        fs::create_dir(&project)?;
        git(&project, &["init", "-b", "topic"])?;
        let tracked = project.join("tracked.txt");
        fs::write(&tracked, "base\n")?;
        git(&project, &["add", "tracked.txt"])?;
        git(
            &project,
            &[
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "-m",
                "base",
            ],
        )?;
        fs::write(&tracked, "staged\n")?;
        git(&project, &["add", "tracked.txt"])?;
        fs::write(&tracked, "working\n")?;
        fs::write(project.join("selected.md"), b"notes")?;
        fs::write(project.join(".env"), b"private")?;
        let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
        let rollout = format!("sessions/2026/12/03/rollout-2026-12-03T00-00-00-{id}.jsonl");
        let source = roots.codex.join(&rollout);
        fs::create_dir_all(parent(&source))?;
        let timestamp = "2026-12-03T00:00:00Z";
        let raw = format!(
            "{}\n{}\n{}\n{}\n",
            json!({"timestamp":timestamp,"type":"session_meta","payload":{
                "id":id,"cwd":project,"timestamp":timestamp,"originator":"codex_cli_rs",
                "cli_version":"0.1.0","source":"cli","model_provider":"openai","history_mode":"paginated"
            }}),
            json!({"timestamp":timestamp,"type":"response_item","payload":{
                "type":"message","role":"user","content":[{"type":"input_text","text":project}]
            }}),
            json!({"timestamp":timestamp,"type":"event_msg","payload":{
                "type":"thread_settings_applied","thread_settings":{"cwd":project,"runtime_workspace_roots":[project]}
            }}),
            json!({"timestamp":timestamp,"type":"world_state","payload":{
                "state":{"environments":{"environments":{"local":{"cwd":project}}}}
            }})
        );
        fs::write(source, &raw)?;
        let inventory_roots = || roots.clone();
        fs::write(
            roots.codex.join("session_index.jsonl"),
            format!(
                "{{unfinished}}\n{}\n",
                json!({"id": id, "thread_name": "Audit project dependencies\nMore details"})
            ),
        )?;
        let scanned = inventory(inventory_roots())?;
        assert_eq!(
            scanned["session_titles"][&rollout],
            "Audit project dependencies"
        );
        assert!(scanned["session_activity_ms"][&rollout].as_u64().is_some());
        assert_eq!(
            scanned["session_projects"][0]["project"],
            path_name(&project)?
        );
        let assigned = root.join("assigned-project");
        fs::write(
            roots.codex.join(".codex-global-state.json"),
            serde_json::to_vec(&json!({
                "thread-project-assignments": { id: { "projectId": "assigned", "projectKind": "local" } },
                "local-projects": { "assigned": { "rootPaths": [assigned] } },
            }))?,
        )?;
        assert_eq!(
            inventory(inventory_roots())?["session_projects"],
            json!([{ "project": assigned, "sessions": [rollout] }])
        );
        let key = root.join("key");
        let bundle = root.join("work.age");
        let restored = root.join("restored");
        let selection = || Selection {
            project: Some(project.clone()),
            project_files: vec!["selected.md".into()],
            sessions: vec![rollout.clone()],
            ..Selection::default()
        };
        let public_key = recipient(&key)?;
        let preview = preview_export(inventory_roots(), selection(), Some(&public_key))?;
        fs::write(&tracked, "changed\n")?;
        assert_eq!(
            export(
                inventory_roots(),
                selection(),
                Some(&public_key),
                bundle.clone(),
                preview["plan_id"].as_str().unwrap()
            )
            .unwrap_err()
            .to_string(),
            "The export inputs changed. Refresh the preview."
        );
        assert!(!bundle.exists());
        fs::write(&tracked, "working\n")?;
        export(
            roots,
            selection(),
            Some(&public_key),
            bundle.clone(),
            preview["plan_id"].as_str().unwrap(),
        )?;
        let preview = restore(bundle.clone(), Some(key.clone()), restored.clone(), None)?;
        let report = restore(
            bundle,
            Some(key),
            restored.clone(),
            preview["plan_id"].as_str(),
        )?;
        assert_eq!(report["native_candidates"], json!([id]));
        let new_project = restored.join("project");
        assert_eq!(git(&new_project, &["show", ":tracked.txt"])?, b"staged\n");
        assert_eq!(
            git(&new_project, &["branch", "--show-current"])?,
            b"topic\n"
        );
        assert_eq!(fs::read(new_project.join("tracked.txt"))?, b"working\n");
        assert_eq!(fs::read(new_project.join("selected.md"))?, b"notes");
        assert!(!new_project.join(".env").exists());
        assert_eq!(
            fs::read_to_string(restored.join("original").join(&rollout))?,
            raw
        );
        let resumed = fs::read_to_string(restored.join("codex").join(rollout))?;
        let mut lines = resumed.lines();
        let meta: Value = serde_json::from_str(lines.next().unwrap())?;
        let message: Value = serde_json::from_str(lines.next().unwrap())?;
        let settings: Value = serde_json::from_str(lines.next().unwrap())?;
        let world: Value = serde_json::from_str(lines.next().unwrap())?;
        assert_eq!(meta["payload"]["cwd"], json!(new_project));
        assert_eq!(meta["payload"]["history_mode"], "legacy");
        assert_eq!(message["payload"]["content"][0]["text"], json!(project));
        assert_eq!(
            settings["payload"]["thread_settings"]["cwd"],
            json!(new_project)
        );
        assert_eq!(
            settings["payload"]["thread_settings"]["runtime_workspace_roots"],
            json!([new_project])
        );
        assert_eq!(
            world["payload"]["state"]["environments"]["environments"]["local"]["cwd"],
            json!(new_project)
        );
        if env::var_os("AGENT_MIGRATION_NATIVE_VERIFY").is_some() {
            verify_codex_resume(&restored, id)?;
        }
        Ok(())
    }

    fn verify_codex_resume(home: &Path, id: &str) -> Result<()> {
        use std::{process::Stdio, sync::mpsc, thread, time::Duration};
        let project = home.join("project");
        let mut child = Command::new("codex")
            .arg("app-server")
            .env("CODEX_HOME", home.join("codex"))
            .current_dir(&project)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        let (send, receive) = mpsc::channel();
        let mut input = child.stdin.take().ok_or("Codex stdin unavailable")?;
        let output = child.stdout.take().ok_or("Codex stdout unavailable")?;
        let reader = thread::spawn(move || {
            for line in BufReader::new(output)
                .lines()
                .map_while(std::result::Result::ok)
            {
                if let Ok(message) = serde_json::from_str::<Value>(&line) {
                    if message.get("id").is_some() && send.send(message).is_err() {
                        break;
                    }
                }
            }
        });
        let result = (|| -> Result<()> {
            for request in [
                json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
                    "clientInfo":{"name":"migration-smoke","version":"0.1.0"}
                }}),
                json!({"jsonrpc":"2.0","method":"initialized","params":{}}),
                json!({"jsonrpc":"2.0","id":2,"method":"thread/read","params":{"threadId":id,"includeTurns":false}}),
                json!({"jsonrpc":"2.0","id":3,"method":"thread/resume","params":{"threadId":id,"cwd":project}}),
            ] {
                writeln!(input, "{request}")?;
                if request.get("id").is_none() {
                    continue;
                }
                let response = receive.recv_timeout(Duration::from_secs(10))?;
                if response.get("error").is_some() || response["id"] != request["id"] {
                    return Err(format!("Codex app-server 验证失败：{}", request["method"]).into());
                }
                if request["id"] != 1 {
                    let thread = &response["result"]["thread"];
                    if thread["id"] != id || thread["cwd"] != json!(project) {
                        return Err("Codex 宿主返回的会话 ID 或工作目录不匹配".into());
                    }
                }
            }
            Ok(())
        })();
        let _ = child.kill();
        let _ = child.wait();
        let _ = reader.join();
        result
    }
}
