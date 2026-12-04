# ThreadTote

[English](README.md) · 简体中文

**换设备，接着上次的 Codex 会话工作。** ThreadTote 可以打包选定的 Codex 会话、Skill、附件和一个 Git 工作区。在接收设备上恢复到独立目录后，可以验证并续接原会话，也可以手动同步后续的会话改动。

## macOS 实机截图

截图使用演示数据。导出页面按项目分组展示 Codex 会话。

![导出页面按项目分组展示 Codex 会话](docs/screenshots/sessions.png)

<details>
<summary>恢复并续接会话</summary>

![恢复结果展示已验证的 Codex 会话和续用命令](docs/screenshots/resume.png)

</details>

<details>
<summary>语言和外观设置</summary>

![设置窗口中的语言和外观选项](docs/screenshots/settings.png)

</details>

## 安装

当前源码默认使用英文，可在「设置 → 语言」切换简体中文。现有 `v0.1.0` 预览安装包使用旧应用名和 `agent-move` 命令。下文的 `threadtote` 命令需从源码构建。

首发预览支持 **macOS Apple Silicon（arm64）**。在 [GitHub Release](https://github.com/lee259/threadtote/releases) 下载桌面端或 CLI，两者可以互读迁移包。

- **桌面端**下载 `AgentMove-0.1.0-macos-arm64.dmg`，打开后将「Agent 搬家」拖入「应用程序」。
- **CLI** 下载 `agent-move-0.1.0-macos-arm64.tar.gz`，解压后运行 `./agent-move --version`。也可以把 `agent-move` 移到 `PATH` 中使用。

下载安装包无需 Node.js 或 Rust。迁移 Git 项目时需要本机 Git。验证和续接会话时需要 Codex CLI。Release 同时提供 `SHA256SUMS`，可用 `shasum -a 256` 计算下载文件的摘要，与清单核对。

### macOS 首次打开

本预览版的桌面端和 CLI 使用临时签名，尚未使用 Developer ID 签名或经过 Apple 公证。

1. 从本仓库的 Release 下载并核对 SHA-256，再尝试启动。
2. 如果 macOS 仅提示无法验证开发者，且你确认信任来源，可按 [Apple 的单次允许说明](https://support.apple.com/zh-cn/102445) 在「系统设置 → 隐私与安全性」中选择「仍要打开」。如果系统报告文件已损坏或含有恶意软件，请停止安装。
3. 如果下载的二进制无法运行，可以按下文从源码构建。

许可证为 [MIT](LICENSE)。

## 开发与构建

需要 Node.js、pnpm、Rust 和 [Tauri 平台构建依赖](https://v2.tauri.app/start/prerequisites/)。

```text
pnpm install --frozen-lockfile
pnpm start
pnpm run build:desktop
```

前端依赖锁定在 `pnpm-lock.yaml`，Rust 依赖锁定在 `src-tauri/Cargo.lock`。运行 `pnpm start` 可以本地调试，运行 `pnpm run build:desktop` 可以生成本地安装包。

CLI 可单独构建，仅需要 Rust 工具链，无需构建桌面界面。

```text
cargo build --release --locked --manifest-path src-tauri/Cargo.toml --no-default-features --features cli --bin threadtote
```

产物为 `src-tauri/target/release/threadtote`。

## 桌面搬家

1. 旧设备打开「导出工作环境」，勾选要搬的项目、Skill、会话或附件。每项默认未选中，选中会话不会自动选中它的项目、附件或其他会话。
2. 预览选中的内容，保存普通迁移包（`.zip`）。
3. 接收设备选择迁移包和一个新的恢复目录。预览校验通过后，再确认恢复。
4. 从结果页打开恢复后的项目目录，或复制启动命令，在终端打开独立的 Codex 环境。若要续接会话，点「用 Codex 验证」，再复制对应会话的续用命令。如果桌面端找不到本机的 Codex CLI，可手动选择可执行文件后重试。

「Codex 会话」优先使用 Codex 记录的本机项目归属，其次按会话工作目录查找 Git 根目录，其余按工作目录分组。筛选支持项目路径或会话文件名，展开项目后逐条选择会话。

会话工作目录无法映射时，导出和恢复预览会标出仅保留原档的会话。导出预览找到对应 Git 根目录时，可以一并选中项目，再重新预览。

需要加密时，在接收设备打开「加密接收设置」，生成密钥并把公钥交给旧设备。旧设备勾选「使用接收设备公钥加密」，填写公钥后保存 `.age` 包。接收设备选择加密包后，界面会要求提供对应私钥。

选中 Git 项目时，包内会带当前提交可达的历史、当前分支名、暂存和未暂存改动。未跟踪文件需要单独指定。预览会列出所选文件和 Git 项目范围。普通 ZIP 中的会话和 Git 历史可直接读取，迁移敏感内容时请选用加密包，并通过独立渠道传递接收设备公钥。

## 命令行搬家

在旧设备盘点，选一项预览，加 `--apply` 保存普通迁移包。

```text
threadtote inventory
threadtote export --skill my-skill
threadtote export --skill my-skill --apply --output move.zip
```

在接收设备预览恢复，加 `--apply` 确认写入新的目录。

```text
threadtote restore move.zip --dest restored
threadtote restore move.zip --dest restored --apply
threadtote verify restored
```

需要加密时，运行 `keygen` 并把输出的 `recipient` 值传给导出设备。

```text
threadtote keygen --identity migration.key
threadtote export --skill my-skill --apply --recipient AGE_PUBLIC_KEY --output move.age
threadtote restore move.age --identity migration.key --dest restored --apply
```

可用 `--session`、`--artifact`、`--skill`、`--guidance` 和 `--project` 明确选取内容。选中项目后可通过 `--project-file` 加入指定未跟踪文件。会话和附件参数使用相对于 Codex 用户目录的路径。用 `threadtote export --help` 查看完整参数。成功结果为 JSON，错误写入标准错误并返回非零状态。

- 导出预览的 `session_plan` 标出仅归档的会话，并在找到 Git 根目录时给出 `suggested_project`。可将该路径传给 `--project` 重新预览。
- 恢复结果的 `project_directory`、`codex_home` 和 `continue_command` 指向恢复出的环境。运行 `verify` 后，从 `verified[].resume_command` 取得对应会话的续用命令。Windows 上在 PowerShell 中运行这些命令。
- 验证失败、同步部分写入失败或同步后的验证无法完成时，CLI 保留 JSON 报告并返回退出码 `3`。仅归档或同步有冲突时，查看报告中的逐项结果。

## 手动单向同步会话

首次导入时正常恢复到新目录。来源电脑继续工作后，重新导出所选会话，把迁移包交给接收电脑。在接收端打开「同步会话」，选择或沿用上次的恢复目录，先预览，再确认。同步只处理迁移包中的会话。

- 相同的会话跳过。目标历史是来源历史的前缀时，先备份目标会话，再更新同一个会话文件。
- 只在来源存在且能映射工作目录的会话会新增。目标领先或两边各自续写时保留目标，预览会标出原因。
- 确认时重新检查迁移包和目标历史。写入后用本机 Codex 读取历史，验证失败会在结果里显示。

确认前请关闭使用该恢复目录的 Codex。早期版本生成的恢复目录缺少项目路径记录，后续同步该项目的会话时，请在来源端同时选中 Git 项目，让迁移包提供路径映射。

```text
threadtote sync next.zip --dest restored
threadtote sync next.zip --dest restored --apply PLAN_ID
```

`PLAN_ID` 使用预览输出的 `plan_id`。加密包仍要提供 `--identity`。

## 恢复范围

恢复结果按选择放在 `project`、`codex`、`original` 和 `shared/skills` 下。原始会话保留原样，能够映射项目目录的会话另生成一份 Codex 可读候选。使用恢复出的 Codex 环境时，把 `CODEX_HOME` 指向恢复目录下的 `codex`。报告在 `restore-report.json`，含待验证的候选会话、归档会话和需要补建的 Skill 链接。

验证会在临时 Codex 目录中启动本机 Codex App Server，直接读取候选会话的历史，并报告读取成功、读取失败和仅保留原档的会话。此操作无需发送模型请求。CLI 可用 `verify --codex-bin /path/to/codex` 指定本机 Codex CLI。

独立环境首次使用时，按 Codex 提示登录。需要继续推送项目时，在恢复出的 Git 仓库中配置远端。

当前版针对新的独立恢复目录。已有 Codex 用户目录合并、附件引用重绑、SF Harness 和多宿主运行时恢复仍待验收。Git 子模块、其它本地分支及工作树不在当前项目快照范围内。

## 验证

```text
pnpm run build
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo test --manifest-path src-tauri/Cargo.toml --locked --no-default-features --features cli
```

回归测试覆盖默认空选、显式选取、错误私钥、损坏的迁移包、路径碰撞、跨系统路径映射、Git 暂存区、工作区、Codex 原会话保留，以及 CLI 和桌面迁移核心双向互读。
