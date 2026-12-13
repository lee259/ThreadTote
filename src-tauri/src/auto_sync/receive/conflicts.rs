use super::*;
use similar::{ChangeTag, TextDiff};

#[derive(serde::Serialize, Debug)]
pub struct ConflictPreview {
    local_path: PathBuf,
    local_bytes: usize,
    remote_bytes: usize,
    binary: bool,
    truncated: bool,
    lines: Vec<Line>,
}

#[derive(serde::Serialize, Debug)]
struct Line {
    local: Option<usize>,
    remote: Option<usize>,
    text: String,
}

pub(super) fn compare(
    path: &Path,
    expected: Option<&str>,
    incoming: &ReceivedContents,
) -> Result<ConflictPreview, String> {
    let bytes = match expected {
        Some(hash) => {
            let data = fs::read(path).map_err(|e| e.to_string())?;
            if sha256_hex(&data) != hash {
                return Err(STALE_CONFLICT.into());
            }
            data
        }
        None => Vec::new(),
    };
    let mut preview = ConflictPreview {
        local_path: path.to_owned(),
        local_bytes: bytes.len(),
        remote_bytes: incoming.local_bytes.len(),
        binary: false,
        truncated: false,
        lines: vec![],
    };
    let decoded = if incoming.session.is_some()
        && path.extension().is_some_and(|e| e == "zst")
        && expected.is_some()
    {
        decode_session_bytes("session.zst", &bytes)
    } else {
        None
    };
    let local = decoded.as_deref().unwrap_or(&bytes);
    let remote = incoming.session.as_deref().unwrap_or(&incoming.local_bytes);
    let text = |s: &[u8]| !s.contains(&0) && std::str::from_utf8(s).is_ok();
    if !text(local) || !text(remote) {
        preview.binary = true;
        return Ok(preview);
    }
    // Skip a long common transcript before bounding the diff workload.
    let prefix = local.iter().zip(remote).take_while(|(a, b)| a == b).count();
    let start = local[..prefix]
        .iter()
        .rposition(|&c| c == b'\n')
        .map_or(0, |n| n + 1);
    let offset = local[..start].iter().filter(|&&c| c == b'\n').count() + 1;
    // A single JSONL record may be much wider than the preview.
    let clipped = prefix.saturating_sub(start) > 320;
    let mut start = if clipped { prefix - 128 } else { start };
    while start > 0 && local.get(start).is_some_and(|b| b & 0xc0 == 0x80) {
        start -= 1;
    }
    let window = |s: &[u8]| {
        let s = &s[start..];
        let end = s.len().min(512 * 1024);
        (
            String::from_utf8_lossy(&s[..end]).into_owned(),
            end < s.len(),
        )
    };
    let (a, cut_a) = window(local);
    let (b, cut_b) = window(remote);
    preview.truncated = clipped || cut_a || cut_b;
    let diff = TextDiff::configure()
        .timeout(std::time::Duration::from_millis(200))
        .diff_lines(&a, &b);
    for change in diff
        .iter_all_changes()
        .filter(|c| c.tag() != ChangeTag::Equal)
    {
        if preview.lines.len() >= 160 {
            preview.truncated = true;
            break;
        }
        let raw = change.value();
        let mut text = raw
            .trim_end_matches('\n')
            .chars()
            .take(512)
            .collect::<String>();
        if text.len() < raw.trim_end_matches('\n').len() {
            text.push('…');
            preview.truncated = true;
        }
        if clipped && change.old_index().or(change.new_index()) == Some(0) {
            text.insert(0, '…');
        }
        if raw.ends_with("\r\n") {
            if text.ends_with('\r') {
                text.pop();
            }
            text.push_str(" ↵ CRLF");
        } else if !raw.ends_with('\n') && !cut_a && !cut_b {
            text.push_str(" [EOF]");
        }
        preview.lines.push(Line {
            local: change.old_index().map(|i| i + offset),
            remote: change.new_index().map(|i| i + offset),
            text,
        });
    }
    Ok(preview)
}

pub(super) struct Replacement {
    pub path: PathBuf,
    pub expected: Option<String>,
    pub backup: Option<PathBuf>,
    pub hash: String,
    pub staged: tempfile::TempPath,
}

impl Replacement {
    fn undo(&self) -> Result<(), String> {
        if destination_hash(&self.path)?.as_ref() != Some(&self.hash) {
            return Err(DESTINATION_CHANGED.into());
        }
        if let Some(saved) = &self.backup {
            let data = fs::read(saved).map_err(|e| e.to_string())?;
            if self.expected.as_ref() != Some(&sha256_hex(&data)) {
                return Err(DESTINATION_CHANGED.into());
            }
            write_if_expected(&self.path, Some(&self.hash), &data)
        } else {
            fs::remove_file(&self.path).map_err(|e| e.to_string())
        }
    }
}

// Preflight has already validated every version and backed up all originals.
// On failure, revert only writes that still contain exactly our version.
pub(super) fn commit(
    writes: &[Replacement],
    cancel: &AtomicBool,
    save: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let mut written = 0;
    let result = (|| {
        for w in writes {
            if cancel.load(Ordering::Relaxed) {
                return Err("Sync cancelled.".into());
            }
            let data = fs::read(&w.staged).map_err(|e| e.to_string())?;
            if sha256_hex(&data) != w.hash {
                return Err(STALE_CONFLICT.into());
            }
            write_if_expected(&w.path, w.expected.as_deref(), &data)?;
            written += 1;
        }
        save()
    })();
    if let Err(error) = result {
        let mut failures = vec![];
        for w in writes[..written].iter().rev() {
            if w.undo().is_err() {
                failures.push(w.backup.as_ref().unwrap_or(&w.path).display().to_string());
            }
        }
        if !failures.is_empty() {
            return Err(format!(
                "{error} · Check files or backups: {}",
                failures.join(", ")
            ));
        }
        return Err(error);
    }
    Ok(())
}

#[test]
fn conflict_rollback_on_save_error_preserves_intervening_edits() {
    let dir = tempfile::tempdir().unwrap();
    let mut writes = vec![];
    for n in 0..3 {
        let path = dir.path().join(n.to_string());
        let backup = dir.path().join(format!("{n}.bak"));
        if n != 2 {
            fs::write(&path, "old").unwrap();
            fs::copy(&path, &backup).unwrap();
        }
        let staged = tempfile::NamedTempFile::new().unwrap().into_temp_path();
        fs::write(&staged, "new").unwrap();
        writes.push(Replacement {
            path,
            expected: (n != 2).then(|| sha256_hex(b"old")),
            backup: (n != 2).then_some(backup),
            hash: sha256_hex(b"new"),
            staged,
        });
    }
    let error = commit(&writes, &AtomicBool::new(false), || {
        fs::write(&writes[1].path, "edited").unwrap();
        Err("save failed".into())
    })
    .unwrap_err();
    assert!(error.contains("1.bak"));
    assert_eq!(fs::read_to_string(&writes[0].path).unwrap(), "old");
    assert_eq!(fs::read_to_string(&writes[1].path).unwrap(), "edited");
    assert!(!writes[2].path.exists());
}

#[test]
fn conflict_preview_bounds_long_lines_and_detects_binary() {
    let file = tempfile::NamedTempFile::new().unwrap();
    let prefix = "记录".repeat(2500);
    let local = format!("header\n{prefix}original\n");
    fs::write(file.path(), &local).unwrap();
    let preview = |local_bytes| {
        compare(
            file.path(),
            Some(&sha256_hex(local.as_bytes())),
            &ReceivedContents {
                local_bytes,
                session: None,
            },
        )
        .unwrap()
    };
    let diff = preview(format!("header\n{prefix}replacement\n").into_bytes());
    assert!(diff.truncated);
    assert_eq!(diff.lines[0].local, Some(2));
    assert!(diff.lines[1].text.ends_with("replacement"));
    assert!(preview(vec![0, 1, 2]).binary);
}
