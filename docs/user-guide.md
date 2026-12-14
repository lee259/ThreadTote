# ThreadTote user guide

English · [简体中文](user-guide.zh-CN.md)

[Back to quick start](../README.md)

> For v0.3.2, see the [v0.3.2 guide](https://github.com/lee259/ThreadTote/tree/v0.3.2#desktop-quick-start).

## Desktop quick start

Install ThreadTote on both devices. For this walkthrough, use a Codex session that worked in a Git project. The destination needs Codex CLI to verify and resume it.

1. **Export on the old device.** Both providers start selected in the sidebar. For this walkthrough, clear the Claude Code checkbox, open **Codex → Details**, and select the session under **Codex sessions**. Then open the **Git project** tab, click **Choose project**, and select the root folder of that session's Git repository. Click **Preview export**, check the contents, then click **Save bundle**.
2. **Restore on the new device.** Transfer the saved `.zip` to the new device. Choose **Import** in the top bar, use **Choose file** to select the ZIP, and use **Set location** to set a new restore folder. Click **Preview restore**, then **Confirm restore**.
3. **Resume in a terminal.** Under **Restore complete**, click **Verify with Codex**. For the verified session, click **Copy resume command**, paste the command into a terminal on the new device, and run it.

If local files change between preview and save, select **Refresh preview**. ThreadTote keeps the selected scope and lists changed files or workspaces in **Task details**. Review the refreshed plan before saving.

If ThreadTote can't find Codex, click **Choose Codex CLI** and select the executable. If your session is under **Archive-only sessions** in the export preview, go back and include its Git project. A session needs a mapped working directory to be resumable.

When moving both providers, keep both checked and save one bundle. On the current source build, creating a bundle with archive-only sessions opens the preview before saving. Use the suggested workspace in the affected provider's section and preview again. After restoring a combined bundle, open either provider's result and use **Back to combined restore** to switch providers.

If the receiving device already has the repository, choose **Link existing checkout** in the restore view, or pass `--existing-project /path/to/checkout` on both CLI restore commands. This links the primary workspace when the existing checkout's HEAD matches the bundled commit. Resume commands open the existing checkout. Incoming project files and uncommitted changes stay in `project/` under the new restore folder, and the existing worktree and index are preserved.

Anyone with the ZIP can read its contents. For sensitive data, generate a key pair in **Receiving keys** on the new device, send the public key to the old device, and export an encrypted `.age` bundle. On the new device, select the matching private key when restoring.

## Install

Install the standalone CLI with one command (verifies `SHA256SUMS` automatically):

**macOS (Apple Silicon) & Linux (x64):**

```sh
curl -fsSL https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.sh | sh
threadtote --version
```

**Windows (PowerShell, x64):**

```powershell
irm https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.ps1 | iex
threadtote --version
```

On **Apple Silicon Macs (arm64)**, Homebrew is also available:

```sh
brew install lee259/threadtote/threadtote
threadtote --version
```

Download the desktop app or the standalone CLI from the [v0.4.36 release](https://github.com/lee259/ThreadTote/releases/tag/v0.4.36). The desktop app and CLI use the same bundle format.

| Download | Install |
| --- | --- |
| `ThreadTote-0.4.36-macos-arm64.dmg` | Open the image and drag ThreadTote into Applications. |
| `ThreadTote-0.4.36-windows-x64-setup.exe` | Run the installer on Windows x64. It installs for the current user. |
| `threadtote-0.4.36-macos-arm64.tar.gz` | Extract it and run `./threadtote --version`, or move the executable onto your `PATH`. |
| `threadtote-0.4.36-windows-x64.zip` | Extract `threadtote.exe` and add its folder to your `PATH`, then run `threadtote --version`. |
| `threadtote-0.4.36-linux-x64.tar.gz` | Extract it and run `./threadtote --version`, or move the executable onto your `PATH`. |

ThreadTote defaults to English and offers Simplified Chinese under **Settings → Language**.

Download from this repository and compare each file's `shasum -a 256` output with `SHA256SUMS`. The preview binaries have ad hoc signatures and are not notarized. If macOS blocks a trusted, checksum-matched download because it cannot verify the developer, see [Apple's first-launch instructions](https://support.apple.com/en-us/102445) or build from source. Desktop binaries do not require Node.js or Rust. Git is needed to move a repository. Install the corresponding agent on the receiving device to resume a session.

## CLI quick start

Run `threadtote` or `threadtote tui` in a terminal to export, import, or sync with keyboard menus. Review the preview and confirm before writing. The terminal provider menu starts with Codex and Claude Code checked and saves the chosen providers into one bundle. A combined restore uses one subfolder per provider. The explicit subcommands below also support JSON automation.

In the current source build, the terminal preview summarizes the provider, destination, and archive-only sessions. Choose **Show full preview** to inspect the file list or individual sync actions. After a combined restore, pass the top-level restore folder to `threadtote verify restored`. Read each entry under `providers`: Codex resume commands are in `result.verified`, and Claude Code resume commands are in `result.claude_sessions`. If one provider fails, the output keeps the other provider's result and exits with code 3.

These commands require ThreadTote v0.3.0 or a current source build. For the v0.2.0 binary, follow the [v0.2.0 guide](https://github.com/lee259/ThreadTote/tree/v0.2.0#cli-quick-start).

On the old device, run `threadtote inventory` and copy a path from `sessions`. Replace the example session path and Git project folder below with your own values.

```sh
threadtote inventory
threadtote export --session 'sessions/rollout-…jsonl' \
  --project '/path/to/git-project'
# Review the preview and copy its plan_id.
threadtote export --session 'sessions/rollout-…jsonl' \
  --project '/path/to/git-project' --apply EXPORT_PLAN_ID --output move.zip
```

Transfer `move.zip` to the new device. Run the first command to preview the restore and the second to write it to a new folder.

```sh
threadtote restore move.zip --dest restored
threadtote restore move.zip --dest restored --apply RESTORE_PLAN_ID
threadtote verify restored
```

Use the restore preview's `plan_id` for `RESTORE_PLAN_ID`. If ThreadTote asks you to refresh a preview, review the new plan before applying. Copy the matching `verified[].resume_command` and run it in your terminal to continue. Verification reads stored history in isolation. Sign in or configure the session's model provider if Codex prompts you when you resume.

Use repeatable `--session`, `--artifact`, or `--skill` flags to select items. `--project` takes a Git workspace root. `--project-file` takes a relative path to an untracked file in that workspace. Use `--guidance` to include the user-level `AGENTS.md`. For encryption, use `keygen --identity migration.key`, pass its public key with `export --recipient` for both preview and apply, and use `restore --identity` for both steps on the receiving device.

Commands produce JSON. Export previews include `session_plan` with archive-only items and suggested project paths where available. Restore returns the project location and `continue_command`. Exit code 3 means a verification or sync step reported a failure while still returning a JSON report.

### Transfer local Codex memories

In the desktop app, open **Memories** in Export workspace to select and preview files. From the CLI, `inventory` lists paths and sizes, and `preview-memory PATH` shows an individual file. Use `--memory` for a file or a whole store. For a private bundle, supply an encryption recipient with `--recipient` during both export steps.

```sh
threadtote inventory
threadtote preview-memory memories_v2/memory_summary.md
threadtote export --memory memories_v2
threadtote export --memory memories_v2 --apply EXPORT_PLAN_ID --output memory.zip
threadtote restore memory.zip --dest restored
threadtote restore memory.zip --dest restored --apply RESTORE_PLAN_ID
threadtote verify-memories restored
```

Restore keeps v1 and v2 separate under the isolated `codex/` directory. Selected files from a store with a missing or unsupported summary go under `original/memory/`. Verification checks the summary with a fresh Codex thread without sending a model request. Copy a store's launch command from the desktop app or CLI report to start a new conversation with that store. The command enables reading and disables generation for the new conversation. Check any paths mentioned in the memory before relying on linked files. [Codex memory settings](https://learn.chatgpt.com/docs/customization/memories)

Use a build that supports memory bundles on both devices. Memory bundles use format 2. Existing format 1 bundles still open in the new build.

### Restore a Codex working environment

Use `--project` for the first Git workspace and repeat `--workspace` for others. Include external documents with `--knowledge PATH` and portable Codex files with `--configuration PATH`. Configuration paths are relative to Codex home. The desktop app offers the same selections under **Git project** and **Configuration**.

```sh
threadtote export --project /work/one --workspace /work/two \
  --knowledge /notes/guide.md --configuration config.toml \
  --configuration agents/reviewer.toml
threadtote export --project /work/one --workspace /work/two \
  --knowledge /notes/guide.md --configuration config.toml \
  --configuration agents/reviewer.toml --apply EXPORT_PLAN_ID --output work.zip
threadtote restore work.zip --dest restored
threadtote restore work.zip --dest restored --apply RESTORE_PLAN_ID
threadtote configuration restored activate
threadtote configuration restored activate --apply CONFIG_PLAN_ID
threadtote configuration restored rollback
threadtote configuration restored rollback --apply ROLLBACK_PLAN_ID
```

- Export a session with `--session` and its attachments with `--artifact`. Restore reports local image and Markdown file references, including relative links in selected Markdown documents. It rebinds links to included files and keeps original session logs and changed documents. To connect a missing link to a file on the receiving device, add `--relink 'SOURCE=FILE'` to both restore commands or select **Relink file** in the desktop preview.
- The first repository restores under `project/` and additional repositories under `workspaces/N/project/`. Each keeps its own branch and tracked working changes. `--project-file` selects an untracked file in the first repository. A bundle with multiple workspaces, knowledge, or configuration uses format 3. The new build also reads existing format 1 and 2 bundles.
- Reopen a restore folder from the desktop **Restore bundle** page to activate or roll back configuration later. Configuration is staged under `configuration/`. Use `preview-configuration PATH` to inspect the portable copy before exporting. Preferences and profiles use an allowlist, and agent definitions keep their identity, instructions, and basic model options. Rules are preserved for review. After restore, preview and confirm activation in the isolated Codex home. Conflicts are skipped, and rollback removes only unchanged files installed by ThreadTote. [Codex configuration](https://learn.chatgpt.com/docs/config-file/config-basic) · [Custom agents](https://learn.chatgpt.com/docs/agent-configuration/subagents) · [Rules](https://learn.chatgpt.com/docs/agent-configuration/rules)

Start a new Codex process using the restored home after activating or rolling back configuration. Rebinding covers the supported local image and Markdown link fields. Other history text and link formats are preserved as written.

### Use the CLI with Codex

The [ThreadTote skill](../skills/threadtote/SKILL.md) guides Codex through selecting sessions, previewing an export or restore, and finding the resume command. Install the CLI first, then install the skill from a local checkout into the project where you want to use it:

```sh
gh skill install /path/to/threadtote threadtote --from-local --agent codex --scope project
```

In Codex, try `$threadtote Export the Codex session for this Git project. Show me the preview first.`

On macOS, with a CLI and desktop build that both support bundle handoff, use `threadtote open move.zip` to open **Restore bundle** with the local file selected. The skill can run this when you ask to continue in the desktop app. Choose a new restore folder, preview, and confirm in the app.

## What moves

- **Codex sessions.** Preview the first message before selecting a session. If the destination can map the working directory, you can verify the restored history with Codex and copy a resume command. Sessions without a mapping are preserved as originals.
- **Git workspace.** Bring the current commit and its reachable history, branch name, staged and unstaged changes, and explicitly selected untracked files.
- **Skills and files.** Select shared skills, user-level `AGENTS.md`, attachments, and generated files. Use a ZIP bundle or encrypt it with the receiving device's age public key.

The current source build also finds user skills in Codex's `skills/` directory, in addition to shared skills. A shared skill takes precedence when both directories contain the same name.

Restores use a separate `CODEX_HOME`. Follow any Codex sign-in prompts in that environment, and configure a Git remote if you need to push. Restoring a Codex bundle creates an isolated home. Supported local image and Markdown references can be relinked as described above. The Git snapshot excludes extra branches, worktrees, and submodules.

## Resume a Claude Code session

The current source build also offers user `output-styles/*.md` files under **Configuration**. Use a build that supports output styles on both devices. The files restore to the isolated Claude Code profile, where you can choose the style.

Include user Markdown rules, commands, and subagents under **Configuration** or repeat `--configuration PATH` with paths such as `rules/team.md`, `commands/review.md`, or `agents/reviewer.md`. Files retain their relative paths in the isolated Claude Code profile. Use a ThreadTote version that supports these items on both devices.

Use ThreadTote v0.3.0 or newer on both devices for Claude Code support. In the desktop app, choose **Claude Code** in the sidebar. Select the session and include its suggested Git workspace. You can also select your user-level `CLAUDE.md` and skills. Project instructions and skills travel with Git. Add any untracked project files you want to include.

```sh
threadtote inventory --agent claude-code
threadtote export --agent claude-code --session SESSION_PATH --project /work/example --guidance --skill my-skill
threadtote export --agent claude-code --session SESSION_PATH --project /work/example --guidance --skill my-skill --apply PLAN_ID --output claude.zip
threadtote restore claude.zip --dest restored
threadtote restore claude.zip --dest restored --apply RESTORE_PLAN_ID
threadtote verify restored
```

Use a path from `inventory` for `SESSION_PATH`. For a custom source profile, set `CLAUDE_CONFIG_DIR` or pass `--claude-home PATH` to inventory and export. Restore detects the bundle's agent. To continue, copy the per-session resume command from the app or use `claude_sessions[].resume_command` in the CLI report. It starts Claude Code in the mapped project with the isolated `restored/claude` profile. Sign in or configure your model provider on the receiving device. The `verify` command checks local files for Claude Code. Running the resume command opens the conversation.

Original transcripts are kept under `original/claude/`. A transcript without a mapped, available working directory is archived. The Claude Code flow covers local top-level sessions, Git workspaces, instructions, selected user skills, auto memory, and portable preferences. Subagent transcripts, attachment relinking, and incremental sync remain future work.

For auto memory, select the Markdown files under **Auto memory**, including `MEMORY.md`, and include the matching Git workspace. With the CLI, use `--memory projects/PROJECT_KEY/memory` for the whole store or repeat `--memory` with file paths from inventory. Use `--agent claude-code preview-memory PATH` to review a file. Restore places mapped notes in the receiving workspace's default memory directory inside the isolated profile and keeps originals in the restore folder. A store without a workspace match stays in the originals. Custom memory directory overrides should be configured separately on the receiving device.

For portable preferences, select `settings.json` under **Configuration**, or use `--configuration settings.json` and preview it with `--agent claude-code preview-configuration settings.json`. The restored user file keeps supported model names, effort, extended thinking, auto-memory, spinner tips, and turn duration preferences. Hooks, permission approvals, environment variables, provider configuration, and device-specific paths are omitted from this selection. Project settings that are tracked by Git travel with the workspace snapshot. [Claude Code session storage and resume](https://code.claude.com/docs/en/how-claude-code-works) · [Claude Code skills](https://code.claude.com/docs/en/skills)

To move user-level Claude Code MCP servers, select `.claude.json` under **Configuration**, or export with `--agent claude-code --configuration .claude.json`. The current build carries HTTP transport entries with HTTPS URLs that use DNS names and have no custom headers, credentials in the URL, query strings, or fragments. Set up local servers and authentication on the receiving device. Review **Advanced restore details → Preview activation** after restore, or run `threadtote configuration restored activate`. Confirm activation before launching the isolated Claude Code profile. Activation skips an existing, different `.claude.json`. Use a current build on both devices. [Claude Code settings](https://code.claude.com/docs/en/settings)

## Reconnect Codex tools

To move portable user-level Codex MCP servers, select `config.toml` under **Configuration**, or pass `--configuration config.toml` to export. Use `threadtote preview-configuration config.toml` to inspect the portable copy. It supports HTTPS endpoints with DNS names, without credentials in the URL, query strings, fragments, or literal headers. Environment-based authentication keeps the variable names. Local commands and entries with unsupported fields stay in the reconnect checklist when selected. After restore, preview and activate the configuration in the isolated Codex home. If that home already has a different `config.toml`, the activation preview marks a conflict.

To bring the setup list, select **Include Codex reconnect checklist**. With the CLI, review `threadtote dependencies --project /work/example` and add `--include-dependencies` to export. The checklist keeps plugin names, marketplaces, supported GitHub HTTPS marketplace sources, locally observed versions, and enabled state. It also lists MCP server names and environment variable names and hook events. Use a current build on both devices to carry marketplace sources. Reinstall plugins from the listed source after reviewing it.

On the receiving device, open **Codex reconnect checklist** in the restore results or run `threadtote reconnect restored`. With `CODEX_HOME` set to the restored `codex` directory, reinstall plugins from their trusted marketplaces, configure MCP servers with `codex mcp add` and sign in where needed, then review the original hook and approve it in Codex with `/hooks`. Use **Check destination configuration** to refresh local status. Check network access and tool authorization in Codex. [Plugins](https://learn.chatgpt.com/docs/plugins) · [MCP](https://learn.chatgpt.com/docs/extend/mcp) · [Hooks](https://learn.chatgpt.com/docs/hooks)

## Sync an existing restore

To bring later Codex history to an existing Codex restore, export the relevant sessions again. In the app, open **Import → Update from bundle** and preview the change, or run:

```sh
threadtote sync next.zip --dest restored
threadtote sync next.zip --dest restored --apply PLAN_ID
```

Use the `plan_id` from the preview and close any Codex instance using the destination before applying. For an encrypted bundle, pass `--identity`.

Use the workspace selector to update only its sessions. The CLI takes the zero-based workspace index from `restore-report.json`. **Also merge portable configuration into the isolated Codex home** also copies explicitly exported settings, agents, and rules into the isolated Codex home and keeps existing files with the same path. That option applies to the isolated home as a whole. Git files and history are outside sync's scope.

```sh
threadtote sync next.zip --dest restored --workspace 0 --merge-configuration
threadtote sync next.zip --dest restored --workspace 0 --merge-configuration --apply PLAN_ID
threadtote history restored
threadtote rollback-sync restored OPERATION_ID
threadtote rollback-sync restored OPERATION_ID --apply ROLLBACK_PLAN_ID
```

If a sync partially succeeds, preview again before retrying. In the app, open **Restore history** to preview rollback. Rollback restores the operation's backups or removes files it added when those files still match what it wrote.

## Daily device sync

On both devices, open **Settings → Auto-sync**, select the same private Git repository or shared folder, and run **Test connection** followed by **Save settings**. Saving alone does not transfer files. Run **Sync now** on the source, then on the receiving device. Check the received count and open a known session on the receiver before enabling the background schedule or Agent Stop hook. The [CLI setup](../README.md#set-up-automatic-cross-device-sync) covers the same workflow.

The desktop checks local files and other devices in parallel. Returning to Sync within 30 seconds can reuse successful local and remote checks. After a successful transfer, the overview reads the confirmed Git snapshot when available. Use **Refresh sync status** for a fresh check. If Git cannot fetch the device lists, the overview labels any previous results. **Retry** checks the remote again without starting a sync. Cleanup and storage upgrades require a fresh list.

Open **Sync** or refresh its status to check other devices on the configured branch or in the shared folder. **Pending sync** lists incoming items by source device and path separately from local work. The preview reads indexes without applying incoming files. Sync checks the actual content and handles conflicts. Each device needs a distinct device ID.

Daily sync skips uploading unchanged files received from another device. Remapping paths or recompressing a session alone does not trigger an upload. Local edits are uploaded on the next sync. Existing copies are preserved. Git downloads the latest snapshot of the selected branch. Progress counts refer to the current Git step. Download size and speed appear when Git reports them.

If a Git download stops, retry **Sync now** or **Repair and sync** with the same destination. On servers supporting partial fetch, ThreadTote keeps completed Git objects and downloads missing ones in batches of up to 64. The progress count measures objects still needed at the start of this attempt. An interrupted batch may be downloaded again. Servers without filtering can send the whole snapshot in one transfer.

**Sync now** sends and receives changes for all enabled agents in one step. You can stay on the overview. Browsing files, changing filters or opening Git workspaces has no effect on the sync scope.

**Sync overview** counts files to receive and upload. Click a count to see the files or choose **View by app** for a breakdown. The footer opens the complete list. Any remote copies awaiting removal stay in place during normal sync. To remove them, choose **Review removals**, check the fresh list, then choose **Confirm removals and sync**.

**Shared Git storage (CAS).** New Git sync branches use content-addressed storage. Each device keeps its own file index and workspace links. Identical bytes can share a SHA-256 object across paths and devices. Session objects can also share content across compression levels and reversible home-directory mappings. ThreadTote verifies the decoded transcript before restoring its local representation. Encrypted objects are shared only for the same recipient. Shared folders and migration bundles keep their existing formats.

**Upgrade a legacy branch.** Update every desktop and CLI that uses this branch first. Older clients cannot read shared objects. A branch with only legacy data continues using its original layout until you choose **Settings → Auto-sync → Git storage → Preview storage upgrade**. Check the destination, branch and device counts. The preview covers files of the enabled agents on all devices. For encrypted files, configure the original matching key pair. Confirm to convert the verified files in a new commit. A changed branch requires a fresh preview. Any remaining legacy entries stay readable. Later Git writes use shared objects.

Conversion keeps logical references and local files. The size shown is the sum of source files, not disk space saved. Removing one reference keeps objects still used by other files. To undo, choose **Undo upgrade** on the initiating device before the branch receives another commit. Undo creates a new commit. Neither operation rewrites or shrinks Git history.

**Clean up older duplicates.** Update all devices first. Choose **Settings → Auto-sync → Git storage → Preview cleanup** to verify file contents and review which device and path to keep or remove. The checks account for mapped paths, compression, and complete prefixes of the same transcript. Divergent edits, copies needed for workspace links, and unverifiable groups stay intact.

Clear the search and confirm to recheck the list and remove the listed copies in a new commit. Preview again if the branch changed. Choose **Undo cleanup** on this device before the next commit on the branch. You can reopen the dialog from Git storage. Daily sync skips unchanged copies after cleanup. Local files and Git history stay intact. The displayed size measures files in the snapshot, not space reclaimed from Git history. Shared folders are excluded.

**Compact Git history.** Pause sync on all devices. For a dedicated sync branch, open **Settings → Auto-sync → Git storage → Compact history → Back up and preview**. ThreadTote downloads the complete branch into an isolated repository, saves a standalone Git bundle and tests restoring it. Allow room for at least two copies and protect the bundle like the original data, including deleted files. Preview leaves the remote unchanged. History-only and snapshot sizes are local estimates. Other references and server retention affect actual savings.

Check the branch and file count before confirming. Compaction replaces that branch’s history with a single commit containing the identical file tree. Other branches, tags, local files and existing caches stay in place. A changed branch or failed backup check blocks publication. Previous cleanup undo points leave the branch. Before the next commit, reopen the same preview on this computer and choose **Restore original history** to undo. Later, inspect the bundle separately with `git clone --branch main "/path/to/backup.bundle" recovered`, substituting your branch and backup path. Resume sync once satisfied.

Use **Local files** to browse workspaces or global files. Count skills by directory and transfers by file. The local and export sidebars count sessions per agent. The export total counts a Git checkout once even if both agents use it. The size estimate still covers each agent’s payload. Expand a project in **Sync overview** to link or clone its repository. **Sync history** retains error details. The background switch in the sync footer leaves login settings alone. **Enable & start syncing** in Advanced settings also attempts to enable launch at login and install Stop hooks.

**Push selected files** in Export sends the selected agent files. Open **Sync settings** in the export preview to edit the same destination as daily sync. If no destination is saved, choose **Save and push files** to send just the selection, or **Save settings** to configure it without uploading. Save a bundle to include Git history and working changes.

Choose **Troubleshoot** beside a Git error in Sync or Auto-sync settings for steps specific to the failure. For a GitHub HTTPS timeout, enter your local proxy port to generate a one-time connection test. Review each command before running it. Saving a proxy applies to all GitHub HTTPS repositories for your user account.

On Windows, ThreadTote enables long paths for its Git sync commands. Your global Git configuration and proxy settings stay unchanged.

If the Git cache is locked, wait for the previous transfer to finish before retrying. Leave the lock file in place. Finish or cancel the sync before installing an update.

If the default Git cache is damaged, choose **Repair and sync**. ThreadTote downloads the latest snapshot of the selected branch and shows progress for each stage when Git reports it. The repository keeps its full history. ThreadTote verifies the new cache before moving the old cache to a sibling backup folder, then retries sync. It leaves custom cache folders alone. If Git authentication fails, fix access in **Settings → Auto-sync** and retry.

A shared folder may deliver its index before all its files. ThreadTote lists copies that are still missing under **Sync → Task details**. After your storage provider finishes transferring them, select **Sync now** again. Other files received in the same run remain on the device.

After an interruption, run **Sync now** again. The result and recent history count received files reconciled from the interrupted run separately from new writes. If a destination changed while the run was interrupted, ThreadTote keeps the local copy and reports a conflict. The same recovered count is available as `pulled_recovered` in CLI output.

**Resolve conflicts.** Open **Resolve conflicts** on Sync or in **Settings → Auto-sync**. Choose **View differences** to see the local path, source device, file sizes and changed lines with line numbers. Long previews may be shortened. Binary files show sizes only. These are differences between the two current copies. Choosing a version applies the whole file.

**Keep all local copies** skips incoming versions for existing files and leaves missing files for individual review. **Use all remote copies** lists the files that will be backed up and replaced and those that will be restored. Confirm after checking the sources. If multiple devices target one file, choose individually. If either version changes, sync again before resolving it. Copy the backup path from the dialog after replacement. Sync history retains earlier conflicts.

When a previously received file is missing locally, choose **Restore remote copy** or **Keep deleted** individually. Keeping it deleted applies to that remote version. A newer remote version asks again.

`threadtote auto-sync run` returns a JSON report and exits with code 3 when incoming items need attention, a previous local copy is missing, or a sync record could not be saved. Check `pull_issues`, `conflicts[].local_missing`, and `recording_error` alongside the counts of files already written. Use `auto-sync resolve --use-remote` or `--keep-local` with the device, agent, category, and path from the report.

Ordinary success messages clear after four seconds. Open **Sync history** for previous results, backup paths and grouped automatic checks. Historical removal counts describe that run. Only the current review shows outstanding removals. **View full list** shows file sizes. Git can report upload and download rates while transferring packed objects.

### Workspace sync and recovery

Open **Sync overview** and expand a project to see its sessions, associated memories, repository and pending changes. **Other sessions and files** includes items without a reliable project match. **Global environment** groups skills, shared settings, instructions and other unassociated resources. **View pending files** limits the file list to that group. **Sync now** always checks all enabled apps.

The sync repository stores the environment and project references. Project code comes from each original repository. Pin common projects from the overview. Changes and recent sessions come first after pins. Git worktrees are grouped under the main checkout when it is present. Search includes folded temporary workspaces. Refresh manually to reorder. See **Origin shared** on the source and **Repository matched** for a confirmed local match. Expand a row to distinguish an address shared by this device from a checkout matched on this computer. Sharing an address does not mean another device has cloned the repository. Expand a local project to inspect its checkout. Recent discovery results are reused for 30 seconds. Changing the destination clears them.

1. **Source device.** Choose **Sync now**. Review **Settings → Auto-sync → Project associations** to change sharing. Private Git sync includes the workspace path, credential-stripped HTTP, HTTPS or SSH origin, branch and commit for linked sessions by default. Shared folders default to file-only sync. You can change this setting for either transport. For HTTP origins, update both devices and choose **Sync now** on the source once, even when sessions have not changed. Older readers can still read sessions without the HTTP address. Normal sync does not bundle project code.
2. **Receiver.** Open **Sync overview** and expand a project. Choose **Unlinked projects** to review missing checkouts together. ThreadTote matches origins against mapped paths, local session repositories and common project folders. Choose a checkout if several match. **Find repositories in a folder** searches up to five levels beneath your chosen folder. Confirm the link to remember your choice. Linking leaves the current branch, index and edits intact.
3. **Missing repository.** Review the origin, choose **Clone into a new folder** and pick a parent and a new folder name. ThreadTote clones the original remote and checks out the recorded commit. Push unpublished commits first or transfer a bundle with the Git workspace. If there is no portable origin, link a local checkout at the same commit. Automatic runs never clone project repositories. HTTP is unencrypted. Check the address and use a trusted network before cloning.
4. **Session paths.** Choose **Pull files and refresh session links** or run another sync. Review conflicts if a local session changed. When a Claude Code project path moves, a new mapped copy can coexist with the old file.

**Restore projects.** Choose a parent folder once in Sync overview. ThreadTote searches up to five levels deep. Unique repository matches are preselected for linking. Select any missing repositories to clone and verify each address and destination. Conflicting folder names get a numbered suffix. Existing checkouts keep their branches and edits. Resolve ambiguous matches and missing addresses individually. After confirming, retry only failed projects or pull files to refresh session links. Shared edits remain an individual restore option.

When an HTTP address first becomes available, ThreadTote checks earlier manual links and preserves shared snapshots for the same source path, branch, commit and encryption recipient. A different commit requires a new snapshot.

**Optional changes.** Sync the current commit and sessions first. Expand a local project and choose **Preview code changes**. Then review all tracked changes and select individual untracked files. Ignored files are excluded. Confirming shares one snapshot. Later edits need a new preview. On the receiver, opt in while cloning into a new folder, optionally from the matched local checkout. Staged and unstaged edits are restored separately. Existing checkouts are never patched. Encoded snapshots are limited to 32 MiB and submodule changes are unsupported. Workspace catalogs and change snapshots use the configured sync recipient key. Check for sensitive data before sharing without encryption. Disabling sharing cannot erase published Git history.

**CLI.** Substitute real paths, device ID, preview plan ID and list token. Use either link or clone for a workspace. Repeat the same untracked selection when sharing.

```sh
threadtote auto-sync workspace configure --enabled true
threadtote auto-sync run --push-only
threadtote auto-sync workspace preview /source/project --include notes.txt
threadtote auto-sync workspace share /source/project --include notes.txt --plan PLAN_ID

threadtote auto-sync workspace list --search /local/projects
threadtote auto-sync workspace link DEVICE TOKEN /local/projects/existing
threadtote auto-sync workspace clone DEVICE TOKEN /local/projects/new --changes
threadtote auto-sync run --pull-only
```

### CLI review and maintenance

Use `threadtote auto-sync overview` to inspect incoming files, project matches, local changes and cache health. `auto-sync workspace local` reads local project details without contacting the sync destination. All commands below follow `threadtote auto-sync`.

| Task | Preview | Confirm after review |
| --- | --- | --- |
| Keep existing local files | `resolve-all --keep-local` | Repeat with `--apply PLAN_ID`. Missing files stay pending. |
| Use all remote copies | `resolve-all --use-remote` | Repeat with `--apply PLAN_ID`. Check replacements and restorations first. |
| Link or clone projects | `restore-projects FOLDER` | Repeat with one `--apply ROW_ID` per selected row. |
| Remove verified duplicates | `cleanup preview` | `cleanup apply PLAN_ID` |
| Upgrade Git storage | `cleanup preview-storage` | `cleanup migrate PLAN_ID` |
| Compact the Git branch | `compact prepare` | `compact apply PLAN_ID` rewrites the entire branch. |
| Repair a damaged default cache | `repair-cache` | `repair-cache --apply` keeps the old directory as a backup. |

**One conflict.** For example, run `threadtote auto-sync resolve --device laptop --agent codex --category guidance --path AGENTS.md --preview`. The JSON includes private text. Replace `--preview` with `--use-remote --review-hash HASH` or `--keep-local --review-hash HASH`, using the returned `review_hash`. Without that flag the command targets the current pending record. Supplying it also rejects a newer record generated by another sync. Both interfaces recheck the destination and both versions. Refresh stale or legacy records with a new sync. Keep the reported `backup_path` when replacing files.

**Batch review.** Use the returned `plan` for the same decision. With competing sources for one destination, resolve remote versions individually. Project restore accepts only reviewed `rows[].row_id` values. Review HTTP addresses on a trusted network. Uncommitted changes require a separate `workspace clone --changes`. For partial success, inspect `failed` (exit code 3), preview again and select only failed projects. Run `run --pull-only` to update session paths.

**Recovery.** Pause sync on all devices before compaction. Preparation downloads the full branch and verifies a private backup. Protect it and allow space for two copies. Before another commit, use `compact restore REVISION` with `compacted`, or `cleanup undo REVISION` with `undo.revision` after duplicate cleanup or storage upgrade. These are separate recovery operations.

**Other commands.** Use `threadtote preview-item CATEGORY PATH` for private inventory previews, `threadtote bundle-encrypted BUNDLE` to check encryption and `threadtote restore-report DEST` for the saved report. `threadtote auto-sync configure FILE` replaces settings using the JSON object under `config` in `auto-sync status`. `threadtote hooks save FILE` replaces rules using a JSON object with a `hooks` array. Review commands in trusted hook files before enabling them.

## Update ThreadTote

- **Desktop:** ThreadTote checks for updates at launch. Open **Settings → General → Updates** to check again. An update offer stays valid for 30 minutes. If the network fails, retry or choose **Download manually** to open the official release page. When a new version appears, choose **Update**. ThreadTote downloads it, verifies the signature, installs it, and restarts. If your installed version still downloads a DMG, install the first release with in-app updates from its DMG once.
- **CLI:** For Homebrew installations, run `brew upgrade lee259/threadtote/threadtote`. For a standalone CLI installed from the release archive, run `threadtote update` to check or `threadtote update --apply` to install.

In-app desktop updates support Apple Silicon Macs and Windows x64 and follow the latest stable GitHub release. On Windows, the current-user NSIS installer closes ThreadTote, installs the update, and launches it again. Standalone macOS CLI updates verify downloads against the release's `SHA256SUMS`.

### Build a signed desktop release

Use the public updater key in `src-tauri/updater.pub` for both platforms and future releases. Run `pnpm build:desktop:release` with its contents in `TAURI_UPDATER_PUBLIC_KEY` and the matching private key or key file in `TAURI_SIGNING_PRIVATE_KEY`. Use `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` when the key is password-protected.

### CI and release

- Add new shared operations to both the CLI and desktop in the same change. Update the capability pairs in `src-tauri/src/bin/threadtote/parity.rs` and exercise the shared Rust behavior through synthetic fixtures. Verify checks the registered commands, selected flags and shared actions. Document any platform-specific exception in the same file.
- Branch pushes and pull requests run Verify for formatting, frontend build, unit tests and Rust CLI interoperability. Documentation-only changes skip this workflow. New checks supersede older runs on the same branch or pull request.
- Run Release manually with `publish` off for full cross-platform builds and installation checks. The artifacts are downloadable from the run without creating a release.
- Push a version tag or run Release manually with `publish` on to test, build, verify and publish the same commit. Publication consumes the tested artifacts. Windows in-app upgrade verification follows a stable release and can also run manually.

Collect both hosts' `release/bundle/release-assets` outputs in one folder. From the repository root, run `pnpm build:desktop:manifest <asset-directory>`. The resulting `latest.json` lists both platforms. The manifest command verifies both packages against the repository public key and signed version before writing the manifest. Upload it with the DMG, the macOS updater archive, the Windows `ThreadTote-<version>-windows-x64-setup.exe`, and both updater `.sig` files to the matching `v<version>` release. Publish the release once all assets are present because the updater reads them from GitHub's latest stable release.

## Build from source

Desktop builds require Node.js, pnpm, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). To build a Windows x64 installer from source, run `pnpm build:desktop --bundles nsis` on Windows.

```sh
pnpm install --frozen-lockfile
pnpm start
pnpm run build:desktop
```

The standalone CLI only needs Rust:

```sh
cargo build --release --locked --manifest-path src-tauri/Cargo.toml \
  --no-default-features --features cli --bin threadtote
./src-tauri/target/release/threadtote --version
```

[Product roadmap](roadmap.md) · [MIT License](../LICENSE)
