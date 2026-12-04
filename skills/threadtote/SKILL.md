---
name: threadtote
description: Use the ThreadTote CLI to continue a Codex session on another device. Use when asked to export selected Codex sessions with their Git workspace, restore a ThreadTote bundle and recover a resume command, or sync later session history into an existing restore folder.
---

# ThreadTote

Use `threadtote` on the device that has the source data or the received bundle. Run `threadtote --version` to check availability. If it is missing, point the user to the project's installation instructions. The CLI returns JSON.

Check `threadtote export --help` for `--apply <PLAN_ID>` before using this workflow. If the installed CLI predates plan-based confirmation, use a CLI built from the matching checkout.

## Export on the source device

1. Run `threadtote inventory`. Use `session_projects` to find sessions for the project, and use the exact relative paths from `sessions`. If several sessions fit the request, ask the user to choose. Keep the selection scoped to the requested sessions, Git project, and optional files or skills.
2. For a session the user wants to resume, pass the corresponding Git repository root with `--project`. Run `threadtote export --session SESSION_PATH --project GIT_ROOT`. If the preview's `session_plan` reports an archive-only session, explain that it will have no resume command. Use a returned `suggested_project` to resolve the mapping and rerun the preview when it matches the requested project.
3. Show what the bundle would contain, including Git changes and any explicitly selected untracked files. When the write and selection are authorized, repeat the preview command with `--apply PLAN_ID --output BUNDLE_PATH`, using its exact `plan_id`. If the plan expires, preview again and show what changed before applying. Share the local bundle path for the user to transfer. Use a new output path.

A normal ZIP exposes its contents to whoever receives it. For an encrypted export, obtain the public key from the receiving device and pass `--recipient PUBLIC_KEY` to both preview and apply. If the receiving device needs a key pair, run `threadtote keygen --identity NEW_LOCAL_KEY_PATH` there. Share only the public key. Keep the private key on the receiving device.

## Restore and resume on the receiving device

If the user wants to continue in ThreadTote Desktop on the current Mac, run `threadtote open BUNDLE`. The app opens Restore bundle with the local file loaded. Let the user choose the restore folder and confirm in the app. If `open` is unavailable or the desktop app cannot be opened, give the user the exact local path to select in the app. Continue with the CLI workflow below when the user has chosen to restore through the CLI.

1. Run `threadtote restore BUNDLE --dest NEW_FOLDER` to preview. For an encrypted bundle, pass `--identity LOCAL_KEY_PATH` in both preview and apply. Summarize the selected files, resumable candidates, and archive-only sessions.
2. When authorized to restore, repeat the preview command with `--apply PLAN_ID`, using its exact `plan_id`. If the plan expires, show the refreshed preview before applying. Keep the restored project and Codex environment in that new folder.
3. Run `threadtote verify NEW_FOLDER`. Add `--codex-bin PATH` if the user has specified a Codex executable. Find the requested session in `verified` and return its exact `resume_command` for the user to run in a terminal. Treat `history_status` as a read check and `continuation_status` as the next action. Codex may ask the user to sign in or configure the session's model provider. For a session listed in `archive_only` or `failed`, explain the reason in the report. Exit code 3 can include a usable JSON report, so inspect it before summarizing the result.

## Sync later history

Use the existing restore folder and a new bundle. Run `threadtote sync BUNDLE --dest RESTORE_FOLDER` and summarize what will be added or advanced, which sessions are unchanged, and any conflicts. Ask the user to close Codex sessions using that folder before applying. Repeat the command with the exact `--apply PLAN_ID` returned as `plan_id` when authorized. If the plan expires, preview again and surface any change to the write scope before applying. Use `--identity` in both steps for encrypted bundles, and report verification failures from the returned JSON.
