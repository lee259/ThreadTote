# ThreadTote

[English](README.md) · 简体中文

**换台电脑，接着做 Agent 没做完的任务。**

把 Codex 或 Claude Code 的会话、Git 工作区和未提交改动一起搬到新电脑。迁移包在本地生成，也可以带上选中的 Skill 和记忆。

**[下载 macOS 版（Apple Silicon）](https://github.com/lee259/ThreadTote/releases/download/v0.3.2/ThreadTote-0.3.2-macos-arm64.dmg)** · **[下载 Windows 版（x64）](https://github.com/lee259/ThreadTote/releases/download/v0.3.2/ThreadTote-0.3.2-windows-x64-setup.exe)**

## 桌面端快速上手

两台电脑都装好 ThreadTote，新电脑装好你用的 Agent。搬 Git 项目时，两台电脑都需要 Git。中文界面可在 **Settings → Language** 切换。

1. **旧电脑导出。** 在 ThreadTote 里选中会话和对应的 Git 工作区，预览后保存 ZIP。
2. **新电脑导入。** 用 ThreadTote 打开 ZIP，选一个新目录，预览后确认恢复。
3. **接着上次的会话做。** 复制续用命令，到新电脑的终端运行。Codex 会话先点「用 Codex 验证」。按 Agent 的提示登录。

![导出会话及其工作区，在新电脑恢复并复制续接命令](docs/brand/threadtote-session-handoff-zh.gif)

[v0.3.2 逐步操作说明](https://github.com/lee259/ThreadTote/blob/v0.3.2/README.zh-CN.md#桌面端快速上手) · [macOS 首次打开](docs/user-guide.zh-CN.md#macos-首次打开)

## CLI 和进阶用法

- **Apple Silicon Mac 安装 CLI**：`brew install lee259/threadtote/threadtote`。[CLI 命令](docs/user-guide.zh-CN.md#cli-快速上手)
- **当前源码构建**支持把 Codex 和 Claude Code 一次导出成一个包，也可以运行 `threadtote tui` 进入交互式终端界面。[从源码构建](docs/user-guide.zh-CN.md#开发与构建)
- **进阶操作**包括加密、关联已有仓库、同步会话和使用 ThreadTote Skill。[使用手册](docs/user-guide.zh-CN.md)

[产品路线图](docs/roadmap.zh-CN.md) · [MIT 许可证](LICENSE)
