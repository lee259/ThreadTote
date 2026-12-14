//! Git refreshes progress with carriage returns, often without a newline.
use super::AutoSyncProgress;
use std::io::{BufReader, Read};
use std::sync::mpsc::Sender;

fn metric(value: &str, rate: bool) -> Option<String> {
    let (number, unit) = value.trim().split_once(' ')?;
    let unit = if rate { unit.strip_suffix("/s")? } else { unit };
    if !matches!(unit, "bytes" | "KiB" | "MiB" | "GiB" | "TiB")
        || !number.parse::<f64>().ok()?.is_finite()
    {
        return None;
    }
    Some(value.trim().into())
}

fn parse(line: &str) -> Option<AutoSyncProgress> {
    let (label, detail) = line.trim().split_once(':')?;
    let stage = match label {
        "Writing objects" => "git_writing",
        "Receiving objects" | "Unpacking objects" => "git_receiving",
        "Resolving deltas" => "git_resolving",
        "Updating files" | "Checking out files" => "git_checkout",
        _ => return None,
    };
    let (counts, suffix) = detail.split_once('(')?.1.split_once(')')?;
    let (done, total) = counts.split_once('/')?;
    let completed = done.parse().ok()?;
    let total = total.parse().ok()?;
    if total == 0 || completed > total {
        return None;
    }
    let transfer = suffix
        .trim_start_matches(',')
        .split(',')
        .next()?
        .split_once('|')
        .and_then(|(size, speed)| {
            Some(format!(
                "{} · {}",
                metric(size, false)?,
                metric(speed, true)?
            ))
        });
    Some(AutoSyncProgress {
        stage: stage.into(),
        completed: Some(completed),
        total: Some(total),
        transfer,
        ..Default::default()
    })
}

pub(super) fn read(pipe: impl Read, sender: Sender<AutoSyncProgress>) -> Vec<u8> {
    let mut errors = Vec::new();
    let mut line = Vec::new();
    for byte in BufReader::new(pipe)
        .bytes()
        .map_while(Result::ok)
        .chain([b'\n'])
    {
        if !matches!(byte, b'\r' | b'\n') {
            line.push(byte);
            continue;
        }
        if line.is_empty() {
            continue;
        }
        if let Some(progress) = parse(&String::from_utf8_lossy(&line)) {
            let _ = sender.send(progress);
        } else if !line.starts_with(b"remote: ") || !line.contains(&b'%') {
            errors.extend_from_slice(&line);
            errors.push(b'\n');
        }
        line.clear();
    }
    errors
}

#[test]
fn streams_counts_and_rates_without_forwarding_remote_messages() {
    let (tx, rx) = std::sync::mpsc::channel();
    let errors = read(&b"Writing objects: 50% (7/14), 3.20 MiB | 1.12 MiB/s\rremote: Counting objects: 10% (1/10)\rReceiving objects:  12% (3/25), 1.23 MiB | 90.00 KiB/s\rResolving deltas: 100% (1/1), done.\nUpdating files: 35% (35/100)\rfatal: failed\n"[..],tx);
    let mut events = rx.into_iter().collect::<Vec<_>>();
    let upload = events.remove(0);
    assert_eq!(upload.stage, "git_writing");
    assert_eq!(upload.transfer.as_deref(), Some("3.20 MiB · 1.12 MiB/s"));
    assert_eq!(events.len(), 3);
    assert_eq!(
        events[0].transfer.as_deref(),
        Some("1.23 MiB · 90.00 KiB/s")
    );
    assert_eq!((events[0].completed, events[0].total), (Some(3), Some(25)));
    assert_eq!(events[1].stage, "git_resolving");
    assert_eq!(events[2].stage, "git_checkout");
    assert_eq!(errors, b"fatal: failed\n");
}
