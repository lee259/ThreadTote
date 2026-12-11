//! Local source fingerprints are only a shortcut for content already confirmed in the sync index.

use super::{atomic_write, sha256_hex, MAX_SOURCE_BYTES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::{self, File, Metadata};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct FileStamp {
    device: u64,
    inode: u64,
    size: u64,
    modified: (i64, i64),
    changed: (i64, i64),
}

impl FileStamp {
    #[cfg(unix)]
    fn from_metadata(metadata: &Metadata) -> Option<Self> {
        use std::os::unix::fs::MetadataExt;
        metadata.is_file().then(|| Self {
            device: metadata.dev(),
            inode: metadata.ino(),
            size: metadata.len(),
            modified: (metadata.mtime(), metadata.mtime_nsec()),
            changed: (metadata.ctime(), metadata.ctime_nsec()),
        })
    }

    #[cfg(not(unix))]
    fn from_metadata(_: &Metadata) -> Option<Self> {
        // Without a change time and file identity, preserving mtime can hide a replacement.
        None
    }
}

#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
struct CachedSource {
    stamp: FileStamp,
    #[serde(default)]
    hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    decoded_session: Option<DecodedSession>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct DecodedSession {
    bytes: u64,
    hash: String,
}

pub(super) struct SourceCache {
    file: PathBuf,
    entries: BTreeMap<PathBuf, CachedSource>,
    dirty: bool,
}

pub(super) struct SourceContent {
    pub(super) hash: String,
    pub(super) len: u64,
    pub(super) bytes: Option<Vec<u8>>,
}

impl SourceCache {
    pub(super) fn load(config_path: &Path) -> Self {
        let file = config_path.with_extension("sources-v1.json");
        let entries = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            file,
            entries,
            dirty: false,
        }
    }

    pub(super) fn matches(&self, path: &Path, metadata: &Metadata, confirmed_hash: &str) -> bool {
        self.entries.get(path).is_some_and(|cached| {
            cached.hash.as_deref() == Some(confirmed_hash)
                && FileStamp::from_metadata(metadata).as_ref() == Some(&cached.stamp)
        })
    }

    pub(super) fn matches_compressed_session(
        &mut self,
        path: &Path,
        plain_bytes: u64,
        plain_hash: &str,
    ) -> bool {
        if plain_bytes > MAX_SOURCE_BYTES {
            return false;
        }
        self.match_compressed_session(path, plain_bytes, plain_hash)
            .unwrap_or(false)
    }

    fn match_compressed_session(
        &mut self,
        path: &Path,
        plain_bytes: u64,
        plain_hash: &str,
    ) -> io::Result<bool> {
        let metadata = fs::metadata(path)?;
        let before = FileStamp::from_metadata(&metadata);
        if let Some(cached) = self.entries.get(path) {
            if before.as_ref() == Some(&cached.stamp) {
                if let Some(decoded) = &cached.decoded_session {
                    return Ok(decoded.bytes == plain_bytes && decoded.hash == plain_hash);
                }
            }
        }

        let file = File::open(path)?;
        let opened = FileStamp::from_metadata(&file.metadata()?);
        let mut decoder = zstd::stream::read::Decoder::new(&file)?;
        decoder.window_log_max(26)?;
        let mut hash = Sha256::new();
        let len = io::copy(&mut decoder.take(plain_bytes + 1), &mut hash)?;
        let after = FileStamp::from_metadata(&file.metadata()?);
        if len != plain_bytes || before != opened || opened != after {
            return Ok(false);
        }
        let digest = format!("{:x}", hash.finalize());
        let matches = digest == plain_hash;
        if let Some(stamp) = after.filter(|_| path.to_str().is_some()) {
            let hash = self
                .entries
                .get(path)
                .filter(|cached| cached.stamp == stamp)
                .and_then(|cached| cached.hash.clone());
            self.entries.insert(
                path.to_owned(),
                CachedSource {
                    stamp,
                    hash,
                    decoded_session: Some(DecodedSession {
                        bytes: len,
                        hash: digest,
                    }),
                },
            );
            self.dirty = true;
        }
        Ok(matches)
    }

    pub(super) fn read(
        &mut self,
        path: &Path,
        confirmed_hash: Option<&str>,
    ) -> io::Result<SourceContent> {
        if let Some(hash) = confirmed_hash {
            if let Ok(metadata) = fs::metadata(path) {
                if self.matches(path, &metadata, hash) {
                    return Ok(SourceContent {
                        hash: hash.to_owned(),
                        len: metadata.len(),
                        bytes: None,
                    });
                }
            }
        }

        let mut file = File::open(path)?;
        let before = FileStamp::from_metadata(&file.metadata()?);
        let mut bytes = Vec::new();
        (&mut file)
            .take(MAX_SOURCE_BYTES + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() as u64 > MAX_SOURCE_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "File exceeds the sync size limit.",
            ));
        }
        let hash = sha256_hex(&bytes);
        let after = FileStamp::from_metadata(&file.metadata()?);
        if let Some(stamp) =
            before.filter(|stamp| after.as_ref() == Some(stamp) && stamp.size == bytes.len() as u64)
        {
            if path.to_str().is_some() {
                let decoded_session = self
                    .entries
                    .get(path)
                    .filter(|cached| cached.stamp == stamp)
                    .and_then(|cached| cached.decoded_session.clone());
                let entry = CachedSource {
                    stamp,
                    hash: Some(hash.clone()),
                    decoded_session,
                };
                if self.entries.get(path) != Some(&entry) {
                    self.entries.insert(path.to_owned(), entry);
                    self.dirty = true;
                }
            }
        } else if self.entries.remove(path).is_some() {
            self.dirty = true;
        }

        Ok(SourceContent {
            hash,
            len: bytes.len() as u64,
            bytes: Some(bytes),
        })
    }

    pub(super) fn save(&mut self) {
        if self.dirty {
            if let Ok(bytes) = serde_json::to_vec(&self.entries) {
                if atomic_write(&self.file, &bytes).is_ok() {
                    self.dirty = false;
                }
            }
        }
    }
}

impl Drop for SourceCache {
    fn drop(&mut self) {
        self.save();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::fs::FileTimes;

    #[test]
    fn skips_confirmed_sources_after_reopening_the_cache() {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("sync.toml");
        let file = dir.path().join("session.jsonl");
        fs::write(&file, b"original").unwrap();

        let mut cache = SourceCache::load(&config);
        let first = cache.read(&file, None).unwrap();
        assert_eq!(first.bytes.as_deref(), Some(b"original".as_slice()));
        drop(cache);

        let mut cache = SourceCache::load(&config);
        let second = cache.read(&file, Some(&first.hash)).unwrap();
        assert_eq!(second.hash, first.hash);
        assert_eq!(second.len, 8);
        assert!(second.bytes.is_none());
        assert!(cache
            .read(&file, Some("different-destination-hash"))
            .unwrap()
            .bytes
            .is_some());

        let mtime = fs::metadata(&file).unwrap().modified().unwrap();
        fs::write(&file, b"modified").unwrap();
        File::open(&file)
            .unwrap()
            .set_times(FileTimes::new().set_modified(mtime))
            .unwrap();
        let edited = cache.read(&file, Some(&first.hash)).unwrap();
        assert_eq!(edited.bytes.as_deref(), Some(b"modified".as_slice()));
        assert_ne!(edited.hash, first.hash);

        let replacement = dir.path().join("replacement");
        fs::write(&replacement, b"original").unwrap();
        File::open(&replacement)
            .unwrap()
            .set_times(FileTimes::new().set_modified(mtime))
            .unwrap();
        fs::rename(replacement, &file).unwrap();
        assert!(cache
            .read(&file, Some(&edited.hash))
            .unwrap()
            .bytes
            .is_some());
    }
}
