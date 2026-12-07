# ThreadTote

English · [简体中文](README.zh-CN.md)

**Switch computers. Pick up the coding task you left open.**

Move your Codex or Claude Code session with its Git workspace and uncommitted changes. ThreadTote bundles everything locally. You can also include skills and memory.

**[Download for macOS (Apple Silicon)](https://github.com/lee259/ThreadTote/releases/download/v0.3.2/ThreadTote-0.3.2-macos-arm64.dmg)** · **[Download for Windows (x64)](https://github.com/lee259/ThreadTote/releases/download/v0.3.2/ThreadTote-0.3.2-windows-x64-setup.exe)**

## Desktop quick start

Install ThreadTote on both computers and the agent you use on the new computer. Install Git on both if you’re moving a Git workspace.

1. **Old computer · Export.** Select your session and its Git workspace in ThreadTote. Preview the contents and save the ZIP.
2. **New computer · Import.** Open the ZIP in ThreadTote, choose a new folder, and preview and confirm the restore.
3. **Pick up your session.** Copy the session’s resume command and run it in a terminal on the new computer. For Codex, click **Verify with Codex** first. Sign in to your agent if prompted.

![Export a session with its workspace, restore the bundle, and copy the resume command](docs/brand/threadtote-session-handoff-en.gif)

[Step-by-step guide for v0.3.2](https://github.com/lee259/ThreadTote/tree/v0.3.2#desktop-quick-start) · [macOS first launch](docs/user-guide.md#install)

## CLI and more

- **CLI on Apple Silicon Macs:** `brew install lee259/threadtote/threadtote`. [CLI commands](docs/user-guide.md#cli-quick-start)
- **Current source build:** Export Codex and Claude Code together in one bundle. Run `threadtote tui` for the interactive terminal interface. [Build from source](docs/user-guide.md#build-from-source)
- **More ways to migrate:** Encryption, linking an existing checkout, syncing sessions and using the ThreadTote skill. [User guide](docs/user-guide.md)

[Product roadmap](docs/roadmap.md) · [MIT License](LICENSE)
