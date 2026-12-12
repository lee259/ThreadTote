//! Isolate all Git writes from the running sync mirror. Only the final
//! compare-and-swap push publishes changes, always as a child of the previewed tip.
use super::*;
use crate::auto_sync::transport::{branch_tip, run_git, sync_git_command};
use std::io::{BufRead, BufReader};
use std::process::{Child, ChildStdout, Stdio};
use tempfile::TempDir;

pub(super) struct Snapshot {
    dir: TempDir,
    reference: String,
    pub(super) tip: String,
    blobs: BTreeMap<String, String>,
    additions: Vec<String>,
    reader: Child,
    output: BufReader<ChildStdout>,
}

impl Drop for Snapshot {
    fn drop(&mut self) {
        self.reader.stdin.take();
        let _ = self.reader.wait();
    }
}

fn input(root: &Path, args: &[&str], bytes: &[u8]) -> Result<String, String> {
    let mut child = sync_git_command()
        .current_dir(root)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    let written = child.stdin.take().unwrap().write_all(bytes);
    let result = child.wait_with_output().map_err(|e| e.to_string())?;
    if !result.status.success() {
        return Err(String::from_utf8_lossy(&result.stderr).into_owned());
    }
    written.map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(&result.stdout).trim().to_owned())
}

impl Snapshot {
    pub(super) fn open(home: &Path, config: &AutoSyncConfig, undo: bool) -> Result<Self, String> {
        let SyncTransport::Git {
            repo_url,
            branch,
            local_clone,
        } = &config.transport
        else {
            return Err("Duplicate cleanup requires a Git sync destination.".into());
        };
        let tip = branch_tip(repo_url, branch)?.ok_or("Sync the source device first.")?;
        let reference = format!("refs/heads/{branch}");
        let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
        let root = dir.path();
        run_git(root, &["init", "--bare", "-q"])?;
        run_git(root, &["remote", "add", "origin", repo_url])?;
        // Read already downloaded objects without copying a multi-GB checkout.
        let cache = if local_clone.as_os_str().is_empty() {
            default_clone_dir(home)
        } else {
            local_clone.clone()
        };
        if cache.join(".git/objects").is_dir()
            && run_git(&cache, &["config", "--get", "remote.origin.url"]).as_deref() == Ok(repo_url)
        {
            let objects = cache.join(".git/objects");
            if let Some(path) = objects
                .to_str()
                .filter(|p| objects.is_absolute() && !p.contains(['\n', '\r']))
            {
                fs::write(
                    root.join("objects/info/alternates"),
                    format!("{}\n", path.replace('\\', "/")),
                )
                .map_err(|e| e.to_string())?;
            }
        }
        if !undo && run_git(root, &["cat-file", "-e", &format!("{tip}^{{commit}}")]).is_ok() {
            fs::write(root.join("shallow"), format!("{tip}\n")).map_err(|e| e.to_string())?;
        } else {
            run_git(
                root,
                &[
                    "fetch",
                    "--no-tags",
                    if undo { "--depth=2" } else { "--depth=1" },
                    "--",
                    "origin",
                    &reference,
                ],
            )?;
            if run_git(root, &["rev-parse", "FETCH_HEAD"])? != tip {
                return Err(STALE.into());
            }
        }
        let tree = sync_git_command()
            .current_dir(root)
            .args(["ls-tree", "-rz", &tip, "--", "devices", cas::ROOT])
            .output()
            .map_err(|e| e.to_string())?;
        if !tree.status.success() {
            return Err("Could not read the sync tree.".into());
        }
        let mut blobs = BTreeMap::new();
        for row in tree.stdout.split(|b| *b == 0).filter(|r| !r.is_empty()) {
            let Some((header, path)) = std::str::from_utf8(row)
                .ok()
                .and_then(|s| s.split_once('\t'))
            else {
                return Err(INVALID.into());
            };
            if let Some(oid) = header.strip_prefix("100644 blob ") {
                blobs.insert(path.into(), oid.into());
            }
        }
        let mut reader = sync_git_command()
            .current_dir(root)
            .args(["cat-file", "--batch"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let output = BufReader::new(reader.stdout.take().unwrap());
        Ok(Self {
            dir,
            reference,
            tip,
            blobs,
            additions: Vec::new(),
            reader,
            output,
        })
    }

    pub(super) fn indexes(&mut self) -> Result<BTreeMap<String, DeviceIndex>, String> {
        let devices: Vec<_> = self
            .blobs
            .keys()
            .filter_map(|path| path.strip_prefix("devices/")?.strip_suffix("/index.json"))
            .filter(|d| sanitize_device_id(d) == *d)
            .map(str::to_owned)
            .collect();
        let mut indexes = BTreeMap::new();
        for device in devices {
            let bytes = self.blob(&format!("devices/{device}/index.json"), SINGLE_FILE_BYTES)?;
            let index: DeviceIndex = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
            if index.device_id != device || !matches!(index.format_version, 1 | 2) {
                return Err(INVALID.into());
            }
            indexes.insert(device, index);
        }
        Ok(indexes)
    }

    pub(super) fn blob(&mut self, path: &str, max: u64) -> Result<Vec<u8>, String> {
        let oid = self.blobs.get(path).ok_or(INVALID)?;
        writeln!(self.reader.stdin.as_mut().unwrap(), "{oid}").map_err(|e| e.to_string())?;
        let mut header = String::new();
        self.output
            .read_line(&mut header)
            .map_err(|e| e.to_string())?;
        let len = header
            .trim()
            .strip_prefix(&format!("{oid} blob "))
            .and_then(|s| s.parse::<u64>().ok())
            .ok_or(INVALID)?;
        if len > max {
            std::io::copy(
                &mut self.output.by_ref().take(len + 1),
                &mut std::io::sink(),
            )
            .map_err(|e| e.to_string())?;
            return Err(INVALID.into());
        }
        let mut data = vec![0; len as usize + 1];
        self.output
            .read_exact(&mut data)
            .map_err(|e| e.to_string())?;
        if data.pop() != Some(b'\n') {
            return Err(INVALID.into());
        }
        Ok(data)
    }

    pub(super) fn install(
        &mut self,
        name: &str,
        limit: u64,
        raw: Option<&[u8]>,
    ) -> Result<Option<Vec<u8>>, String> {
        if self.blobs.contains_key(name) {
            return self.blob(name, limit).map(Some);
        }
        atomic_write(&self.dir.path().join(name), raw.ok_or(INVALID)?)?;
        self.additions.push(name.to_owned());
        Ok(None)
    }

    pub(super) fn tree(
        &mut self,
        indexes: &BTreeMap<String, DeviceIndex>,
        removed: &BTreeSet<String>,
    ) -> Result<String, String> {
        let root = &self.dir.path().to_path_buf();
        run_git(root, &["read-tree", &self.tip])?;
        let mut changes = Vec::new();
        // Hash many objects in one Git process. Bound each pipe batch to
        // avoid blocking when writing paths and reading object IDs on Windows.
        for paths in self.additions.chunks(64) {
            let names = paths.join("\n") + "\n";
            let ids = input(
                root,
                &["hash-object", "-w", "--no-filters", "--stdin-paths"],
                names.as_bytes(),
            )?;
            if ids.lines().count() != paths.len() {
                return Err(INVALID.into());
            }
            for (name, id) in paths.iter().zip(ids.lines()) {
                write!(changes, "100644 {id}\t{name}\0").unwrap();
            }
        }
        for path in removed {
            if !self.blobs.contains_key(path) {
                return Err(INVALID.into());
            }
            write!(changes, "0 {}\t{path}\0", "0".repeat(self.tip.len())).unwrap();
        }
        for (device, index) in indexes {
            // Preserve unknown fields from other client versions, including
            // optional settings in the retained entries and workspace catalog.
            let path = format!("devices/{device}/index.json");
            let mut original: Value = serde_json::from_slice(&self.blob(&path, SINGLE_FILE_BYTES)?)
                .map_err(|_| INVALID)?;
            original["files"]
                .as_object_mut()
                .ok_or(INVALID)?
                .retain(|key, _| index.files.contains_key(key));
            for (key, file) in &index.files {
                if file.cas.is_some() && original["files"][key]["cas"].is_null() {
                    original["format_version"] = json!(2);
                    original["files"][key]["stored_path"] = json!(file.stored_path);
                    original["files"][key]["cas"] = json!(file.cas);
                }
            }
            for (key, alias) in &index.deduplicated {
                if original["deduplicated"].get(key).is_none() {
                    original["deduplicated"][key] = json!(alias);
                }
            }
            let bytes = serde_json::to_vec_pretty(&original).map_err(|e| e.to_string())?;
            let oid = input(root, &["hash-object", "-w", "--stdin"], &bytes)?;
            write!(changes, "100644 {oid}\tdevices/{device}/index.json\0").unwrap();
        }
        input(root, &["update-index", "-z", "--index-info"], &changes)?;
        run_git(root, &["write-tree"])
    }

    pub(super) fn parent_tree(&self, before: &str) -> Result<String, String> {
        let parent = run_git(self.dir.path(), &["rev-parse", &format!("{}^", self.tip)])?;
        if parent != before {
            return Err(STALE.into());
        }
        run_git(
            self.dir.path(),
            &["rev-parse", &format!("{parent}^{{tree}}")],
        )
    }

    pub(super) fn commit(&self, tree: &str, message: &str) -> Result<String, String> {
        run_git(
            self.dir.path(),
            &[
                "-c",
                "user.name=ThreadTote",
                "-c",
                "user.email=threadtote@local",
                "commit-tree",
                tree,
                "-p",
                &self.tip,
                "-m",
                message,
            ],
        )
    }

    pub(super) fn push(&self, revision: &str) -> Result<(), String> {
        let root = self.dir.path();
        if run_git(root, &["rev-parse", &format!("{revision}^")])? != self.tip {
            return Err(STALE.into());
        }
        run_git(
            root,
            &[
                "push",
                &format!("--force-with-lease={}:{}", self.reference, self.tip),
                "--",
                "origin",
                &format!("{revision}:{}", self.reference),
            ],
        )?;
        Ok(())
    }
}
