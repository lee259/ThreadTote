use super::*;

#[derive(Default)]
pub(in crate::auto_sync) struct Store {
    // Only reuse age envelopes for the same recipient and plaintext.
    encrypted: BTreeMap<(String, String), String>,
    peers: BTreeSet<String>,
    verified: BTreeSet<String>,
    staged: BTreeSet<String>,
}

impl Store {
    pub(in crate::auto_sync) fn include(
        &mut self,
        index: &DeviceIndex,
        peer: bool,
    ) -> Result<(), String> {
        if index.format_version > 2 {
            return Err(INVALID.into());
        }
        for file in index.files.values() {
            let Some(reference) = &file.cas else { continue };
            reference.validate(file)?;
            for part in &reference.parts {
                if peer {
                    self.peers.insert(part.oid.clone());
                }
                if let (Some(recipient), Some(hash)) = (&reference.recipient, &part.plaintext) {
                    self.encrypted
                        .insert((recipient.clone(), hash.clone()), part.oid.clone());
                }
            }
        }
        Ok(())
    }

    pub(in crate::auto_sync) fn open(root: &Path, device: &str) -> Result<Option<Self>, String> {
        let mut store = Self::default();
        let mut legacy = false;
        let mut upgraded = false;
        for entry in fs::read_dir(root.join("devices")).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().map_err(|_| INVALID)?.is_dir() {
                continue;
            }
            let path = entry.path().join("index.json");
            if !path.try_exists().map_err(|_| INVALID)? {
                continue;
            }
            let index: DeviceIndex = serde_json::from_slice(
                &mirror_file::read_limited(&path, SINGLE_FILE_BYTES).map_err(|_| INVALID)?,
            )
            .map_err(|_| INVALID)?;
            legacy |= index.format_version == 1 && !index.files.is_empty();
            upgraded |= index.format_version == 2;
            store.include(&index, entry.file_name() != device)?;
        }
        // An unattended push must not silently upgrade a v1 branch.
        Ok((upgraded || !legacy).then_some(store))
    }

    pub(in crate::auto_sync) fn put(
        &mut self,
        root: &Path,
        entry: &mut SyncFileEntry,
        source: Vec<u8>,
        home: Option<&str>,
        recipient: Option<&str>,
        cancel: &AtomicBool,
    ) -> Result<u64, String> {
        self.put_with(
            entry,
            source,
            home,
            recipient,
            cancel,
            |name, limit, data| {
                let path = checked_path(root, name)?;
                if path.try_exists().map_err(|_| INVALID)? {
                    Ok(Some(
                        mirror_file::read_limited(&path, limit).map_err(|_| INVALID)?,
                    ))
                } else {
                    atomic_write(&path, data.ok_or(INVALID)?)?;
                    Ok(None)
                }
            },
        )
    }

    pub(in crate::auto_sync) fn put_with(
        &mut self,
        entry: &mut SyncFileEntry,
        source: Vec<u8>,
        home: Option<&str>,
        recipient: Option<&str>,
        cancel: &AtomicBool,
        mut install: impl FnMut(&str, u64, Option<&[u8]>) -> Result<Option<Vec<u8>>, String>,
    ) -> Result<u64, String> {
        let (content, session) = canonical(source, entry, home);
        let recipient_id = recipient.map(|key| sha256_hex(key.as_bytes()));
        let mut parts = Vec::new();
        let mut written = 0;
        let block = if content.len() as u64 > SINGLE_FILE_BYTES {
            PART_BYTES
        } else {
            content.len().max(1)
        };
        for i in 0..content.len().div_ceil(block).max(1) {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            let bytes = &content[i * block..((i + 1) * block).min(content.len())];
            let hash = sha256_hex(bytes);
            let mut oid = hash.clone();
            let mut cipher = None;
            if let (Some(key), Some(id)) = (recipient, recipient_id.as_ref()) {
                let pair = (id.clone(), hash.clone());
                if let Some(previous) = self.encrypted.get(&pair) {
                    oid = previous.clone();
                } else {
                    let raw = encrypt_bytes(bytes, key)?;
                    oid = sha256_hex(&raw);
                    self.encrypted.insert(pair, oid.clone());
                    cipher = Some(raw);
                }
            }
            if !self.verified.contains(&oid) {
                let name = relative(&oid);
                let raw = if recipient.is_some() {
                    cipher.as_deref()
                } else {
                    Some(bytes)
                };
                if let Some(existing) = install(&name, bytes.len() as u64 + 1024 * 1024, raw)? {
                    if sha256_hex(&existing) != oid {
                        return Err(INVALID.into());
                    }
                } else {
                    written += raw.ok_or(INVALID)?.len() as u64;
                }
                self.staged.insert(name);
                self.verified.insert(oid.clone());
            }
            parts.push(Part {
                oid,
                plaintext: recipient.map(|_| hash),
                size: bytes.len() as u64,
            });
        }
        let reference = Reference {
            recipient: recipient_id,
            parts,
            session,
        };
        entry.stored_path = reference.marker();
        entry.cas = Some(reference);
        Ok(written)
    }

    // Collect only superseded objects owned by this publication. Other
    // devices, retained keys and unapproved removals are live references.
    pub(in crate::auto_sync) fn checkpoint(
        &mut self,
        root: &Path,
        previous: &DeviceIndex,
        next: &DeviceIndex,
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        let live: BTreeSet<_> = next
            .files
            .values()
            .filter_map(|f| f.cas.as_ref())
            .flat_map(|r| r.parts.iter().map(|p| &p.oid))
            .collect();
        for old in previous.files.values().filter_map(|f| f.cas.as_ref()) {
            for part in &old.parts {
                if self.peers.contains(&part.oid) || live.contains(&part.oid) {
                    continue;
                }
                let name = relative(&part.oid);
                let path = checked_path(root, &name)?;
                if path.is_file() {
                    fs::remove_file(path).map_err(|e| e.to_string())?;
                    self.staged.insert(name);
                    self.verified.remove(&part.oid);
                    if let (Some(recipient), Some(hash)) = (&old.recipient, &part.plaintext) {
                        self.encrypted.remove(&(recipient.clone(), hash.clone()));
                    }
                }
            }
        }
        let paths = std::mem::take(&mut self.staged)
            .into_iter()
            .collect::<Vec<_>>();
        for chunk in paths.chunks(100) {
            let mut args = vec!["add", "-f", "--"];
            args.extend(chunk.iter().map(String::as_str));
            transport::run_git_cancellable(root, &args, cancel)?;
        }
        Ok(())
    }
}
