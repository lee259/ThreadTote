# ThreadTote Product Review and Roadmap

English · [简体中文](roadmap.zh-CN.md)

ThreadTote's immediate goal is to let people pick up an in-progress Codex project on another computer. With the old computer offline and the project at a different path, the user can bring the original conversation, uncommitted Git changes, project instructions, and the skill they used.

## Current status

The desktop app and CLI share a Rust core. ThreadTote can restore selected Codex and Claude Code sessions, Git workspaces, memories, and portable settings from one bundle. Daily file sync uses a private Git repository or a shared folder, with optional per-file encryption. Bundle-based session sync remains available for existing Codex restore directories.

The [v0.4.21 release](https://github.com/lee259/ThreadTote/releases/tag/v0.4.21) is the download linked from the README. The source tree has CI coverage for incremental pushes from the installed Windows app. The current sync changes add synthetic two-profile checks for delayed incoming files, local deletion decisions, and sync record write failures. These checks verify file delivery and reporting. The next native migration check is to restore a bundle from macOS on an independent Windows receiver, sign in there, and append a turn to the original session in each agent.

The historical reviews below retain their original baseline and verification scope.

## Codex coverage

| Asset | Current coverage | Remaining work |
| --- | --- | --- |
| Session history and resume | Selects records from `sessions` and `archived_sessions`. Keeps original records and creates a Codex-readable copy when the working directory can be mapped. | Add titles, recent activity, archive filters, and support for long sessions, branches, and child-session links. Verify history reads, native resume, and appending a new turn as separate steps. |
| Project context | Captures multiple Git workspaces, including history reachable from the current commit, staged and unstaged changes, and explicitly selected untracked files. Repository files such as `AGENTS.md`, prompt templates, and configuration travel with Git content. | Prioritize linking an existing checkout. Evaluate non-Git workspaces later. Report compatibility for worktrees, submodules, Git LFS, and external dependencies. |
| Files and attachments | Restores selected attachments, generated images, and knowledge files. Relinks supported local images and Markdown links and reports missing references. | Open a representative relinked attachment on the receiving device and check which missing references can be repaired. |
| Workflows and instructions | Supports selected shared skills and the Codex user-level `AGENTS.md`. The restore report can identify skill links that need attention. | Discover skills in project and legacy directories, rules and documents referenced by configuration, and external scripts. Verify that Codex can discover a restored skill and run a representative workflow. |
| Cross-session memory | Selects v1 and v2 local memory independently, restores it in isolation, and verifies that Codex can read the summary. | Verify that a fresh session on the receiving device can use prior knowledge. |
| Runtime configuration and preferences | Restores selected `config.toml` preferences, profiles, rules, and custom agents in isolation, with an activation preview and rollback. | Verify effective settings and dependencies on the receiving device, starting with the ones the resumed project needs. |
| Tool connections and plugins | Exports an optional checklist for configured plugins, MCP servers, and hooks. Reviews local setup in the restored environment. | Verify real account authorization and approved hook execution on the receiving device. |
| Sign-in and policy | The user signs in on the receiving device. Restored files are kept in an isolated directory. | Report which connections need authorization. The receiving environment manages sign-in, tokens, private keys, trust, sandbox settings, and organization policies. |

User, project, profile, and managed configuration layers can produce different effective settings on the receiving device. Record where each setting came from and which policies apply at the destination. Measure coverage by what actually works. [Configuration precedence](https://learn.chatgpt.com/docs/config-file/config-basic) · [Skill discovery](https://learn.chatgpt.com/docs/build-skills) · [Custom agents](https://learn.chatgpt.com/docs/agent-configuration/subagents)

MCP, plugins, and hooks can determine whether a restored setup is usable. Test with a sample project that uses external skills, project documentation, a trusted hook, and an MCP server that needs to be reconnected. Confirm that the receiving device discovers the resources, obtains authorization, and runs the workflow. [MCP](https://learn.chatgpt.com/docs/extend/mcp) · [Plugins](https://learn.chatgpt.com/docs/plugins) · [Hooks](https://learn.chatgpt.com/docs/hooks)

## Memory and knowledge

| Asset | Expected on the receiving device | Initial scope |
| --- | --- | --- |
| Codex cross-session memory | A fresh session recalls conventions, preferences, and practices learned from earlier work. | Check the effective `CODEX_HOME` for `memories/` and `memories_v2/`. Record the source format and check the destination version and enabled state. Preserve the stores separately when both exist. Start with compatible versions. If there is a conflict or an unknown format, keep the destination content by default and offer a separate archive. |
| Original session context | Resuming a long conversation recovers the task's decisions and progress. | Preserve existing compaction summaries and context alongside the original session records. Test long-session resume after changing workspace paths. |
| Maintained knowledge | Existing rules still apply, and workflows and reference material are accessible. | Build on `AGENTS.md` and skills. Include explicitly selected knowledge documents and templates, and help users relink missing wiki or note references on the receiving device. |

Account-managed ChatGPT memory, Computer History, and notes maintained by other hosts each need a portability assessment. The initial scope covers local Codex data. [Local Codex memory](https://learn.chatgpt.com/docs/customization/memories) · [Computer History](https://learn.chatgpt.com/docs/customization/computer-history)

**Desktop and CLI.** Make memory and knowledge optional during export. Show the source, version, size, and missing references first, with content available on request. Recommend encryption when exporting memory. Before restore, show the existing destination state, collisions, and references to relink. Keep destination content by default. Report whether each item was included, restored, or verified as readable by Codex, and give the reason for any blocker.

**Acceptance criteria.** Create a synthetic source with a convention stored only in local memory, a long session with a compaction summary, and a link to an external knowledge document. Verify that a fresh chat recalls the convention without the prompt revealing it, the old session continues, and the knowledge link can be repaired. Test name collisions against a destination that already contains memory. Run these checks in an isolated Codex home using synthetic data.

## Baseline review findings

These findings describe baseline `2ac8698`. See the coverage table for current implementation and the development roadmap for current priorities.

| Priority | Finding and impact | Proposed change |
| --- | --- | --- |
| P0 | [Export](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src/export/useExportFlow.ts#L79) reread files at save time, and [restore](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src/App.tsx#L395) reopened the bundle by path at confirmation. Replacing the input between preview and confirmation could write different content. | Follow the [sync preview and invalidation checks](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src-tauri/src/migration/session_sync.rs#L140). Bind bundle content, selection, and destination to the plan. Show changes when a preview expires and request a fresh confirmation. Share the contract between desktop and CLI. |
| P0 | [Session verification](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src-tauri/src/migration/session_verification.rs#L55) read a session from a temporary Codex home with `thread/read`. This left provider setup, authentication, skills, tool connections, and the first resumed turn unchecked. | Report restored files, readable history, and resume prerequisites as distinct states. Check the Codex version, working directory, and visible dependencies. In integration tests, append a turn under the same session ID. [App Server history and resume](https://learn.chatgpt.com/docs/app-server) |
| P0 | [Project mapping](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src-tauri/src/migration/continuation.rs#L13) covered one Git project. With a selection spanning multiple projects, users found out at preview that some sessions would be archived only. | Flag missing project mappings during selection and offer a suggested project or archive-only handling. When sessions belong to several projects, suggest separate exports for native resume. |
| P0 | The [export manifest](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src-tauri/src/migration.rs#L457) listed selected files and Git scope. Selecting a repository included all history reachable from its current commit, which can contain sensitive material. Sessions and memory can also contain sensitive data. | Make history scope, encryption, unexpected sensitive items, and missing dependencies visible. Recommend encryption for a complete environment and let users refine the selection from the preview. |
| P1 | [Path rewriting](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src-tauri/src/migration.rs#L876) covered session working directories. Restored attachments could still be referenced by their original paths. | List attachment references per session. Relink supported local attachments and verify that they open on the receiving device. Flag unsupported reference types. |
| P1 | [Sync results](https://github.com/lee259/threadtote/blob/2ac8698fc83f2a1e4fc1a544b747b48193cd4cef/src/sync/SyncView.tsx#L256) showed conflicts, failed verification, and backup locations. Users had to remember their last restore directory and had no history or backup restore entry point. | Keep restore results accessible. Show the latest sync, conflicts, and backups for each restored environment, with actions to verify again or preview a rollback. |

## Desktop priorities

1. **Start from the project.** Offer a way to continue a project in the existing export flow. Suggest a Git repository from the session's working directory and let the user adjust the selection and include skills, instructions, and referenced files. Flag sessions that will be archived and show the reason during selection.
2. **Confirm the receiving workspace.** Offer a new restore directory or a link to an existing Git checkout. Show the session, destination, Git branch and changes, missing items, and encryption status in the preview. For an existing checkout, show the matching Git base and any conflicts. Keep destination changes by default.
3. **Give the user an action after restore.** Offer a resume command when Codex can read the history and actions for missing files, sign-in, and reconnection. Report file recovery, history reads, and a successful resumed turn as distinct states. Use the same statuses and reasons in the desktop app and CLI.

Start with one project that has uncommitted changes. A first-time user should be able to select a session, continue working in the receiving terminal, and find a way forward if blocked.

## Development roadmap

On December 4, 2026, a local ThreadTote CLI build and Codex CLI 0.174.0 passed the isolated migration retest on macOS arm64. The source directories were moved out of reach and the receiving environment used a fresh `HOME` and `CODEX_HOME`. Before the fix, the session's `/tmp` path and Git's `/private/tmp` path caused archive-only recovery. After re-exporting the same session with the fix, the actual model service appended a second turn under the original ID. The branch, staged and unstaged changes, selected untracked file, `AGENTS.md`, skill, and attachment relink all checked out. The resumed turn temporarily reused local authorization. The bundle carried no credentials. First sign-in on a separate device remains unverified.

The desktop app and CLI can link the primary workspace to an existing checkout at the same Git commit. The preview shows the target branch, matching commit, local changes, and isolated snapshot path. Changes to the checkout require a fresh preview before confirmation. In the isolated retest using the same bundle, Codex appended a turn under the original ID in the existing checkout. The destination index and conflicting files matched their original checksums, and the incoming changes were available in `project/` under the new restore folder.

On December 4, 2026, the native ThreadTote app on macOS arm64 used the system file dialogs to select a bundle, link an existing checkout, and restore it. Editing the target after preview invalidated the plan. Restore succeeded after a fresh preview, and the destination index and same-name files kept their original checksums. After reopening the restore folder, Codex verified one readable session with zero failures. The copied resume command pointed to the original session ID and linked checkout. The desktop check stopped after reading history and copying the command. Light and dark themes passed at 1100 × 800 and 720 × 560 after fixing a clipped English button label and removing the warning styling from the linked checkout.

The Codex reconnection and existing-restore work includes the dependency checklist, workspace-scoped session sync, optional merge of missing portable configuration, and sync history with rollback. A local isolated Codex test reinstalled a fixture plugin, discovered a fixture MCP tool, and detected a restored hook still awaiting trust. Cross-device authorization remains part of receiving-device verification.

| Order | Work | Acceptance criteria |
| --- | --- | --- |
| 1. Resume Codex on a second device | Use the existing isolated-directory flow to move one complete project between two devices. Fix blockers encountered during the move. | Take the source offline and use a different project path on the receiving device. Sign in there, open the same session ID in native Codex, and append a turn that uses a decision from the prior conversation with the user's actual model service. Check the branch, staged and unstaged changes, one explicitly selected untracked file, project `AGENTS.md`, one skill, and one supported attachment reference. |
| 2. Project-first Codex flow | Simplify project selection and restore results. Add a way to link an existing Git checkout alongside restoring into a new directory. | Run both paths with the same fixture. Preview the checkout match and planned writes. If new destination changes appear or the preview expires, stop and show the next action. Keep destination content when files or changes conflict. |
| 3. Native Claude Code resume | After both Codex steps pass, add the local CLI. Reuse the project migration flow, then verify project `CLAUDE.md` and a representative skill. | Open the original ID at a different path with `claude --resume` and append a turn using the existing history. Check instructions and skill discovery separately. Publish the tested client versions and platforms. |
| Later evaluation | Expand receiving-device verification for Codex reconnection. Evaluate OpenCode, other hosts, and cross-agent handoff as demand warrants. | Use the manual one-way update flow across two devices. Defer background bidirectional sync. |

Record the operating system, Codex version, ThreadTote version, restore path, and observed results on each device. Track readable history, native resume, and a turn with the actual model service separately. Base public claims on the release build and scenarios tested.

### Existing implementation and verification

Working environment migration is implemented in the desktop app and CLI. Both support isolated v1 and v2 memory restore, multiple Git workspaces, local attachment and Markdown links, selected knowledge files, and reviewed activation and rollback of portable settings, profiles, rules, and custom agents. Existing destination settings are kept on conflict. An isolated Codex run resumed two migrated sessions under their original IDs, verified the effective configuration and instructions, discovered the migrated skill and custom agent, and checked the migrated rule.

The resume flow has been implemented locally. The CLI uses `--apply PLAN_ID` for export and restore. The desktop app passes the approved plan automatically. For current Codex sessions using paginated history, ThreadTote generates a compatible restore copy from the original JSONL and rebinds local working directories. The bundle retains the original records. If a previously restored folder reports a working-directory mismatch, restore the original bundle into a new directory.

Earlier testing covered replacement of a bundle at the same path, changes to selected files or Git edits, and a changed restore destination. An isolated macOS app rejected a stale plan, refreshed the preview, and produced a resume command. With the real Codex CLI and a local test model provider, a session resumed from a different path kept its original ID and appended a new turn. The model request included previous conversation context. Sign-in on a separate device and production model providers still need testing on the receiving device.

## Agent support plan

Claude Code local session restore is implemented in the desktop app and CLI. On macOS with Claude Code 2.1.336 and a local test provider, a restored session opened at a different path under the original ID and appended a turn. The provider received the original conversation. A fresh session loaded the restored project and user instructions and discovered both a project skill and a user skill. A separate device and production account sign-in remain to be verified. Evaluate later hosts against demand and portability. Each row describes the migration path to test before declaring support.

| Order | Agent | Initial scope | Acceptance criteria |
| --- | --- | --- | --- |
| Local sessions implemented | Claude Code | Restore selected local sessions, Git workspaces, instructions, skills, project auto memory, and portable user preferences. Evaluate custom agents next. | Verify first sign-in and session continuation using the receiving device's model service. [Claude Code sessions](https://code.claude.com/docs/en/how-claude-code-works) |
| Later evaluation | OpenCode | Use the official session JSON export and import to bring selected sessions and map the project path on import. Evaluate configuration, agents, and skills after the session flow is verified. | Import into an isolated OpenCode instance. Check the imported history, the ID returned by OpenCode, and the mapped project, then append a turn through the native client. [OpenCode CLI commands](https://opencode.ai/docs/cli/commands/) |
| Later evaluation | Gemini CLI | Evaluate local session history and workspace association first. Then assess `GEMINI.md` and portable settings. | Show that a transferred local session appears in the intended project and can append a turn through `gemini --resume` on the receiving device. [Gemini CLI session management](https://geminicli.com/docs/cli/session-management/) |
| Later evaluation | Cursor | Evaluate the CLI and IDE separately. Inventory the workspace artifacts each client exposes and check for a supported way to export and import session data. | Report native resume support only after a transferred session opens and appends a turn on the receiving device. If the host exposes only readable material, evaluate it for cross-agent handoff. [Cursor CLI documentation](https://cursor.com/docs/cli/using) |

Use the same inventory, preview, and restore flow in the desktop app and CLI. Show which Agent owns a bundle and which items can resume, can be kept as originals, or need attention. Each Agent owns session discovery, configuration parsing, workspace mapping, and its native resume operation. The two agents share bundle storage, encryption, integrity checks, write plans, and reports. Claude Code uses format 4 for standard bundles, format 5 for user Markdown library files, and format 6 when staged MCP configuration is included. Existing Codex bundles in formats 1–3 remain readable.

Evaluate handoff between Codex and Claude Code as demand warrants after both native flows pass. Prepare selected task notes, working changes, and attachments for a new session in the receiving Agent. Verify that it can continue the task in the new workspace using those materials.

## Later full-environment verification

Use a representative Codex environment with two Git workspaces, a long session, an external skill, memory, rules, an MCP server, and a hook. On a clean receiving device, check each asset the user selected and report whether it was restored and usable, preserved as an original, needs reconnection or re-enabling, or is unsupported. Use that inventory and observable checks for each important asset to measure coverage. Track sign-in and destination permissions as prerequisites.

### Historical baseline tests

The following tests ran against baseline `2ac8698`. The frontend passed 20 tests. The Rust suite passed 16 tests in each configuration, with desktop and CLI enabled together and with the standalone CLI.

- A synthetic bundle contained sessions from two projects. The session from the selected Git project produced a resume command. The other was archived. Skills, `AGENTS.md`, and attachments were restored as files. Memory, hooks, custom agents, and runtime configuration were outside the inventory.
- A preview listed file A. After the bundle at the same path was replaced with one containing only file B, confirming the old preview restored B.
- An isolated macOS Tauri instance reached the resume action after preview, confirmation, and verification. File picker results were preset, and the test used a real bundle and Codex App Server. The layout had no page-wide horizontal overflow at 720 CSS pixels. The baseline test did not cover switching devices, reauthorization, or a new model turn.
