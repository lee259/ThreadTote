use super::{parts, relative_name, Result};
use std::{collections::BTreeMap, fs, path::Path};
use walkdir::WalkDir;

pub(crate) const DIRECTORIES: [&str; 2] = ["memories", "memories_v2"];
pub(crate) const SUMMARY: &str = "memory_summary.md";

const SUPPORT_DIRECTORIES: [&str; 3] = ["rollout_summaries", "extensions", "skills"];

pub(crate) fn supported(path: &[&str]) -> bool {
    let [directory, folder, ..] = path else {
        return false;
    };
    if !DIRECTORIES.contains(directory) || path.iter().any(|part| part.starts_with('.')) {
        return false;
    }
    match path.len() {
        2 => matches!(*folder, SUMMARY | "MEMORY.md" | "raw_memories.md"),
        _ => {
            SUPPORT_DIRECTORIES.contains(folder)
                && path.last().is_some_and(|name| name.ends_with(".md"))
        }
    }
}

pub(crate) fn store_files(home: &Path, directory: &str) -> Result<Vec<String>> {
    let root = home.join(directory);
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut files = Vec::new();
    let entries = WalkDir::new(root)
        .follow_links(false)
        .follow_root_links(false)
        .into_iter()
        .filter_entry(|entry| {
            entry.depth() == 0
                || entry.file_name().to_str().is_some_and(|name| {
                    !name.starts_with('.')
                        && (entry.depth() != 1
                            || !entry.file_type().is_dir()
                            || SUPPORT_DIRECTORIES.contains(&name))
                })
        });
    for entry in entries {
        let entry = entry?;
        if entry.file_type().is_file() {
            let name = relative_name(entry.path(), home)?;
            if parts(&name).is_ok_and(|path| supported(&path)) {
                files.push(name);
            }
        }
    }
    files.sort();
    Ok(files)
}

pub(crate) fn inventory(home: &Path) -> Result<(Vec<String>, BTreeMap<String, u64>)> {
    let mut files = Vec::new();
    let mut sizes = BTreeMap::new();
    for directory in DIRECTORIES {
        for name in store_files(home, directory)? {
            sizes.insert(name.clone(), fs::symlink_metadata(home.join(&name))?.len());
            files.push(name);
        }
    }
    Ok((files, sizes))
}
