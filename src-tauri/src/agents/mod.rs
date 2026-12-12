//! Provider roots, portable paths and file discovery shared by migration and sync.
pub(crate) mod claude;
pub(crate) mod codex_config;
pub(crate) mod codex_memory;
pub(crate) mod config;

use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
pub(crate) const CODEX_ARTIFACT_ROOTS: [&str; 2] = ["attachments", "generated_images"];
pub(crate) const SESSION_ROOTS: [&str; 2] = ["sessions", "archived_sessions"];

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[cfg_attr(feature = "cli", derive(clap::ValueEnum))]
#[serde(rename_all = "kebab-case")]
pub enum Agent {
    #[default]
    Codex,
    #[cfg_attr(feature = "cli", value(alias = "claude", alias = "claude_code"))]
    ClaudeCode,
}

#[derive(Clone)]
pub struct Roots {
    pub(crate) codex: PathBuf,
    pub(crate) skills: PathBuf,
    pub(crate) claude: PathBuf,
    pub(crate) claude_user_config: PathBuf,
}

impl Roots {
    pub(crate) fn profile(&self, agent: Agent) -> &Path {
        match agent {
            Agent::Codex => &self.codex,
            Agent::ClaudeCode => &self.claude,
        }
    }

    pub(crate) fn source_path(&self, agent: Agent, name: &str) -> PathBuf {
        if agent == Agent::ClaudeCode && name == claude::USER_CONFIG {
            self.claude_user_config.clone()
        } else {
            self.profile(agent).join(name)
        }
    }

    // Prefer the shared Codex skill when a legacy copy has the same name.
    pub(crate) fn skill_root(&self, agent: Agent, name: &str) -> Option<PathBuf> {
        let shared = &self.skills;
        if agent == Agent::Codex && shared.join(name).join("SKILL.md").is_file() {
            return Some(shared.clone());
        }
        let root = self.profile(agent).join("skills");
        root.join(name).join("SKILL.md").is_file().then_some(root)
    }

    pub fn new(home: &Path) -> Self {
        let claude_override = env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from);
        Self {
            codex: env::var_os("CODEX_HOME").map_or_else(|| home.join(".codex"), PathBuf::from),
            skills: home.join(".agents/skills"),
            claude_user_config: claude_override
                .as_deref()
                .unwrap_or(home)
                .join(claude::USER_CONFIG),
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
            self.claude_user_config = home.join(claude::USER_CONFIG);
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

pub(crate) fn parts(name: &str) -> Result<Vec<&str>> {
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

pub(crate) fn relative_name(path: &Path, base: &Path) -> Result<String> {
    path.strip_prefix(base)?
        .iter()
        .map(|part| part.to_str().ok_or("The file path is not UTF-8"))
        .collect::<std::result::Result<Vec<_>, _>>()
        .map(|parts| parts.join("/"))
        .map_err(Into::into)
}

pub(crate) fn disk_file(base: &Path, name: &str) -> Result<PathBuf> {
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

pub(crate) fn discover(base: &Path, folders: &[&str], session: bool) -> Result<Vec<String>> {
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

pub(crate) fn available_skills(root: &Path) -> Result<Vec<String>> {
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

pub(crate) fn codex_skill_names(roots: &Roots) -> Result<Vec<String>> {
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

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Discovery {
    Daily,
    ExportSelection,
}

pub(crate) struct SyncSourcePaths {
    pub(crate) files: [(&'static str, Vec<String>); 5],
    pub(crate) skills: Vec<String>,
}

/// Discover sync inputs without loading export titles, workspaces, or Git object sizes.
pub(crate) fn sync_source_paths(
    roots: &Roots,
    agent: Agent,
    scope: Discovery,
    confirmed_claude_session: impl Fn(&str, &Path) -> bool,
) -> Result<SyncSourcePaths> {
    let paths = match agent {
        Agent::Codex => SyncSourcePaths {
            files: [
                ("sessions", discover(&roots.codex, &SESSION_ROOTS, true)?),
                ("memories", codex_memory::inventory(&roots.codex)?.0),
                ("guidance", guidance_files(&roots.codex, "AGENTS.md")),
                ("configuration", codex_config::inventory(&roots.codex)?),
                (
                    "artifacts",
                    match scope {
                        Discovery::Daily => Vec::new(),
                        Discovery::ExportSelection => {
                            discover(&roots.codex, &CODEX_ARTIFACT_ROOTS, false)?
                        }
                    },
                ),
            ],
            skills: codex_skill_names(roots)?,
        },
        Agent::ClaudeCode => {
            let (memories, configuration) =
                claude::inventory(&roots.claude, &roots.claude_user_config)?;
            SyncSourcePaths {
                files: [
                    (
                        "sessions",
                        claude::sync_session_paths(&roots.claude, confirmed_claude_session)?,
                    ),
                    ("memories", memories.into_keys().collect()),
                    ("guidance", guidance_files(&roots.claude, "CLAUDE.md")),
                    ("configuration", configuration),
                    (
                        "artifacts",
                        discover(
                            &roots.claude,
                            match scope {
                                Discovery::Daily => &["plans"],
                                Discovery::ExportSelection => &claude::ARTIFACT_ROOTS,
                            },
                            false,
                        )?,
                    ),
                ],
                skills: available_skills(&roots.claude.join("skills"))?,
            }
        }
    };
    Ok(paths)
}

pub(crate) fn guidance_files(home: &Path, name: &str) -> Vec<String> {
    if home.join(name).is_file() {
        vec![name.to_owned()]
    } else {
        Vec::new()
    }
}

pub(crate) fn is_rollout(name: &str) -> bool {
    let file = name.rsplit('/').next().unwrap_or("");
    file.starts_with("rollout-") && (file.ends_with(".jsonl") || file.ends_with(".jsonl.zst"))
}

pub(crate) fn legacy_skill_directory(codex: &Path, name: &str) -> Result<PathBuf> {
    if parts(name)?.len() != 1 || name.starts_with('.') {
        return Err("Choose a user skill by name".into());
    }
    let entry = disk_file(&codex.canonicalize()?, &format!("skills/{name}/SKILL.md"))?;
    Ok(parent(&entry).to_path_buf())
}

pub(crate) fn parent(path: &Path) -> &Path {
    path.parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

pub(crate) fn split_absolute(path: &str) -> Option<(bool, Vec<&str>)> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daily_discovery_excludes_attachments_and_paste_cache_but_keeps_plans() {
        let home = tempfile::tempdir().unwrap();
        let roots = Roots::new(home.path())
            .with_overrides(Some(home.path().join("codex")), None)
            .with_claude_home(Some(home.path().join("claude")));
        for (agent, folder) in [
            (Agent::Codex, "attachments"),
            (Agent::ClaudeCode, "paste-cache"),
            (Agent::ClaudeCode, "plans"),
        ] {
            let dir = roots.profile(agent).join(folder);
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("sample"), "fixture").unwrap();
        }
        let artifacts = |agent, scope| {
            sync_source_paths(&roots, agent, scope, |_, _| false)
                .unwrap()
                .files
                .into_iter()
                .find(|(category, _)| *category == "artifacts")
                .unwrap()
                .1
        };
        assert!(artifacts(Agent::Codex, Discovery::Daily).is_empty());
        assert_eq!(
            artifacts(Agent::Codex, Discovery::ExportSelection),
            ["attachments/sample"]
        );
        assert_eq!(
            artifacts(Agent::ClaudeCode, Discovery::Daily),
            ["plans/sample"]
        );
        assert_eq!(
            artifacts(Agent::ClaudeCode, Discovery::ExportSelection),
            ["paste-cache/sample", "plans/sample"]
        );
    }
}
