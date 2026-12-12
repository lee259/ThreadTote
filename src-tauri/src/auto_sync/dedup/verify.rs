use super::paths::normalize_session as normalize;
use super::*;
use mirror_file::PART_BYTES;

pub(super) fn storage_paths(
    device: &str,
    key: &str,
    file: &SyncFileEntry,
    config: &AutoSyncConfig,
) -> Result<Vec<String>, String> {
    if let Some(reference) = &file.cas {
        return reference.paths(file);
    }
    if file.bytes > MAX_SOURCE_BYTES
        || file.relative_path.contains(['\\', '\0'])
        || file
            .relative_path
            .split('/')
            .any(|p| matches!(p, "" | "." | ".."))
        || !matches!(
            file.category.as_str(),
            "sessions" | "skills" | "guidance" | "configuration" | "artifacts" | "memories"
        )
    {
        return Err(INVALID.into());
    }
    let recipient = config
        .recipient
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if file.encrypted != recipient.is_some()
        || file.stored_path
            != mirror_file::stored_path(key, &file.source_sha256, file.bytes, recipient)
    {
        return Err(INVALID.into());
    }
    let path = format!("devices/{device}/{}", file.stored_path);
    if mirror_file::is_chunked(&file.stored_path) {
        Ok((0..file.bytes.div_ceil(PART_BYTES as u64))
            .map(|i| format!("{path}/{i:04}.part"))
            .collect())
    } else {
        Ok(vec![path])
    }
}

pub(super) fn read_raw(
    snapshot: &mut Snapshot,
    config: &AutoSyncConfig,
    id: &Id,
    file: &SyncFileEntry,
) -> Result<Vec<u8>, String> {
    if file.cas.is_some() {
        return cas::restore(file, config, &AtomicBool::new(false), |path, limit| {
            snapshot.blob(path, limit).map(Some)
        })?
        .ok_or_else(|| INVALID.to_owned());
    }
    let mut bytes = Vec::new();
    for path in storage_paths(&id.0, &id.1, file, config)? {
        let limit = if mirror_file::is_chunked(&file.stored_path) {
            PART_BYTES as u64
        } else {
            SINGLE_FILE_BYTES
        };
        let raw = snapshot.blob(&path, limit + 1024 * 1024)?;
        let part = if file.encrypted {
            decrypt_bytes(&raw, config.identity.as_deref().ok_or(INVALID)?)?
        } else {
            raw
        };
        if part.len() as u64 != (file.bytes - bytes.len() as u64).min(limit) {
            return Err(INVALID.into());
        }
        bytes.extend_from_slice(&part);
    }
    if bytes.len() as u64 != file.bytes || sha256_hex(&bytes) != file.source_sha256 {
        return Err(INVALID.into());
    }
    Ok(bytes)
}

fn read(
    snapshot: &mut Snapshot,
    config: &AutoSyncConfig,
    id: &Id,
    file: &SyncFileEntry,
) -> Result<Vec<u8>, String> {
    let bytes = read_raw(snapshot, config, id, file)?;
    if file.category == "sessions" && file.relative_path.ends_with(".jsonl.zst") {
        let mut decoder =
            zstd::stream::read::Decoder::new(bytes.as_slice()).map_err(|_| INVALID)?;
        decoder.window_log_max(26).map_err(|_| INVALID)?;
        let mut plain = Vec::new();
        decoder
            .take(MAX_SOURCE_BYTES + 1)
            .read_to_end(&mut plain)
            .map_err(|_| INVALID)?;
        if plain.len() as u64 > MAX_SOURCE_BYTES {
            return Err(INVALID.into());
        }
        return Ok(plain);
    }
    Ok(bytes)
}

fn transcript_id(bytes: &[u8]) -> Option<String> {
    if !bytes.ends_with(b"\n") {
        return None;
    }
    let mut session = None;
    for line in bytes.split_inclusive(|b| *b == b'\n') {
        let record: Value = serde_json::from_slice(line).ok()?;
        let object = record.as_object()?;
        let id = if record["type"] == "session_meta" {
            record["payload"]["id"].as_str()
        } else {
            object.get("sessionId").and_then(Value::as_str)
        };
        if let Some(id) = id {
            if id.is_empty() || session.as_deref().is_some_and(|s| s != id) {
                return None;
            }
            session = Some(id.to_owned());
        }
    }
    session
}

struct Copy {
    id: Id,
    content: Vec<u8>,
    plain: Option<(u64, String)>,
}

pub(super) fn compare(
    snapshot: &mut Snapshot,
    config: &AutoSyncConfig,
    indexes: &Indexes,
    ids: &[Id],
    protected: &BTreeSet<Id>,
) -> Result<Vec<Row>, String> {
    let mut keeper: Option<Copy> = None;
    let mut discarded = Vec::new();
    for id in ids {
        let index = &indexes[&id.0];
        let file = &index.files[&id.1];
        let bytes = read(snapshot, config, id, file)?;
        let session = file.category == "sessions";
        let plain = session.then(|| (bytes.len() as u64, sha256_hex(&bytes)));
        let content = if session {
            normalize(&bytes, index.home_dir.as_deref())?
        } else {
            bytes
        };
        let current = Copy {
            id: id.clone(),
            content,
            plain,
        };
        let Some(previous) = keeper.take() else {
            keeper = Some(current);
            continue;
        };
        let take_new = current.content.len() > previous.content.len()
            || (current.content.len() == previous.content.len() && protected.contains(id));
        let (keep, drop) = if take_new {
            (current, previous)
        } else {
            (previous, current)
        };
        if protected.contains(&drop.id) || !keep.content.starts_with(&drop.content) {
            return Err(INVALID.into());
        }
        if keep.content.len() != drop.content.len()
            && (!session
                || transcript_id(&drop.content)
                    .is_none_or(|sid| transcript_id(&keep.content) != Some(sid)))
        {
            return Err(INVALID.into());
        }
        discarded.push((drop.id, drop.plain, drop.content.len()));
        keeper = Some(keep);
    }
    let keep = keeper.ok_or(INVALID)?;
    let kept = &indexes[&keep.id.0].files[&keep.id.1];
    Ok(discarded
        .into_iter()
        .map(|((device, key), plain, len)| {
            let source = indexes[&device].files[&key].clone();
            let reason = if len != keep.content.len() {
                "prefix"
            } else if source.source_sha256 == kept.source_sha256 {
                "exact"
            } else if plain == keep.plain {
                "compression"
            } else {
                "paths"
            };
            Row {
                device,
                key,
                keep_device: keep.id.0.clone(),
                keep_key: keep.id.1.clone(),
                bytes: source.bytes,
                reason,
                alias: Alias {
                    source,
                    device: keep.id.0.clone(),
                    key: keep.id.1.clone(),
                    hash: kept.source_sha256.clone(),
                    equivalent: reason != "prefix",
                    plain,
                },
            }
        })
        .collect())
}

#[test]
fn remaps_cross_platform_metadata_but_not_user_text() {
    let jsonl = |cwd: &str, content: &str| {
        format!("{}\n", json!({"cwd":cwd,"message":{"content":content}}))
    };
    let a = jsonl("/Users/lee/work", "hello");
    let b = jsonl(r"C:\Users\test\work", "hello");
    assert_eq!(
        normalize(a.as_bytes(), Some("/Users/lee")).unwrap(),
        normalize(b.as_bytes(), Some(r"C:\Users\test")).unwrap()
    );
    let a = jsonl("/Users/lee/work", "/Users/lee/work");
    let b = jsonl(r"C:\Users\test\work", r"C:\Users\test\work");
    assert_ne!(
        normalize(a.as_bytes(), Some("/Users/lee")).unwrap(),
        normalize(b.as_bytes(), Some(r"C:\Users\test")).unwrap()
    );
}
