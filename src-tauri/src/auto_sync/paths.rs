//! Cross-device path mappings and session rewrites during receipt.
use super::{safe_relative_path, AutoSyncConfig};
use crate::agents::{self, claude::project_key as claude_project_key, Agent, Roots};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub(super) fn trim_trailing_separator(raw: &str) -> String {
    // Canonical Windows homes may use the verbatim prefix even when the
    // agent and Git both recorded ordinary drive paths.
    let portable = crate::migration::strip_windows_verbatim(raw.trim());
    let trimmed = portable.as_str();
    if trimmed.is_empty() {
        return String::new();
    }
    let stripped = trimmed.trim_end_matches(['/', '\\']);
    if stripped.is_empty() {
        // Keep root `/` or `\`.
        trimmed.chars().take(1).collect()
    } else if stripped.len() == 2 && stripped.as_bytes()[1] == b':' {
        // Keep Windows drive root like `C:\`.
        format!("{stripped}\\")
    } else {
        stripped.to_owned()
    }
}

pub(super) fn build_path_mappings(
    config: &AutoSyncConfig,
    remote_home: Option<&str>,
    local_home: &Path,
) -> Vec<(String, String)> {
    let mut mappings: Vec<(String, String)> = config
        .path_mappings
        .iter()
        .filter_map(|m| {
            let remote = trim_trailing_separator(&m.remote_prefix);
            let local = trim_trailing_separator(&m.local_prefix);
            if remote.is_empty() || local.is_empty() || remote == local {
                None
            } else {
                Some((remote, local))
            }
        })
        .collect();

    if let Some(remote_home_raw) = remote_home {
        let remote = trim_trailing_separator(remote_home_raw);
        let local = trim_trailing_separator(&local_home.to_string_lossy());
        if !remote.is_empty()
            && !local.is_empty()
            && remote != local
            && !mappings.iter().any(|(r, _)| r == &remote)
        {
            mappings.push((remote, local));
        }
    }

    // Prefer longer (more specific) prefixes first.
    mappings.sort_by_key(|mapping| std::cmp::Reverse(mapping.0.len()));
    mappings
}

pub(super) fn remap_path_string(value: &str, mappings: &[(String, String)]) -> Option<String> {
    let portable;
    let value = if value.starts_with(r"\\?\") {
        portable = crate::migration::strip_windows_verbatim(value);
        portable.as_str()
    } else {
        value
    };
    for (remote_prefix, local_prefix) in mappings {
        if value == remote_prefix {
            return Some(local_prefix.clone());
        }
        if let Some(rest) = value.strip_prefix(remote_prefix.as_str()) {
            let next_char = rest.chars().next();
            if matches!(next_char, Some('/') | Some('\\')) {
                let local_is_windows = local_prefix.contains('\\');
                let adjusted_rest = if local_is_windows {
                    rest.replace('/', "\\")
                } else {
                    rest.replace('\\', "/")
                };
                return Some(format!("{local_prefix}{adjusted_rest}"));
            }
        }
    }
    None
}

fn remap_claude_relative_path(relative_path: &str, mappings: &[(String, String)]) -> String {
    if mappings.is_empty() {
        return relative_path.to_owned();
    }
    let Some(after_projects) = relative_path.strip_prefix("projects/") else {
        return relative_path.to_owned();
    };
    let Some((project_dir, rest)) = after_projects.split_once('/') else {
        return relative_path.to_owned();
    };
    for (remote_prefix, local_prefix) in mappings {
        let encoded_remote = claude_project_key(remote_prefix);
        let encoded_local = claude_project_key(local_prefix);
        if encoded_remote.is_empty() || encoded_local.is_empty() || encoded_remote == encoded_local
        {
            continue;
        }
        if project_dir == encoded_remote {
            return format!("projects/{encoded_local}/{rest}");
        }
        if let Some(suffix) = project_dir.strip_prefix(&encoded_remote) {
            if suffix.starts_with('-') {
                return format!("projects/{encoded_local}{suffix}/{rest}");
            }
        }
    }
    relative_path.to_owned()
}

fn is_remappable_path_key(key: &str) -> bool {
    matches!(
        key,
        "cwd" | "projectPath" | "project_path" | "workdir" | "workspaceRoot" | "workspace_root"
    )
}

fn collect_remapped_path_pairs(
    value: &Value,
    mappings: &[(String, String)],
    pairs: &mut Vec<(String, String)>,
) {
    match value {
        Value::Object(map) => {
            for (key, val) in map {
                if is_remappable_path_key(key) {
                    if let Some(text) = val.as_str() {
                        if let Some(rewritten) = remap_path_string(text, mappings) {
                            if rewritten != text && !pairs.iter().any(|(old, _)| old == text) {
                                pairs.push((text.to_owned(), rewritten));
                            }
                            continue;
                        }
                    }
                }
                collect_remapped_path_pairs(val, mappings, pairs);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_remapped_path_pairs(item, mappings, pairs);
            }
        }
        _ => {}
    }
}

/// Remap path fields (`cwd`, `projectPath`, etc.) inside JSONL session content.
/// Replaces the JSON-escaped string literals in place on the original line so key order
/// and formatting stay byte-for-byte stable across round-trips and prefix comparisons.
pub(super) fn remap_session_jsonl(
    plain_bytes: &[u8],
    mappings: &[(String, String)],
) -> (Vec<u8>, bool) {
    if mappings.is_empty() {
        return (plain_bytes.to_vec(), false);
    }
    let Ok(text) = std::str::from_utf8(plain_bytes) else {
        return (plain_bytes.to_vec(), false);
    };
    let mut out = String::with_capacity(text.len());
    let mut any_changed = false;
    let mut pairs = Vec::new();
    for chunk in text.split_inclusive('\n') {
        let (line, newline) = if let Some(stripped) = chunk.strip_suffix("\r\n") {
            (stripped, "\r\n")
        } else if let Some(stripped) = chunk.strip_suffix('\n') {
            (stripped, "\n")
        } else {
            (chunk, "")
        };
        pairs.clear();
        if let Ok(parsed) = serde_json::from_str::<Value>(line) {
            collect_remapped_path_pairs(&parsed, mappings, &mut pairs);
            if !pairs.is_empty() {
                let mut rewritten_line = line.to_owned();
                let mut line_changed = false;
                for (old_path, new_path) in &pairs {
                    if let (Ok(old_lit), Ok(new_lit)) = (
                        serde_json::to_string(old_path),
                        serde_json::to_string(new_path),
                    ) {
                        if rewritten_line.contains(&old_lit) {
                            rewritten_line = rewritten_line.replace(&old_lit, &new_lit);
                            line_changed = true;
                        }
                    }
                }
                if line_changed {
                    out.push_str(&rewritten_line);
                    out.push_str(newline);
                    any_changed = true;
                    continue;
                }
            }
        }
        out.push_str(chunk);
    }
    if any_changed {
        (out.into_bytes(), true)
    } else {
        (plain_bytes.to_vec(), false)
    }
}

pub(super) fn decode_session_bytes(relative_path: &str, bytes: &[u8]) -> Option<Vec<u8>> {
    if relative_path.ends_with(".zst") {
        zstd::stream::decode_all(bytes).ok()
    } else {
        Some(bytes.to_vec())
    }
}

pub(super) fn encode_session_bytes(relative_path: &str, plain: &[u8]) -> Result<Vec<u8>, String> {
    if relative_path.ends_with(".zst") {
        zstd::stream::encode_all(plain, 3)
            .map_err(|error| format!("Could not compress zstd session: {error}"))
    } else {
        Ok(plain.to_vec())
    }
}

pub(super) fn local_destination_path(
    roots: &Roots,
    agent: Agent,
    category: &str,
    relative_path: &str,
    mappings: &[(String, String)],
) -> Result<PathBuf, String> {
    if category == "skills" {
        let clean = safe_relative_path(relative_path)?;
        return match agent {
            Agent::Codex => Ok(roots.skills.join(clean)),
            Agent::ClaudeCode => Ok(roots.claude.join("skills").join(clean)),
        };
    }
    let effective_rel = if agent == Agent::ClaudeCode {
        remap_claude_relative_path(relative_path, mappings)
    } else {
        relative_path.to_owned()
    };
    let clean = safe_relative_path(&effective_rel)?;
    if agent == Agent::ClaudeCode
        && category == "configuration"
        && effective_rel == agents::claude::USER_CONFIG
    {
        return Ok(roots.claude_user_config.clone());
    }
    Ok(roots.profile(agent).join(clean))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_home_and_session_paths_can_use_different_prefixes() {
        let home = Path::new(r"\\?\C:\Users\receiver");
        let config = AutoSyncConfig::default_for_home(home);
        let mappings = build_path_mappings(&config, Some(r"\\?\C:\Users\sender"), home);
        for cwd in [
            r"C:\Users\sender\repos\demo",
            r"\\?\C:\Users\sender\repos\demo",
        ] {
            assert_eq!(
                remap_path_string(cwd, &mappings).as_deref(),
                Some(r"C:\Users\receiver\repos\demo")
            );
        }
        let remote = claude_project_key(r"C:\Users\sender\repos\demo");
        let local = claude_project_key(r"C:\Users\receiver\repos\demo");
        assert_eq!(
            remap_claude_relative_path(&format!("projects/{remote}/session.jsonl"), &mappings),
            format!("projects/{local}/session.jsonl")
        );
    }
}
