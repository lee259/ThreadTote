# ThreadTote

English · [简体中文](README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/lee259/ThreadTote?style=flat-square)](https://github.com/lee259/ThreadTote/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-555?style=flat-square)](https://github.com/lee259/ThreadTote/releases/latest)

**Sync and migrate your Codex & Claude Code workspace across machines — locally and end-to-end encrypted.**

Leave a task mid-flight on your work Mac and pick up the exact session on your home PC or new laptop. ThreadTote keeps your sessions, Git workspaces with uncommitted changes, skills, memories, rules, and MCP/plugin checklists in sync — via your own **Private Git repo**, **Shared folder (iCloud / Syncthing / NAS)**, or **offline `.zip` / `.age` bundles**. Zero third-party cloud.

**[Download for macOS (Apple Silicon)](https://github.com/lee259/ThreadTote/releases/download/v0.4.15/ThreadTote-0.4.15-macos-arm64.dmg)** · **[Download for Windows (x64)](https://github.com/lee259/ThreadTote/releases/download/v0.4.15/ThreadTote-0.4.15-windows-x64-setup.exe)** · **[All releases & CLI](https://github.com/lee259/ThreadTote/releases/latest)**

[Why ThreadTote](#why-threadtote) · [CLI & Auto-sync quick start](#cli--auto-sync-quick-start) · [Desktop quick start](#desktop-quick-start) · [Use the Skill in your agent](#use-the-skill-in-your-agent)

![Export a session with its workspace, restore the bundle, and copy the resume command](docs/brand/threadtote-session-handoff-en.gif)

## Why ThreadTote

- **Private, incremental auto-sync across devices**: Sync sessions, memories, guidance, plans, and config over your own **Private Git repository** or **Shared folder** (iCloud Drive / Syncthing / NAS). Supports optional per-file `age` encryption (unchanged files are never re-encrypted), native OS background schedulers (`launchd` / Task Scheduler / `systemd`), Agent `Stop` hook auto-push, and safe conflict preservation with one-click resolution.
- **Full-fidelity machine migration**: Bundle active & archived sessions (including zstd-compressed Codex `.jsonl.zst`), Git branches with staged/unstaged changes, skills, memories, rules, slash commands, subagents, and MCP/plugin reconnect checklists — then resume the original session ID on the destination machine.
- **Desktop app + CLI + TUI + Agent Skill**: One shared Rust core powers the native Tauri v2 desktop app (light/dark themes, English & 简体中文), interactive `threadtote tui`, JSON-scriptable CLI, and an installable Agent Skill.
- **Local lifecycle hooks**: Run custom scripts on `pre_export`, `post_export`, `pre_restore`, `post_restore`, `pre_sync`, `post_sync`, `on_conflict`, and `on_error` via `~/.config/threadtote/hooks.toml`.

## What gets synced & migrated

| Asset | Codex | Claude Code |
| --- | :---: | :---: |
| Sessions & archived sessions (`.jsonl` & `.jsonl.zst`) | Yes | Yes |
| Git workspaces (branch, reachable history, staged & unstaged changes) | Yes | Yes |
| Skills, user rules (`AGENTS.md` / `CLAUDE.md`), prompts & slash commands | Yes | Yes |
| Local memories & project auto-memory | Yes | Yes |
| Artifacts, plans & subagents | Yes | Yes |
| Portable config & MCP / Plugin / Hook reconnect checklist | Yes | Yes |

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
# 1. Point ThreadTote at a private Git repo (or --transport folder --folder ~/iCloud/threadtote)
threadtote auto-sync init --transport git --repo git@github.com:you/my-agent-sync.git
threadtote auto-sync test

# 2. Run incremental push & pull now
threadtote auto-sync run
# Inspect sync files or push only the Agent files in an export-set selection
threadtote auto-sync status --files
threadtote auto-sync push-selection --selection selections.json

# Remote copies are retained until you confirm the removal preview
threadtote auto-sync preview-removals
threadtote auto-sync run --push-only --apply-removals PLAN_ID

# 3. Optional: install native OS background schedule + Agent Stop hooks
threadtote auto-sync scheduler install
threadtote auto-sync install-codex-hook
threadtote auto-sync install-claude-hook
```

Files over 64 MiB are synced in parts up to a source size of 256 MiB. Upgrade both devices to a build that supports chunked sync before receiving these files.

For scripts, use `threadtote inventory`, `threadtote export` / `threadtote restore` (preview first, then `--apply PLAN_ID`), and `threadtote verify RESTORED_FOLDER`. All commands output JSON. [Copyable CLI examples](docs/user-guide.md#cli-quick-start) · [Build from source](docs/user-guide.md#build-from-source)

## Desktop quick start

Install ThreadTote on both computers (and Git if you’re moving Git workspaces):

1. **Daily multi-device sync.** Open **Settings → Auto-sync**, choose **Private Git repository** or **Shared folder**, click **Test connection**, and enable the background schedule or Agent Stop hooks.
2. **Offline machine migration.** Select sessions, Git workspaces, skills, and memories in **Export**, preview and save a `.zip` (or `age`-encrypted `.age`) bundle, then open it under **Import** on the new computer.
3. **Pick up your session.** Copy the generated resume command and run it in a terminal on the receiving machine.

[macOS first launch](docs/user-guide.md#install)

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
