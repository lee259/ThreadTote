use age::{secrecy::ExposeSecret, x25519};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    io::{self, BufRead, BufReader, Read, Seek, Write},
    iter,
    path::{Path, PathBuf},
    process::Command,
};
use tempfile::{tempdir_in, tempfile, NamedTempFile, TempDir};
use unicode_normalization::UnicodeNormalization;
use walkdir::WalkDir;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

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
pub use configuration::{manage as manage_configuration, ConfigurationAction};
pub use continuation::restored_project_directory;
pub use history::{restore_history, rollback_sync};
pub use item_preview::{preview_item, preview_item_for, PreviewCategory};
pub use memory::verify_restored_memories;
pub use reconnect::{check_reconnection, dependency_inventory};
pub use session_sync::{sync_sessions, sync_with_options, SyncOptions};
pub use session_verification::verify_restored_sessions;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const SESSION_ROOTS: [&str; 2] = ["sessions", "archived_sessions"];
const ARTIFACT_ROOTS: [&str; 2] = ["attachments", "generated_images"];

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(feature = "cli", derive(clap::ValueEnum))]
#[serde(rename_all = "kebab-case")]
pub enum Agent {
    #[default]
    Codex,
    ClaudeCode,
}

#[derive(Default, Deserialize)]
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
    pub project_files: Vec<String>,
}

pub struct Roots {
    codex: PathBuf,
    skills: PathBuf,
    claude: PathBuf,
}

impl Roots {
    pub fn new(home: &Path) -> Self {
        Self {
            codex: env::var_os("CODEX_HOME").map_or_else(|| home.join(".codex"), PathBuf::from),
            skills: home.join(".agents/skills"),
            claude: env::var_os("CLAUDE_CONFIG_DIR").map_or_else(|| home.join(".claude"), PathBuf::from),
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
            self.claude = home;
        }
        self
    }
}

#[derive(Serialize, Deserialize)]
struct Project {
    cwd: String,
    head: String,
    branch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    claude_memory_key: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    member: String,
    sha256: String,
    mode: u32,
    bytes: u64,
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    format: u32,
    #[serde(default, skip_serializing_if = "is_codex")]
    agent: Agent,
    #[serde(default)]
    source_os: String,
    codex_home: String,
    project: Option<Project>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    workspaces: Vec<Project>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    knowledge: BTreeMap<String, String>,
    files: BTreeMap<String, Entry>,
}

fn is_codex(agent: &Agent) -> bool {
    *agent == Agent::Codex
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
        Agent::ClaudeCode => claude::inventory(&roots.claude),
    }
}

pub fn inventory(roots: Roots) -> Result<Value> {
    let skills = available_skills(&roots.skills)?;
    let sessions = discover(&roots.codex, &SESSION_ROOTS, true)?;
    let state = local_project_state(&roots.codex).unwrap_or_default();
    let titles = codex_session_titles(&roots.codex).unwrap_or_default();
    let mut project_for_cwd = BTreeMap::new();
    let mut groups: BTreeMap<Option<String>, Vec<&str>> = BTreeMap::new();
    let mut locations = BTreeMap::new();
    let mut session_titles = BTreeMap::new();
    let mut activity = BTreeMap::new();
    let source_codex = roots
        .codex
        .canonicalize()
        .ok()
        .and_then(|root| path_name(&root).ok());
    for session in &sessions {
        let file = roots.codex.join(session);
        if let Some(modified) = session_modified(&file) {
            activity.insert(session, modified);
        }
        let project = session_meta(&file)
            .ok()
            .map(|(id, cwd)| {
                if let Some(title) = titles.get(&id) {
                    session_titles.insert(session, title);
                }
                let git_root = project_for_cwd
                    .entry(cwd.clone())
                    .or_insert_with(|| continuation::git_root(&cwd));
                locations.insert(session, json!({
                    "git_root": git_root,
                    "within_codex_home": source_codex.as_deref()
                        .is_some_and(|root| rebase_path(&cwd, root, Path::new("codex")).is_some()),
                }));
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
    Ok(json!({
        "agent": Agent::Codex,
        "skills": skills,
        "sessions": sessions,
        "session_projects": session_projects,
        "session_locations": locations,
        "session_titles": session_titles,
        "session_activity_ms": activity,
        "memories": memories,
        "memory_sizes": memory_sizes,
        "configuration": configuration::inventory(&roots.codex)?,
        "artifacts": discover(&roots.codex, &ARTIFACT_ROOTS, false)?,
        "guidance": if roots.codex.join("AGENTS.md").is_file() { vec!["AGENTS.md"] } else { vec![] },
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
    file.starts_with("rollout-") && file.ends_with(".jsonl")
}

fn session_meta(file: &Path) -> Result<(String, String)> {
    let mut line = String::new();
    BufReader::new(fs::File::open(file)?).read_line(&mut line)?;
    let record: Value = serde_json::from_str(&line)?;
    session_meta_record(file, &record)
}

fn session_meta_record(file: &Path, record: &Value) -> Result<(String, String)> {
    let entry = &record["payload"];
    let id = entry["id"].as_str().ok_or("Session ID is missing")?;
    uuid::Uuid::parse_str(id)?;
    let cwd = entry["cwd"]
        .as_str()
        .filter(|cwd| split_absolute(cwd).is_some())
        .ok_or("The session has no absolute working directory")?;
    if record["type"] != "session_meta"
        || !file
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|name| name.ends_with(&format!("-{id}.jsonl")))
    {
        return Err("Session file name, type, or ID does not match".into());
    }
    Ok((id.into(), cwd.into()))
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

struct Selected {
    agent: Agent,
    files: BTreeMap<String, PathBuf>,
    projects: Vec<PathBuf>,
    knowledge: BTreeMap<String, String>,
    codex: PathBuf,
}

fn select(roots: Roots, chosen: Selection, cache: &TempDir) -> Result<Selected> {
    let is_claude = chosen.agent == Agent::ClaudeCode;
    let (home, skill_root) = match chosen.agent {
        Agent::Codex => (roots.codex, roots.skills),
        Agent::ClaudeCode => {
            if !chosen.artifacts.is_empty() || chosen.include_dependencies {
                return Err(
                    "Claude Code attachments and dependency checklists are not supported".into(),
                );
            }
            let skills = roots.claude.join("skills");
            (roots.claude, skills)
        }
    };
    let codex = if home.is_dir() { home.canonicalize()? } else { home };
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
        session_meta(&file)?;
        files.insert(format!("original/{name}"), file);
    }
    for name in chosen.artifacts {
        if !ARTIFACT_ROOTS.contains(&parts(&name)?[0]) {
            return Err(format!("Unsupported attachment path: {name}").into());
        }
        files.insert(format!("codex/{name}"), disk_file(&codex, &name)?);
    }
    if is_claude {
        claude_profile::collect(
            &codex,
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
        let (target, name) = if is_claude { ("claude/CLAUDE.md", "CLAUDE.md") } else { ("codex/AGENTS.md", "AGENTS.md") };
        files.insert(target.into(), disk_file(&codex, name)?);
    }
    if chosen.include_dependencies {
        let list = reconnect::inspect(&codex, &projects);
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
        let skill = skill_directory(&skill_root, &name)?;
        let prefix = if is_claude { "claude/skills" } else { "shared/skills" };
        for entry in WalkDir::new(&skill).follow_links(false) {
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
    })
}

fn git(repo: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let mut git = Command::new("git");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        git.creation_flags(0x08000000);
    }
    for (key, _) in env::vars_os() {
        if key.to_string_lossy().starts_with("GIT_") {
            git.env_remove(key);
        }
    }
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let output = git
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args([
            "-c",
            &format!("core.hooksPath={null}"),
            "-c",
            "core.autocrlf=false",
            "-c",
            "core.protectNTFS=true",
            "-c",
            "core.protectHFS=true",
            "-c",
            "core.fsmonitor=false",
        ])
        .arg("--no-replace-objects")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .map_err(|error| format!("Could not run Git: {error}"))?;
    if !output.status.success() {
        return Err(format!(
            "Git operation failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )
        .into());
    }
    Ok(output.stdout)
}

fn tracked(project: &Path) -> Result<Vec<String>> {
    let list = String::from_utf8(git(project, &["ls-files", "-z"])?)?;
    Ok(list.split_terminator('\0').map(str::to_owned).collect())
}

fn changes(project: &Path) -> Result<String> {
    Ok(String::from_utf8(git(
        project,
        &["status", "--porcelain=v1", "--untracked-files=no"],
    )?)?)
}

pub fn preview_export(roots: Roots, chosen: Selection, recipient: Option<&str>) -> Result<Value> {
    let recipient = export_recipient(recipient)?;
    let cache = tempfile::tempdir()?;
    let mut selected = select(roots, chosen, &cache)?;
    let dependencies = selected
        .files
        .get(reconnect::FILE)
        .map(|file| reconnect::decode(fs::File::open(file)?))
        .transpose()?;
    let explicit_files = selected.files.keys().cloned().collect::<Vec<_>>();
    let (project, workspaces, workspace_plan) = snapshot_projects(&mut selected, &cache, false)?;
    let primary = workspace_plan.first();
    let mut entries = BTreeMap::new();
    let mut sessions = Vec::new();
    for (name, file) in &selected.files {
        let relative = if selected.agent == Agent::Codex { name.strip_prefix("original/") } else { None };
        let mut metadata = Vec::new();
        let entry = export_entry(
            file,
            name,
            String::new(),
            &mut io::sink(),
            relative.map(|_| &mut metadata),
        )?;
        if let Some(relative) = relative {
            let (id, cwd) = session_meta_record(file, &serde_json::from_slice(&metadata)?)?;
            sessions.push((relative, id, cwd));
        }
        if let Some(relative) = name.strip_prefix(claude::ORIGINAL) {
            let (id, cwd) = claude::session_meta(file, relative)?;
            sessions.push((relative, id, cwd));
        }
        entries.insert(name.clone(), entry);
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
    Ok(json!({
        "agent": selected.agent,
        "plan_id": plan_id,
        "files": explicit_files,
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
    }))
}

fn workspace_prefix(index: usize) -> String {
    if index == 0 {
        String::new()
    } else {
        format!("workspaces/{index}/")
    }
}

fn snapshot_projects(
    selected: &mut Selected,
    cache: &TempDir,
    include_bundle: bool,
) -> Result<(Option<Project>, Vec<Project>, Vec<Value>)> {
    let mut primary = None;
    let mut workspaces = Vec::new();
    let mut plan = Vec::new();
    for (index, path) in selected.projects.iter().enumerate() {
        let temp = cache.path().join(format!("workspace-snapshot-{index}"));
        fs::create_dir(&temp)?;
        let mut files = BTreeMap::new();
        let (mut project, tracked, changes) = snapshot(path, &temp, &mut files, include_bundle)?;
        if selected.agent == Agent::ClaudeCode
            && selected
                .files
                .keys()
                .any(|name| name.starts_with(claude_profile::MEMORY))
        {
            project.claude_memory_key = Some(claude_profile::workspace_key(path)?);
        }
        let prefix = workspace_prefix(index);
        selected.files.extend(
            files
                .into_iter()
                .map(|(name, path)| (format!("{prefix}{name}"), path)),
        );
        plan.push(json!({
            "source": project.cwd, "head": project.head, "branch": project.branch,
            "tracked_files": tracked, "changes": changes.lines().collect::<Vec<_>>(),
        }));
        if index == 0 {
            primary = Some(project);
        } else {
            workspaces.push(project);
        }
    }
    Ok((primary, workspaces, plan))
}

fn snapshot(
    project: &Path,
    temp: &Path,
    files: &mut BTreeMap<String, PathBuf>,
    include_bundle: bool,
) -> Result<(Project, Vec<String>, String)> {
    let stage = git(project, &["ls-files", "-z", "--stage"])?;
    if !git(project, &["ls-files", "-u"])?.is_empty() {
        return Err("Resolve Git merge conflicts before exporting".into());
    }
    if stage
        .split(|v| *v == 0)
        .any(|line| line.starts_with(b"160000 "))
    {
        return Err("Projects with Git submodules cannot yet be restored".into());
    }
    let files_tracked = tracked(project)?;
    validate_names(files_tracked.iter().map(String::as_str))?;
    let read_head = || -> Result<String> {
        Ok(String::from_utf8(git(project, &["rev-parse", "HEAD"])?)?
            .trim()
            .into())
    };
    let head = read_head()?;
    let read_branch = || -> Result<String> {
        Ok(
            String::from_utf8(git(project, &["rev-parse", "--abbrev-ref", "HEAD"])?)?
                .trim()
                .to_owned(),
        )
    };
    let branch = read_branch()?;
    let status = changes(project)?;
    if include_bundle {
        let bundle = temp.join("project.bundle");
        git(project, &["bundle", "create", &path_name(&bundle)?, "HEAD"])?;
        let heads = git(project, &["bundle", "list-heads", &path_name(&bundle)?])?;
        if heads != format!("{head} HEAD\n").as_bytes() {
            return Err("The project changed during export. Try again.".into());
        }
        files.insert("git/project.bundle".into(), bundle);
    }
    let patches = [
        (
            "staged",
            vec![
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--binary",
                "--full-index",
                "--cached",
                head.as_str(),
            ],
        ),
        (
            "unstaged",
            vec![
                "diff",
                "--no-ext-diff",
                "--no-textconv",
                "--binary",
                "--full-index",
            ],
        ),
    ];
    for (name, args) in &patches {
        let patch = temp.join(format!("{name}.diff"));
        fs::write(&patch, git(project, args)?)?;
        files.insert(format!("git/{name}.diff"), patch);
    }
    for (name, args) in &patches {
        if fs::read(temp.join(format!("{name}.diff")))? != git(project, args)? {
            return Err("The working changes were modified during export. Try again.".into());
        }
    }
    if head != read_head()?
        || branch != read_branch()?
        || status != changes(project)?
        || stage != git(project, &["ls-files", "-z", "--stage"])?
    {
        return Err("The project changed during export. Try again.".into());
    }
    Ok((
        Project {
            claude_memory_key: None,
            cwd: path_name(project)?,
            head,
            branch,
        },
        files_tracked,
        status,
    ))
}

fn hash_copy(from: &mut impl Read, to: &mut impl Write) -> Result<(String, u64)> {
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    let mut total = 0;
    loop {
        let len = from.read(&mut buffer)?;
        if len == 0 {
            break;
        }
        hash.update(&buffer[..len]);
        to.write_all(&buffer[..len])?;
        total += len as u64;
    }
    Ok((format!("{:x}", hash.finalize()), total))
}

fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

fn file_mode(metadata: &fs::Metadata) -> u32 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o777
    }
    #[cfg(not(unix))]
    {
        let _ = metadata;
        0o600
    }
}

pub fn generate_key(path: PathBuf) -> Result<Value> {
    let identity = x25519::Identity::generate();
    let mut key = NamedTempFile::new_in(parent(&path))?;
    writeln!(key, "{}", identity.to_string().expose_secret())?;
    key.as_file().sync_all()?;
    key.persist_noclobber(&path)?;
    Ok(json!({ "identity": path, "recipient": identity.to_public().to_string() }))
}

fn export_recipient(recipient: Option<&str>) -> Result<Option<x25519::Recipient>> {
    Ok(recipient
        .map(|value| {
            value
                .parse::<x25519::Recipient>()
                .map_err(|_| "Enter a valid age public key")
        })
        .transpose()?)
}

fn export_entry(
    file: &Path,
    name: &str,
    member: String,
    output: &mut impl Write,
    metadata: Option<&mut Vec<u8>>,
) -> Result<Entry> {
    let mut source = fs::File::open(file)?;
    let before = source.metadata()?;
    let (sha256, bytes) = if let Some(metadata) = metadata {
        let mut reader = BufReader::new(&mut source);
        reader
            .by_ref()
            .take(4 * 1024 * 1024)
            .read_until(b'\n', metadata)?;
        hash_copy(&mut metadata.as_slice().chain(reader), output)?
    } else {
        hash_copy(&mut source, output)?
    };
    source.rewind()?;
    let (current, current_size) = hash_copy(&mut source, &mut io::sink())?;
    let after = source.metadata()?;
    if before.len() != bytes
        || sha256 != current
        || bytes != current_size
        || before.modified()? != after.modified()?
        || file_mode(&before) != file_mode(&after)
    {
        return Err(format!("The source file changed during export: {name}").into());
    }
    Ok(Entry {
        member,
        sha256,
        mode: file_mode(&before),
        bytes,
    })
}

fn export_plan_id(
    selected: &Selected,
    project: &Option<Project>,
    workspaces: &[Project],
    entries: &BTreeMap<String, Entry>,
    recipient: Option<&x25519::Recipient>,
) -> Result<String> {
    // A bundle's pack encoding can vary. Its checked HEAD identifies the reachable Git history.
    let files = entries
        .iter()
        .filter(|(name, _)| {
            name.as_str() != "git/project.bundle"
                && !(name.starts_with("workspaces/") && name.ends_with("/git/project.bundle"))
        })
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
    let (project, workspaces, _) = snapshot_projects(&mut selected, &cache, true)?;
    let format = if selected.agent == Agent::ClaudeCode {
        4
    } else if !workspaces.is_empty()
        || selected.files.keys().any(|name| {
            name.starts_with("configuration/")
                || name.starts_with("knowledge/")
                || name == reconnect::FILE
        }) {
        3
    } else if selected.files.keys().any(|name| is_memory_file(name)) {
        2
    } else {
        1
    };
    let mut manifest = Manifest {
        format,
        agent: selected.agent,
        source_os: env::consts::OS.into(),
        codex_home: path_name(&selected.codex)?,
        project,
        workspaces,
        knowledge: selected.knowledge.clone(),
        files: BTreeMap::new(),
    };
    let mut archive = ZipWriter::new(tempfile()?);
    let options = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated)
        .large_file(true);
    for (index, (name, file)) in selected.files.iter().enumerate() {
        let member = format!("objects/{index}");
        archive.start_file(&member, options)?;
        manifest.files.insert(
            name.clone(),
            export_entry(file, name, member, &mut archive, None)?,
        );
    }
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
    archive.start_file("manifest.json", options)?;
    serde_json::to_writer(&mut archive, &manifest)?;
    let mut plaintext = archive.finish()?;
    plaintext.rewind()?;
    let mut bundle = NamedTempFile::new_in(parent(&output))?;
    if let Some(recipient) = recipient {
        let encryptor =
            age::Encryptor::with_recipients(iter::once(&recipient as &dyn age::Recipient))?;
        let mut writer = encryptor.wrap_output(&mut bundle)?;
        io::copy(&mut plaintext, &mut writer)?;
        writer.finish()?;
    } else {
        io::copy(&mut plaintext, &mut bundle)?;
    }
    drop(plaintext);
    bundle.as_file().sync_all()?;
    bundle.persist_noclobber(&output)?;
    Ok(json!({
        "agent": manifest.agent, "bundle": output, "files": manifest.files.keys().collect::<Vec<_>>(),
        "memory_files": memory_files(&manifest.files),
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

fn verify(archive: &mut ZipArchive<fs::File>, stage: Option<&Path>) -> Result<Manifest> {
    verify_with_stage(archive, |_, _| stage)
}

fn verify_with_stage<'a>(
    archive: &mut ZipArchive<fs::File>,
    stage_for: impl Fn(&Manifest, &[&str]) -> Option<&'a Path>,
) -> Result<Manifest> {
    let header = archive.by_name("manifest.json")?;
    if header.size() > 32 * 1024 * 1024 {
        return Err("The bundle manifest is too large".into());
    }
    let manifest: Manifest = serde_json::from_reader(header)?;
    if !matches!((manifest.agent, manifest.format), (Agent::Codex, 1..=3) | (Agent::ClaudeCode, 4)) {
        return Err("Unsupported bundle version".into());
    }
    if (!manifest.workspaces.is_empty() || !manifest.knowledge.is_empty()) && manifest.format < 3 {
        return Err("Unsupported bundle version".into());
    }
    if manifest.project.is_none() && !manifest.workspaces.is_empty() {
        return Err("The project files are missing metadata".into());
    }
    let mut workspace_roots = BTreeSet::new();
    for project in manifest.project.iter().chain(&manifest.workspaces) {
        if split_absolute(&project.cwd).is_none() || !workspace_roots.insert(&project.cwd) {
            return Err("Invalid workspace mapping".into());
        }
    }
    references::validate_knowledge(&manifest)?;
    validate_names(manifest.files.keys().map(String::as_str))?;
    if archive.len() != manifest.files.len() + 1 {
        return Err("The bundle contains unlisted or duplicate objects".into());
    }
    for (index, (name, entry)) in manifest.files.iter().enumerate() {
        let path = parts(name)?;
        let codex = manifest.agent == Agent::Codex;
        let allowed = match path.as_slice() {
            ["codex", "AGENTS.md"] => codex,
            ["codex", group, _, ..] if codex => {
                ARTIFACT_ROOTS.contains(group)
                    || (manifest.format >= 2 && memory::supported(&path[1..]))
            }
            ["original", group, _, ..] if codex => SESSION_ROOTS.contains(group) && is_rollout(name),
            ["shared", "skills", _, _, ..] => codex,
            ["worktree", _, ..] => true,
            ["git", "project.bundle" | "staged.diff" | "unstaged.diff"] => true,
            ["workspaces", number, "git", "project.bundle" | "staged.diff" | "unstaged.diff"] => {
                manifest.format >= 3
                    && number.parse::<usize>().is_ok_and(|index| {
                        (1..=manifest.workspaces.len()).contains(&index)
                            && index.to_string() == *number
                    })
            }
            ["knowledge", _, _] => manifest.format >= 3 && manifest.knowledge.contains_key(name),
            ["reconnect", "dependencies.json"] => manifest.format == 3,
            ["configuration", rest @ ..] => manifest.format == 3 && configuration::supported(rest),
            _ => !codex && claude::allowed(&path),
        };
        if !allowed || entry.member != format!("objects/{index}") || entry.mode > 0o777 {
            return Err(format!("Unsupported bundle entry: {name}").into());
        }
        let mut data = archive.by_name(&entry.member)?;
        if data.size() != entry.bytes {
            return Err(format!("File size does not match: {name}").into());
        }
        let (checksum, bytes) = if let Some(stage) = stage_for(&manifest, &path) {
            let target = stage.join(name);
            fs::create_dir_all(parent(&target))?;
            let mut out = fs::File::options()
                .write(true)
                .create_new(true)
                .open(target)?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                out.set_permissions(fs::Permissions::from_mode(entry.mode))?;
            }
            hash_copy(&mut data, &mut out)?
        } else {
            hash_copy(&mut data, &mut io::sink())?
        };
        if checksum != entry.sha256 || bytes != entry.bytes {
            return Err(format!("File integrity check failed: {name}").into());
        }
    }
    Ok(manifest)
}

fn restore_project(stage: &Path, project: Option<&Project>) -> Result<()> {
    let bundle = stage.join("git/project.bundle");
    let extra = stage.join("worktree");
    let Some(project) = project else {
        if stage.join("git").exists() || extra.exists() {
            return Err("The project files are missing metadata".into());
        }
        return Ok(());
    };
    if !matches!(project.head.len(), 40 | 64)
        || !project.head.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("Invalid Git commit ID".into());
    }
    let repo = stage.join("project");
    git(
        stage,
        &[
            "clone",
            "--no-checkout",
            "--no-local",
            "--template=",
            &path_name(&bundle)?,
            &path_name(&repo)?,
        ],
    )?;
    git(&repo, &["remote", "remove", "origin"])?;
    let tree = String::from_utf8(git(
        &repo,
        &["ls-tree", "-r", "--name-only", "-z", &project.head],
    )?)?;
    validate_names(tree.split_terminator('\0'))?;
    git(&repo, &["checkout", "--detach", &project.head])?;
    if project.branch != "HEAD" {
        if project.branch.starts_with('-') {
            return Err("Invalid Git branch name".into());
        }
        git(
            &repo,
            &[
                "check-ref-format",
                &format!("refs/heads/{}", project.branch),
            ],
        )?;
        git(&repo, &["switch", "-c", &project.branch])?;
    }
    for (file, staged) in [("staged.diff", true), ("unstaged.diff", false)] {
        let patch = stage.join("git").join(file);
        if patch.metadata()?.len() != 0 {
            let name = path_name(&patch)?;
            let mut args = vec!["apply"];
            if staged {
                args.push("--index");
            }
            args.extend(["--", &name]);
            git(&repo, &args)?;
        }
    }
    validate_names(tracked(&repo)?.iter().map(String::as_str))?;
    if extra.exists() {
        let repo = repo.canonicalize()?;
        for entry in WalkDir::new(&extra).follow_links(false) {
            let entry = entry?;
            if entry.file_type().is_file() {
                let relative = entry.path().strip_prefix(&extra)?;
                let destination = repo.join(relative);
                let mut current = repo.clone();
                for component in relative.parent().unwrap_or(Path::new("")).components() {
                    current.push(component);
                    if current.exists() {
                        if current.canonicalize()? != current || !current.is_dir() {
                            return Err(
                                "A project directory conflicts with checked-out content".into()
                            );
                        }
                    } else {
                        fs::create_dir(&current)?;
                    }
                }
                if fs::symlink_metadata(&destination).is_ok() {
                    return Err(format!("Project file conflict: {}", relative.display()).into());
                }
                fs::rename(entry.path(), destination)?;
            }
        }
        fs::remove_dir_all(extra)?;
    }
    fs::remove_dir_all(stage.join("git"))?;
    Ok(())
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
                alias.strip_prefix('/').and_then(|path| path.split('/').next()),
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
    if map(&cwd).is_none() {
        return Ok((id, false));
    }
    fs::create_dir_all(parent(target))?;
    let mut output = fs::File::create(target)?;
    let mut input = BufReader::new(fs::File::open(source)?);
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

fn read_bundle_header(file: &mut fs::File) -> Result<bool> {
    const AGE_HEADER: &[u8] = b"age-encryption.org/v1";
    let mut header = [0; AGE_HEADER.len()];
    match file.read_exact(&mut header) {
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => {
            return Err("Invalid bundle format".into());
        }
        result => result?,
    }
    file.rewind()?;
    if header.starts_with(b"PK\x03\x04") {
        return Ok(false);
    }
    if header == AGE_HEADER {
        return Ok(true);
    }
    Err("Invalid bundle format".into())
}

pub fn bundle_encrypted(bundle: PathBuf) -> Result<bool> {
    if !fs::metadata(&bundle)?.is_file() {
        return Err("Choose a regular migration bundle file.".into());
    }
    read_bundle_header(&mut fs::File::open(bundle)?)
}

fn decrypt_bundle(bundle: fs::File, key: PathBuf) -> Result<fs::File> {
    if fs::metadata(&key)?.len() > 128 * 1024 {
        return Err("Invalid receiving private key file".into());
    }
    let keys = fs::read_to_string(key)?;
    let identities = keys
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .map(|line| {
            line.parse::<x25519::Identity>()
                .map_err(|_| "Invalid receiving private key format")
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let decryptor = age::Decryptor::new(BufReader::new(bundle))?;
    let mut reader = decryptor
        .decrypt(identities.iter().map(|key| key as &dyn age::Identity))
        .map_err(|_| "The private key does not match or the bundle is damaged")?;
    let mut plain = tempfile()?;
    io::copy(&mut reader, &mut plain)?;
    plain.rewind()?;
    Ok(plain)
}

fn open_bundle(bundle: PathBuf, key: Option<PathBuf>) -> Result<ZipArchive<fs::File>> {
    open_bundle_file(fs::File::open(bundle)?, key)
}

fn open_bundle_file(mut bundle: fs::File, key: Option<PathBuf>) -> Result<ZipArchive<fs::File>> {
    if read_bundle_header(&mut bundle)? {
        bundle = decrypt_bundle(
            bundle,
            key.ok_or("This bundle is encrypted. Provide the receiving private key.")?,
        )?;
    }
    Ok(ZipArchive::new(bundle)?)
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
        report["continue_command"] = json!(continuation::codex_command(&codex_home, cwd, None, None)?);
    }
    memory::refresh_launch_commands(&mut report, &dest, cwd)?;
    Ok(report)
}

pub fn verify_restored(dest: PathBuf, codex_bin: Option<PathBuf>) -> Result<Value> {
    let report = load_restore_report(&dest)?;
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
    let mut snapshot = tempfile()?;
    let (digest, _) = hash_copy(&mut fs::File::open(&bundle)?, &mut snapshot)?;
    let linked = existing_project
        .as_deref()
        .map(|path| linked_project::inspect(path, &dest))
        .transpose()?;
    let plan_id = if let Some(project) = &linked {
        plan_id(json!(["restore-linked-v1", bundle, dest, digest, relinks, project]))?
    } else {
        plan_id(json!(["restore-v2", bundle, dest, digest, relinks]))?
    };
    if approved_plan.is_some_and(|approved| approved != plan_id) {
        return Err(if linked.is_some() {
            "The bundle, restore destination, or linked checkout changed. Refresh the preview."
        } else {
            "The bundle or restore destination changed. Refresh the preview."
        }.into());
    }
    snapshot.rewind()?;
    let mut archive = open_bundle_file(snapshot, key)?;
    let stage = approved_plan
        .is_some()
        .then(|| tempdir_in(&base))
        .transpose()?;
    let manifest = verify(&mut archive, stage.as_ref().map(TempDir::path))?;
    let is_claude = manifest.agent == Agent::ClaudeCode;
    if is_claude && !relinks.is_empty() {
        return Err("Attachment relinking is currently available for Codex bundles".into());
    }
    if let Some(linked) = &linked {
        let primary = manifest.project.as_ref()
            .ok_or("The bundle has no primary Git workspace to link")?;
        if linked.head != primary.head {
            return Err("The existing checkout must be at the same commit as the bundled workspace.".into());
        }
    }
    let projects = continuation::project_paths(&manifest, &dest, linked.as_ref().map(|item| item.path.as_path()));
    let claude_profile = if is_claude {
        Some(claude_profile::plan(
            &mut archive,
            &manifest,
            &projects,
            &dest,
        )?)
    } else {
        None
    };
    let mut claude_sessions = Vec::new();
    let (native_candidates, archive_only) = if is_claude {
        claude_sessions = claude::plan(&mut archive, &manifest, &projects)?;
        let (mapped, archived) = claude::session_status(&claude_sessions);
        (mapped.into_iter().map(str::to_owned).collect(), archived.into_iter().map(str::to_owned).collect())
    } else {
        continuation::bundle_sessions(&mut archive, &manifest, &dest, &projects)?
    };
    let codex_home = dest.join("codex");
    let project_directory = manifest.project.as_ref().map(|_| {
        linked.as_ref().map(|item| item.path.clone()).unwrap_or_else(|| dest.join("project"))
    });
    let memory_stores = memory::bundle_report(
        &mut archive,
        &manifest.files,
        &dest,
        project_directory.as_deref().unwrap_or(&dest),
        approved_plan.is_some(),
    )?;
    let references = references::Targets::new(&manifest, &dest, relinks);
    let reference_plan = if is_claude { Vec::new() } else {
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
        "restored_at": approved_plan.is_some().then(|| std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs()),
        "destination": dest, "selected_files": manifest.files.keys().collect::<Vec<_>>(),
        "project": manifest.project.as_ref().map(|repo| &repo.head),
        "source_project": manifest.project.as_ref().map(|repo| &repo.cwd),
        "session_rewrite_version": 2,
        "workspaces": workspaces,
        "linked_checkout": linked.as_ref().map(|item| json!({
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
        "next_step": if approved_plan.is_none() { "confirm_restore" }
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
        restore_project(stage.path(), manifest.project.as_ref())?;
        for (index, project) in manifest.workspaces.iter().enumerate() {
            restore_project(
                &stage.path().join(workspace_prefix(index + 1)),
                Some(project),
            )?;
        }
        let cwd = project_directory.as_deref().unwrap_or(&dest);
        if is_claude {
            let stage_root = stage.path().canonicalize()?;
            claude::restore(&stage_root, &dest, &manifest, &projects, &mut claude_sessions)?;
            if let Some(profile) = &claude_profile {
                profile.restore(&stage_root, &dest)?;
            }
            let (mapped, archived) = claude::session_status(&claude_sessions);
            report["native_candidates"] = json!(mapped);
            report["archive_only"] = json!(archived);
            report["session_status"] = json!(if !mapped.is_empty() { "resume_command_ready" }
                else if !archived.is_empty() { "archive_only" } else { "no_sessions" });
            report["next_step"] = json!(if !mapped.is_empty() { "resume_in_claude_code" }
                else if project_directory.is_some() { "open_restored_project" } else { "review_restored_files" });
            report["claude_sessions"] = json!(claude_sessions);
            report["continue_command"] = json!(claude::command(&dest.join("claude"), cwd, None)?);
        } else {
            report["continue_command"] = json!(continuation::codex_command(&codex_home, cwd, None, None)?);
            fs::create_dir_all(stage.path().join("codex"))?;
            restore_sessions(stage.path(), &dest, &manifest, &references, &projects)?;
            references.restore_documents(stage.path(), &manifest)?;
            restore_skills(stage.path(), &mut report)?;
            memory::archive_inactive(stage.path(), &memory_stores)?;
        }
        fs::write(
            stage.path().join("restore-report.json"),
            serde_json::to_vec_pretty(&report)?,
        )?;
        if let Some(linked) = &linked {
            if linked_project::inspect(&linked.path, &dest)? != *linked {
                return Err("The bundle, restore destination, or linked checkout changed. Refresh the preview.".into());
            }
        }
        #[cfg(unix)]
        fs::create_dir(&dest)?;
        if let Err(error) = fs::rename(stage.path(), &dest) {
            #[cfg(unix)]
            let _ = fs::remove_dir(&dest);
            return Err(error.into());
        }
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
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
        Ok(Roots { codex, skills, claude: temp.join(".claude") })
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
        let inventory_roots = || Roots {
            codex: roots.codex.clone(),
            skills: roots.skills.clone(),
            claude: roots.claude.clone(),
        };
        fs::write(
            roots.codex.join("session_index.jsonl"),
            format!(
                "{{unfinished}}\n{}\n",
                json!({"id": id, "thread_name": "Audit project dependencies\nMore details"})
            ),
        )?;
        let scanned = inventory(inventory_roots())?;
        assert_eq!(scanned["session_titles"][&rollout], "Audit project dependencies");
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
