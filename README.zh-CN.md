# ThreadTote

[English](README.md) · 简体中文

**换台电脑，接着做 Agent 没做完的任务。**

把 Codex 或 Claude Code 的会话、Git 工作区和未提交改动一起搬到新电脑。迁移包在本地生成，也可以带上选中的 Skill 和记忆。

**[下载 macOS 版（Apple Silicon）](https://github.com/lee259/ThreadTote/releases/download/v0.4.8/ThreadTote-0.4.8-macos-arm64.dmg)** · **[下载 Windows 版（x64）](https://github.com/lee259/ThreadTote/releases/download/v0.4.8/ThreadTote-0.4.8-windows-x64-setup.exe)** · **[全部发行版与跨平台 CLI（macOS / Windows / Linux）](https://github.com/lee259/ThreadTote/releases/latest)**

[CLI 快速上手](#cli-快速上手) · [在 Agent 中使用 Skill](#在-agent-中使用-skill) · [桌面端快速上手](#桌面端快速上手)

![导出会话及其工作区，在新电脑恢复并复制续接命令](docs/brand/threadtote-session-handoff-zh.gif)

## CLI 快速上手

独立 CLI 支持 **macOS（Apple Silicon）**、**Windows（x64）** 和 **Linux（x64）**。

在 macOS（Apple Silicon）上可通过 Homebrew 安装并打开交互式终端菜单：

```sh
brew install lee259/threadtote/threadtote
threadtote tui
```

在 **Windows（x64）** 和 **Linux（x64）**（或不使用 Homebrew 的 macOS）上，请前往 [GitHub Releases](https://github.com/lee259/ThreadTote/releases/latest) 下载对应压缩包（`threadtote-*-windows-x64.zip`、`threadtote-*-linux-x64.tar.gz` 或 `threadtote-*-macos-arm64.tar.gz`），解压后加入 `PATH` 并运行 `threadtote tui`。

在旧设备的终端菜单中选择「导出搬家包」，在新设备选择「导入搬家包」。Codex 和 Claude Code 可以一次导出成一个包。macOS 上也可以运行 `threadtote open move.zip`，把本机搬家包交给已安装的桌面端。

写脚本时，用 `threadtote inventory` 找会话，用 `threadtote export` 和 `threadtote restore` 预览，再带上预览返回的 `--apply PLAN_ID` 执行写入。恢复后运行 `threadtote verify RESTORED_FOLDER`，查看符合条件的会话及续接命令。这些命令输出 JSON。[可复制的 CLI 示例](docs/user-guide.zh-CN.md#cli-快速上手) · [从源码构建](docs/user-guide.zh-CN.md#开发与构建)

## 在 Agent 中使用 Skill

先在 Agent 运行的设备上安装 CLI，再用 GitHub CLI 在你想使用的项目目录里安装 [ThreadTote Skill](skills/threadtote/SKILL.md)。

```sh
gh skill install lee259/ThreadTote threadtote --agent codex --scope project
```

Claude Code 把参数换成 `--agent claude-code`。在 Codex 里可以直接说：

> $threadtote 帮我把这个 Git 项目的 Codex 会话和工作区打包，先给我看预览。

在新设备上，让 Agent 预览把收到的 ZIP 恢复到新目录。Skill 会引导 Agent 选会话和工作区、在写入前展示预览，并在恢复后找到续接命令。[Skill 与桌面端交接](docs/user-guide.zh-CN.md#在-codex-中使用-cli)

## 桌面端快速上手

两台电脑都装好 ThreadTote，新电脑装好你用的 Agent。搬 Git 项目时，两台电脑都需要 Git。中文界面可在 **Settings → Language** 切换。

1. **旧电脑导出。** 在 ThreadTote 里选中会话和对应的 Git 工作区，预览后保存 ZIP。
2. **新电脑导入。** 用 ThreadTote 打开 ZIP，选一个新目录，预览后确认恢复。
3. **接着上次的会话做。** 复制续用命令，到新电脑的终端运行。Codex 会话先点「用 Codex 验证」。按 Agent 的提示登录。

[macOS 首次打开](docs/user-guide.zh-CN.md#macos-首次打开)

[使用手册](docs/user-guide.zh-CN.md) · [产品路线图](docs/roadmap.zh-CN.md) · [MIT 许可证](LICENSE)
