use super::{git, hash_copy, path_name, Result};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

#[derive(PartialEq, Serialize)]
pub(super) struct Checkout {
    pub path: PathBuf,
    pub head: String,
    pub branch: String,
    pub changes: Vec<String>,
    fingerprint: String,
}

fn git_text(path: &Path, args: &[&str]) -> Result<String> {
    Ok(String::from_utf8(git(path, args)?)?.trim().to_owned())
}

fn checkout_root(path: &Path) -> Result<PathBuf> {
    let root = path.canonicalize()?;
    let top = PathBuf::from(git_text(&root, &["rev-parse", "--show-toplevel"])?);
    if top.canonicalize()? != root {
        return Err("Choose the root of an existing Git checkout.".into());
    }
    Ok(root)
}

pub(super) fn inspect(path: &Path, destination: &Path) -> Result<Checkout> {
    let path = checkout_root(path)?;
    if destination.starts_with(&path) {
        return Err("Choose a restore folder outside the existing Git checkout.".into());
    }
    let head = git_text(&path, &["rev-parse", "--verify", "HEAD"])?;
    let branch = git_text(&path, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let status = String::from_utf8_lossy(&git(
        &path,
        &["status", "--porcelain=v1", "--untracked-files=all"],
    )?)
    .lines()
    .map(str::to_owned)
    .collect();
    let diff = ["diff", "--no-ext-diff", "--no-textconv", "--binary"];
    let staged = Sha256::digest(git(&path, &[&diff[..], &["--cached"]].concat())?);
    let unstaged = Sha256::digest(git(&path, &diff)?);
    let mut untracked = Vec::new();
    let paths = String::from_utf8(git(
        &path,
        &["ls-files", "--others", "--exclude-standard", "-z"],
    )?)?;
    for relative in paths.split_terminator('\0') {
        let entry = path.join(relative);
        let metadata = fs::symlink_metadata(&entry)?;
        let digest = if metadata.is_symlink() {
            path_name(&fs::read_link(&entry)?)?
        } else if metadata.is_file() && entry.canonicalize()?.starts_with(&path) {
            hash_copy(&mut fs::File::open(&entry)?, &mut io::sink())?.0
        } else {
            continue;
        };
        untracked.push((relative, digest));
    }
    Ok(Checkout {
        path,
        head,
        branch,
        changes: status,
        fingerprint: super::plan_id(serde_json::json!([
            format!("{staged:x}"),
            format!("{unstaged:x}"),
            untracked,
        ]))?,
    })
}

pub(super) fn from_report(report: &serde_json::Value, destination: &Path) -> Option<PathBuf> {
    let path = Path::new(report["linked_checkout"]["path"].as_str()?);
    (report["destination"].as_str().map(Path::new) == Some(destination)
        && path.is_absolute()
        && !path.starts_with(destination)
        && !destination.starts_with(path)
        && checkout_root(path).is_ok_and(|root| root == path))
    .then(|| path.to_owned())
}
