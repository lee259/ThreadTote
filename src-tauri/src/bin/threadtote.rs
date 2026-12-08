use clap::{Args, Parser, Subcommand};
use serde_json::Value;
use threadtote_desktop::handoff;
use threadtote_desktop::migration::{self, Roots, Selection};
use threadtote_desktop::update;
#[path = "threadtote/tui.rs"]
mod tui;

use std::{
    io::{self, IsTerminal},
    path::PathBuf,
    process::ExitCode,
};

#[derive(Parser)]
#[command(
    name = "threadtote",
    version,
    about = "Move selected Codex or Claude Code data and Git workspaces. Launch without a command for interactive menus.",
    arg_required_else_help = false
)]
struct Cli {
    /// Source agent for inventory and export. Restore detects the agent from the bundle.
    #[arg(long, global = true, value_enum, default_value = "codex")]
    agent: migration::Agent,
    /// Claude Code profile. Defaults to CLAUDE_CONFIG_DIR or ~/.claude.
    #[arg(long, global = true)]
    claude_home: Option<PathBuf>,
    /// Codex home directory. Defaults to CODEX_HOME or ~/.codex.
    #[arg(long, global = true)]
    codex_home: Option<PathBuf>,
    /// Shared skills directory. Defaults to ~/.agents/skills.
    #[arg(long, global = true)]
    skills_root: Option<PathBuf>,
    #[command(subcommand)]
    command: Option<Action>,
}

#[derive(Subcommand)]
enum Action {
    /// Open the interactive terminal workflow.
    Tui,
    /// List items available for export without writing files.
    Inventory,
    /// List local plugin, MCP, and hook dependencies without secrets.
    Dependencies {
        #[arg(long = "project")]
        projects: Vec<PathBuf>,
    },
    /// Compare the reconnect checklist with the isolated destination configuration.
    Reconnect { dest: PathBuf },
    /// Show operations applied to a restore folder.
    History { dest: PathBuf },
    /// Preview rollback of a previous sync or merge operation.
    RollbackSync {
        dest: PathBuf,
        operation: String,
        #[arg(long, value_name = "PLAN_ID")]
        apply: Option<String>,
    },
    /// Read a selected memory file. Output contains private text.
    PreviewMemory { path: String },
    /// Preview the portable contents of a configuration file before export.
    PreviewConfiguration { path: String },
    /// Open a local migration bundle in ThreadTote Desktop on macOS.
    Open { bundle: PathBuf },
    /// Check for a newer release. Use --apply to replace a standalone installation.
    Update {
        #[arg(long)]
        apply: bool,
    },
    /// Generate an age key pair and return the public key and private key path.
    Keygen {
        #[arg(long)]
        identity: PathBuf,
    },
    /// Preview selected items. Use --apply PLAN_ID to write the approved bundle.
    Export {
        #[command(flatten)]
        selection: Pick,
        #[arg(long, requires = "output", value_name = "PLAN_ID")]
        apply: Option<String>,
        /// Encrypt the bundle with the recipient's public key.
        #[arg(long)]
        recipient: Option<String>,
        #[arg(long, requires = "apply")]
        output: Option<PathBuf>,
    },
    /// Export multiple providers from a JSON array of provider selections.
    ExportSet {
        #[arg(long, value_name = "JSON_PATH")]
        selection: PathBuf,
        #[arg(long, requires = "output", value_name = "PLAN_ID")]
        apply: Option<String>,
        #[arg(long)]
        recipient: Option<String>,
        #[arg(long, requires = "apply")]
        output: Option<PathBuf>,
    },
    /// Check and preview a restore. Use --apply PLAN_ID to restore into the approved folder.
    Restore {
        bundle: PathBuf,
        /// Private key for restoring an encrypted bundle.
        #[arg(long)]
        identity: Option<PathBuf>,
        #[arg(long)]
        dest: PathBuf,
        #[arg(long, value_name = "PLAN_ID")]
        apply: Option<String>,
        /// Relink an absolute source reference to a file already on this device.
        #[arg(long, value_name = "SOURCE=FILE")]
        relink: Vec<String>,
        /// Resume in an existing checkout at the bundled commit. Incoming changes stay in the restore folder.
        #[arg(long, value_name = "GIT_ROOT")]
        existing_project: Option<PathBuf>,
    },
    /// Preview, activate, or roll back settings in an isolated restore folder.
    Configuration {
        dest: PathBuf,
        #[arg(value_enum)]
        action: migration::ConfigurationAction,
        #[arg(long, value_name = "PLAN_ID")]
        apply: Option<String>,
    },
    /// Preview session sync. Use --apply PLAN_ID to update an existing restore folder.
    Sync {
        bundle: PathBuf,
        #[arg(long)]
        identity: Option<PathBuf>,
        #[arg(long)]
        dest: PathBuf,
        #[arg(long, value_name = "PLAN_ID")]
        apply: Option<String>,
        #[arg(long, requires = "apply")]
        codex_bin: Option<PathBuf>,
        /// Limit session updates to the zero-based workspace in the restore report.
        #[arg(long)]
        workspace: Option<usize>,
        /// Also install portable configuration files that are missing from the isolated home.
        #[arg(long)]
        merge_configuration: bool,
    },
    /// Check restored Codex history or local Claude Code resume files.
    Verify {
        dest: PathBuf,
        /// Optional Codex CLI executable. Defaults to searching PATH.
        #[arg(long)]
        codex_bin: Option<PathBuf>,
    },
    /// Check that a fresh isolated Codex thread can read the restored memory summary.
    VerifyMemories {
        dest: PathBuf,
        #[arg(long)]
        codex_bin: Option<PathBuf>,
    },
}

#[derive(Args)]
struct Pick {
    /// Relative session path returned by inventory. Repeat to select more sessions.
    #[arg(long = "session")]
    sessions: Vec<String>,
    /// Relative path to a single attachment or output. Repeat to select more files.
    #[arg(long = "artifact")]
    artifacts: Vec<String>,
    /// Name of a user skill returned by inventory. Repeat to select more skills.
    #[arg(long = "skill")]
    skills: Vec<String>,
    /// Include the user-level AGENTS.md or CLAUDE.md for the selected agent.
    #[arg(long)]
    guidance: bool,
    /// Select a memory file or store directory reported by inventory. Repeat to select more.
    #[arg(long = "memory")]
    memories: Vec<String>,
    /// Include the Git workspace and history reachable from its current commit.
    #[arg(long)]
    project: Option<PathBuf>,
    /// Include another Git workspace. Repeat to add more.
    #[arg(long = "workspace")]
    workspaces: Vec<PathBuf>,
    /// Include an external knowledge file. Repeat to add more.
    #[arg(long = "knowledge")]
    knowledge: Vec<PathBuf>,
    /// Include a portable configuration file reported by inventory.
    #[arg(long = "configuration")]
    configuration: Vec<String>,
    /// Include a sanitized checklist of dependencies to reconnect.
    #[arg(long)]
    include_dependencies: bool,
    /// Include an untracked project file. Repeat to select more files.
    #[arg(long = "project-file", requires = "project")]
    project_files: Vec<String>,
}

impl From<Pick> for Selection {
    fn from(pick: Pick) -> Self {
        Self {
            agent: migration::Agent::Codex,
            sessions: pick.sessions,
            artifacts: pick.artifacts,
            skills: pick.skills,
            guidance: pick.guidance,
            memories: pick.memories,
            project: pick.project,
            workspaces: pick.workspaces,
            knowledge: pick.knowledge,
            configuration: pick.configuration,
            include_dependencies: pick.include_dependencies,
            dependencies: None,
            project_files: pick.project_files,
        }
    }
}

fn run(cli: Cli) -> migration::Result<Option<Value>> {
    let roots = || -> migration::Result<Roots> {
        let home = dirs::home_dir().ok_or("Could not locate the home directory")?;
        Ok(Roots::new(&home)
            .with_overrides(cli.codex_home.clone(), cli.skills_root.clone())
            .with_claude_home(cli.claude_home.clone()))
    };
    let choose = |selection: Pick| Selection {
        agent: cli.agent,
        ..selection.into()
    };
    let action = match cli.command {
        Some(Action::Tui) | None if io::stdin().is_terminal() && io::stderr().is_terminal() => {
            return tui::run(roots, cli.agent);
        }
        Some(Action::Tui) | None => {
            return Err(
                "Interactive mode needs a terminal. Use threadtote --help for scriptable commands."
                    .into(),
            );
        }
        Some(action) => action,
    };
    match action {
        Action::Tui => unreachable!("The terminal action is handled before JSON commands"),
        Action::Inventory => migration::inventory_for(roots()?, cli.agent),
        Action::Dependencies { projects } => {
            migration::dependency_inventory_for(roots()?, cli.agent, projects)
        }
        Action::Reconnect { dest } => migration::check_reconnection(dest),
        Action::History { dest } => migration::restore_history(dest),
        Action::RollbackSync {
            dest,
            operation,
            apply,
        } => migration::rollback_sync(dest, &operation, apply.as_deref()),
        Action::PreviewMemory { path } => migration::preview_item_for(
            roots()?,
            cli.agent,
            migration::PreviewCategory::Memories,
            &path,
        ),
        Action::PreviewConfiguration { path } => migration::preview_item_for(
            roots()?,
            cli.agent,
            migration::PreviewCategory::Configuration,
            &path,
        ),
        Action::Open { bundle } => handoff::open_bundle(bundle),
        Action::Update { apply: true } => update::apply_cli(),
        Action::Update { apply: false } => Ok(serde_json::to_value(update::check()?)?),
        Action::Keygen { identity } => migration::generate_key(identity),
        Action::Export {
            selection,
            apply: None,
            recipient,
            ..
        } => migration::preview_export(roots()?, choose(selection), recipient.as_deref()),
        Action::Export {
            selection,
            recipient,
            output,
            apply: Some(plan),
        } => migration::export(
            roots()?,
            choose(selection),
            recipient.as_deref(),
            output.ok_or("Export path is required")?,
            &plan,
        ),
        Action::ExportSet {
            selection,
            apply,
            recipient,
            output,
        } => {
            let selections = serde_json::from_reader(std::fs::File::open(selection)?)?;
            if let Some(plan) = apply {
                migration::export_set(
                    roots()?,
                    selections,
                    recipient.as_deref(),
                    output.ok_or("Export path is required")?,
                    &plan,
                )
            } else {
                migration::preview_export_set(roots()?, selections, recipient.as_deref())
            }
        }
        Action::Restore {
            bundle,
            identity,
            dest,
            apply,
            relink,
            existing_project,
        } => {
            let relinks = relink
                .into_iter()
                .map(|mapping| {
                    let (source, target) = mapping
                        .split_once('=')
                        .ok_or("Use SOURCE=FILE for each reference")?;
                    Ok((source.to_owned(), PathBuf::from(target)))
                })
                .collect::<migration::Result<_>>()?;
            migration::restore_with_relinks(
                bundle,
                identity,
                dest,
                apply.as_deref(),
                relinks,
                existing_project,
            )
        }
        Action::Configuration {
            dest,
            action,
            apply,
        } => migration::manage_configuration(dest, action, apply.as_deref()),
        Action::Sync {
            bundle,
            identity,
            dest,
            apply,
            codex_bin,
            workspace,
            merge_configuration,
        } => migration::sync_with_options(
            bundle,
            identity,
            dest,
            apply.as_deref(),
            codex_bin,
            migration::SyncOptions {
                workspace,
                merge_configuration,
            },
        ),
        Action::Verify { dest, codex_bin } => migration::verify_restored(dest, codex_bin),
        Action::VerifyMemories { dest, codex_bin } => {
            migration::verify_restored_memories(dest, codex_bin)
        }
    }
    .map(Some)
}

fn main() -> ExitCode {
    let result = run(Cli::parse()).and_then(|report| {
        let Some(report) = report else {
            return Ok(ExitCode::SUCCESS);
        };
        let has_errors = |items: &Value| items.as_array().is_some_and(|items| !items.is_empty());
        let partial = has_errors(&report["failed"])
            || has_errors(&report["errors"])
            || has_errors(&report["verification"]["failed"])
            || report["verification_error"].is_string()
            || report["providers"].as_array().is_some_and(|providers| {
                providers.iter().any(|provider| {
                    provider["verification_error"].is_string()
                        || has_errors(&provider["result"]["failed"])
                })
            });
        use io::Write;
        let mut stdout = io::stdout().lock();
        serde_json::to_writer_pretty(&mut stdout, &report)?;
        writeln!(stdout)?;
        Ok(if partial {
            ExitCode::from(3)
        } else {
            ExitCode::SUCCESS
        })
    });
    match result {
        Ok(status) => status,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
