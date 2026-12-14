//! Cheap discovery for display and publication. Explicit links and restores
//! always read the checkout again before writing anything.
use super::*;
use std::sync::{Mutex, OnceLock};

pub(super) fn root(cwd: &str) -> Option<PathBuf> {
    let dir = Path::new(cwd).canonicalize().ok()?;
    dir.ancestors()
        .find(|path| path.join(".git").exists())
        .map(Path::to_owned)
}

type Origins = BTreeMap<PathBuf, (String, Option<String>)>;

fn fingerprint(repo: &Path) -> Option<String> {
    let file = repo.join(".git/config");
    if !file.is_file() || file.metadata().ok()?.len() > 1024 * 1024 {
        return None;
    }
    let data = fs::read(file).ok()?;
    // Included files and conditional includes can change independently.
    if data.windows(7).any(|s| s.eq_ignore_ascii_case(b"include"))
        || data
            .windows(14)
            .any(|s| s.eq_ignore_ascii_case(b"worktreeconfig"))
    {
        return None;
    }
    Some(sha256_hex(&data))
}

fn remote(repo: &Path, cache: bool) -> Option<String> {
    static CACHE: OnceLock<Mutex<Origins>> = OnceLock::new();
    let entries = CACHE.get_or_init(Mutex::default);
    let stamp = cache.then(|| fingerprint(repo)).flatten();
    if let Some(hash) = &stamp {
        if let Ok(map) = entries.lock() {
            if let Some((previous, url)) = map.get(repo) {
                if previous == hash {
                    return url.clone();
                }
            }
        }
    }
    let raw = git(repo, &["config", "--get", "remote.origin.url"]).ok()?;
    let value = origin(&raw);
    if let Some(hash) = stamp {
        if fingerprint(repo).as_ref() == Some(&hash) {
            if let Ok(mut map) = entries.lock() {
                if map.len() >= 1024 {
                    map.clear();
                }
                map.insert(repo.to_owned(), (hash, value.clone()));
            }
        }
    }
    value
}

pub(super) fn read(repo: &Path, cache: bool) -> Result<Project, String> {
    let info = git(
        repo,
        &[
            "rev-parse",
            "--show-toplevel",
            "HEAD^{commit}",
            "--symbolic-full-name",
            "HEAD",
        ],
    )?;
    let mut fields = info.lines();
    let invalid = "Invalid Git checkout.";
    let top = Path::new(fields.next().ok_or(invalid)?)
        .canonicalize()
        .map_err(|_| invalid)?;
    let head = fields.next().ok_or(invalid)?;
    let reference = fields.next().ok_or(invalid)?;
    if fields.next().is_some()
        || !matches!(head.len(), 40 | 64)
        || !head.bytes().all(|b| b.is_ascii_hexdigit())
        || top != repo.canonicalize().map_err(|_| invalid)?
    {
        return Err(invalid.into());
    }
    Ok(Project {
        source: git_path_name(&top).map_err(|e| e.to_string())?,
        head: head.into(),
        branch: reference
            .strip_prefix("refs/heads/")
            .unwrap_or_default()
            .into(),
        origin: remote(&top, cache),
        sessions: BTreeSet::new(),
    })
}
