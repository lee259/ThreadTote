//! Inventory actual clap leaves and Tauri registrations in both directions.
//! A new entry must have a peer or an explicit platform-specific rationale.
use super::Cli;
use clap::{Command, CommandFactory};
use std::collections::BTreeSet;

const PAIRS: &[(&str, &str)] = &[
    ("inventory", "inventory"),
    ("inventory", "dependencies"),
    ("preview_item", "preview-item"),
    ("preview_item", "preview-memory"),
    ("preview_item", "preview-configuration"),
    ("preview_export", "export"),
    ("save_export", "export --apply"),
    ("preview_export_set", "export-set"),
    ("save_export_set", "export-set --apply"),
    ("generate_key", "keygen"),
    ("bundle_encrypted", "bundle-encrypted"),
    ("verify_restored_sessions", "verify"),
    ("verify_restored_memories", "verify-memories"),
    ("sync_sessions", "sync --apply"),
    ("check_reconnection", "reconnect"),
    ("restore_history", "history"),
    ("rollback_sync", "rollback-sync --apply"),
    ("manage_configuration", "configuration --apply"),
    ("load_restore_report", "restore-report"),
    ("restore", "restore --apply"),
    ("check_update", "update"),
    ("install_update", "update --apply"),
    ("take_opened_bundle", "open"),
    ("get_hooks_config", "hooks list"),
    ("save_hooks_config", "hooks save"),
    ("test_hook", "hooks test"),
    ("get_hook_logs", "hooks logs"),
    ("get_auto_sync_config", "auto-sync status"),
    ("save_auto_sync_config", "auto-sync init"),
    ("save_auto_sync_config", "auto-sync configure"),
    ("get_auto_sync_status", "auto-sync status --files"),
    ("get_auto_sync_status", "auto-sync preview-removals"),
    ("get_incoming_sync", "auto-sync overview"),
    ("sync_cleanup", "auto-sync cleanup preview"),
    ("sync_cleanup", "auto-sync cleanup apply"),
    ("sync_cleanup", "auto-sync cleanup undo"),
    ("sync_cleanup", "auto-sync cleanup preview-storage"),
    ("sync_cleanup", "auto-sync cleanup migrate"),
    ("compact_sync_history", "auto-sync compact prepare"),
    ("compact_sync_history", "auto-sync compact apply"),
    ("compact_sync_history", "auto-sync compact restore"),
    ("restore_projects", "auto-sync restore-projects --apply"),
    ("sync_workspaces", "auto-sync workspace list --search"),
    ("sync_workspaces", "auto-sync workspace local"),
    ("sync_workspaces", "auto-sync workspace configure"),
    ("sync_workspaces", "auto-sync workspace link"),
    ("sync_workspaces", "auto-sync workspace clone --changes"),
    ("sync_workspaces", "auto-sync workspace share --plan"),
    ("sync_workspaces", "auto-sync workspace preview"),
    ("repair_git_cache", "auto-sync repair-cache --apply"),
    ("run_auto_sync", "auto-sync run --pull-only --push-only"),
    ("run_workbench_sync", "auto-sync run --apply-removals"),
    ("push_selection_to_remote", "auto-sync push-selection"),
    ("install_claude_sync_hook", "auto-sync install-claude-hook"),
    ("install_codex_sync_hook", "auto-sync install-codex-hook"),
    ("test_auto_sync_connection", "auto-sync test"),
    ("get_auto_sync_history", "auto-sync history"),
    (
        "preview_auto_sync_conflict",
        "auto-sync resolve --preview --review-hash",
    ),
    (
        "resolve_auto_sync_conflict",
        "auto-sync resolve --use-remote --keep-local",
    ),
    (
        "resolve_auto_sync_conflict",
        "auto-sync resolve-all --use-remote --keep-local --apply",
    ),
    ("get_auto_sync_scheduler", "auto-sync scheduler"),
    ("install_auto_sync_scheduler", "auto-sync scheduler"),
    ("uninstall_auto_sync_scheduler", "auto-sync scheduler"),
];

// Operating system, desktop lifecycle and window controls.
const DESKTOP_ONLY: &[&str] = &[
    "sync_menu_language",
    "open_external_url",
    "open_restored_project",
    "restart_after_update",
    "cancel_export_preview",
    "cancel_auto_sync",
    "get_autostart_status",
    "set_autostart_enabled",
];
// Terminal navigation and generation of a sample configuration.
const CLI_ONLY: &[&str] = &["tui", "hooks init"];

fn leaves(cmd: &Command, prefix: &str, found: &mut BTreeSet<String>) {
    if !cmd.has_subcommands() {
        found.insert(prefix.to_owned());
    }
    for child in cmd.get_subcommands() {
        leaves(
            child,
            format!("{prefix} {}", child.get_name()).trim(),
            found,
        );
    }
}

const APP: &str = include_str!("../../main.rs");
const BRIDGE: &str = include_str!("../../../../src/tauri/native.ts");

#[test]
fn interface_parity() {
    check_interfaces(Cli::command(), APP, BRIDGE);
}

#[test]
#[should_panic(expected = "unmapped CLI entries")]
fn rejects_cli_only_addition() {
    check_interfaces(
        Cli::command().subcommand(Command::new("fixture-only")),
        APP,
        BRIDGE,
    );
}

#[test]
#[should_panic(expected = "unmapped Tauri handlers")]
fn rejects_desktop_only_addition() {
    let extra = APP.replacen("generate_handler![", "generate_handler![fixture_only,", 1);
    check_interfaces(Cli::command(), &extra, BRIDGE);
}

fn check_interfaces(cli: Command, app: &str, bridge: &str) {
    let registered: BTreeSet<_> = app
        .split_once("tauri::generate_handler![")
        .unwrap()
        .1
        .split_once("])")
        .unwrap()
        .0
        .split(',')
        .map(|s| s.trim().rsplit("::").next().unwrap())
        .filter(|s| !s.is_empty())
        .collect();
    let mut handlers = BTreeSet::from_iter(DESKTOP_ONLY.iter().copied());
    let mut commands = BTreeSet::from_iter(CLI_ONLY.iter().map(|s| s.to_string()));
    cli.clone().debug_assert();
    for &(handler, spec) in PAIRS {
        handlers.insert(handler);
        let mut node = &cli;
        for component in spec.split_whitespace() {
            if let Some(flag) = component.strip_prefix("--") {
                assert!(
                    node.get_arguments().any(|a| a.get_long() == Some(flag)),
                    "missing flag in {spec}"
                );
            } else {
                node = node
                    .find_subcommand(component)
                    .unwrap_or_else(|| panic!("missing command {spec}"));
            }
        }
        commands.insert(spec.split(" --").next().unwrap().to_owned());
    }
    let mut actual = BTreeSet::new();
    leaves(&cli, "", &mut actual);
    assert!(
        actual == commands,
        "unmapped CLI entries: {:?}, removed CLI entries: {:?}",
        actual.difference(&commands),
        commands.difference(&actual)
    );
    assert!(
        registered == handlers,
        "unmapped Tauri handlers: {:?}, removed Tauri handlers: {:?}",
        registered.difference(&handlers),
        handlers.difference(&registered)
    );
    // Some operations share an IPC handler. Compare their actions as well.
    let protocol = include_str!("../../../../src/tauri/protocol.ts");
    let literal = regex::Regex::new(r#""([a-z_]+)""#).unwrap();
    let actions = |name: &str| {
        let body = protocol
            .split_once(&format!("export type {name} ="))
            .unwrap()
            .1
            .split_once("export ")
            .unwrap()
            .0;
        literal
            .captures_iter(body)
            .map(|m| m[1].replace('_', "-"))
            .collect::<BTreeSet<_>>()
    };
    for (name, request) in [("cleanup", "CleanupRequest"), ("compact", "CompactRequest")] {
        let sub = cli
            .find_subcommand("auto-sync")
            .unwrap()
            .find_subcommand(name)
            .unwrap();
        let variants = sub
            .get_subcommands()
            .map(|cmd| cmd.get_name().to_owned())
            .collect::<BTreeSet<_>>();
        assert_eq!(actions(request), variants, "action mismatch for {name}");
    }
    let configuration = cli
        .find_subcommand("configuration")
        .unwrap()
        .get_arguments()
        .find(|arg| arg.get_id() == "action")
        .unwrap()
        .get_possible_values()
        .into_iter()
        .map(|value| value.get_name().to_owned())
        .collect::<BTreeSet<_>>();
    assert_eq!(actions("ConfigurationAction"), configuration);
    for handler in registered {
        assert!(
            bridge.contains(&format!("\"{handler}\"")),
            "missing desktop bridge for {handler}"
        );
    }
}
