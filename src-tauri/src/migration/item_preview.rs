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
const MAX_TEXT_LIMIT: usize = 1024 * 1024;
const IMAGE_LIMIT: u64 = 8 * 1024 * 1024;
const SESSION_SCAN_LIMIT: u64 = 4 * 1024 * 1024;
const EXTENDED_SESSION_SCAN_LIMIT: u64 = 32 * 1024 * 1024;
const MESSAGE_LIMIT: usize = 4_000;
const TURN_TEXT_LIMIT: usize = 1_600;
const EXTENDED_TURN_TEXT_LIMIT: usize = 4_000;
const MAX_PREVIEW_MESSAGES: usize = 20;
const MAX_ALLOWED_PREVIEW_MESSAGES: usize = 500;

#[derive(Default, Clone, Copy)]
pub struct PreviewOptions {
    pub limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(feature = "cli", derive(Clone, clap::ValueEnum))]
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

pub fn preview_item_for(
    roots: Roots,
    agent: Agent,
    category: PreviewCategory,
    name: &str,
) -> Result<Value> {
    preview_item_with_options(roots, agent, category, name, PreviewOptions::default())
}

pub fn preview_item_with_options(
    roots: Roots,
    agent: Agent,
    category: PreviewCategory,
    name: &str,
    options: PreviewOptions,
) -> Result<Value> {
    let text_limit = options
        .limit
        .map(|n| n.clamp(TEXT_LIMIT, MAX_TEXT_LIMIT))
        .unwrap_or(TEXT_LIMIT);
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
                return super::claude::preview_session(&file, name, options.limit);
            }
            PreviewCategory::Guidance if name == "CLAUDE.md" => {
                disk_file(&roots.claude.canonicalize()?, name)?
            }
            PreviewCategory::Artifacts
                if super::claude::ARTIFACT_ROOTS.contains(&parts(name)?[0]) =>
            {
                disk_file(&roots.claude.canonicalize()?, name)?
            }
            PreviewCategory::Skills => disk_file(
                &skill_directory(&roots.claude.join("skills"), name)?,
                "SKILL.md",
            )?,
            _ => return Err("This item cannot be previewed".into()),
        };
        return preview_file(
            &path,
            matches!(category, PreviewCategory::Artifacts),
            text_limit,
        );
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
            return preview_session_with_limit(
                &disk_file(&roots.codex.canonicalize()?, name)?,
                options.limit,
            );
        }
        _ => return Err("This item cannot be previewed".into()),
    };

    preview_file(
        &path,
        matches!(category, PreviewCategory::Artifacts),
        text_limit,
    )
}

fn preview_file(path: &Path, artifact: bool, text_limit: usize) -> Result<Value> {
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
                    return Ok(json!({
                        "kind": "image",
                        "mime": mime,
                        "data": STANDARD.encode(image),
                        "bytes": bytes,
                    }));
                }
            }
            return Ok(
                json!({ "kind": "metadata", "fileType": mime, "bytes": bytes, "imageTooLarge": true }),
            );
        }
    }

    let mut buffer = Vec::new();
    reader
        .take(text_limit as u64 + 1)
        .read_to_end(&mut buffer)?;
    let truncated = buffer.len() > text_limit;
    buffer.truncate(text_limit);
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
        let line_count = if text.is_empty() {
            0
        } else {
            text.lines().count()
        };
        return Ok(json!({
            "kind": "text",
            "text": text,
            "truncated": truncated,
            "bytes": bytes,
            "lineCount": line_count,
        }));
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

fn truncate_chars(text: &str, limit: usize) -> (String, bool) {
    match text.char_indices().nth(limit) {
        Some((end, _)) => (text[..end].to_owned(), true),
        None => (text.to_owned(), false),
    }
}

pub(super) fn summarize_tool_args(args: &Value) -> Option<String> {
    let parsed_owned;
    let obj = match args {
        Value::Object(map) => Some(map),
        Value::String(raw) => {
            parsed_owned = serde_json::from_str::<Value>(raw).ok();
            parsed_owned.as_ref().and_then(Value::as_object)
        }
        _ => None,
    };
    let candidate = obj.and_then(|map| {
        [
            "command",
            "cmd",
            "file_path",
            "path",
            "pattern",
            "query",
            "url",
            "description",
            "title",
        ]
        .iter()
        .find_map(|key| {
            map.get(*key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
    });
    let raw = candidate.or_else(|| {
        args.as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('{'))
    })?;
    let single_line = raw.lines().next().unwrap_or(raw).trim();
    if single_line.is_empty() {
        return None;
    }
    let (snippet, truncated) = truncate_chars(single_line, 120);
    Some(if truncated {
        format!("{snippet}…")
    } else {
        snippet
    })
}

#[cfg(test)]
fn preview_session(path: &Path) -> Result<Value> {
    preview_session_with_limit(path, None)
}

fn preview_session_with_limit(path: &Path, limit: Option<usize>) -> Result<Value> {
    const THINKING_LIMIT: usize = 800;
    const MAX_TOOLS_PER_TURN: usize = 12;

    let max_messages = limit
        .map(|n| n.clamp(1, MAX_ALLOWED_PREVIEW_MESSAGES))
        .unwrap_or(MAX_PREVIEW_MESSAGES);
    let extended = max_messages > MAX_PREVIEW_MESSAGES;
    let scan_limit = if extended {
        EXTENDED_SESSION_SCAN_LIMIT
    } else {
        SESSION_SCAN_LIMIT
    };
    let turn_text_limit = if extended {
        EXTENDED_TURN_TEXT_LIMIT
    } else {
        TURN_TEXT_LIMIT
    };

    let bytes = std::fs::metadata(path)?.len();
    let mut reader = BufReader::new(super::open_session_reader(path)?.take(scan_limit));
    let mut line = Vec::new();
    reader.read_until(b'\n', &mut line)?;
    let meta: Value = serde_json::from_slice(&line)?;
    let (_, cwd) = session_meta_record(&meta)?;

    let mut model: Option<String> = meta["payload"]["model"]
        .as_str()
        .or_else(|| meta["payload"]["model_provider"].as_str())
        .map(str::to_owned);
    let mut first_user: Option<(String, bool)> = None;
    let mut messages: Vec<Value> = Vec::new();
    let mut message_count: usize = 0;
    let mut tool_count: usize = 0;
    let mut last_turn: Option<(&'static str, String)> = None;
    let mut pending_thinking: Option<String> = None;
    let mut pending_tools: Vec<Value> = Vec::new();

    let flush_pending = |messages: &mut Vec<Value>,
                         message_count: &mut usize,
                         pending_thinking: &mut Option<String>,
                         pending_tools: &mut Vec<Value>,
                         timestamp: Option<String>| {
        if pending_thinking.is_none() && pending_tools.is_empty() {
            return;
        }
        *message_count += 1;
        if messages.len() < max_messages {
            messages.push(json!({
                "role": "assistant",
                "text": "",
                "timestamp": timestamp,
                "truncated": false,
                "thinking": pending_thinking.take(),
                "tools": std::mem::take(pending_tools),
            }));
        } else {
            *pending_thinking = None;
            pending_tools.clear();
        }
    };

    loop {
        line.clear();
        if reader.read_until(b'\n', &mut line)? == 0 {
            break;
        }
        let Ok(record) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        let payload = &record["payload"];
        if model.is_none() {
            if let Some(found) = payload["model"].as_str().filter(|m| !m.trim().is_empty()) {
                model = Some(found.to_owned());
            }
        }
        match (record["type"].as_str(), payload["type"].as_str()) {
            (Some("response_item"), Some("function_call" | "custom_tool_call")) => {
                if let Some(name) = payload["name"].as_str().filter(|n| !n.is_empty()) {
                    tool_count += 1;
                    if pending_tools.len() < MAX_TOOLS_PER_TURN {
                        let summary = summarize_tool_args(&payload["arguments"])
                            .or_else(|| summarize_tool_args(&payload["input"]));
                        pending_tools.push(json!({
                            "name": name,
                            "summary": summary,
                        }));
                    }
                }
                continue;
            }
            (Some("event_msg"), Some("agent_reasoning")) => {
                if pending_thinking.is_none() {
                    if let Some(text) = payload["text"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        let (snippet, _) = truncate_chars(text, THINKING_LIMIT);
                        pending_thinking = Some(snippet);
                    }
                }
                continue;
            }
            (Some("response_item"), Some("reasoning")) => {
                if pending_thinking.is_none() {
                    if let Some(summary) = payload["summary"].as_array() {
                        let joined = summary
                            .iter()
                            .filter_map(|item| item["text"].as_str().map(str::trim))
                            .filter(|s| !s.is_empty())
                            .collect::<Vec<_>>()
                            .join("\n");
                        if !joined.is_empty() {
                            let (snippet, _) = truncate_chars(&joined, THINKING_LIMIT);
                            pending_thinking = Some(snippet);
                        }
                    }
                }
                continue;
            }
            _ => {}
        }

        let Some((role, text, timestamp)) = session_turn(&record) else {
            continue;
        };
        if last_turn
            .as_ref()
            .is_some_and(|(prev_role, prev_text)| *prev_role == role && *prev_text == text)
        {
            continue;
        }
        if role == "user" {
            flush_pending(
                &mut messages,
                &mut message_count,
                &mut pending_thinking,
                &mut pending_tools,
                timestamp.clone(),
            );
            if first_user.is_none() {
                first_user = Some(truncate_chars(&text, MESSAGE_LIMIT));
            }
        }
        message_count += 1;
        if messages.len() < max_messages {
            let (snippet, truncated) = truncate_chars(&text, turn_text_limit);
            let thinking = if role == "assistant" {
                pending_thinking.take()
            } else {
                None
            };
            let tools = if role == "assistant" {
                std::mem::take(&mut pending_tools)
            } else {
                Vec::new()
            };
            messages.push(json!({
                "role": role,
                "text": snippet,
                "timestamp": timestamp,
                "truncated": truncated,
                "thinking": thinking,
                "tools": tools,
            }));
        } else if role == "assistant" {
            pending_thinking = None;
            pending_tools.clear();
        }
        last_turn = Some((role, text));
    }

    flush_pending(
        &mut messages,
        &mut message_count,
        &mut pending_thinking,
        &mut pending_tools,
        None,
    );

    Ok(json!({
        "kind": "session",
        "cwd": cwd,
        "timestamp": meta["payload"]["timestamp"].as_str().or_else(|| meta["timestamp"].as_str()),
        "model": model,
        "text": first_user.as_ref().map(|(text, _)| text),
        "truncated": first_user.is_some_and(|(_, truncated)| truncated),
        "scanLimited": bytes > scan_limit,
        "bytes": bytes,
        "messages": messages,
        "messageCount": message_count,
        "messagesTruncated": message_count > messages.len(),
        "toolCount": tool_count,
    }))
}

fn session_turn(record: &Value) -> Option<(&'static str, String, Option<String>)> {
    let payload = &record["payload"];
    let is_user_text = |text: &&str| {
        !text.is_empty()
            && !text.starts_with("# AGENTS.md instructions for ")
            && !text.starts_with("<environment_context>")
            && !text.starts_with("<permissions instructions>")
            && !text.starts_with("<user_instructions>")
    };
    let (role, text) = match (record["type"].as_str(), payload["type"].as_str()) {
        (Some("event_msg"), Some("user_message")) => (
            "user",
            payload["message"]
                .as_str()
                .map(str::trim)
                .filter(is_user_text)?
                .to_owned(),
        ),
        (Some("event_msg"), Some("agent_message")) => (
            "assistant",
            payload["message"]
                .as_str()
                .map(str::trim)
                .filter(|text| !text.is_empty())?
                .to_owned(),
        ),
        (Some("response_item"), Some("message")) if payload["role"] == "user" => (
            "user",
            payload["content"]
                .as_array()?
                .iter()
                .filter(|item| item["type"] == "input_text")
                .filter_map(|item| item["text"].as_str().map(str::trim))
                .filter(is_user_text)
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        (Some("response_item"), Some("message")) if payload["role"] == "assistant" => (
            "assistant",
            payload["content"]
                .as_array()?
                .iter()
                .filter(|item| matches!(item["type"].as_str(), Some("output_text" | "text")))
                .filter_map(|item| item["text"].as_str().map(str::trim))
                .filter(|text| !text.is_empty())
                .collect::<Vec<_>>()
                .join("\n"),
        ),
        _ => return None,
    };
    if text.is_empty() {
        return None;
    }
    let timestamp = record["timestamp"]
        .as_str()
        .or_else(|| payload["timestamp"].as_str())
        .map(str::to_owned);
    Some((role, text, timestamp))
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
        assert_eq!(preview["messageCount"], 3);
        assert_eq!(preview["messagesTruncated"], false);
        let messages = preview["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 3);
        assert_eq!(messages[0]["role"], "assistant");
        assert_eq!(messages[0]["text"], "Assistant output");
        assert_eq!(messages[1]["role"], "user");
        assert_eq!(messages[1]["text"], "首条用户消息\n第二段文字");
        assert_eq!(messages[2]["role"], "user");
        assert_eq!(messages[2]["text"], "后续消息");
        assert!(preview["bytes"].as_u64().unwrap() > 0);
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
        assert!(sessions
            .iter()
            .any(|item| item.as_str() == Some(rel.as_str())));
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

        let target = temp
            .path()
            .join(format!("out/rollout-2026-04-16T17-17-31-{id}.jsonl.zst"));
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
