# ThreadTote

[English](README.md) · 简体中文

**换台电脑，接着原来的 Codex 或 Claude Code 会话做，没提交的 Git 改动也能带走。**

ThreadTote 把选中的对话和项目工作区一起打包，到另一台电脑恢复后继续同一个任务。经常在两台电脑之间切换，也可以用自己的私有 Git 仓库或共享目录增量同步会话和设置。

**[下载 macOS 版（Apple Silicon）](https://github.com/lee259/ThreadTote/releases/download/v0.4.19/ThreadTote-0.4.19-macos-arm64.dmg)** · **[下载 Windows 版（x64）](https://github.com/lee259/ThreadTote/releases/download/v0.4.19/ThreadTote-0.4.19-windows-x64-setup.exe)** · [Linux CLI（x64）](docs/user-guide.zh-CN.md#安装) · [全部发行版](https://github.com/lee259/ThreadTote/releases/latest)

![ThreadTote 桌面演示：预览会话及其 Git 工作区、恢复迁移包，然后复制续接命令](docs/brand/threadtote-session-handoff-zh.gif)

[一台电脑就能试](#桌面端快速上手) · [配置日常同步](docs/user-guide.zh-CN.md#日常双机同步) · [CLI](#cli-与自动同步快速上手) · [Agent Skill](#在-agent-中使用-skill)

## 桌面端快速上手

装好 Git 后，找一个有未提交改动的小项目，选一条会话。在同一台电脑上恢复到新目录，就能试一遍导出和导入。

1. 打开「导出」，勾选会话及其 Git 工作区，核对预览，保存 ZIP 包。
2. 打开「导入」，选中迁移包和新的恢复目录，预览后确认。在恢复的工作区运行 `git status --short`，就能看到随包带过来的改动。
3. 想接着聊时，从恢复结果复制该会话的续接命令，在装好对应 Agent 的终端执行，按提示登录。

[macOS 首次打开说明](docs/user-guide.zh-CN.md#macos-首次打开) · [桌面操作详解](docs/user-guide.zh-CN.md#桌面端快速上手)

## 核心特性

| 你遇到的场景 | ThreadTote 怎么处理 |
| --- | --- |
| **做到一半要换电脑** | 会话连同 Git 分支、可达提交历史、已暂存和未暂存改动、选中的未跟踪文件一起打包。可恢复到新目录，也可以关联兼容的已有仓库。 |
| **每天在两台电脑之间切换** | 通过自己的私有 Git 仓库或共享目录增量同步会话、Skills、记忆、规则和受支持的设置。按需开启后台同步、Agent Stop Hook 或逐文件 `age` 加密。 |
| **还想带走 Agent 的工作习惯** | 选中的 Skills、规则、记忆和便携设置可以随包迁移。在接收端按重连清单配置 MCP、插件和 Hooks。 |

## 支持同步与迁移的内容

导出预览会列出选中的文件和仅归档的会话。需要续接的会话应包含工作目录，或在接收端关联对应工作区。需要加密的迁移包可使用接收端的 `age` 公钥。

[恢复范围](docs/user-guide.zh-CN.md#codex-恢复范围) · [Claude Code 续接说明](docs/user-guide.zh-CN.md#续接-claude-code-会话) · [日常同步说明](docs/user-guide.zh-CN.md#日常双机同步)

使用[工作区同步与恢复](docs/user-guide.zh-CN.md#工作区同步与恢复)匹配本机仓库、选择克隆缺失的项目，或单独分享未提交改动。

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
threadtote auto-sync init --transport git --repo git@github.com:you/my-agent-sync.git
threadtote auto-sync test
threadtote auto-sync run
threadtote auto-sync status --files
```

共享目录、后台计划和移除预览，见[日常双机同步](docs/user-guide.zh-CN.md#日常双机同步)。

<details>
<summary>更多同步命令</summary>

可用导出选择清单推送指定文件。需要移除远端副本时，使用移除预览中的计划 ID 确认。后台计划和 Stop Hook 可按需启用。

```sh
threadtote auto-sync push-selection --selection selections.json
threadtote auto-sync preview-removals
threadtote auto-sync run --push-only --apply-removals PLAN_ID
threadtote auto-sync scheduler install
threadtote auto-sync install-codex-hook
threadtote auto-sync install-claude-hook
```

</details>

超过 64 MiB 的文件会分片同步，单个源文件上限为 256 MiB。接收这类文件前，请把两台设备都升级到支持分片的版本。

脚本自动化可使用 `threadtote inventory`、`threadtote export` / `threadtote restore`（先预览再带 `--apply PLAN_ID` 写入）以及 `threadtote verify RESTORED_FOLDER`，全部输出标准 JSON。[可复制的 CLI 示例](docs/user-guide.zh-CN.md#cli-快速上手) · [从源码构建](docs/user-guide.zh-CN.md#开发与构建)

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
