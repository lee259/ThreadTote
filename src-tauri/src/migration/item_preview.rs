use super::{
    codex_skill_directory, disk_file, is_rollout, parts, session_meta_record, skill_directory,
    Agent, Result, Roots, ARTIFACT_ROOTS, SESSION_ROOTS,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{BufRead, BufReader, Read},
    path::Path,
};

const TEXT_LIMIT: usize = 64 * 1024;
const IMAGE_LIMIT: u64 = 8 * 1024 * 1024;
const SESSION_SCAN_LIMIT: u64 = 4 * 1024 * 1024;
const MESSAGE_LIMIT: usize = 4_000;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewCategory {
    Sessions,
    Artifacts,
    Skills,
    Guidance,
    Memories,
    Configuration,
}

pub fn preview_item(roots: Roots, category: PreviewCategory, name: &str) -> Result<Value> {
    preview_item_for(roots, Agent::Codex, category, name)
}

pub fn preview_item_for(roots: Roots, agent: Agent, category: PreviewCategory, name: &str) -> Result<Value> {
    if agent == Agent::ClaudeCode {
        let path = match category {
            PreviewCategory::Configuration => {
                return super::claude_profile::preview_settings(
                    &roots.claude,
                    &roots.claude_user_config,
                    name,
                );
            }
            PreviewCategory::Memories if super::claude_profile::memory_file(&parts(name)?) => {
                disk_file(&roots.claude.canonicalize()?, name)?
            }
            PreviewCategory::Sessions => {
                super::claude::session_id(name)?;
                let file = disk_file(&roots.claude.canonicalize()?, name)?;
                return super::claude::preview_session(&file, name);
            }
            PreviewCategory::Guidance if name == "CLAUDE.md" => disk_file(&roots.claude.canonicalize()?, name)?,
            PreviewCategory::Artifacts
                if super::claude::ARTIFACT_ROOTS.contains(&parts(name)?[0]) =>
            {
                disk_file(&roots.claude.canonicalize()?, name)?
            }
            PreviewCategory::Skills => disk_file(&skill_directory(&roots.claude.join("skills"), name)?, "SKILL.md")?,
            _ => return Err("This item cannot be previewed".into()),
        };
        return preview_file(&path, matches!(category, PreviewCategory::Artifacts));
    }
    let path = match category {
        PreviewCategory::Configuration => return super::configuration::preview(&roots.codex, name),
        PreviewCategory::Skills => disk_file(
            &codex_skill_directory(&roots.codex, &roots.skills, name)?,
            "SKILL.md",
        )?,
        PreviewCategory::Guidance if name == "AGENTS.md" => {
            disk_file(&roots.codex.canonicalize()?, name)?
        }
        PreviewCategory::Artifacts if ARTIFACT_ROOTS.contains(&parts(name)?[0]) => {
            disk_file(&roots.codex.canonicalize()?, name)?
        }
        PreviewCategory::Memories if super::memory::supported(&parts(name)?) => {
            disk_file(&roots.codex.canonicalize()?, name)?
        }
        PreviewCategory::Sessions
            if SESSION_ROOTS.contains(&parts(name)?[0]) && is_rollout(name) =>
        {
            return preview_session(&disk_file(&roots.codex.canonicalize()?, name)?);
        }
        _ => return Err("This item cannot be previewed".into()),
    };

    preview_file(&path, matches!(category, PreviewCategory::Artifacts))
}

fn preview_file(path: &Path, artifact: bool) -> Result<Value> {
    let file = File::open(path)?;
    let bytes = file.metadata()?.len();
    let mut reader = BufReader::new(file);
    if artifact {
        if reader.fill_buf()?.starts_with(b"%PDF-") {
            return Ok(json!({ "kind": "metadata", "fileType": "PDF", "bytes": bytes }));
        }
        if let Some(mime) = image_mime(reader.fill_buf()?) {
            if bytes <= IMAGE_LIMIT {
                let mut image = Vec::new();
                reader.take(IMAGE_LIMIT + 1).read_to_end(&mut image)?;
                if image.len() as u64 <= IMAGE_LIMIT {
                    return Ok(
                        json!({ "kind": "image", "mime": mime, "data": STANDARD.encode(image) }),
                    );
                }
            }
            return Ok(
                json!({ "kind": "metadata", "fileType": mime, "bytes": bytes, "imageTooLarge": true }),
            );
        }
    }

    let mut buffer = Vec::new();
    reader
        .take(TEXT_LIMIT as u64 + 1)
        .read_to_end(&mut buffer)?;
    let truncated = buffer.len() > TEXT_LIMIT;
    buffer.truncate(TEXT_LIMIT);
    let text = match std::str::from_utf8(&buffer) {
        Ok(text) => Some(text),
        Err(error) if truncated && error.error_len().is_none() => {
            std::str::from_utf8(&buffer[..error.valid_up_to()]).ok()
        }
        Err(_) => None,
    };
    if let Some(text) = text.filter(|text| {
        !text
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\n' | '\r' | '\t'))
    }) {
        return Ok(json!({ "kind": "text", "text": text, "truncated": truncated }));
    }

    let file_type = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_uppercase);
    Ok(json!({ "kind": "metadata", "fileType": file_type, "bytes": bytes }))
}

fn image_mime(header: &[u8]) -> Option<&'static str> {
    match header {
        [137, b'P', b'N', b'G', 13, 10, 26, 10, ..] => Some("image/png"),
        [255, 216, 255, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

fn preview_session(path: &Path) -> Result<Value> {
    let bytes = std::fs::metadata(path)?.len();
    let mut reader = BufReader::new(super::open_session_reader(path)?.take(SESSION_SCAN_LIMIT));
    let mut line = Vec::new();
    reader.read_until(b'\n', &mut line)?;
    let meta: Value = serde_json::from_slice(&line)?;
    let (_, cwd) = session_meta_record(&meta)?;

    let mut message = None;
    loop {
        line.clear();
        if reader.read_until(b'\n', &mut line)? == 0 {
            break;
        }
        let Ok(record) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        message = first_user_text(&record);
        if message.is_some() {
            break;
        }
    }

    Ok(json!({
        "kind": "session",
        "cwd": cwd,
        "timestamp": meta["payload"]["timestamp"].as_str().or_else(|| meta["timestamp"].as_str()),
        "text": message.as_ref().map(|(text, _)| text),
        "truncated": message.is_some_and(|(_, truncated)| truncated),
        "scanLimited": bytes > SESSION_SCAN_LIMIT,
    }))
}

fn first_user_text(record: &Value) -> Option<(String, bool)> {
    let payload = &record["payload"];
    let is_user_text = |text: &&str| {
        !text.is_empty()
            && !text.starts_with("# AGENTS.md instructions for ")
            && !text.starts_with("<environment_context>")
            && !text.starts_with("<permissions instructions>")
            && !text.starts_with("<user_instructions>")
    };
    let text = match (record["type"].as_str(), payload["type"].as_str()) {
        (Some("event_msg"), Some("user_message")) => payload["message"]
            .as_str()
            .map(str::trim)
            .filter(is_user_text)?
            .to_owned(),
        (Some("response_item"), Some("message")) if payload["role"] == "user" => payload["content"]
            .as_array()?
            .iter()
            .filter(|item| item["type"] == "input_text")
            .filter_map(|item| item["text"].as_str().map(str::trim))
            .filter(is_user_text)
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    if text.is_empty() {
        return None;
    }
    match text.char_indices().nth(MESSAGE_LIMIT) {
        Some((end, _)) => Some((text[..end].to_owned(), true)),
        None => Some((text, false)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn previews_only_supported_local_items() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let codex = temp.path().join("codex");
        let skills = temp.path().join("skills");
        let roots = || Roots {
            codex: codex.clone(),
            skills: skills.clone(),
            claude: temp.path().join("claude"),
            claude_user_config: temp.path().join(super::super::claude_profile::USER_CONFIG),
        };
        fs::create_dir_all(codex.join("attachments"))?;
        fs::create_dir_all(skills.join("demo"))?;
        fs::write(skills.join("demo/SKILL.md"), "# Demo")?;
        fs::write(codex.join("AGENTS.md"), "示例".repeat(TEXT_LIMIT))?;
        fs::write(codex.join("attachments/report.pdf"), b"%PDF-1.7\n")?;
        fs::write(codex.join("attachments/sample.png"), b"\x89PNG\r\n\x1a\n")?;

        assert_eq!(
            preview_item(roots(), PreviewCategory::Skills, "demo")?["text"],
            "# Demo"
        );
        let guidance = preview_item(roots(), PreviewCategory::Guidance, "AGENTS.md")?;
        assert_eq!(guidance["kind"], "text");
        assert_eq!(guidance["truncated"], true);
        let pdf = preview_item(
            roots(),
            PreviewCategory::Artifacts,
            "attachments/report.pdf",
        )?;
        assert_eq!(pdf["kind"], "metadata");
        assert_eq!(pdf["fileType"], "PDF");
        let image = preview_item(
            roots(),
            PreviewCategory::Artifacts,
            "attachments/sample.png",
        )?;
        assert_eq!(image["mime"], "image/png");
        assert_eq!(image["data"], "iVBORw0KGgo=");
        assert!(preview_item(roots(), PreviewCategory::Artifacts, "AGENTS.md").is_err());
        assert!(preview_item(roots(), PreviewCategory::Skills, "../demo").is_err());
        assert!(preview_item(
            roots(),
            PreviewCategory::Artifacts,
            "attachments/../AGENTS.md"
        )
        .is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(
                codex.join("AGENTS.md"),
                codex.join("attachments/link.txt"),
            )?;
            assert!(
                preview_item(roots(), PreviewCategory::Artifacts, "attachments/link.txt").is_err()
            );
        }
        Ok(())
    }

    #[test]
    fn session_skips_context_and_returns_first_user_text() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let id = "e3417d2f-71cd-4ce5-945f-16d85085e129";
        let path = temp
            .path()
            .join(format!("rollout-2026-12-03T00-00-00-{id}.jsonl"));
        let records = [
            json!({"type":"session_meta","payload":{"id":id,"cwd":"/work/demo"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
                {"type":"input_text","text":"# AGENTS.md instructions for /work/demo"},
                {"type":"input_text","text":"<environment_context>fixture"}
            ]}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":[
                {"type":"output_text","text":"Assistant output"}
            ]}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
                {"type":"input_text","text":"首条用户消息"},
                {"type":"input_image","image_url":"data:image/png;base64,example"},
                {"type":"input_text","text":"第二段文字"}
            ]}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"后续消息"}}),
        ];
        let content = records.map(|record| record.to_string()).join("\n");
        fs::write(&path, content)?;
        let preview = preview_session(&path)?;
        assert_eq!(preview["cwd"], "/work/demo");
        assert_eq!(preview["text"], "首条用户消息\n第二段文字");
        assert_eq!(preview["truncated"], false);
        Ok(())
    }

    #[test]
    fn discovers_previews_and_rewrites_zstd_codex_sessions() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let id = "11111111-2222-4333-8444-555555555555";
        let rel = format!("sessions/2026/04/16/rollout-2026-04-16T17-17-31-{id}.jsonl.zst");
        let roots = Roots::new(temp.path());
        let file_path = roots.codex.join(&rel);
        fs::create_dir_all(file_path.parent().unwrap())?;
        let raw = [
            json!({"type":"session_meta","payload":{"id":id,"cwd":"/work/old-repo"}}).to_string(),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"Compressed hello"}})
                .to_string(),
        ]
        .join("\n")
            + "\n";
        let compressed = zstd::stream::encode_all(raw.as_bytes(), 3)?;
        fs::write(&file_path, compressed)?;

        let inv = super::super::inventory(roots.clone())?;
        let sessions = inv["sessions"].as_array().unwrap();
        assert!(sessions.iter().any(|item| item.as_str() == Some(rel.as_str())));
        let projects = inv["session_projects"].as_array().unwrap();
        assert!(projects.iter().any(|group| {
            group["project"] == "/work/old-repo"
                && group["sessions"]
                    .as_array()
                    .is_some_and(|list| list.iter().any(|item| item == &rel))
        }));

        let preview = preview_item(roots, PreviewCategory::Sessions, &rel)?;
        assert_eq!(preview["cwd"], "/work/old-repo");
        assert_eq!(preview["text"], "Compressed hello");

        let target = temp.path().join(format!("out/rollout-2026-04-16T17-17-31-{id}.jsonl.zst"));
        let (rewritten_id, mapped) = super::super::rewrite_session(
            &file_path,
            &target,
            |p| Some(p.replace("/work/old-repo", "/work/new-repo")),
            true,
            None,
        )?;
        assert_eq!(rewritten_id, id);
        assert!(mapped);
        let (_, new_cwd) = super::super::session_meta(&target)?;
        assert_eq!(new_cwd, "/work/new-repo");
        Ok(())
    }
}
