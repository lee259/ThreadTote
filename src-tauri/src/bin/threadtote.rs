use clap::{Args, Parser, Subcommand};
use serde_json::{json, Value};
use threadtote_desktop::auto_sync::{
    self, AutoSyncConfig, PathMapping, SyncDirection, SyncTransport,
};
use threadtote_desktop::handoff;
use threadtote_desktop::hooks::{self, HookContext, HookEvent};
use threadtote_desktop::migration::{self, Roots, Selection};
use threadtote_desktop::update;
#[path = "threadtote/sync_actions.rs"]
mod sync_actions;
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
    /// Preview an inventory item. Output may contain private data.
    PreviewItem {
        #[arg(value_enum)]
        category: migration::PreviewCategory,
        path: String,
        #[arg(long)]
        limit: Option<usize>,
    },
    /// Check whether a migration bundle is encrypted.
    BundleEncrypted { bundle: PathBuf },
    /// Read the saved report for a restore directory.
    RestoreReport { dest: PathBuf },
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
    /// Manage ThreadTote lifecycle hooks (pre/post export, restore, sync, on_conflict).
    Hooks {
        #[command(subcommand)]
        command: HooksCommand,
    },
    /// Configure and run file-level incremental auto-sync via a private Git repo or shared folder.
    AutoSync {
        #[command(subcommand)]
        command: AutoSyncCommand,
    },
}

#[derive(Subcommand)]
enum HooksCommand {
    /// Replace hook rules with a trusted, reviewed JSON configuration.
    Save { file: PathBuf },
    /// List configured lifecycle hooks and the config file path.
    List,
    /// Create a starter hooks.toml configuration file if it does not exist.
    Init,
    /// Dry-run a single hook by id and print its execution record.
    Test { id: String },
    /// Show recent hook execution logs.
    Logs {
        #[arg(long, default_value_t = 20)]
        limit: usize,
    },
}

#[derive(Subcommand)]
enum AutoSyncCommand {
    /// Replace sync settings from a JSON configuration without starting a transfer.
    Configure { file: PathBuf },
    /// Read local changes, incoming files and project matches without applying them.
    Overview,
    /// Preview verified duplicates or a CAS storage upgrade, apply or undo.
    Cleanup {
        #[command(subcommand)]
        command: auto_sync::dedup::Request,
    },
    /// Back up, compact or restore the Git sync branch history.
    Compact {
        #[command(subcommand)]
        command: auto_sync::compact::Request,
    },
    /// Check the default Git cache. Pass --apply to back it up and rebuild it.
    RepairCache {
        #[arg(long)]
        apply: bool,
    },
    /// Review unlinked projects under FOLDER. Repeat --apply ROW_ID to approve rows.
    RestoreProjects {
        folder: PathBuf,
        #[arg(long, value_name = "ROW_ID")]
        apply: Vec<String>,
    },
    /// Preview a batch decision, then repeat with --apply PLAN_ID.
    ResolveAll {
        #[arg(
            long,
            conflicts_with = "use_remote",
            required_unless_present = "use_remote"
        )]
        keep_local: bool,
        #[arg(long)]
        use_remote: bool,
        #[arg(long, value_name = "PLAN_ID")]
        apply: Option<String>,
    },
    /// Discover, link, clone or share workspace changes.
    Workspace {
        #[command(subcommand)]
        command: auto_sync::workspaces::Request,
    },
    /// Show the current auto-sync configuration and paths.
    Status {
        /// Include the file-level sync snapshot.
        #[arg(long)]
        files: bool,
    },
    /// Review remote removals without changing the sync destination.
    PreviewRemovals,
    /// Push the files selected in an export-set JSON document.
    PushSelection {
        #[arg(long, value_name = "JSON_PATH")]
        selection: PathBuf,
    },
    /// Configure private Git repository or shared folder auto-sync.
    Init {
        /// Transport backend: git or folder.
        #[arg(long, default_value = "git")]
        transport: String,
        /// Private Git repository URL (required when --transport git).
        #[arg(long)]
        repo: Option<String>,
        /// Git branch name for sync.
        #[arg(long, default_value = "main")]
        branch: String,
        /// Shared folder path (required when --transport folder).
        #[arg(long)]
        folder: Option<PathBuf>,
        /// Unique identifier for this device.
        #[arg(long)]
        device: Option<String>,
        /// Optional age public key to encrypt each synced file.
        #[arg(long)]
        recipient: Option<String>,
        /// Optional age private key path to decrypt remote files.
        #[arg(long)]
        identity: Option<PathBuf>,
        /// Sync interval in minutes for background/desktop timers.
        #[arg(long, default_value_t = 15)]
        interval_minutes: u64,
        /// Enable auto-sync immediately.
        #[arg(long, default_value_t = true)]
        enabled: bool,
        /// Optional cross-device path mapping in REMOTE_PREFIX=LOCAL_PREFIX format (repeatable).
        #[arg(long = "path-map")]
        path_map: Vec<String>,
    },
    /// Run an incremental file-level sync now.
    Run {
        #[arg(long, conflicts_with = "pull_only")]
        push_only: bool,
        #[arg(long, conflicts_with = "push_only")]
        pull_only: bool,
        /// Apply the exact plan ID from auto-sync preview-removals.
        #[arg(long, value_name = "PLAN_ID", conflicts_with = "pull_only")]
        apply_removals: Option<String>,
    },
    /// Install or update a Claude Code hook that triggers ThreadTote sync.
    InstallClaudeHook {
        /// Path or command name for the threadtote CLI binary.
        #[arg(long, default_value = "threadtote")]
        bin: String,
        /// Hook event name (e.g. Stop, SessionEnd).
        #[arg(long, default_value = "Stop")]
        event: String,
        /// Custom shell command to inject into the hook.
        #[arg(long)]
        command: Option<String>,
    },
    /// Install or update a Codex hook (~/.codex/hooks.json) that triggers ThreadTote sync.
    InstallCodexHook {
        /// Path or command name for the threadtote CLI binary.
        #[arg(long, default_value = "threadtote")]
        bin: String,
        /// Hook event name (e.g. Stop, SessionEnd).
        #[arg(long, default_value = "Stop")]
        event: String,
        /// Custom shell command to inject into the hook.
        #[arg(long)]
        command: Option<String>,
    },
    /// Test connectivity and permissions for the configured Git repo or shared folder.
    Test,
    /// Show recent auto-sync runs and any pending conflicts.
    History {
        #[arg(long, default_value_t = 20)]
        limit: usize,
    },
    /// Compare a pending conflict or choose a verified version.
    Resolve {
        /// Print changed lines. Output may contain private file contents.
        #[arg(long, conflicts_with_all=["keep_local","use_remote"])]
        preview: bool,
        /// Require the exact conflict version returned by --preview or history.
        #[arg(long)]
        review_hash: Option<String>,
        #[arg(long)]
        device: String,
        #[arg(long, value_enum, ignore_case = true)]
        agent: migration::Agent,
        #[arg(long)]
        category: String,
        #[arg(long)]
        path: String,
        #[arg(long, conflicts_with = "use_remote")]
        keep_local: bool,
        #[arg(long, conflicts_with = "keep_local")]
        use_remote: bool,
    },
    /// Manage the OS background scheduler (macOS launchd / Windows Task Scheduler / Linux systemd).
    Scheduler {
        /// Action: status, install, or remove.
        action: String,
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
    let home_dir = || -> migration::Result<PathBuf> {
        dirs::home_dir().ok_or_else(|| "Could not locate the home directory".into())
    };
    let roots = || -> migration::Result<Roots> {
        let home = home_dir()?;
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
        Action::PreviewItem { category, path, limit } => migration::preview_item_with_options(
            roots()?, cli.agent, category, &path, migration::PreviewOptions { limit },
        ),
        Action::BundleEncrypted { bundle } => Ok(json!({ "encrypted": migration::bundle_encrypted(bundle)? })),
        Action::RestoreReport { dest } => migration::load_restore_report(&dest),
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
        } => {
            let output_path = output.ok_or("Export path is required")?;
            let hooks_cfg = hooks::config_path(&home_dir()?);
            let ctx = HookContext {
                agent: Some(format!("{:?}", cli.agent).to_lowercase()),
                bundle: Some(output_path.clone()),
                plan_id: Some(plan.clone()),
                ..Default::default()
            };
            hooks::run_hooks(&hooks_cfg, HookEvent::PreExport, &ctx)?;
            let res = migration::export(
                roots()?,
                choose(selection),
                recipient.as_deref(),
                output_path,
                &plan,
            )?;
            let post_ctx = HookContext {
                detail: res.clone(),
                ..ctx
            };
            let _ = hooks::run_hooks(&hooks_cfg, HookEvent::PostExport, &post_ctx);
            Ok(res)
        }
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
        Action::Hooks { command } => {
            let cfg_path = hooks::config_path(&home_dir()?);
            match command {
                HooksCommand::Save { file } => {
                    let input: Value = serde_json::from_slice(&std::fs::read(file)?)?;
                    if !input["hooks"].is_array() {
                        return Err("Expected a JSON object containing a hooks array.".into());
                    }
                    let config: hooks::HooksConfig = serde_json::from_value(input)?;
                    hooks::save_config(&cfg_path, &config)?;
                    Ok(json!({ "config_path": cfg_path, "count": config.hooks.len() }))
                }
                HooksCommand::List => {
                    let config = hooks::load_config(&cfg_path)?;
                    Ok(json!({ "config_path": cfg_path, "hooks": config.hooks }))
                }
                HooksCommand::Init => {
                    let created = hooks::init_sample_config(&cfg_path)?;
                    Ok(json!({ "config_path": cfg_path, "created": created }))
                }
                HooksCommand::Test { id } => {
                    let record = hooks::test_hook(&cfg_path, &id)?;
                    Ok(serde_json::to_value(record)?)
                }
                HooksCommand::Logs { limit } => {
                    let logs = hooks::recent_runs(&cfg_path, limit)?;
                    Ok(json!({ "log_path": hooks::log_path(&cfg_path), "runs": logs }))
                }
            }
        }
        Action::AutoSync { command } => {
            let home = home_dir()?;
            match command {
                AutoSyncCommand::Configure { file } => {
                    let config: AutoSyncConfig = serde_json::from_slice(&std::fs::read(file)?)?;
                    auto_sync::save_config(&home, &config)?;
                    Ok(json!({ "config_path": auto_sync::config_path(&home) }))
                }
                AutoSyncCommand::Overview => sync_actions::overview(&home, roots()?),
                AutoSyncCommand::Cleanup { command } => Ok(auto_sync::dedup::execute_with_progress(
                    &home, &auto_sync::load_config(&home)?, command, |_, _| {},
                )?),
                AutoSyncCommand::Compact { command } => Ok(serde_json::to_value(
                    auto_sync::compact::execute(&home, &auto_sync::load_config(&home)?, command,
                        &std::sync::atomic::AtomicBool::new(false), |_| {})?,
                )?),
                AutoSyncCommand::RepairCache { apply } => sync_actions::repair(&home, apply),
                AutoSyncCommand::RestoreProjects { folder, apply } => {
                    sync_actions::restore_projects(&home, roots()?, folder, apply)
                }
                AutoSyncCommand::ResolveAll { use_remote, apply, .. } => {
                    sync_actions::resolve_all(&home, roots()?, use_remote, apply)
                }
                AutoSyncCommand::Workspace { command } => Ok(auto_sync::workspaces::execute(
                    &home, &roots()?, &auto_sync::load_config(&home)?, command,
                )?),
                AutoSyncCommand::Status { files } => {
                    let config = auto_sync::load_config(&home)?;
                    let mut report = json!({
                        "config_path": auto_sync::config_path(&home),
                        "config": config,
                    });
                    if files {
                        report["snapshot"] = serde_json::to_value(
                            auto_sync::inspect_auto_sync_status(&home, roots()?, &config)?
                        )?;
                    }
                    Ok(report)
                }
                AutoSyncCommand::PreviewRemovals => {
                    let config = auto_sync::load_config(&home)?;
                    let review = auto_sync::preview_sync_removals(roots()?, &config)?;
                    Ok(serde_json::to_value(review)?)
                }
                AutoSyncCommand::PushSelection { selection } => {
                    let config = auto_sync::load_config(&home)?;
                    let selections: Vec<Selection> = serde_json::from_reader(std::fs::File::open(selection)?)?;
                    let report = auto_sync::push_selection_with_controls(
                        &home, roots()?, &config, &selections,
                        &std::sync::atomic::AtomicBool::new(false), &mut |_| {},
                    )?;
                    Ok(serde_json::to_value(report)?)
                }
                AutoSyncCommand::Init {
                    transport,
                    repo,
                    branch,
                    folder,
                    device,
                    recipient,
                    identity,
                    interval_minutes,
                    enabled,
                    path_map,
                } => {
                    let transport = match transport.to_ascii_lowercase().as_str() {
                        "git" => SyncTransport::Git {
                            repo_url: repo.ok_or("--repo is required when --transport git")?,
                            branch,
                            local_clone: auto_sync::default_clone_dir(&home),
                        },
                        "folder" => SyncTransport::Folder {
                            path: folder.ok_or("--folder is required when --transport folder")?,
                        },
                        other => return Err(format!("Unsupported transport '{other}'. Use 'git' or 'folder'.").into()),
                    };
                    let mut path_mappings = Vec::new();
                    for raw in path_map {
                        let Some((remote, local)) = raw.split_once('=') else {
                            return Err(format!("Invalid --path-map '{raw}'. Use REMOTE_PREFIX=LOCAL_PREFIX.").into());
                        };
                        let remote_prefix = remote.trim().to_owned();
                        let local_prefix = local.trim().to_owned();
                        if remote_prefix.is_empty() || local_prefix.is_empty() {
                            return Err(format!("Invalid --path-map '{raw}'. Both remote and local prefixes are required.").into());
                        }
                        path_mappings.push(PathMapping {
                            remote_prefix,
                            local_prefix,
                        });
                    }
                    let config = AutoSyncConfig {
                        enabled,
                        transport,
                        device_id: device.unwrap_or_else(auto_sync::default_device_id),
                        agents: vec![migration::Agent::Codex, migration::Agent::ClaudeCode],
                        recipient,
                        identity,
                        interval_minutes,
                        schedule: Some(auto_sync::SyncSchedule::Interval {
                            minutes: interval_minutes,
                        }),
                        auto_merge: true,
                        path_mappings,
                        share_workspaces: None,
            keep_running_in_background: true,
                    };
                    auto_sync::save_config(&home, &config)?;
                    Ok(json!({
                        "config_path": auto_sync::config_path(&home),
                        "config": config,
                    }))
                }
                AutoSyncCommand::Run {
                    push_only,
                    pull_only,
                    apply_removals,
                } => {
                    let config = auto_sync::load_config(&home)?;
                    let direction = if push_only {
                        SyncDirection::Push
                    } else if pull_only {
                        SyncDirection::Pull
                    } else {
                        SyncDirection::Both
                    };
                    let roots = roots()?;
                    let report = if let Some(plan) = apply_removals {
                        auto_sync::run_auto_sync_with_removal_plan(&home, roots, &config, direction, &plan)?
                    } else {
                        auto_sync::run_auto_sync(&home, roots, &config, direction)?
                    };
                    Ok(serde_json::to_value(report)?)
                }
                AutoSyncCommand::InstallClaudeHook {
                    bin,
                    event,
                    command,
                } => {
                    let claude_home = roots()?.claude_home().to_path_buf();
                    let settings = auto_sync::install_claude_stop_hook(
                        &claude_home,
                        &bin,
                        Some(&event),
                        command.as_deref(),
                    )?;
                    Ok(json!({ "settings_path": settings, "event": event, "installed": true }))
                }
                AutoSyncCommand::InstallCodexHook {
                    bin,
                    event,
                    command,
                } => {
                    let codex_home = roots()?.codex_home().to_path_buf();
                    let hooks_path = auto_sync::install_codex_stop_hook(
                        &codex_home,
                        &bin,
                        Some(&event),
                        command.as_deref(),
                    )?;
                    Ok(json!({ "settings_path": hooks_path, "event": event, "installed": true }))
                }
                AutoSyncCommand::Test => {
                    let config = auto_sync::load_config(&home)?;
                    let result = auto_sync::test_connection(&home, &config)?;
                    Ok(serde_json::to_value(result)?)
                }
                AutoSyncCommand::History { limit } => {
                    let history = auto_sync::load_history(&home, limit);
                    let pending_conflicts = auto_sync::pending_conflicts(&home)?;
                    Ok(json!({
                        "history": history,
                        "pending_conflicts": pending_conflicts,
                    }))
                }
                AutoSyncCommand::Resolve {
                    device, agent, category, path, keep_local, use_remote, preview, review_hash,
                } => {
                    if !preview && !keep_local && !use_remote {
                        return Err("Specify --preview, --keep-local or --use-remote.".into());
                    }
                    let item = auto_sync::pending_conflict(&home, &device, agent, &category, &path)?;
                    sync_actions::resolve(&home, roots()?, item, preview, use_remote, review_hash)
                }
                AutoSyncCommand::Scheduler { action } => match action.to_ascii_lowercase().as_str()
                {
                    "status" => Ok(serde_json::to_value(auto_sync::scheduler_status(&home))?),
                    "install" => {
                        let config = auto_sync::load_config(&home)?;
                        let status = auto_sync::install_scheduler(&home, &config, None)?;
                        Ok(serde_json::to_value(status)?)
                    }
                    "remove" | "uninstall" => {
                        let status = auto_sync::uninstall_scheduler(&home)?;
                        Ok(serde_json::to_value(status)?)
                    }
                    other => Err(
                        format!("Unsupported scheduler action '{other}'. Use status, install, or remove.")
                            .into(),
                    ),
                },
            }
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
            || has_errors(&report["pull_issues"])
            || report["recording_error"].is_string()
            || report["conflicts"]
                .as_array()
                .is_some_and(|items| items.iter().any(|item| item["local_missing"] == true))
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

#[cfg(test)]
#[path = "threadtote/parity.rs"]
mod parity;
