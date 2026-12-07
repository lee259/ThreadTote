use dialoguer::{Confirm, Input};
use serde_json::Value;
use std::{collections::BTreeSet, path::PathBuf};
use threadtote_desktop::migration::{self, Agent, Result, Roots, Selection};

#[path = "tui_menu.rs"]
mod tui_menu;
use tui_menu::{Entry, Menu};

pub(super) fn run(
    roots: impl Fn() -> Result<Roots>,
    default_agent: Agent,
) -> Result<Option<Value>> {
    let mode = Menu {
        section: "Migration",
        title: "Move your agent environment",
        hint: "Migrate locally with a ThreadTote bundle.",
        entries: &[
            Entry::new(
                "Export a bundle",
                "Choose providers and package their selected files.",
            ),
            Entry::new(
                "Import a bundle",
                "Preview and restore a bundle into a new folder.",
            ),
            Entry::new(
                "Sync sessions",
                "Apply session updates to an existing Codex restore.",
            ),
            Entry::new("Exit", "Return to your shell."),
        ],
    }
    .choose()?;
    match mode {
        Some(0) => export(roots, default_agent),
        Some(1) => receive(false),
        Some(2) => receive(true),
        _ => Ok(None),
    }
}

#[derive(Default, serde::Deserialize)]
#[serde(default)]
struct Inventory {
    sessions: Vec<String>,
    artifacts: Vec<String>,
    skills: Vec<String>,
    guidance: Vec<String>,
    memories: Vec<String>,
    configuration: Vec<String>,
    session_titles: std::collections::BTreeMap<String, String>,
    session_locations: std::collections::BTreeMap<String, SessionLocation>,
}

#[derive(serde::Deserialize)]
struct SessionLocation {
    git_root: Option<PathBuf>,
}

fn export(roots: impl Fn() -> Result<Roots>, default_agent: Agent) -> Result<Option<Value>> {
    let mut agents = [Agent::Codex, Agent::ClaudeCode];
    if default_agent == Agent::ClaudeCode {
        agents.swap(0, 1);
    }
    let providers = agents.map(|agent| {
        Entry::new(
            agent_name(agent),
            "Include this provider’s sessions, skills, instructions and portable configuration.",
        )
    });
    let Some(sources) = (Menu {
        section: "Export  /  Providers",
        title: "Providers to include",
        hint: "Selected providers are saved together in one bundle.",
        entries: &providers,
    })
    .choose_many()?
    else {
        return Ok(None);
    };
    let roots = roots()?;
    let mut selections = Vec::new();
    for index in sources {
        match select_content(&roots, agents[index])? {
            ChosenContent::Cancelled => return Ok(None),
            ChosenContent::Empty => {}
            ChosenContent::Selected(selection) => selections.push(*selection),
        }
    }
    if selections.is_empty() {
        eprintln!("No content selected.");
        return Ok(None);
    }
    let recipient = if confirm("Encrypt for a receiving device?")? {
        Some(read("Recipient public key", None, false)?)
    } else {
        None
    };
    let default_bundle = if recipient.is_some() {
        "ThreadTote.age"
    } else {
        "ThreadTote.zip"
    };
    let output = PathBuf::from(read("Save bundle to", Some(default_bundle), false)?);
    eprintln!("Review the selected content for sensitive information before sharing.");
    let mut preview =
        migration::preview_export_set(roots.clone(), selections.clone(), recipient.as_deref())?;
    preview["output"] = serde_json::to_value(&output)?;
    show_preview(&preview)?;
    if !confirm("Write this bundle?")? {
        return Ok(None);
    }
    migration::export_set(
        roots,
        selections,
        recipient.as_deref(),
        output,
        plan_id(&preview)?,
    )
    .map(Some)
}

fn agent_name(agent: Agent) -> &'static str {
    match agent {
        Agent::Codex => "Codex",
        Agent::ClaudeCode => "Claude Code",
    }
}

enum ChosenContent {
    Cancelled,
    Empty,
    Selected(Box<Selection>),
}

fn select_content(roots: &Roots, agent: Agent) -> Result<ChosenContent> {
    let inventory: Inventory =
        serde_json::from_value(migration::inventory_for(roots.clone(), agent)?)?;
    let categories = [
        (
            "Conversations",
            "Session history and the information needed to resume.",
            inventory.sessions,
        ),
        (
            "Files and outputs",
            "Attachments and generated files.",
            inventory.artifacts,
        ),
        (
            "Skills",
            "Skill instructions and their supporting files.",
            inventory.skills,
        ),
        (
            "Instructions",
            "User-level instructions for this provider.",
            inventory.guidance,
        ),
        (
            "Memory",
            "Saved memories and summaries.",
            inventory.memories,
        ),
        (
            "Configuration & rules",
            "Portable preferences, rules and custom agents.",
            inventory.configuration,
        ),
    ];
    let available = categories
        .iter()
        .enumerate()
        .filter(|(_, (_, _, paths))| !paths.is_empty())
        .map(|(index, (label, detail, paths))| {
            (index, Entry::new(*label, *detail).counted(paths.len()))
        })
        .collect::<Vec<_>>();
    let (indices, entries): (Vec<_>, Vec<_>) = available.into_iter().unzip();
    let section = format!("Export  /  {}", agent_name(agent));
    let content_hint = format!(
        "Choose the categories to carry over from {}.",
        agent_name(agent)
    );
    let Some(categories_picked) = (Menu {
        section: &section,
        title: "Content to include",
        hint: &content_hint,
        entries: &entries,
    })
    .choose_many()?
    else {
        return Ok(ChosenContent::Cancelled);
    };
    let mut picked: [Vec<String>; 6] = Default::default();
    for index in categories_picked {
        let category = indices[index];
        let (label, _, paths) = &categories[category];
        let entries = paths
            .iter()
            .map(|path| {
                let path_label = terminal_text(path);
                match inventory.session_titles.get(path).filter(|_| category == 0) {
                    Some(title) => Entry::new(terminal_text(title), path_label),
                    None => Entry::new(&path_label, &path_label),
                }
            })
            .collect::<Vec<_>>();
        let Some(items) = (Menu {
            section: &section,
            title: label,
            hint: "Choose the individual items to include.",
            entries: &entries,
        })
        .choose_many()?
        else {
            return Ok(ChosenContent::Cancelled);
        };
        picked[category] = items
            .into_iter()
            .map(|index| paths[index].clone())
            .collect();
    }
    let [sessions, artifacts, skills, guidance, memories, configuration] = picked;
    let associated = sessions
        .iter()
        .filter_map(|path| inventory.session_locations.get(path)?.git_root.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let mut workspaces: Vec<PathBuf> = Vec::new();
    if !associated.is_empty() {
        let entries = associated
            .iter()
            .map(|path| {
                let label = path
                    .file_name()
                    .unwrap_or(path.as_os_str())
                    .to_string_lossy();
                Entry::new(
                    terminal_text(&label),
                    terminal_text(&path.to_string_lossy()),
                )
            })
            .collect::<Vec<_>>();
        let Some(items) = (Menu {
            section: &section,
            title: "Associated Git workspaces",
            hint: "Each workspace includes its reachable repository history.",
            entries: &entries,
        })
        .choose_many()?
        else {
            return Ok(ChosenContent::Cancelled);
        };
        workspaces.extend(items.into_iter().map(|index| associated[index].clone()));
    }
    eprintln!("{} · Workspace and documents", agent_name(agent));
    let mut knowledge = Vec::new();
    if confirm("Add a Git workspace or external document?")? {
        workspaces.extend(extra_paths("Additional Git workspace")?);
        knowledge = extra_paths("External document")?;
    }
    let mut workspace_iter = workspaces.into_iter();
    let guidance = !guidance.is_empty();
    let selection = Selection {
        agent,
        sessions,
        artifacts,
        skills,
        memories,
        configuration,
        guidance,
        project: workspace_iter.next(),
        workspaces: workspace_iter.collect(),
        knowledge,
        ..Selection::default()
    };
    if selection.sessions.is_empty()
        && selection.artifacts.is_empty()
        && selection.skills.is_empty()
        && selection.memories.is_empty()
        && selection.configuration.is_empty()
        && !selection.guidance
        && selection.project.is_none()
        && selection.knowledge.is_empty()
    {
        eprintln!("{} · No content selected.", agent_name(agent));
        return Ok(ChosenContent::Empty);
    }
    let include_dependencies =
        agent == Agent::Codex && confirm("Include a Codex reconnect checklist?")?;
    let selection = Selection {
        include_dependencies,
        ..selection
    };
    Ok(ChosenContent::Selected(Box::new(selection)))
}

fn receive(sync: bool) -> Result<Option<Value>> {
    let bundle = PathBuf::from(read("Bundle path", None, false)?);
    let identity = if migration::bundle_encrypted(bundle.clone())? {
        Some(PathBuf::from(read(
            "Receiving private key file",
            None,
            false,
        )?))
    } else {
        None
    };
    let (prompt, default) = if sync {
        ("Existing ThreadTote restore folder", None)
    } else {
        ("New restore folder", Some("Agent-Recovery"))
    };
    let folder = PathBuf::from(read(prompt, default, false)?);
    let operate = |plan: Option<&str>| {
        if sync {
            migration::sync_sessions(bundle.clone(), identity.clone(), folder.clone(), plan, None)
        } else {
            migration::restore(bundle.clone(), identity.clone(), folder.clone(), plan)
        }
    };
    let preview = operate(None)?;
    show_preview(&preview)?;
    let message = if sync {
        "After closing agents using this folder, apply these session updates?"
    } else {
        "Restore this bundle into the listed folder?"
    };
    if !confirm(message)? {
        return Ok(None);
    }
    operate(Some(plan_id(&preview)?)).map(Some)
}

fn show_preview(preview: &Value) -> Result<()> {
    eprintln!("\nPreview\n{}\n", serde_json::to_string_pretty(preview)?);
    Ok(())
}

fn plan_id(preview: &Value) -> Result<&str> {
    preview["plan_id"]
        .as_str()
        .ok_or_else(|| "The preview did not return a plan ID".into())
}

fn confirm(prompt: &str) -> Result<bool> {
    Ok(Confirm::new()
        .with_prompt(prompt)
        .default(false)
        .interact_opt()?
        .unwrap_or(false))
}

fn read(prompt: &str, default: Option<&str>, optional: bool) -> Result<String> {
    let mut input = Input::<String>::new()
        .with_prompt(prompt)
        .allow_empty(optional);
    if let Some(value) = default {
        input = input.default(value.to_owned());
    }
    Ok(input.interact_text()?)
}

fn extra_paths(prompt: &str) -> Result<Vec<PathBuf>> {
    let mut paths = Vec::new();
    loop {
        let value = read(&format!("{prompt} (Enter to finish)"), None, true)?;
        if value.is_empty() {
            return Ok(paths);
        }
        paths.push(PathBuf::from(value));
    }
}

fn terminal_text(value: &str) -> String {
    let mut display = String::new();
    for ch in value.chars() {
        if ch.is_control() {
            display.extend(ch.escape_default());
        } else {
            display.push(ch);
        }
    }
    display
}
