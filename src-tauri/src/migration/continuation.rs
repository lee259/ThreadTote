use super::{
    disk_file, git, rebase_source_path, session_id_matches, session_meta_record, Manifest, Result,
    Selected,
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::{BufRead, Read},
    path::{Path, PathBuf},
};
use zip::ZipArchive;

pub(super) fn git_root(cwd: &str) -> Option<PathBuf> {
    let directory = Path::new(cwd).canonicalize().ok()?;
    // Avoid spawning Git for unrelated directories such as a user's home.
    directory
        .ancestors()
        .find(|ancestor| ancestor.join(".git").exists())?;
    let top = String::from_utf8(git(&directory, &["rev-parse", "--show-toplevel"]).ok()?).ok()?;
    let root = Path::new(top.trim_end_matches(['\r', '\n']))
        .canonicalize()
        .ok()?;
    git(&root, &["rev-parse", "--verify", "HEAD^{commit}"]).ok()?;
    Some(root)
}

pub(super) type ProjectPaths = BTreeMap<String, PathBuf>;

pub(super) fn project_paths(
    manifest: &Manifest,
    dest: &Path,
    linked: Option<&Path>,
) -> ProjectPaths {
    manifest
        .project
        .iter()
        .chain(&manifest.workspaces)
        .enumerate()
        .map(|(index, project)| {
            (
                project.cwd.clone(),
                linked
                    .filter(|_| index == 0)
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| dest.join(super::workspace_prefix(index)).join("project")),
            )
        })
        .collect()
}

pub(super) fn map_session_cwd(
    path: &str,
    source_codex: &str,
    codex: &Path,
    projects: &ProjectPaths,
    source_os: &str,
) -> Option<String> {
    projects
        .iter()
        .filter_map(|(root, target)| {
            rebase_source_path(path, root, target, source_os).map(|value| (root.len(), value))
        })
        .max_by_key(|(length, _)| *length)
        .map(|(_, value)| value)
        .or_else(|| rebase_source_path(path, source_codex, codex, source_os))
}

pub(super) fn export_sessions(
    selected: &Selected,
    records: Vec<(&str, String, String)>,
) -> Result<Vec<Value>> {
    let source_codex = super::path_name(&selected.codex)?;
    let projects = selected
        .projects
        .iter()
        .enumerate()
        .map(|(index, path)| {
            Ok((
                super::path_name(path)?,
                Path::new(&super::workspace_prefix(index)).join("project"),
            ))
        })
        .collect::<Result<ProjectPaths>>()?;
    let mut git_roots = BTreeMap::new();
    let mut sessions = Vec::new();
    for (path, id, cwd) in records {
        let id_matches = session_id_matches(Path::new(path), &id);
        let mapped = id_matches
            && map_session_cwd(
                &cwd,
                &source_codex,
                Path::new("codex"),
                &projects,
                std::env::consts::OS,
            )
            .is_some();
        let suggested_project = if mapped || !id_matches {
            None
        } else {
            git_roots
                .entry(cwd.clone())
                .or_insert_with(|| git_root(&cwd))
                .as_ref()
        };
        sessions.push(json!({
            "id": id,
            "path": path,
            "cwd": cwd,
            "status": if mapped { "pending_native_verification" } else { "archive_only" },
            "suggested_project": suggested_project,
            "reason": if !id_matches { Some("session_id_mismatch") }
                else if mapped { None } else { Some("working_directory_not_included") },
            "next_step": if mapped { "verify_after_restore" }
                else if suggested_project.is_some() { "include_project_or_archive" }
                else { "archive_original" },
        }));
    }
    Ok(sessions)
}

pub(super) fn bundle_sessions(
    archive: &mut ZipArchive<fs::File>,
    manifest: &Manifest,
    destination: &Path,
    projects: &ProjectPaths,
) -> Result<(Vec<String>, Vec<String>)> {
    let codex = destination.join("codex");
    let mut native = Vec::new();
    let mut archived = Vec::new();
    for (name, entry) in &manifest.files {
        let Some(path) = name.strip_prefix("original/") else {
            continue;
        };
        let file = archive.by_name(&entry.member)?;
        let mut reader = super::open_session_reader_from_read(path, file.take(4 * 1024 * 1024))?;
        let mut line = Vec::new();
        reader.read_until(b'\n', &mut line)?;
        let (id, cwd) = session_meta_record(&serde_json::from_slice(&line)?)?;
        let id_matches = session_id_matches(Path::new(path), &id);
        if !id_matches && manifest.format != super::CODEX_ARCHIVE_ONLY_FORMAT {
            return Err("Session file name and ID do not match".into());
        }
        let mapped = id_matches
            && map_session_cwd(
                &cwd,
                &manifest.codex_home,
                &codex,
                projects,
                &manifest.source_os,
            )
            .is_some();
        if mapped {
            native.push(id);
        } else {
            archived.push(id);
        }
    }
    Ok((native, archived))
}

pub fn restored_project_directory(destination: &Path, index: usize) -> Result<PathBuf> {
    let destination = destination.canonicalize()?;
    let report = disk_file(&destination, "restore-report.json")?;
    let report: Value = serde_json::from_reader(fs::File::open(report)?)?;
    restored_project_directory_from_report(&destination, &report, index)
}

pub(super) fn restored_project_directory_from_report(
    destination: &Path,
    report: &Value,
    index: usize,
) -> Result<PathBuf> {
    if index == 0 && report["linked_checkout"].is_object() {
        return super::linked_project::from_report(report, destination)
            .ok_or_else(|| "The linked Git checkout has moved or is no longer available.".into());
    }
    let project = destination
        .join(super::workspace_prefix(index))
        .join("project");
    let declared = if index == 0 {
        report["project"].is_string()
    } else {
        report["workspaces"][index]["destination"]
            .as_str()
            .map(Path::new)
            == Some(project.as_path())
    };
    if !declared || !project.is_dir() || project.canonicalize()? != project {
        return Err("Restored Git project not found".into());
    }
    Ok(project)
}

pub(super) fn codex_command(
    home: &Path,
    cwd: &Path,
    id: Option<&str>,
    executable: Option<&Path>,
) -> Result<String> {
    codex_command_with_config(home, cwd, id, executable, &[])
}

pub(super) fn codex_command_with_config(
    home: &Path,
    cwd: &Path,
    id: Option<&str>,
    executable: Option<&Path>,
    config: &[&str],
) -> Result<String> {
    let home = super::path_name(home)?;
    let cwd = super::path_name(cwd)?;
    let executable = super::path_name(executable.unwrap_or_else(|| Path::new("codex")))?;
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
        let mut args = id.map_or_else(
            || format!("-C {}", quote(&cwd)),
            |id| format!("resume -C {} {}", quote(&cwd), quote(id)),
        );
        for entry in config {
            args.push_str(&format!(" -c {}", quote(entry)));
        }
        Ok(format!(
            "& {{ $previous = $env:CODEX_HOME; try {{ $env:CODEX_HOME = {}; & {} {} }} finally {{ $env:CODEX_HOME = $previous }} }}",
            quote(&home), quote(&executable), args
        ))
    } else {
        let quote = |value: &str| format!("'{}'", value.replace('\'', "'\\''"));
        let mut args = id.map_or_else(
            || format!("-C {}", quote(&cwd)),
            |id| format!("resume -C {} {}", quote(&cwd), quote(id)),
        );
        for entry in config {
            args.push_str(&format!(" -c {}", quote(entry)));
        }
        Ok(format!(
            "CODEX_HOME={} {} {}",
            quote(&home),
            quote(&executable),
            args
        ))
    }
}
