//! Git snapshots and reconstruction of the staged worktree.
use super::{claude_profile, path_name, validate_names, Agent, Result, Selected};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};
use tempfile::TempDir;
use walkdir::WalkDir;

#[derive(Serialize, Deserialize)]
pub(super) struct Project {
    pub(super) cwd: String,
    pub(super) head: String,
    pub(super) branch: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) claude_memory_key: Option<String>,
}

pub(super) struct WorkspaceSnapshots {
    pub(super) primary: Option<Project>,
    pub(super) additional: Vec<Project>,
    pub(super) preview: Vec<Value>,
}

// A linked worktree uses a .git file. Ask Git which common repository
// owns it. Never infer repository identity from a folder name or origin.
pub(super) fn worktree_parents<'a>(
    roots: impl Iterator<Item = &'a PathBuf>,
) -> BTreeMap<String, String> {
    roots
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter_map(|root| {
            if !root.join(".git").is_file() {
                return None;
            }
            let dir =
                String::from_utf8(git(root, &["rev-parse", "--git-common-dir"]).ok()?).ok()?;
            let common = root
                .join(dir.trim_end_matches(['\n', '\r']))
                .canonicalize()
                .ok()?;
            if common.file_name()? != ".git" || !common.join("worktrees").is_dir() {
                return None;
            }
            let main = common.parent()?;
            if main == root {
                return None;
            }
            Some((path_name(root).ok()?, path_name(main).ok()?))
        })
        .collect()
}

pub(super) fn object_sizes<'a>(roots: impl Iterator<Item = &'a PathBuf>) -> BTreeMap<String, u64> {
    roots
        .collect::<BTreeSet<_>>()
        .into_iter()
        .filter_map(|root| {
            let stats = git(root, &["count-objects", "-v"]).ok()?;
            let stats = std::str::from_utf8(&stats).ok()?;
            Some((path_name(root).ok()?, object_size_from_stats(stats)?))
        })
        .collect()
}

fn object_size_from_stats(stats: &str) -> Option<u64> {
    let value = |key| -> Option<u64> {
        stats
            .lines()
            .find_map(|line| line.strip_prefix(key)?.parse().ok())
    };
    let kibibytes = value("size: ")?.checked_add(value("size-pack: ")?)?;
    // Git rounds down to whole KiB, so a small object store can report zero.
    if kibibytes == 0 && (value("count: ")? > 0 || value("in-pack: ")? > 0) {
        return Some(1024);
    }
    kibibytes.checked_mul(1024)
}

pub(crate) fn strip_windows_verbatim(raw: &str) -> String {
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_owned()
    } else {
        raw.to_owned()
    }
}

fn git_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(raw) = path.to_str() {
            return PathBuf::from(strip_windows_verbatim(raw));
        }
    }
    path.to_path_buf()
}

pub(crate) fn git_path_name(path: &Path) -> Result<String> {
    let raw = path_name(path)?;
    #[cfg(windows)]
    {
        return Ok(strip_windows_verbatim(&raw));
    }
    #[cfg(not(windows))]
    {
        Ok(raw)
    }
}

pub(crate) fn git(repo: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let mut git = Command::new("git");
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        git.creation_flags(0x08000000);
        git.args(["-c", "core.longpaths=true"]);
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
        .arg(git_path(repo))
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

pub(super) fn changes(project: &Path) -> Result<String> {
    Ok(String::from_utf8(git(
        project,
        &["status", "--porcelain=v1", "--untracked-files=no"],
    )?)?)
}

pub(super) fn workspace_prefix(index: usize) -> String {
    if index == 0 {
        String::new()
    } else {
        format!("workspaces/{index}/")
    }
}

pub(super) fn snapshot_projects(
    selected: &mut Selected,
    cache: &TempDir,
    include_bundle: bool,
) -> Result<WorkspaceSnapshots> {
    let mut noop = |_| {};
    snapshot_projects_cancellable(
        selected,
        cache,
        include_bundle,
        &std::sync::atomic::AtomicBool::new(false),
        &mut noop,
    )
}

pub(super) fn snapshot_projects_cancellable(
    selected: &mut Selected,
    cache: &TempDir,
    include_bundle: bool,
    cancel: &std::sync::atomic::AtomicBool,
    on_progress: &mut (dyn FnMut(super::ExportPreviewProgress) + Send),
) -> Result<WorkspaceSnapshots> {
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Mutex,
    };

    let total = selected.projects.len();
    if total == 0 {
        return Ok(WorkspaceSnapshots {
            primary: None,
            additional: Vec::new(),
            preview: Vec::new(),
        });
    }

    let has_claude_memory = selected.agent == Agent::ClaudeCode
        && selected
            .files
            .keys()
            .any(|name| name.starts_with(claude_profile::MEMORY));
    let projects_ref = &selected.projects;
    let next_index = AtomicUsize::new(0);
    let completed = AtomicUsize::new(0);
    let progress_lock = Mutex::new(on_progress);
    let results: Mutex<Vec<Option<(Project, Vec<String>, String, BTreeMap<String, PathBuf>)>>> =
        Mutex::new((0..total).map(|_| None).collect());
    let first_error: Mutex<Option<String>> = Mutex::new(None);

    let workers = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(8)
        .min(total);

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| loop {
                if cancel.load(Ordering::Relaxed)
                    || first_error.lock().map(|e| e.is_some()).unwrap_or(true)
                {
                    break;
                }
                let index = next_index.fetch_add(1, Ordering::Relaxed);
                if index >= total {
                    break;
                }
                let path = &projects_ref[index];
                let temp = cache.path().join(format!("workspace-snapshot-{index}"));
                let step_result = (|| -> Result<_> {
                    fs::create_dir(&temp)?;
                    let mut files = BTreeMap::new();
                    let (mut project, tracked, changes) =
                        snapshot(path, &temp, &mut files, include_bundle)?;
                    if has_claude_memory {
                        project.claude_memory_key = Some(claude_profile::workspace_key(path)?);
                    }
                    Ok((project, tracked, changes, files))
                })();

                match step_result {
                    Ok(item) => {
                        if let Ok(mut guard) = results.lock() {
                            guard[index] = Some(item);
                        }
                        let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                        if let Ok(mut cb) = progress_lock.lock() {
                            (*cb)(super::ExportPreviewProgress {
                                provider_index: 0,
                                provider_total: 1,
                                phase: "workspaces".into(),
                                completed: done,
                                total,
                                detail: path
                                    .file_name()
                                    .and_then(|name| name.to_str())
                                    .map(str::to_owned),
                            });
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

    let mut primary = None;
    let mut workspaces = Vec::new();
    let mut plan = Vec::new();
    let slots = results
        .into_inner()
        .map_err(|_| "Workspace snapshot interrupted")?;
    for (index, slot) in slots.into_iter().enumerate() {
        let (project, tracked, changes, files) = slot.ok_or("Export preview cancelled.")?;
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
    Ok(WorkspaceSnapshots {
        primary,
        additional: workspaces,
        preview: plan,
    })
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
        git(
            project,
            &["bundle", "create", &git_path_name(&bundle)?, "HEAD"],
        )?;
        let heads = git(project, &["bundle", "list-heads", &git_path_name(&bundle)?])?;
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
    if include_bundle {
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

pub(super) fn restore_workspaces(
    stage: &Path,
    primary: Option<&Project>,
    additional: &[Project],
) -> Result<()> {
    restore_project(stage, primary)?;
    for (index, project) in additional.iter().enumerate() {
        restore_project(&stage.join(workspace_prefix(index + 1)), Some(project))?;
    }
    Ok(())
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
            &git_path_name(&bundle)?,
            &git_path_name(&repo)?,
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
            let name = git_path_name(&patch)?;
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

#[cfg(test)]
mod tests {
    use super::strip_windows_verbatim;

    #[test]
    fn links_only_git_verified_worktrees() {
        use super::{git, git_path_name, worktree_parents};
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path().canonicalize().unwrap();
        let main = base.join("primary");
        let extra = base.join("secondary");
        let other = base.join("other");
        for dir in [&main, &other] {
            std::fs::create_dir(dir).unwrap();
            git(dir, &["init", "-q"]).unwrap();
        }
        git(
            &main,
            &[
                "-c",
                "user.name=fixture",
                "-c",
                "user.email=fixture@example.invalid",
                "commit",
                "--allow-empty",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        git(
            &main,
            &[
                "worktree",
                "add",
                "-q",
                "--detach",
                &git_path_name(&extra).unwrap(),
            ],
        )
        .unwrap();
        let result = worktree_parents([&main, &extra, &other].into_iter());
        assert_eq!(result.len(), 1);
        assert_eq!(result[extra.to_str().unwrap()], main.to_str().unwrap());
    }

    #[test]
    fn strips_windows_verbatim_prefixes_for_git() {
        assert_eq!(
            strip_windows_verbatim(r"\\?\C:\Users\runneradmin\AppData\Local\Temp\project"),
            r"C:\Users\runneradmin\AppData\Local\Temp\project"
        );
        assert_eq!(
            strip_windows_verbatim(r"\\?\UNC\server\share\repo"),
            r"\\server\share\repo"
        );
        assert_eq!(strip_windows_verbatim("/tmp/project"), "/tmp/project");
    }

    #[test]
    fn estimates_nonempty_git_object_stores_smaller_than_one_kibibyte() {
        assert_eq!(
            super::object_size_from_stats("count: 3\r\nsize: 0\r\nin-pack: 0\r\nsize-pack: 0\r\n"),
            Some(1024)
        );
        assert_eq!(
            super::object_size_from_stats("count: 0\nsize: 0\nin-pack: 3\nsize-pack: 0\n"),
            Some(1024)
        );
        assert_eq!(
            super::object_size_from_stats("count: 0\nsize: 0\nin-pack: 0\nsize-pack: 0\n"),
            Some(0)
        );
    }
}
