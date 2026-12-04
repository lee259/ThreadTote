# ThreadTote

English · [简体中文](README.zh-CN.md)

**Move your Codex session and Git workspace to another device, then pick up where you left off.** ThreadTote bundles selected sessions, skills, attachments, and one Git workspace. It runs locally as a desktop app or a scriptable CLI.

[Download the macOS preview](https://github.com/lee259/threadtote/releases) · [Report an issue](https://github.com/lee259/threadtote/issues)

## macOS screenshots

The desktop app is shown with demo data. Sessions are grouped by project on the export screen.

![Export workspace showing Codex sessions grouped by project](docs/screenshots/sessions.png)

<details>
<summary>Restore and resume a session</summary>

![Restore results showing a verified Codex session and its resume command](docs/screenshots/resume.png)

</details>

<details>
<summary>Language and appearance settings</summary>

![Settings showing language and appearance controls](docs/screenshots/settings.png)

</details>

## What moves

- **Codex sessions.** Preview the first message before selecting a session. If the destination can map the working directory, you can verify the restored history with Codex and copy a resume command. Sessions without a mapping are preserved as originals.
- **Git workspace.** Bring the current commit and its reachable history, branch name, staged and unstaged changes, and explicitly selected untracked files.
- **Skills and files.** Select shared skills, user-level `AGENTS.md`, attachments, and generated files. Use a ZIP bundle or encrypt it with the receiving device's age public key.
- **Follow-up sessions.** Update an existing restore folder manually. The tool backs up a session before advancing it and keeps the destination's history when both sides have diverged.

## Install

The preview download supports **macOS on Apple Silicon (arm64)**. The desktop app and CLI use the same bundle format and can open each other's bundles.

| Download | Install |
| --- | --- |
| `AgentMove-0.1.0-macos-arm64.dmg` | Open the image and drag the app into Applications. In the original preview, the app is named **Agent 搬家**. |
| `agent-move-0.1.0-macos-arm64.tar.gz` | Extract it and run `./agent-move --version`, or move the executable somewhere on your `PATH`. |

The current source defaults to English and offers Simplified Chinese under **Settings → Language**. The original `v0.1.0` preview uses the old app name and the `agent-move` command. Build from source to use the `threadtote` commands below.

Download from this repository and compare each file's `shasum -a 256` output with `SHA256SUMS`. The preview binaries have ad hoc signatures and are not notarized. If macOS blocks a trusted, checksum-matched download because it cannot verify the developer, see [Apple's first-launch instructions](https://support.apple.com/en-us/102445) or build from source. Desktop binaries do not require Node.js or Rust. Git is needed to move a repository, and Codex CLI is needed to verify and resume a session.

## Move your workspace

1. On the source device, open **Export workspace**, select the items, and choose **Preview export**. Include the Git project if you want to resume sessions that worked inside it.
2. Save the migration bundle. ZIP contents, including conversation text and Git history, can be read by anyone with the file. For sensitive data, generate a receiving key on the destination, give its public key to the source, and export an encrypted `.age` bundle.
3. On the destination device, choose the bundle and a new folder under **Restore bundle**. Review the preview, then confirm the restore.
4. Open the restored project or choose **Verify with Codex**, then copy the resume command for the session you want.

The restore uses a separate `CODEX_HOME`. Follow any sign-in prompts in that environment and configure a Git remote if you need to push. Existing Codex homes are not merged. Attachment references are not rewritten. Extra branches, worktrees, submodules, and other agent runtimes are outside the current scope.

## Use the CLI

```sh
threadtote inventory
threadtote export --skill my-skill
threadtote export --skill my-skill --apply --output move.zip
threadtote restore move.zip --dest restored
threadtote restore move.zip --dest restored --apply
threadtote verify restored
```

Use repeatable `--session`, `--artifact`, or `--skill` flags to select items. `--project` takes a Git workspace root. `--project-file` takes a relative path to an untracked file in that workspace. Use `--guidance` to include the user-level `AGENTS.md`. For encryption, use `keygen --identity migration.key`, pass its public key with `export --recipient`, and use `restore --identity` on the receiving device.

Commands produce JSON. Export previews include `session_plan` with archive-only items and suggested project paths where available. Restore returns the project location and `continue_command`. Successful verification returns `verified[].resume_command`. Exit code 3 means a verification or sync step reported a failure while still returning a JSON report.

To bring later history to an existing restore, export the relevant sessions again. In the app, open **Sync sessions** and preview the change, or run:

```sh
threadtote sync next.zip --dest restored
threadtote sync next.zip --dest restored --apply PLAN_ID
```

Use the `plan_id` from the preview and close any Codex instance using the destination before applying. For an encrypted bundle, pass `--identity`.

## Build from source

Desktop builds require Node.js, pnpm, Rust, and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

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

[MIT License](LICENSE)
