# ThreadTote

English · [简体中文](README.zh-CN.md)

**Move your Codex or Claude Code session to another computer, with the Git changes you still have in progress.**

ThreadTote bundles the selected conversation and its workspace so you can pick up the same task on the receiving computer. If you switch computers regularly, you can also sync sessions and settings through a private Git repository or shared folder you choose.

**[Download for macOS (Apple Silicon)](https://github.com/lee259/ThreadTote/releases/download/v0.4.24/ThreadTote-0.4.24-macos-arm64.dmg)** · **[Download for Windows (x64)](https://github.com/lee259/ThreadTote/releases/download/v0.4.24/ThreadTote-0.4.24-windows-x64-setup.exe)** · [Linux CLI (x64)](docs/user-guide.md#install) · [All releases](https://github.com/lee259/ThreadTote/releases/latest)

![ThreadTote desktop demo: preview a session and its Git workspace, restore the bundle, and copy the resume command](docs/brand/threadtote-session-handoff-en.gif)

[Try it on one computer](#desktop-quick-start) · [Set up daily sync](docs/user-guide.md#daily-device-sync) · [CLI](#cli--auto-sync-quick-start) · [Agent Skill](#use-the-skill-in-your-agent)

## Desktop quick start

With Git installed, choose a session from a small Git project with a change you haven’t committed. You can try the export and restore flow on one computer using a new destination folder.

1. In **Export**, select the session and its Git workspace. Review the preview and save a ZIP bundle.
2. In **Import**, open the bundle, choose a new folder, and confirm the preview. Open the restored workspace and run `git status --short` to see the changes that came with it.
3. To continue the conversation, copy the session's resume command from the result. Run it with the matching agent installed and sign in when prompted.

[macOS first launch](docs/user-guide.md#install) · [Desktop walkthrough](docs/user-guide.md#desktop-quick-start)

## Why ThreadTote

| When you need to | Use |
| --- | --- |
| **Move an unfinished project** | Bundle the session with its Git branch, reachable history, staged and unstaged changes, and selected untracked files. Restore it into a new folder or link a compatible checkout. |
| **Keep two computers in step** | Sync sessions, Skills, memory, rules, and supported settings incrementally through your own private Git repository or shared folder. Enable background runs, Agent Stop hooks, or per-file `age` encryption as needed. |
| **Carry over your agent setup** | Include selected Skills, rules, memories, and portable settings in the bundle. Use the reconnect checklist to set up MCP servers, plugins, and hooks on the destination. |

Use [workspace sync and recovery](docs/user-guide.md#workspace-sync-and-recovery) to match local repositories, choose missing projects to clone and optionally share uncommitted changes.

## What gets synced & migrated

The export preview shows the selected files and identifies sessions that will be kept as archives. To resume a session, include or link its working directory. For an encrypted migration bundle, use the receiving device's `age` public key.

[Migration coverage](docs/user-guide.md#what-moves) · [Claude Code restore notes](docs/user-guide.md#resume-a-claude-code-session) · [Daily sync guide](docs/user-guide.md#daily-device-sync)

## CLI & Auto-sync quick start

Install the standalone CLI with one command (verifies `SHA256SUMS` automatically):

**macOS (Apple Silicon) & Linux (x64):**

```sh
curl -fsSL https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.sh | sh
```

**Windows (PowerShell, x64):**

```powershell
irm https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.ps1 | iex
```

On macOS, Homebrew is also available: `brew install lee259/threadtote/threadtote`. Update anytime with `threadtote update`.

### Interactive TUI (export, import, sync)

```sh
threadtote tui
```

Choose **Export a bundle** on the old device, then **Import a bundle** on the new one. Codex and Claude Code can be exported together in a single bundle. On macOS, run `threadtote open move.zip` to hand a local bundle directly to the desktop app.

### Set up automatic cross-device sync

```sh
threadtote auto-sync init --transport git --repo git@github.com:you/my-agent-sync.git
threadtote auto-sync test
threadtote auto-sync run
threadtote auto-sync status --files
```

For folder sync, background scheduling, or removal previews, see the [daily sync guide](docs/user-guide.md#daily-device-sync).

<details>
<summary>More sync commands</summary>

Pass an export-set selection JSON to push selected files. Use the plan ID from the removal preview to confirm the listed removals. The scheduler and Stop hooks are optional.

```sh
threadtote auto-sync push-selection --selection selections.json
threadtote auto-sync preview-removals
threadtote auto-sync run --push-only --apply-removals PLAN_ID
threadtote auto-sync scheduler install
threadtote auto-sync install-codex-hook
threadtote auto-sync install-claude-hook
```

</details>

Files over 64 MiB are synced in parts up to a source size of 256 MiB. Upgrade both devices to a build that supports chunked sync before receiving these files.

For scripts, use `threadtote inventory`, `threadtote export` / `threadtote restore` (preview first, then `--apply PLAN_ID`), and `threadtote verify RESTORED_FOLDER`. All commands output JSON. [Copyable CLI examples](docs/user-guide.md#cli-quick-start) · [Build from source](docs/user-guide.md#build-from-source)

## Use the Skill in your agent

Install the CLI, then install the [ThreadTote Skill](skills/threadtote/SKILL.md) with GitHub CLI:

```sh
gh skill install lee259/ThreadTote threadtote --agent codex --scope project
```

For Claude Code, use `--agent claude-code`. Then ask your agent directly:

> $threadtote Export this Git project's Codex session and workspace. Show me the preview first.

[Skill and desktop handoff](docs/user-guide.md#use-the-cli-with-codex)

---

[User guide](docs/user-guide.md) · [Product roadmap](docs/roadmap.md) · [MIT License](LICENSE)
