//! A preview reads immutable manifests. Never reset or check out the sync mirror.
use super::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Mutex,
};

const BUDGET: Duration = Duration::from_secs(12);
const INDEX_ERROR: &str = "Could not download device indexes.";

#[derive(Clone)]
pub(in crate::auto_sync) struct RemoteTree {
    pub(in crate::auto_sync) revision: String,
    pub(in crate::auto_sync) indexes: BTreeMap<String, DeviceIndex>,
}

// Only cache completed reads. A remote tip check is still required, and every
// preview re-evaluates local files, receipts, enabled agents and workspace links.
static LAST: Mutex<Option<(String, RemoteTree)>> = Mutex::new(None);

pub(in crate::auto_sync) fn remote_tree(
    home: &Path,
    url: &str,
    branch: &str,
    mirror: &Path,
) -> Result<Option<RemoteTree>, String> {
    open(home, url, branch, mirror, false)
}

fn git(dir: &Path, args: &[&str], deadline: Instant) -> Result<String, String> {
    run_git_until(
        dir,
        args,
        &AtomicBool::new(false),
        &mut |_| {},
        Some(deadline),
    )
}

pub(super) fn open(
    home: &Path,
    url: &str,
    branch: &str,
    mirror: &Path,
    names_only: bool,
) -> Result<Option<RemoteTree>, String> {
    let deadline = Instant::now() + BUDGET;
    let Some(tip) = lookup_tip(url, branch, &AtomicBool::new(false), Some(deadline))? else {
        return Ok(None);
    };
    let key = cache_key(home, url, branch)?;
    if let Ok(cache) = LAST.lock() {
        if let Some((_, view)) = cache
            .as_ref()
            .filter(|(id, view)| id == &key && view.revision == tip)
        {
            return Ok(Some(view.clone()));
        }
    }
    let root = if mirror.as_os_str().is_empty() {
        default_clone_dir(home)
    } else {
        mirror.to_owned()
    };
    let local = root.join(".git").is_dir()
        && git(&root, &["config", "--get", "remote.origin.url"], deadline).as_deref() == Ok(url)
        && git(
            &root,
            &["cat-file", "-e", &format!("{tip}^{{commit}}")],
            deadline,
        )
        .is_ok();
    let view = if local {
        read(&root, tip.clone(), names_only, false, deadline).ok()
    } else {
        None
    };
    let view = match view {
        Some(view) => view,
        None => {
            let tmp = tempfile::tempdir().map_err(|e| e.to_string())?;
            git(
                tmp.path(),
                &[
                    "clone",
                    "--bare",
                    "--no-local",
                    "--depth=1",
                    "--no-tags",
                    "--filter=blob:none",
                    "--single-branch",
                    "--branch",
                    branch,
                    "--",
                    url,
                    "snapshot",
                ],
                deadline,
            )
            .map_err(|e| {
                format!(
                    "Could not read remote sync index: {}",
                    e.replace(url, "[remote]")
                )
            })?;
            let snapshot = tmp.path().join("snapshot");
            // The branch can advance while cloning. Key the cache by the actual commit.
            let revision = git(&snapshot, &["rev-parse", "HEAD"], deadline)?;
            read(&snapshot, revision, names_only, true, deadline)?
        }
    };
    if !names_only {
        if let Ok(mut cache) = LAST.lock() {
            *cache = Some((key, view.clone()));
        }
    }
    Ok(Some(view))
}

fn read(
    root: &Path,
    revision: String,
    names_only: bool,
    partial: bool,
    deadline: Instant,
) -> Result<RemoteTree, String> {
    let listing = git(
        root,
        &["ls-tree", "-r", &revision, "--", "devices"],
        deadline,
    )?;
    let mut manifests = BTreeMap::new();
    for line in listing.lines() {
        let Some((meta, path)) = line.split_once('\t') else {
            continue;
        };
        let Some(device) = path
            .strip_prefix("devices/")
            .and_then(|s| s.strip_suffix("/index.json"))
        else {
            continue;
        };
        if device != sanitize_device_id(device) {
            continue;
        }
        let oid = meta.strip_prefix("100644 blob ").ok_or(INDEX_ERROR)?;
        manifests.insert(device.to_owned(), oid);
    }
    if partial && !names_only {
        // Explicitly fetch all index blobs in one negotiation instead of
        // letting each git show open its own promisor connection.
        let ids = manifests
            .values()
            .copied()
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        for batch in ids.chunks(256) {
            let mut args = vec![
                "-c",
                "fetch.negotiationAlgorithm=noop",
                "fetch",
                "--no-tags",
                "--no-write-fetch-head",
                "--recurse-submodules=no",
                "--filter=blob:none",
                "origin",
            ];
            args.extend_from_slice(batch);
            if let Err(first) = git(root, &args, deadline) {
                if first == CHECK_TIMEOUT
                    || deadline.saturating_duration_since(Instant::now()) < Duration::from_secs(2)
                {
                    return Err(format!("{INDEX_ERROR} {first}"));
                }
                git(root, &args, deadline).map_err(|e| format!("{INDEX_ERROR} {e}"))?;
            }
        }
    }
    let mut indexes = BTreeMap::new();
    for (device, oid) in manifests {
        let index = if names_only {
            DeviceIndex::default()
        } else {
            let text = git(root, &["cat-file", "blob", oid], deadline)
                .map_err(|e| format!("{INDEX_ERROR} {e}"))?;
            serde_json::from_str(&text)
                .map_err(|e| format!("Could not read remote sync index: {e}"))?
        };
        indexes.insert(device, index);
    }
    Ok(RemoteTree { revision, indexes })
}

fn cache_key(home: &Path, url: &str, branch: &str) -> Result<String, String> {
    Ok(crate::auto_sync::sha256_hex(
        &serde_json::to_vec(&(home, url, branch)).map_err(|e| e.to_string())?,
    ))
}

// Only the desktop's read-only overview may fall back to stale results.
// Use a committed tracking ref, never the working files of an interrupted push.
pub(in crate::auto_sync) fn last_known(
    home: &Path,
    url: &str,
    branch: &str,
    mirror: &Path,
) -> Option<RemoteTree> {
    let key = cache_key(home, url, branch).ok()?;
    if let Ok(cache) = LAST.lock() {
        if let Some((_, tree)) = cache.as_ref().filter(|(k, _)| k == &key) {
            return Some(tree.clone());
        }
    }
    confirmed_tree(home, url, branch, mirror)
}

// Immediately after a successful transfer the tracking ref is newer than
// any in-memory preview. Read that commit without probing the remote again.
pub(in crate::auto_sync) fn confirmed_tree(
    home: &Path,
    url: &str,
    branch: &str,
    mirror: &Path,
) -> Option<RemoteTree> {
    let root = if mirror.as_os_str().is_empty() {
        default_clone_dir(home)
    } else {
        mirror.to_owned()
    };
    let end = Instant::now() + Duration::from_secs(1);
    if !root.join(".git").is_dir()
        || git(&root, &["config", "--get", "remote.origin.url"], end).ok()? != url
    {
        return None;
    }
    let tip = git(
        &root,
        &[
            "rev-parse",
            "--verify",
            &format!("refs/remotes/origin/{branch}^{{commit}}"),
        ],
        end,
    )
    .ok()?;
    let tree = read(&root, tip, false, false, end).ok()?;
    if let (Ok(key), Ok(mut cache)) = (cache_key(home, url, branch), LAST.lock()) {
        *cache = Some((key, tree.clone()));
    }
    Some(tree)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_two_manifests_without_fetching_session_content() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        run_git(root, &["init", "-b", "main"]).unwrap();
        run_git(root, &["config", "uploadpack.allowFilter", "true"]).unwrap();
        for d in ["a", "b"] {
            let directory = root.join("devices").join(d);
            fs::create_dir_all(&directory).unwrap();
            let index = DeviceIndex {
                device_id: d.into(),
                format_version: 1,
                ..Default::default()
            };
            fs::write(
                directory.join("index.json"),
                serde_json::to_vec(&index).unwrap(),
            )
            .unwrap();
            fs::write(directory.join("session.jsonl"), "private fixture").unwrap();
        }
        run_git(root, &["add", "devices"]).unwrap();
        run_git(
            root,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.org",
                "commit",
                "-m",
                "fixture",
            ],
        )
        .unwrap();
        let tip = run_git(root, &["rev-parse", "HEAD"]).unwrap();
        let body = run_git(root, &["rev-parse", "HEAD:devices/a/session.jsonl"]).unwrap();
        run_git(
            root,
            &[
                "clone",
                "--no-local",
                "--filter=blob:none",
                "--bare",
                "--depth=1",
                ".",
                "snapshot",
            ],
        )
        .unwrap();
        let dir = root.join("snapshot");
        let start = Instant::now();
        let view = read(&dir, tip, false, true, start + BUDGET).unwrap();
        assert_eq!(view.indexes.len(), 2);
        assert_eq!(view.indexes["a"].device_id, "a");
        let missing = run_git(&dir, &["rev-list", "--objects", "--missing=print", "HEAD"]).unwrap();
        assert_eq!(
            missing
                .lines()
                .filter(|s| s.starts_with('?'))
                .collect::<Vec<_>>(),
            [format!("?{body}")]
        );
    }

    #[cfg(unix)]
    #[test]
    fn slow_preview_stops_even_when_a_helper_holds_the_pipe() {
        let tmp = tempfile::tempdir().unwrap();
        let start = Instant::now();
        let err = git(
            tmp.path(),
            &["-c", "alias.stall=!sleep 5", "stall"],
            start + Duration::from_millis(150),
        )
        .unwrap_err();
        assert_eq!(err, CHECK_TIMEOUT);
        assert!(start.elapsed() < Duration::from_secs(3));
    }
}
