//! The Git tree stores immutable shared objects. Device manifests retain source
//! identity, compression and path information, never a second copy of the payload.
mod store;
use super::*;
use mirror_file::PART_BYTES;
pub(super) use store::Store;
pub(super) const ROOT: &str = "threadtote-objects/v1";
pub(super) const INVALID: &str = "Shared sync object failed verification.";
const MAX_PARTS: usize = MAX_SOURCE_BYTES as usize / PART_BYTES;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Reference {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    recipient: Option<String>,
    parts: Vec<Part>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    session: Option<Session>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Part {
    // SHA-256 of bytes as stored. Ciphertext is randomized by age.
    oid: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    plaintext: Option<String>,
    size: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Session {
    home: Option<String>,
    compressed: bool,
    decoded_sha256: String,
    decoded_bytes: u64,
}

fn valid(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn relative(oid: &str) -> String {
    format!("{ROOT}/{}/{}", &oid[..2], &oid[2..])
}

impl Reference {
    fn validate(&self, entry: &SyncFileEntry) -> Result<(), String> {
        if entry.bytes > MAX_SOURCE_BYTES
            || self.recipient.is_some() != entry.encrypted
            || self.recipient.as_deref().is_some_and(|id| !valid(id))
            || !valid(&entry.source_sha256)
            || self.parts.is_empty()
            || self.parts.len() > MAX_PARTS
            || self.parts.iter().any(|p| {
                !valid(&p.oid)
                    || p.size > SINGLE_FILE_BYTES
                    || p.plaintext.is_some() != entry.encrypted
                    || p.plaintext.as_deref().is_some_and(|h| !valid(h))
            })
            || self.parts.iter().map(|p| p.size).sum::<u64>() > MAX_SOURCE_BYTES
            || self.session.as_ref().is_some_and(|s| {
                entry.category != "sessions"
                    || s.decoded_bytes > MAX_SOURCE_BYTES
                    || !valid(&s.decoded_sha256)
            })
            || self.marker() != entry.stored_path
        {
            return Err(INVALID.into());
        }
        Ok(())
    }

    // The old reader resolves this inside devices/<id> and fails closed.
    fn marker(&self) -> String {
        format!(
            "cas-v1/{}",
            sha256_hex(
                self.parts
                    .iter()
                    .map(|p| p.oid.as_str())
                    .collect::<String>()
                    .as_bytes()
            )
        )
    }

    pub(super) fn paths(&self, entry: &SyncFileEntry) -> Result<Vec<String>, String> {
        self.validate(entry)?;
        Ok(self.parts.iter().map(|p| relative(&p.oid)).collect())
    }
}

pub(super) fn compatible(file: &SyncFileEntry, key: &str, recipient: Option<&str>) -> bool {
    match &file.cas {
        None => {
            file.stored_path
                == mirror_file::stored_path(key, &file.source_sha256, file.bytes, recipient)
        }
        Some(reference) => {
            reference.recipient == recipient.map(|r| sha256_hex(r.as_bytes()))
                && reference.validate(file).is_ok()
        }
    }
}

pub(super) fn recompressed(file: &SyncFileEntry, path: &Path, cache: &mut SourceCache) -> bool {
    file.relative_path.ends_with(".jsonl.zst")
        && file
            .cas
            .as_ref()
            .and_then(|r| r.session.as_ref())
            .is_some_and(|session| {
                cache.matches_compressed_session(
                    path,
                    session.decoded_bytes,
                    &session.decoded_sha256,
                )
            })
}

fn decode(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut reader = zstd::stream::read::Decoder::new(data).map_err(|_| INVALID)?;
    reader.window_log_max(26).map_err(|_| INVALID)?;
    let mut out = Vec::new();
    reader
        .take(MAX_SOURCE_BYTES + 1)
        .read_to_end(&mut out)
        .map_err(|_| INVALID)?;
    if out.len() as u64 > MAX_SOURCE_BYTES {
        return Err(INVALID.into());
    }
    Ok(out)
}

// Only factor out paths if the transformation is exactly reversible. Opaque
// sessions, unsupported encodings and literal placeholder collisions stay raw.
fn canonical(
    data: Vec<u8>,
    entry: &SyncFileEntry,
    home: Option<&str>,
) -> (Vec<u8>, Option<Session>) {
    if entry.category != "sessions"
        || !entry.relative_path.ends_with(".jsonl") && !entry.relative_path.ends_with(".jsonl.zst")
    {
        return (data, None);
    }
    let decoded = if entry.relative_path.ends_with(".zst") {
        let Ok(plain) = decode(&data) else {
            return (data, None);
        };
        plain
    } else {
        data
    };
    let sha = if entry.relative_path.ends_with(".zst") {
        sha256_hex(&decoded)
    } else {
        entry.source_sha256.clone()
    };
    let mut session = Session {
        home: None,
        compressed: false,
        decoded_sha256: sha,
        decoded_bytes: decoded.len() as u64,
    };
    let mut content = decoded;
    if let Some(home) = home.map(trim_trailing_separator).filter(|h| !h.is_empty()) {
        if let Ok(normal) = paths::normalize_session(&content, Some(&home)) {
            if normal != content
                && normal.len() as u64 <= MAX_SOURCE_BYTES
                && restore_paths(&normal, &home) == content
            {
                session.home = Some(home);
                content = normal;
            }
        }
    }
    if content.len() >= 4096 {
        if let Ok(packed) = zstd::stream::encode_all(content.as_slice(), 3) {
            if packed.len() < content.len() {
                session.compressed = true;
                content = packed;
            }
        }
    }
    (content, Some(session))
}

fn restore_paths(bytes: &[u8], home: &str) -> Vec<u8> {
    paths::remap_session_jsonl(bytes, &[("/ThreadToteHome".into(), home.to_owned())]).0
}

pub(super) fn restore(
    entry: &SyncFileEntry,
    config: &AutoSyncConfig,
    cancel: &AtomicBool,
    mut load: impl FnMut(&str, u64) -> Result<Option<Vec<u8>>, String>,
) -> Result<Option<Vec<u8>>, String> {
    let reference = entry.cas.as_ref().ok_or(INVALID)?;
    reference.validate(entry)?;
    let mut content = Vec::new();
    for part in &reference.parts {
        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        let Some(raw) = load(&relative(&part.oid), part.size + 1024 * 1024)? else {
            return Ok(None);
        };
        if sha256_hex(&raw) != part.oid {
            return Err(INVALID.into());
        }
        let plain = if let Some(hash) = &part.plaintext {
            let bytes = decrypt_bytes(
                &raw,
                config.identity.as_deref().ok_or(
                    "Remote sync files are encrypted. Configure your private key path first.",
                )?,
            )?;
            if sha256_hex(&bytes) != *hash {
                return Err(INVALID.into());
            }
            bytes
        } else {
            raw
        };
        if plain.len() as u64 != part.size {
            return Err(INVALID.into());
        }
        content.extend(plain);
    }
    if let Some(session) = &reference.session {
        if session.compressed {
            content = decode(&content)?;
        }
        if let Some(home) = &session.home {
            content = restore_paths(&content, home);
        }
        if content.len() as u64 != session.decoded_bytes
            || sha256_hex(&content) != session.decoded_sha256
        {
            return Err(INVALID.into());
        }
        // A device may use a different zstd level. Verify the transcript before
        // encoding its local representation, keeping the original hash for sync.
        if entry.relative_path.ends_with(".jsonl.zst") {
            let encoded = paths::encode_session_bytes(&entry.relative_path, &content)?;
            if encoded.len() as u64 > MAX_SOURCE_BYTES {
                return Err(INVALID.into());
            }
            return Ok(Some(encoded));
        }
    }
    if content.len() as u64 != entry.bytes || sha256_hex(&content) != entry.source_sha256 {
        return Err(INVALID.into());
    }
    Ok(Some(content))
}

fn checked_path(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let mut path = root.to_owned();
    for component in relative.split('/') {
        path.push(component);
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Ok(m) if m.is_dir() || m.is_file() => (),
            _ => return Err(INVALID.into()),
        }
    }
    Ok(path)
}

fn root_for_device(device: &Path) -> Result<&Path, String> {
    device
        .parent()
        .and_then(Path::parent)
        .ok_or_else(|| INVALID.into())
}

pub(super) fn exists(device: &Path, file: &SyncFileEntry) -> bool {
    let Ok(root) = root_for_device(device) else {
        return false;
    };
    file.cas
        .as_ref()
        .and_then(|r| r.paths(file).ok())
        .is_some_and(|paths| {
            paths
                .iter()
                .all(|p| checked_path(root, p).is_ok_and(|path| path.is_file()))
        })
}

pub(super) fn read(
    device: &Path,
    file: &SyncFileEntry,
    config: &AutoSyncConfig,
    cancel: &AtomicBool,
) -> Result<Option<Vec<u8>>, String> {
    let root = root_for_device(device)?;
    restore(file, config, cancel, |name, limit| {
        let path = checked_path(root, name)?;
        match mirror_file::read_limited(&path, limit) {
            Ok(bytes) => Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    })
}
