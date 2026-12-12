use super::{parts, Result};
use std::{fs, path::Path};
pub(crate) fn supported(path: &[&str]) -> bool {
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

pub(crate) fn inventory(home: &Path) -> Result<Vec<String>> {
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
