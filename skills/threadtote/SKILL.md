---
name: threadtote
description: Use ThreadTote to migrate Codex and Claude Code with bundles or sync them across devices through private Git or a shared folder. Covers terminal workflows, pull-only runs, and reviewed remote removals.
---

# ThreadTote

Use ThreadTote on the device with the source data or the received bundle. Run `threadtote tui --help` to check for the interactive entry point. If it is missing, use a CLI built from the matching checkout or the version in the project’s installation instructions.

## Interactive migration

Open `threadtote tui` in a terminal the user can interact with. Running `threadtote` with no command also opens the menu. If your shell tool cannot hand the live terminal to the user, give them the command to run locally. If the user asks for an automated migration, use the JSON commands below.

- **Export a bundle** starts with both Codex and Claude Code selected. Toggle either provider with Space, then review categories, files, and Git workspaces for each provider before saving a single bundle. Use arrow keys to move, Space to toggle selections, and Enter to advance. Review the preview and destination before confirming. The default is ZIP, with optional age encryption using the receiving device’s public key.
- **Import a bundle** detects the providers from the bundle, shows the files and new destination, and asks before restoring. Provide the receiving device’s private key file for encrypted bundles. A combined restore creates a folder per provider. Open its report to review the corresponding resume commands.
- **Sync sessions** uses a new bundle and an existing Codex restore directory. For a combined restore, use its Codex subfolder. Close agents using that directory and review the proposed changes before confirming.

Codex and Claude Code support sessions, Git workspaces, Skills, user instructions, memory, and portable settings. Codex also supports outputs, rules, custom agents, and a reconnect checklist. Claude Code also supports user Markdown rules, slash commands, and subagents. Restores use an isolated profile. Codex configuration can be activated after review. Sign in and reconnect external services on the receiving device as needed.

## Scripted migration

The explicit migration subcommands return JSON. Use `export-set --selection FILE` for one bundle from a JSON array of provider selections. Preview and apply use the same file. Check `threadtote export --help` for `--apply <PLAN_ID>` before scripting writes.

## Export on the source device

1. Run `threadtote inventory`. Pass `--agent claude-code` to both inventory and export when migrating Claude Code. Use `session_projects` to find sessions for the project, and use the exact relative paths from `sessions`. If several sessions fit the request, ask the user to choose. Keep the selection scoped to the requested sessions, Git project, and optional files or skills.
2. For a session the user wants to resume, pass the corresponding Git repository root with `--project`. Run `threadtote export --session SESSION_PATH --project GIT_ROOT`. If the preview's `session_plan` reports an archive-only session, explain that it will have no resume command. Use a returned `suggested_project` to resolve the mapping and rerun the preview when it matches the requested project.
3. Show what the bundle would contain, including Git changes and any explicitly selected untracked files. When the write and selection are authorized, repeat the preview command with `--apply PLAN_ID --output BUNDLE_PATH`, using its exact `plan_id`. If the plan expires, preview again and show what changed before applying. Share the local bundle path for the user to transfer. Use a new output path.

A normal ZIP exposes its contents to whoever receives it. For an encrypted export, obtain the public key from the receiving device and pass `--recipient PUBLIC_KEY` to both preview and apply. If the receiving device needs a key pair, run `threadtote keygen --identity NEW_LOCAL_KEY_PATH` there. Share only the public key. Keep the private key on the receiving device.

## Restore and resume on the receiving device

If the user wants to continue in ThreadTote Desktop on the current Mac, run `threadtote open BUNDLE`. The app opens Restore bundle with the local file loaded. Let the user choose the restore folder and confirm in the app. If `open` is unavailable or the desktop app cannot be opened, give the user the exact local path to select in the app. Continue with the CLI workflow below when the user has chosen to restore through the CLI.

1. Run `threadtote restore BUNDLE --dest NEW_FOLDER` to preview. For an encrypted bundle, pass `--identity LOCAL_KEY_PATH` in both preview and apply. Summarize the selected files, resumable candidates, and archive-only sessions.
2. When authorized to restore, repeat the preview command with `--apply PLAN_ID`, using its exact `plan_id`. If the plan expires, show the refreshed preview before applying. Keep the restored project and agent environment in that new folder.
3. Run `threadtote verify NEW_FOLDER`. For a combined bundle, read each `providers[].result`, or verify an individual `providers[].destination` if needed. Older CLI builds require the provider subfolder. Add `--codex-bin PATH` if the user has specified a Codex executable. Return the exact `resume_command` for the requested session from `verified` for Codex or `claude_sessions` for Claude Code. Treat `history_status` as a read check and `continuation_status` as the next action. The receiving agent may ask the user to sign in or configure its model provider. Explain archive-only sessions and verification failures using the report. Exit code 3 can include usable results for another provider.

## Sync later history

Use the existing restore folder and a new bundle. Run `threadtote sync BUNDLE --dest RESTORE_FOLDER` and summarize what will be added or advanced, which sessions are unchanged, and any conflicts. Ask the user to close Codex sessions using that folder before applying. Repeat the command with the exact `--apply PLAN_ID` returned as `plan_id` when authorized. If the plan expires, preview again and surface any change to the write scope before applying. Use `--identity` in both steps for encrypted bundles, and report verification failures from the returned JSON.


## Sync across devices

Use `threadtote auto-sync` for an ongoing Git or shared-folder sync. Use `threadtote sync BUNDLE --dest RESTORE_FOLDER` for a new bundle arriving at an existing Codex restore folder.

1. Configure both devices with the same private Git repository and branch or the same shared folder. Choose a distinct `--device` on each. For Git, use `threadtote auto-sync init --transport git --repo REPOSITORY --branch BRANCH --device DEVICE_ID`. For a shared folder, use `--transport folder --folder PATH --device DEVICE_ID`. Set `--identity LOCAL_KEY_PATH` on a receiver when the source uses age encryption. Use `auto-sync test` to verify the connection.
2. Run `auto-sync status --files` to inspect pending changes. Use `auto-sync run` for both directions, `--pull-only` for receiving without pushing, or `--push-only` for sending without pulling. To push only selected files, use `auto-sync push-selection --selection SELECTIONS.json` with the same provider selection schema as `export-set` (for example, `[{"agent":"codex","sessions":[],"artifacts":[],"skills":[],"guidance":true,"projectFiles":[]}]` selects Codex instructions). Selected pushes cover syncable agent files such as sessions and skills. Git workspaces and extra project files travel in bundles.
3. Regular runs, Hooks, and scheduled jobs preserve remote files awaiting removal. Read `pending_removals` from the report. When the user wants to remove remote copies, use `auto-sync preview-removals`, show the listed paths and destination, then pass its exact `plan_id` to `auto-sync run --push-only --apply-removals PLAN_ID` after approval. For a stale plan, get a fresh preview and confirm any changes before applying.
4. Report actual pushes, pulls, deferred removals, and conflicts separately. Use `auto-sync history` for pending conflicts. Check `auto-sync resolve --help` and confirm which version the user wants to retain before resolving a conflict.
