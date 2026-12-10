# ThreadTote

[English](README.md) · 简体中文

[![Release](https://img.shields.io/github/v/release/lee259/ThreadTote?style=flat-square)](https://github.com/lee259/ThreadTote/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-555?style=flat-square)](https://github.com/lee259/ThreadTote/releases/latest)

**在多台电脑之间，本地加密同步与迁移你的 Codex / Claude Code 工作环境。**

公司在 Mac 上写到一半的任务，回家换台电脑接着原会话继续做。ThreadTote 可以把会话、Git 工作区（含未提交改动）、Skills、记忆、规则和 MCP/插件清单统一打包搬家，或通过你自己的 **私有 Git 仓库 / 共享目录（iCloud、Syncthing、NAS）** 逐文件增量自动同步——支持 `age` 端到端加密，全程不经过任何第三方云服务。

**[下载 macOS 版（Apple Silicon）](https://github.com/lee259/ThreadTote/releases/download/v0.4.13/ThreadTote-0.4.13-macos-arm64.dmg)** · **[下载 Windows 版（x64）](https://github.com/lee259/ThreadTote/releases/download/v0.4.13/ThreadTote-0.4.13-windows-x64-setup.exe)** · **[全部发行版与跨平台 CLI](https://github.com/lee259/ThreadTote/releases/latest)**

[核心特性](#核心特性) · [CLI 与自动同步快速上手](#cli-与自动同步快速上手) · [桌面端快速上手](#桌面端快速上手) · [在 Agent 中使用 Skill](#在-agent-中使用-skill)

![导出会话及其工作区，在新电脑恢复并复制续接命令](docs/brand/threadtote-session-handoff-zh.gif)

## 核心特性

- **双机私密增量自动同步（无第三方云）**：基于你自己的 **私有 Git 仓库** 或 **共享目录（iCloud / Syncthing / NAS）** 逐文件增量同步会话、记忆、规则、Plans 与配置；可选逐文件 `age` 端到端加密（未变动文件零重写），支持系统原生后台定时服务（macOS `launchd` / Windows 计划任务 / Linux `systemd`）、Codex & Claude Code 对话结束自动触发同步，以及分叉冲突保护与一键解决。
- **完整换机迁移与原会话续接**：支持活跃与归档会话（完整兼容新版 Codex `.jsonl.zst` 压缩会话）、Git 分支与暂存/未暂存改动、Skills、记忆、规则、Slash Commands、Subagents 及 MCP/插件重连清单，恢复后在新电脑直接续接原会话 ID。
- **桌面端 + CLI + TUI + Agent Skill 四端同源**：一套 Rust 核心同时驱动原生 Tauri v2 桌面端（浅色/深色主题、中英文双语）、交互式终端 `threadtote tui`、可脚本化 JSON CLI 以及可安装的 Agent Skill。
- **本机生命周期 Hooks**：通过 `~/.config/threadtote/hooks.toml` 在 `pre_export`、`post_export`、`pre_restore`、`post_restore`、`pre_sync`、`post_sync`、`on_conflict`、`on_error` 节点挂接自定义脚本。

## 支持同步与迁移的内容

| 资产类型 | Codex | Claude Code |
| --- | :---: | :---: |
| 会话与归档会话（`.jsonl` 与 `.jsonl.zst`） | 支持 | 支持 |
| Git 工作区（分支、可达提交历史、暂存与未暂存改动） | 支持 | 支持 |
| Skills、用户规则（`AGENTS.md` / `CLAUDE.md`）、Prompts / Slash Commands | 支持 | 支持 |
| 本地跨会话记忆与项目自动记忆 | 支持 | 支持 |
| 产物附件、Plans 与自定义 Subagents | 支持 | 支持 |
| 可移植运行配置与 MCP / 插件 / Hook 重连清单 | 支持 | 支持 |

## CLI 与自动同步快速上手

一行命令安装独立 CLI（自动校验 `SHA256SUMS` 并配置路径）：

**macOS（Apple Silicon）与 Linux（x64）：**

```sh
curl -fsSL https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.sh | sh
```

**Windows（PowerShell，x64）：**

```powershell
irm https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.ps1 | iex
```

macOS 也可以通过 Homebrew 安装：`brew install lee259/threadtote/threadtote`。后续随时运行 `threadtote update` 一键自更新。

### 交互式终端菜单（导出 / 导入 / 同步）

```sh
threadtote tui
```

在旧设备选择「导出搬家包」，在新设备选择「导入搬家包」，Codex 与 Claude Code 可一次打包。macOS 上可运行 `threadtote open move.zip` 直接交给桌面端打开。

### 配置多设备自动同步

```sh
# 1. 绑定私有 Git 仓库（或共享目录：--transport folder --folder ~/iCloud/threadtote）
threadtote auto-sync init --transport git --repo git@github.com:you/my-agent-sync.git
threadtote auto-sync test

# 2. 立即执行一次增量推送与拉取
threadtote auto-sync run
# 检查逐文件状态，或仅把迁移包清单中的 Agent 文件推送到同步目标
threadtote auto-sync status --files
threadtote auto-sync push-selection --selection selections.json

# 待移除的远端副本会保留，明确确认后再应用预览中的 plan_id
threadtote auto-sync preview-removals
threadtote auto-sync run --push-only --apply-removals PLAN_ID

# 3. 可选：安装系统后台定时服务 + Agent 对话结束自动触发 Hook
threadtote auto-sync scheduler install
threadtote auto-sync install-codex-hook
threadtote auto-sync install-claude-hook
```

超过 64 MiB 的文件会分片同步，单个源文件上限为 256 MiB。接收这类文件前，请把两台设备都升级到支持分片的版本。

脚本自动化可使用 `threadtote inventory`、`threadtote export` / `threadtote restore`（先预览再带 `--apply PLAN_ID` 写入）以及 `threadtote verify RESTORED_FOLDER`，全部输出标准 JSON。[可复制的 CLI 示例](docs/user-guide.zh-CN.md#cli-快速上手) · [从源码构建](docs/user-guide.zh-CN.md#开发与构建)

## 桌面端快速上手

两台电脑都安装 ThreadTote（搬运 Git 项目需本机已装 Git；中文界面可在 **Settings → Language** 切换）：

1. **日常双机自动同步。** 打开 **设置 → 自动同步**，填入私有 Git 仓库或共享目录，点「测试连接」，按需开启系统后台定时任务或一键安装 Agent 自动触发 Hook。
2. **离线打包搬家。** 在「导出」页勾选会话、Git 工作区、Skills 与记忆，预览后保存 `.zip` 或 `age` 加密包，到新电脑「导入」页一键恢复。
3. **接着上次的会话做。** 复制生成的续接命令在终端运行即可回到原对话继续推进。

[macOS 首次打开说明](docs/user-guide.zh-CN.md#macos-首次打开)

## 在 Agent 中使用 Skill

安装 CLI 后，用 GitHub CLI 在项目目录里安装 [ThreadTote Skill](skills/threadtote/SKILL.md)：

```sh
gh skill install lee259/ThreadTote threadtote --agent codex --scope project
```

Claude Code 把参数换成 `--agent claude-code`。之后直接对 Agent 说：

> $threadtote 帮我把这个 Git 项目的 Codex 会话和工作区打包，先给我看预览。

[Skill 与桌面端交接](docs/user-guide.zh-CN.md#在-codex-中使用-cli)

---

[使用手册](docs/user-guide.zh-CN.md) · [产品路线图](docs/roadmap.zh-CN.md) · [MIT 许可证](LICENSE)
