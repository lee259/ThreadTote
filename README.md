# ThreadTote

English · [简体中文](README.zh-CN.md)

**Switch computers. Pick up the coding task you left open.**

Move your Codex or Claude Code session with its Git workspace and uncommitted changes. ThreadTote bundles everything locally. You can also include skills and memory.

**[Download for macOS (Apple Silicon)](https://github.com/lee259/ThreadTote/releases/download/v0.4.10/ThreadTote-0.4.10-macos-arm64.dmg)** · **[Download for Windows (x64)](https://github.com/lee259/ThreadTote/releases/download/v0.4.10/ThreadTote-0.4.10-windows-x64-setup.exe)** · **[All releases & CLI (macOS / Windows / Linux)](https://github.com/lee259/ThreadTote/releases/latest)**

[CLI quick start](#cli-quick-start) · [Use the Skill in your agent](#use-the-skill-in-your-agent) · [Desktop quick start](#desktop-quick-start)

![Export a session with its workspace, restore the bundle, and copy the resume command](docs/brand/threadtote-session-handoff-en.gif)

## CLI quick start

Install the standalone CLI with one command, then run `threadtote tui`:

**macOS (Apple Silicon) & Linux (x64):**

```sh
curl -fsSL https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.sh | sh
```

**Windows (PowerShell, x64):**

```powershell
irm https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.ps1 | iex
```

On macOS, you can also install via Homebrew: `brew install lee259/threadtote/threadtote`.

Choose **Export a bundle** on the old device, then **Import a bundle** on the new one. The terminal menu supports Codex and Claude Code, including a single bundle for both. On macOS, run `threadtote open move.zip` to hand a local bundle to the installed desktop app.

For scripts, run `threadtote inventory` to find sessions, `threadtote export` and `threadtote restore` to preview, and repeat with the returned `--apply PLAN_ID` to write. Run `threadtote verify RESTORED_FOLDER` after restoring to find resume commands for eligible sessions. The commands return JSON. [Copyable CLI examples](docs/user-guide.md#cli-quick-start) · [Build from source](docs/user-guide.md#build-from-source)

## Use the Skill in your agent

Install the CLI on the device where your agent will run it. With GitHub CLI, install the [ThreadTote Skill](skills/threadtote/SKILL.md) from the project directory where you want to use it:

```sh
gh skill install lee259/ThreadTote threadtote --agent codex --scope project
```

For Claude Code, use `--agent claude-code`. In Codex, try:

> $threadtote Export this Git project's Codex session and workspace. Show me the preview first.

On the receiving device, ask the agent to preview restoring the transferred ZIP to a new folder. The Skill guides the agent through selecting the session and workspace, showing the preview before writing, and finding the resume command. [Skill and desktop handoff](docs/user-guide.md#use-the-cli-with-codex)

## Desktop quick start

Install ThreadTote on both computers and the agent you use on the new computer. Install Git on both if you’re moving a Git workspace.

1. **Old computer · Export.** Select your session and its Git workspace in ThreadTote. Preview the contents and save the ZIP.
2. **New computer · Import.** Open the ZIP in ThreadTote, choose a new folder, and preview and confirm the restore.
3. **Pick up your session.** Copy the session’s resume command and run it in a terminal on the new computer. For Codex, click **Verify with Codex** first. Sign in to your agent if prompted.

[macOS first launch](docs/user-guide.md#install)

[User guide](docs/user-guide.md) · [Product roadmap](docs/roadmap.md) · [MIT License](LICENSE)
