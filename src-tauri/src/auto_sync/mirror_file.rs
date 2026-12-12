use super::{
    atomic_write, decrypt_bytes, encrypt_bytes, safe_relative_path, sha256_hex, AutoSyncConfig,
    SyncFileEntry, SyncTransport,
};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};

pub(super) const SINGLE_FILE_BYTES: u64 = 64 * 1024 * 1024;
pub(super) const MAX_SOURCE_BYTES: u64 = 256 * 1024 * 1024;
pub(super) const PART_BYTES: usize = 8 * 1024 * 1024;
const PARTS_ROOT: &str = ".threadtote-parts-v1";
const PARTS_PREFIX: &str = ".threadtote-parts-v1/";

pub(super) fn read_limited(path: &Path, max: u64) -> io::Result<Vec<u8>> {
    let file = File::open(path)?;
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "File exceeds the sync size limit.",
        ));
    }
    Ok(bytes)
}

pub(super) fn stored_path(key: &str, hash: &str, bytes: u64, recipient: Option<&str>) -> String {
    if bytes > SINGLE_FILE_BYTES {
        let id = sha256_hex(format!("{key}\n{hash}\n{}", recipient.unwrap_or_default()).as_bytes());
        format!("{PARTS_ROOT}/{id}")
    } else if recipient.is_some() {
        format!("{key}.age")
    } else {
        key.to_owned()
    }
}

pub(super) fn is_chunked(path: &str) -> bool {
    path.starts_with(PARTS_PREFIX)
}

fn chunk_dir(root: &Path, path: &str) -> Result<PathBuf, String> {
    let id = path
        .strip_prefix(&format!("{PARTS_ROOT}/"))
        .unwrap_or_default();
    if id.len() != 64 || !id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Invalid chunk path in sync index.".into());
    }
    let parent = root.join(PARTS_ROOT);
    let directory = parent.join(id);
    for path in [&parent, &directory] {
        match fs::symlink_metadata(path) {
            Ok(meta) if !meta.is_dir() => return Err("Invalid sync part directory.".into()),
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Could not inspect sync part directory: {error}")),
        }
    }
    Ok(directory)
}

fn part_path(directory: &Path, index: usize) -> PathBuf {
    directory.join(format!("{index:04}.part"))
}

fn part_count(bytes: u64) -> usize {
    bytes.div_ceil(PART_BYTES as u64) as usize
}

pub(super) fn exists(root: &Path, entry: &SyncFileEntry) -> bool {
    if entry.cas.is_some() {
        return super::cas::exists(root, entry);
    }
    if is_chunked(&entry.stored_path) {
        return entry.bytes > SINGLE_FILE_BYTES
            && entry.bytes <= MAX_SOURCE_BYTES
            && chunk_dir(root, &entry.stored_path).is_ok_and(|dir| {
                (0..part_count(entry.bytes)).all(|i| part_path(&dir, i).is_file())
            });
    }
    safe_relative_path(&entry.stored_path).is_ok_and(|path| root.join(path).is_file())
}

pub(super) fn write(
    root: &Path,
    relative: &str,
    bytes: &[u8],
    recipient: Option<&str>,
    cancel: &AtomicBool,
) -> Result<u64, String> {
    if !is_chunked(relative) {
        let path = root.join(safe_relative_path(relative)?);
        return write_part(&path, bytes, recipient);
    }

    let directory = chunk_dir(root, relative)?;
    let mut size = 0;
    // All parts land before the caller publishes their index entry.
    for (index, bytes) in bytes.chunks(PART_BYTES).enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        size += write_part(&part_path(&directory, index), bytes, recipient)?;
    }
    Ok(size)
}

fn write_part(path: &Path, plain: &[u8], recipient: Option<&str>) -> Result<u64, String> {
    if let Some(recipient) = recipient {
        let encrypted = encrypt_bytes(plain, recipient)?;
        atomic_write(path, &encrypted)?;
        Ok(encrypted.len() as u64)
    } else {
        atomic_write(path, plain)?;
        Ok(plain.len() as u64)
    }
}

pub(super) fn read(
    root: &Path,
    entry: &SyncFileEntry,
    config: &AutoSyncConfig,
    cancel: &AtomicBool,
) -> Result<Option<Vec<u8>>, String> {
    if entry.cas.is_some() {
        return super::cas::read(root, entry, config, cancel);
    }
    let decryption_key =
        || {
            if entry.encrypted {
                config.identity.as_deref().map(Some).ok_or(
                    "Remote sync files are encrypted. Configure your private key path first.",
                )
            } else {
                Ok(None)
            }
        };
    if !is_chunked(&entry.stored_path) {
        let path = root.join(safe_relative_path(&entry.stored_path)?);
        let raw = match read_limited(&path, SINGLE_FILE_BYTES + 1024 * 1024) {
            Ok(raw) => raw,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(format!("Could not read remote sync file: {error}")),
        };
        let mut plain = match decryption_key()? {
            Some(identity) => decrypt_bytes(&raw, identity)?,
            None => raw,
        };
        // Older repair clones could check out LF text as CRLF. Git may consider
        // these files clean even after changing autocrlf. Recover in memory only.
        if !entry.encrypted
            && matches!(config.transport, SyncTransport::Git { .. })
            && plain.len() as u64 > entry.bytes
            && plain.contains(&b'\r')
        {
            let mut written = 0;
            for i in 0..plain.len() {
                if plain[i] == b'\r' && plain.get(i + 1) == Some(&b'\n') {
                    continue;
                }
                plain[written] = plain[i];
                written += 1;
            }
            plain.truncate(written);
        }
        if plain.len() as u64 != entry.bytes || sha256_hex(&plain) != entry.source_sha256 {
            return Err("The remote copy differs from its sync index. Try syncing again.".into());
        }
        return Ok(Some(plain));
    }

    if entry.bytes <= SINGLE_FILE_BYTES || entry.bytes > MAX_SOURCE_BYTES {
        return Err("Invalid chunked file size in sync index.".into());
    }
    let dir = chunk_dir(root, &entry.stored_path)?;
    let encrypted_key = decryption_key()?;
    let mut plain = Vec::with_capacity(entry.bytes as usize);
    for index in 0..part_count(entry.bytes) {
        if cancel.load(Ordering::Relaxed) {
            return Err("Sync cancelled.".into());
        }
        let path = part_path(&dir, index);
        // Allow age framing overhead but cap untrusted part sizes.
        let raw = match fs::symlink_metadata(&path).and_then(|meta| {
            if !meta.is_file() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Expected a regular sync part.",
                ));
            }
            read_limited(&path, PART_BYTES as u64 + 1024 * 1024)
        }) {
            Ok(raw) => raw,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => {
                return Err(format!(
                    "Could not read sync part {} for {}: {error}",
                    index + 1,
                    entry.relative_path
                ))
            }
        };
        let part = match encrypted_key {
            Some(identity) => decrypt_bytes(&raw, identity)?,
            None => raw,
        };
        let expected = (entry.bytes as usize - plain.len()).min(PART_BYTES);
        if part.len() != expected {
            return Err(format!(
                "Invalid sync part size for {}.",
                entry.relative_path
            ));
        }
        plain.extend_from_slice(&part);
    }
    if sha256_hex(&plain) != entry.source_sha256 {
        return Err(format!(
            "Sync checksum mismatch for {}.",
            entry.relative_path
        ));
    }
    Ok(Some(plain))
}

pub(super) fn remove_parts(root: &Path, relative: &str, bytes: u64) -> Result<(), String> {
    let directory = chunk_dir(root, relative)?;
    if bytes > MAX_SOURCE_BYTES {
        return Err("Invalid chunked file size in sync index.".into());
    }
    // Limit cleanup to the known part paths.
    for index in 0..part_count(bytes) {
        let path = part_path(&directory, index);
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Could not remove synced part: {error}")),
        }
    }
    let _ = fs::remove_dir(directory);
    Ok(())
}
