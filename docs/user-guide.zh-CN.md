# ThreadTote 使用手册

[English](user-guide.md) · 简体中文

[返回快速上手](../README.zh-CN.md)

> 如果你使用 v0.3.2，请查看 [v0.3.2 使用说明](https://github.com/lee259/ThreadTote/blob/v0.3.2/README.zh-CN.md#桌面端快速上手)。

## 桌面端快速上手

两台设备都安装 ThreadTote。下面以迁移一条在 Git 项目里工作的 Codex 会话为例。新设备需要安装 Codex CLI，才能验证并续接会话。

首次打开默认是英文界面，可在 **Settings → Language** 选择「简体中文」。

1. **在旧设备导出。** 侧栏默认选中两个 Provider。本示例先取消 Claude Code 的勾选，再打开「Codex → 详情」并在「Codex 会话」中勾选要继续的会话。再切到「Git 项目」，点「选择项目」，选中该会话对应的 Git 仓库根目录。点「预览导出内容」，核对后点「保存迁移包」。
2. **在新设备恢复。** 把保存的 `.zip` 传到新设备。点顶部「导入」，再点「选择文件」选中 ZIP，再点「设置位置」指定一个新的恢复目录。点「预览恢复内容」，然后点「确认恢复」。
3. **在终端接着工作。** 恢复完成后点「用 Codex 验证」。在已验证的会话旁点「复制续用命令」，把命令粘贴到新设备的终端并运行。

如果 App 找不到 Codex，点「选择 Codex CLI」手动指定可执行文件。若预览标记会话为「仅保留原档」，回到导出页补选它对应的 Git 项目。会话需要能映射到恢复后的工作目录，才能生成续用命令。

要搬两个 Provider，就让两者都保持勾选，一次保存一个包。当前源码构建中，创建含仅归档会话的包时会先显示预览。可在对应 Provider 下补选建议的工作区，再重新预览。恢复组合包后可打开任一 Provider 的结果，通过「返回组合恢复结果」切换。

新设备已有 Git 仓库时，可在恢复页点「关联已有 Git 仓库」，CLI 则在预览和确认命令中都加上 `--existing-project /path/to/checkout`。它关联迁移包的首个工作区，要求目标仓库的 HEAD 与包内基准提交一致。续用命令进入已有仓库，来源端的文件和未提交改动保存在新恢复目录的 `project/`，目标仓库的文件和暂存区保留原样。

普通 ZIP 中的会话和 Git 历史可直接读取。迁移敏感内容时，在新设备打开「接收密钥」生成密钥，把公钥交给旧设备并导出加密的 `.age` 包。恢复时在新设备选对应的私钥。

预览后如果本机内容发生变化，点「重新预览」。ThreadTote 会沿用原选择，在「任务详情」列出变化的文件或工作区。核对新预览后再保存。

## 安装

一行命令即可安装独立 CLI（自动核对 `SHA256SUMS` 并配置路径）：

**macOS（Apple Silicon）与 Linux（x64）：**

```sh
curl -fsSL https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.sh | sh
threadtote --version
```

**Windows（PowerShell，x64）：**

```powershell
irm https://raw.githubusercontent.com/lee259/ThreadTote/main/scripts/install.ps1 | iex
threadtote --version
```

**Apple Silicon Mac（arm64）** 也可以通过 Homebrew 安装：

```sh
brew install lee259/threadtote/threadtote
threadtote --version
```

桌面端和独立 CLI 可从 [v0.4.38 发行版](https://github.com/lee259/ThreadTote/releases/tag/v0.4.38) 下载，两者可以互读迁移包。

- **macOS 桌面端**下载 `ThreadTote-0.4.38-macos-arm64.dmg`，打开后将 ThreadTote 拖入「应用程序」。
- **Windows 桌面端**运行 `ThreadTote-0.4.38-windows-x64-setup.exe`，安装到当前用户。
- **macOS CLI** 下载 `threadtote-0.4.38-macos-arm64.tar.gz`，解压后运行 `./threadtote --version`，或把 `threadtote` 移到 `PATH` 中使用。
- **Windows CLI** 下载 `threadtote-0.4.38-windows-x64.zip`，解压出 `threadtote.exe` 并加入 `PATH` 后运行 `threadtote --version`。
- **Linux CLI** 下载 `threadtote-0.4.38-linux-x64.tar.gz`，解压后运行 `./threadtote --version`，或把 `threadtote` 移到 `PATH` 中使用。

下载安装包无需 Node.js 或 Rust。迁移 Git 项目时需要本机 Git。续接会话时，请在新设备安装对应的 Agent。Release 同时提供 `SHA256SUMS`，可用 `shasum -a 256` 计算下载文件的摘要，与清单核对。

### macOS 首次打开

本预览版的桌面端和 CLI 使用临时签名，尚未使用 Developer ID 签名或经过 Apple 公证。

1. 从本仓库的 Release 下载并核对 SHA-256，再尝试启动。
2. 如果 macOS 仅提示无法验证开发者，且你确认信任来源，可按 [Apple 的单次允许说明](https://support.apple.com/zh-cn/102445) 在「系统设置 → 隐私与安全性」中选择「仍要打开」。如果系统报告文件已损坏或含有恶意软件，请停止安装。
3. 如果下载的二进制无法运行，可以按下文从源码构建。

## CLI 快速上手

在交互式终端运行 `threadtote` 或 `threadtote tui`，用方向键和空格选择导出、导入或同步。Provider 默认全选，核对后一次保存成一个迁移包。组合包恢复后，每个 Provider 有各自的子目录。下面的子命令仍可用于 JSON 自动化。

当前源码构建的终端预览会先显示 Provider、写入位置和仅归档的会话数。用 **Show full preview** 查看完整文件列表或逐项同步操作。组合包恢复后，可以直接对总目录运行 `threadtote verify restored`。在 `providers` 中，Codex 的续接命令位于 `result.verified`，Claude Code 的位于 `result.claude_sessions`。一个 Provider 验证失败时，命令保留另一方的结果，并以退出码 `3` 返回。

下面的命令适用于 v0.3.0 或从当前源码构建的 CLI。已安装 v0.2.0 的用户可参考 [v0.2.0 使用说明](https://github.com/lee259/ThreadTote/blob/v0.2.0/README.zh-CN.md#cli-快速上手)。

在旧设备运行 `threadtote inventory`，从输出的 `sessions` 复制要搬的路径。把下面的示例路径换成你的会话路径和 Git 仓库根目录。

```sh
threadtote inventory
threadtote export --session 'sessions/rollout-…jsonl' \
  --project '/path/to/git-project'
# 确认预览内容后，复制预览的 plan_id。
threadtote export --session 'sessions/rollout-…jsonl' \
  --project '/path/to/git-project' --apply EXPORT_PLAN_ID --output move.zip
```

把 `move.zip` 传到新设备。第一条命令只预览恢复范围，第二条才写入新的恢复目录。

```sh
threadtote restore move.zip --dest restored
threadtote restore move.zip --dest restored --apply RESTORE_PLAN_ID
threadtote verify restored
```

用恢复预览的 `plan_id` 替换 `RESTORE_PLAN_ID`。如果提示计划已失效，请重新预览并确认变化。验证会在隔离环境读取会话历史。要继续工作，从 `verified[].resume_command` 复制对应命令并在新设备运行，按 Codex 提示登录或配置模型服务。

需要加密时，运行 `keygen` 并把输出的 `recipient` 值传给导出设备。

```text
threadtote keygen --identity migration.key
threadtote export --skill my-skill --recipient AGE_PUBLIC_KEY
threadtote export --skill my-skill --recipient AGE_PUBLIC_KEY --apply EXPORT_PLAN_ID --output move.age
threadtote restore move.age --identity migration.key --dest restored
threadtote restore move.age --identity migration.key --dest restored --apply RESTORE_PLAN_ID
```

可用 `--session`、`--artifact`、`--skill`、`--guidance` 和 `--project` 明确选取内容。选中项目后可通过 `--project-file` 加入指定未跟踪文件。会话和附件参数使用相对于 Codex 用户目录的路径。用 `threadtote export --help` 查看完整参数。成功结果为 JSON，错误写入标准错误并返回非零状态。

- 导出预览的 `session_plan` 标出仅归档的会话，并在找到 Git 根目录时给出 `suggested_project`。可将该路径传给 `--project` 重新预览。
- 恢复结果的 `project_directory`、`codex_home` 和 `continue_command` 指向恢复出的环境。运行 `verify` 后，从 `verified[].resume_command` 取得对应会话的续用命令。Windows 上在 PowerShell 中运行这些命令。
- 验证失败、同步部分写入失败或同步后的验证无法完成时，CLI 保留 JSON 报告并返回退出码 `3`。仅归档或同步有冲突时，查看报告中的逐项结果。

### 迁移 Codex 本地记忆

桌面端在「导出工作环境 → 记忆」里选择文件并按需预览。CLI 的 `inventory` 列出路径和大小，`preview-memory PATH` 显示指定文件的内容。用 `--memory` 可以选单个文件或整个记忆库。包含私密记忆时，建议在导出预览和写包两步都加上 `--recipient` 加密。

```sh
threadtote inventory
threadtote preview-memory memories_v2/memory_summary.md
threadtote export --memory memories_v2
threadtote export --memory memories_v2 --apply EXPORT_PLAN_ID --output memory.zip
threadtote restore memory.zip --dest restored
threadtote restore memory.zip --dest restored --apply RESTORE_PLAN_ID
threadtote verify-memories restored
```

v1 和 v2 分别放在隔离的 `codex/` 目录中。未选择摘要或摘要格式不兼容时，选中的文件保留在 `original/memory/` 下。验证会用新建的隔离 Codex 会话读取摘要，无需向模型发送请求。要开新会话用上指定版本的记忆，可从桌面端或 CLI 报告中复制启动命令。该命令启用对应记忆库的读取，并关闭新会话的记忆生成。记忆里如果引用了旧设备的路径，使用对应资料前请核对路径。[Codex 记忆设置](https://learn.chatgpt.com/docs/customization/memories)

记忆包采用格式 2，两台设备都要使用支持记忆包的构建。新构建也能打开已有的格式 1 迁移包。

### 恢复 Codex 工作环境

用 `--project` 选首个 Git 工作区，其余用可重复的 `--workspace`。用 `--knowledge PATH` 加入外部知识文件，用 `--configuration PATH` 选取相对于 Codex 用户目录的配置文件。桌面端可在「Git 项目」和「配置」中完成同样的选择。

```sh
threadtote export --project /work/one --workspace /work/two \
  --knowledge /notes/guide.md --configuration config.toml \
  --configuration agents/reviewer.toml
threadtote export --project /work/one --workspace /work/two \
  --knowledge /notes/guide.md --configuration config.toml \
  --configuration agents/reviewer.toml --apply EXPORT_PLAN_ID --output work.zip
threadtote restore work.zip --dest restored
threadtote restore work.zip --dest restored --apply RESTORE_PLAN_ID
threadtote configuration restored activate
threadtote configuration restored activate --apply CONFIG_PLAN_ID
threadtote configuration restored rollback
threadtote configuration restored rollback --apply ROLLBACK_PLAN_ID
```

- 会话和附件分别用 `--session`、`--artifact` 选取。恢复报告列出会话里的本地图片和 Markdown 文件链接，也支持选中 Markdown 文档里的相对链接。已打包的引用会重绑，原会话记录和改写前的文档会保留。缺失文件可在恢复预览中点「重新关联文件」，CLI 则在预览和确认命令都加上 `--relink 'SOURCE=FILE'`。
- 首个仓库恢复到 `project/`，其他仓库恢复到 `workspaces/N/project/`，分别保留分支和已跟踪文件的改动。`--project-file` 用于选择首个仓库的未跟踪文件。带多工作区、知识文件或配置的包使用格式 3，新构建也能读取已有的格式 1 和 2。
- 之后也可以在桌面端的「导入并恢复」页打开已有恢复目录，再启用或回滚配置。配置会先放到 `configuration/`。导出前可用 `preview-configuration PATH` 查看可移植副本。常用偏好和 profile 按白名单筛选，自定义 Agent 保留名称、指令和基础模型选项，规则文件保留供检查。恢复后可预览并确认启用到隔离的 Codex 目录。同名冲突会跳过，回滚只移除 ThreadTote 启用且之后未修改的副本。[Codex 配置](https://learn.chatgpt.com/docs/config-file/config-basic) · [自定义 Agent](https://learn.chatgpt.com/docs/agent-configuration/subagents) · [规则](https://learn.chatgpt.com/docs/agent-configuration/rules)

启用或回滚配置后，用恢复出的 Codex 目录启动新的 Codex 进程。引用重绑覆盖受支持的本地图片和 Markdown 链接，其他历史正文和链接格式按原样保留。

### 在 Codex 中使用 CLI

[ThreadTote Skill](../skills/threadtote/SKILL.md) 可以帮你找会话、预览导出或恢复，并找到对应的续用命令。先安装 CLI，再在要使用的项目目录里运行下面的命令，把路径替换为 ThreadTote 的本地仓库路径。

```sh
gh skill install /path/to/threadtote threadtote --from-local --agent codex --scope project
```

在 Codex 里试一句：`$threadtote 帮我导出这个 Git 项目的 Codex 会话，先给我看预览。`

在 macOS 上，如果 CLI 和桌面端版本都支持交接，运行 `threadtote open move.zip` 会打开「导入并恢复」并选好本机的迁移包。你也可以让 Skill 执行这一步，接着在 App 里选恢复目录、预览并确认。

当前源码构建也会盘点 Codex 用户目录 `skills/` 中的 Skill。与共享 Skill 同名时，优先使用共享目录里的版本。

## 续接 Claude Code 会话

当前源码构建的「配置」也可以选择用户级 `output-styles/*.md` 自定义输出风格。两台设备都要使用支持该项的构建。文件会恢复到隔离的 Claude Code 配置目录中，可以在该配置中选择所需风格。

用户级 Markdown 规则、命令和子 Agent 可以在「配置」中选择，CLI 可重复使用 `--configuration PATH`，例如 `rules/team.md`、`commands/review.md`、`agents/reviewer.md`。文件按原相对路径恢复到隔离的 Claude Code 配置目录。包含这些文件的包需要两端都使用支持这些选项的 ThreadTote 版本。

使用 Claude Code 时，请在两台设备上都安装 ThreadTote v0.3.0 或更新版本。在桌面端侧栏选择「Claude Code」，选中会话并加入建议的 Git 工作区。也可以选中用户级的 `CLAUDE.md` 和 Skill。项目级指令和 Skill 随 Git 内容一起恢复，未跟踪文件可另外选入。

```sh
threadtote inventory --agent claude-code
threadtote export --agent claude-code --session SESSION_PATH --project /work/example --guidance --skill my-skill
threadtote export --agent claude-code --session SESSION_PATH --project /work/example --guidance --skill my-skill --apply PLAN_ID --output claude.zip
threadtote restore claude.zip --dest restored
threadtote restore claude.zip --dest restored --apply RESTORE_PLAN_ID
threadtote verify restored
```

`SESSION_PATH` 使用 `inventory` 返回的路径。若来源端用了自定义配置目录，可设置 `CLAUDE_CONFIG_DIR` 或在盘点和导出时传入 `--claude-home PATH`。恢复时自动识别包所属的 Agent。从桌面端复制对应会话的续接命令，或使用 CLI 报告中的 `claude_sessions[].resume_command`。命令会进入映射后的工作目录，用隔离的 `restored/claude` 配置目录启动 Claude Code。按需在接收端登录或配置模型服务。CLI 的 `verify` 检查本地文件，运行续接命令后才会在 Claude Code 中打开会话。

原始记录保存在 `original/claude/`，无法映射到有效目录的会话会归档。现已覆盖本地顶层会话、Git 工作区、指令、选定的用户 Skill、自动记忆和可移植偏好。子 Agent 会话、附件重绑和增量同步仍待支持。

迁移自动记忆时，在「自动记忆」里选择 Markdown 文件（含 `MEMORY.md`），并加入对应的 Git 工作区。CLI 可用 `--memory projects/PROJECT_KEY/memory` 选择整份记忆，也可重复传入盘点结果里的文件路径。用 `--agent claude-code preview-memory PATH` 查看内容。恢复后，匹配的笔记会写到隔离配置目录中对应工作区的默认记忆位置，原始文件同时保留。无法匹配的记忆只归档。自定义记忆目录需要在接收端另行配置。

迁移可移植偏好时，在「配置」里选择 `settings.json`，或使用 `--configuration settings.json`。CLI 可用 `--agent claude-code preview-configuration settings.json` 预览。可迁移的用户偏好包括支持的模型名、推理强度、延伸思考、自动记忆、转圈提示及耗时显示。该选项会过滤 Hooks、权限审批、环境变量、模型服务配置和设备专属路径。Git 已跟踪的项目设置随工作区快照恢复。[Claude Code 会话存储与续接](https://code.claude.com/docs/en/how-claude-code-works) · [Claude Code Skills](https://code.claude.com/docs/en/skills)

迁移 Claude Code 用户级 MCP 时，在「配置」中选 `.claude.json`，或在 CLI 导出时传 `--agent claude-code --configuration .claude.json`。当前支持使用域名的 HTTPS 地址，且地址无账号密码、查询参数或片段，服务无自定义请求头。本地服务和认证在接收端配置。恢复后，从「高级恢复详情」点击「预览启用」，或运行 `threadtote configuration restored activate`。请在首次启动隔离的 Claude Code 配置之前确认启用。如果目标已有内容不同的 `.claude.json`，启用时会保留该文件。两台设备都要使用支持该功能的构建。[Claude Code 配置说明](https://code.claude.com/docs/en/settings)

## 重连 Codex 工具

要迁移可移植的 Codex 用户级 MCP，在「配置」里选 `config.toml`，或在 CLI 导出时传 `--configuration config.toml`。可用 `threadtote preview-configuration config.toml` 查看实际内容。支持使用域名的 HTTPS 端点，URL 里不能有账号密码、查询参数或片段，也不接受写死的请求头。需要环境变量认证时会保留变量名。本地命令和含不支持字段的服务器可以通过重连清单在目标端手动配置。恢复后先预览，再启用到隔离的 Codex 目录。已有不同的 `config.toml` 时，预览会标记冲突并跳过。

要带走重连清单，在来源端勾选「包含 Codex 重连清单」。CLI 可先运行 `threadtote dependencies --project /work/example` 检查，再在导出时加 `--include-dependencies`。清单会记录插件名、市场名、符合条件的 GitHub HTTPS 市场来源、本机识别到的版本和启用状态，以及 MCP 服务名、环境变量名和 Hook 事件。两台设备都使用当前构建可保留市场来源，在接收端核对来源后重新安装插件。

在接收端，从恢复结果打开「Codex 重连清单」，或运行 `threadtote reconnect restored`。将 `CODEX_HOME` 指向恢复目录下的 `codex`，从可信市场重装插件，用 `codex mcp add` 配置 MCP 服务并按需登录，核对原 Hook 后在 Codex 用 `/hooks` 审查并授权。点击「检查目标配置」可刷新本地状态。网络连通性和工具授权请在 Codex 中验证。[插件](https://learn.chatgpt.com/docs/plugins) · [MCP](https://learn.chatgpt.com/docs/extend/mcp) · [Hooks](https://learn.chatgpt.com/docs/hooks)

## 手动同步已有恢复目录

同步会话目前适用于 Codex 迁移包和恢复目录。

首次导入时正常恢复到新目录。来源电脑继续工作后，重新导出所选会话，把迁移包交给接收电脑。在接收端打开「导入 → 从迁移包更新」，选择或沿用上次的恢复目录，先预览，再确认。

- 相同的会话跳过。目标历史是来源历史的前缀时，先备份目标会话，再更新同一个会话文件。
- 只在来源存在且能映射工作目录的会话会新增。目标领先或两边各自续写时保留目标，预览会标出原因。
- 确认时重新检查迁移包和目标历史。写入后用本机 Codex 读取历史，验证失败会在结果里显示。

确认前请关闭使用该恢复目录的 Codex。早期版本生成的恢复目录缺少项目路径记录，后续同步该项目的会话时，请在来源端同时选中 Git 项目，让迁移包提供路径映射。

```text
threadtote sync next.zip --dest restored
threadtote sync next.zip --dest restored --apply PLAN_ID
```

`PLAN_ID` 使用预览输出的 `plan_id`。加密包仍要提供 `--identity`。

可以按恢复报告中的工作区筛选会话。CLI 的工作区编号从 0 开始。「同时将便携配置合并到隔离 Codex 目录」可把明确导出的设置、自定义 Agent 和规则补到隔离的 Codex 目录，保留同路径的目标文件。该选项作用于整个隔离环境，Git 文件和历史不在同步范围内。

```sh
threadtote sync next.zip --dest restored --workspace 0 --merge-configuration
threadtote sync next.zip --dest restored --workspace 0 --merge-configuration --apply PLAN_ID
threadtote history restored
threadtote rollback-sync restored OPERATION_ID
threadtote rollback-sync restored OPERATION_ID --apply ROLLBACK_PLAN_ID
```

部分写入失败时，重新预览再重试。桌面端可在「恢复记录」预览回滚。只有文件仍与当时写入的内容一致，回滚才会恢复备份或移除该次操作新增的文件。

## Codex 恢复范围

恢复结果按选择放在 `project`、`codex`、`original` 和 `shared/skills` 下。原始会话保留原样，能够映射项目目录的会话另生成一份 Codex 可读候选。使用恢复出的 Codex 环境时，把 `CODEX_HOME` 指向恢复目录下的 `codex`。报告在 `restore-report.json`，含待验证的候选会话、归档会话和需要补建的 Skill 链接。

验证会在临时 Codex 目录中启动本机 Codex App Server，直接读取候选会话的历史，并报告读取成功、读取失败和仅保留原档的会话。此操作无需发送模型请求。CLI 可用 `verify --codex-bin /path/to/codex` 指定本机 Codex CLI。

独立环境首次使用时，按 Codex 提示登录。需要继续推送项目时，在恢复出的 Git 仓库中配置远端。

Codex 迁移包会恢复到新的隔离目录。受支持的本地图片和 Markdown 引用可按上文重新关联。Git 项目快照不包含子模块、其他本地分支和工作树。

## 日常双机同步

在两台设备上打开「设置 → 自动同步」，选择同一个私有 Git 仓库或共享目录，再点「测试连接」和「保存设置」。保存不会开始传输。先在来源设备点「立即同步」，再在接收设备执行一次。在接收端核对接收数量并打开一条已知会话，然后按需开启后台计划或 Agent Stop Hook。也可以用 [CLI 配置同步](../README.zh-CN.md#配置多设备自动同步)。

打开「同步」或刷新同步状态时，应用会检查当前 Git 分支或共享目录中的其他设备。点击「待同步」可分别查看本机条目和待接收条目，后者会列出来源设备和路径。预览根据索引判断，不会写入本机会话。实际同步时会核对内容并处理冲突。两端应使用不同的设备 ID。

桌面端并行检查本机文件和其他设备。检查成功后，30 秒内切回同步页可复用本机和远端的检查结果。同步成功后，概览优先读取刚确认的 Git 快照。点击「刷新同步状态」可立即重新检查。若 Git 无法获取设备清单，概览会标明可用的上次检查结果。点击「重试」只重新检查远端，不会启动同步。清理重复副本和升级存储需要先获取最新清单。

日常同步时，接收到的文件若未修改，就不会再上传一份。仅改写本机路径或重新压缩会话也不会触发上传。编辑后会在下一轮同步上传，已有副本会保留。Git 只拉取所选分支的最新快照，进度对应当前 Git 步骤。Git 提供下载量和速度时，界面会同步显示。

Git 下载中断后，保持同步位置不变，再次点击「立即同步」或「修复并同步」。当服务器支持按需获取时，应用保留已下载的完整 Git 对象，每批最多下载 64 个。进度条的总数是本次开始时缺少的对象数，中断时正在传输的一批可能需要重下。如果服务器不支持过滤，Git 可能一次传输整个快照。

日常使用只需点「立即同步」，一次接收和上传所有已启用应用的改动。无需先选文件或关联 Git 工作区。切换页面和筛选文件都不会改变同步范围。

「同步概览」的更改总数只统计待接收和待上传的文件。点击数量查看文件，点击「按应用查看」展开分类。普通同步会保留待移除的远端副本。确实需要移除时，单独点击「核对移除项」，检查最新清单后再点「确认移除并同步」。

**Git 共享存储（CAS）**。新的 Git 同步分支默认启用内容寻址存储。每台设备保留自己的文件索引和工作区关联，相同内容可跨路径、跨设备共用一份 SHA-256 对象。对于能无损还原的会话，压缩级别或用户主目录不同也可以复用内容。恢复时会先校验解压后的会话，再按本机格式写入。加密对象仅在接收公钥相同时复用。共享目录和迁移包沿用原格式。

**升级旧仓库**。先更新使用此分支的所有桌面端和 CLI，旧版无法读取共享对象。只有旧版数据的分支会沿用原布局，直到手动升级。进入「设置 → 自动同步 → Git 存储管理 → 预览存储升级」，核对仓库、分支和各设备的文件数量。预览覆盖所有设备上当前已启用的 Agent。加密文件需要配置原来的配对公钥和私钥。确认后通过一次新提交转换已校验的文件。分支有变化时需要重新预览。未转换的旧文件仍可读取，后续 Git 写入使用共享对象。

升级保留各设备的逻辑引用和本地文件。界面显示的是源文件总大小，不代表节省的磁盘空间。移除一份引用时，其他文件仍在使用的对象会保留。该分支有下一次提交前，可在发起升级的设备上点击「撤销升级」，通过新提交恢复原布局。升级和撤销都不会重写或精简 Git 历史。

**清理旧版重复副本**。先更新所有设备。点击「设置 → 自动同步 → Git 存储管理 → 预览去重」校验文件并查看每组保留和移除的设备、路径及原因。路径映射、压缩差异和同一会话的完整前缀都要通过内容校验。分叉会话、可能丢失工作区关联的副本和无法校验的组会保留。

清空搜索并确认后，应用会重新校验清单，通过一次新提交移除列出的副本。分支发生变化时请重新预览。可在本机点击「撤销清理」，或从「Git 存储管理」重新打开，在该分支下一次提交前恢复。日常同步会跳过清理过且未修改的副本，保留本机文件。预览大小按快照内的文件计算，不代表 Git 历史减少的空间。共享目录不参与清理。

**Git 仓库瘦身**。先暂停各设备的同步。仅对同步专用分支使用「设置 → 自动同步 → Git 存储管理 → 仓库瘦身 → 备份并预览」。应用会下载该分支的完整历史，生成独立的 Git 备份，并在隔离目录中试恢复。请至少预留两份仓库的空间。备份可能包含已删除的敏感文件，请妥善保管。预览不会修改远端。历史和当前快照的大小按本机 Git 对象估算，其他引用和服务端回收策略会影响实际释放量。

核对分支、文件数后再确认。瘦身将该分支的历史替换为一条提交，完整保留当前文件树。其他分支、标签、本机文件和已有缓存保持原样。分支变化或备份校验失败会阻止发布。原有清理撤销点会离开该分支。下一次提交前，可在这台电脑重新打开预览，点击「恢复原历史」。之后仍可用 `git clone --branch main "/path/to/backup.bundle" recovered` 将备份恢复到独立目录，请替换实际分支名和备份路径。确认结果后再恢复同步。

点击「本机文件」按工作区或全局文件浏览。Skill 按目录计数，待传输清单按文件计数。本机文件和导出侧栏显示各应用的会话数。同一 Git 工作区由两个应用共用时，导出总数只算一次，体积仍按各自的打包内容估算。在「同步概览」展开项目即可关联或克隆仓库，「同步记录」可展开查看失败原因。同步页底栏的后台同步开关不会修改登录启动设置。「设置 → 自动同步 → 高级设置」中的一键开启操作还会尝试设置登录启动和 Stop Hook。

「导出」里的「推送选中文件」只推送所选 Agent 文件。预览页的「同步设置」与日常同步共用同一份配置。尚未配置目标时，点击「保存并推送文件」发送选中项，点击「保存设置」只保存配置。需要 Git 历史和工作区改动时，请保存迁移包。

在「同步」或「自动同步」设置中，点击 Git 错误旁的「排查建议」，查看对应的处理步骤。GitHub HTTPS 连接超时时，可手动填写本地代理端口，生成一次性测试命令。复制不会执行命令，请逐条核对。保存代理的命令会影响当前用户的所有 GitHub HTTPS 仓库。

在 Windows 上，ThreadTote 仅为同步所用的 Git 命令启用长路径支持。全局 Git 配置和代理设置保持不变。

如果提示 Git 同步缓存被锁定，请等上一次传输结束后重试。请勿手动删除锁文件。安装更新前，请等待同步完成或取消当前同步。

默认 Git 缓存损坏时，点击「修复并同步」。应用只下载所选分支的最新快照，远端保留完整历史。进度百分比对应 Git 当前阶段。新缓存校验通过后，应用会将旧缓存改名备份到同级目录，最后重试同步。自定义缓存目录不会被替换。如果 Git 认证失败，请先在「设置 → 自动同步」检查访问权限，再重试。

共享目录的索引和文件可能分批到达。尚未到达的副本会列在「同步 → 任务详情」。等存储服务传完后，再点「立即同步」。同一轮中已接收的其他文件会保留在本机。

同步中断后，再点一次「立即同步」。结果和同步记录会分别列出本轮新写入的文件，以及从上次中断中确认已落盘的文件。如果目标文件在中断期间有改动，ThreadTote 会保留本机副本并提示冲突。CLI 报告中的 `pulled_recovered` 是已补记的接收数量。

**处理冲突**。从同步页或「设置 → 自动同步」打开「处理冲突」。点「查看差异」，可查看本机路径、来源设备、文件大小和两边有变化的行及行号。长内容可能只显示一部分，二进制文件只比较大小。对比的是两个当前版本，选择版本会应用整个文件。

「全部保留本机」跳过仍有本机副本的远端版本，已删除的文件留待单独处理。「全部采用远端」会列出将备份并替换的文件和将恢复的文件，核对来源后再确认。多个来源对应同一本机文件时，请单独选择。任一版本变化时，先重新同步再处理。完成后可在弹窗复制备份路径。同步记录保留当时发生的冲突。

如果以前接收过的文件在本机缺失，需单独选择「恢复远端副本」或「保持删除」。「保持删除」适用于当前远端版本，远端有新版时会再次提示。

`threadtote auto-sync run` 遇到接收条目待处理、本机副本缺失或同步记录保存失败时，仍会输出 JSON 报告，退出码为 3。结合已写入文件的数量查看 `pull_issues`、`conflicts[].local_missing` 和 `recording_error`。CLI 也可以用报告中的设备、Agent、类别和路径运行 `auto-sync resolve --use-remote` 或 `--keep-local`。

普通成功提示会在 4 秒后收起。「同步记录」保留历史结果和备份路径，会合并连续同结果的无传输自动检查。历史移除数量只表示当时的状态，当前待移除项以最新清单为准。「查看全部清单」可查看文件大小。传输 Git 对象时，有实测速率才会显示。

### 工作区同步与恢复

在「同步概览」展开项目，查看会话、项目记忆和仓库信息。无法确认项目归属的会话和项目文件归入「其他会话与文件」，技能、通用配置、指令等归入「全局环境」。点击「查看待同步文件」只看本组文件，「立即同步」仍会检查所有已启用的应用。

同步仓库存放工作环境和项目关联信息，项目源代码从各自的原仓库获取。可在概览置顶常用项目。其余项目优先显示有变化和近期活跃的项目。主目录在清单中时，Git 工作树归到对应主目录下。搜索可找到折叠的临时工作区。手动刷新可重新排序。展开可查看具体原因，例如本机已共享仓库地址或已匹配其他设备的项目。「已共享仓库地址」不代表另一台设备已经克隆。展开本机项目时才读取仓库详情，30 秒内复用查找结果。更换同步位置后会清空旧列表。

1. **来源设备**。直接点「立即同步」。可在「设置 → 自动同步 → 同步项目关联信息」调整分享范围。私有 Git 同步默认分享关联会话的工作区路径、去掉账号凭据的 HTTP、HTTPS 或 SSH 远端、分支及提交号。共享目录默认关闭此项，两种方式都可以切换。使用 HTTP 仓库时，请升级两台设备，再在来源端点一次「立即同步」。会话没有变化也能补上地址。旧版仍能读取会话，但看不到 HTTP 地址。普通同步不会打包项目代码。
2. **接收设备**。在「同步概览」展开项目。点击「待关联项目」可集中查看未找到本机仓库的项目。应用根据仓库远端匹配已有项目，会检查路径映射、本机会话关联目录和常用项目目录。多个候选时请手动选择。也可点「在目录中查找仓库」，搜索指定目录下最多五层。只有确认关联才会保存手动选择。关联保留现有分支、暂存区和本机编辑。
3. **缺少仓库**。核对来源地址后，选择「克隆到新目录」，指定上级目录和新的文件夹名称。应用将从原始 Git 远端取得源码，检出记录的提交。若该提交未推送，请先在来源端推送，或用含 Git 工作区的迁移包。没有可用远端时，可关联相同提交的本地仓库。不会自动克隆。HTTP 传输未加密，请核对地址后在可信网络下克隆。
4. **会话关联**。点击「拉取文件并更新会话关联」，或在下次同步时更新。本机会话若已有不同改动，需核对冲突。Claude Code 项目路径变化时，会在映射后的路径创建副本并保留旧文件。

**批量恢复**。在同步概览中点「批量恢复」，选择一次存放项目的上级目录。应用最多向下查找五层，默认勾选唯一匹配的已有仓库，只关联，不改动分支和文件。勾选需要克隆的项目，核对仓库地址与目标路径后确认。目录重名时会追加编号。多个候选或缺少地址的项目请单独处理。完成后可仅重试失败项，或拉取文件并更新会话关联。未提交的改动仍需在项目详情中单独选择恢复。

首次补充 HTTP 地址时，应用会重新核对旧的手动关联。来源路径、分支、提交和加密接收方均未变化时，会保留已分享的代码快照。提交变化后需要重新分享。

**可选改动**。先同步当前提交和会话，再展开本机项目，点击「预览代码改动」核对全部已跟踪改动，另行勾选需要的未跟踪文件。忽略文件不会列出。确认后只分享本次快照，之后的编辑不会自动上传。接收端在克隆时勾选恢复改动，可从匹配仓库复制到新目录。已暂存和未暂存的修改分开恢复。现有检出目录不会被打补丁。快照编码后上限为 32 MiB，不支持子模块改动。使用同步加密时，工作区清单和改动使用相同的接收公钥。未加密时，请先核查敏感信息。关闭分享不会擦除 Git 历史中已发布的内容。

**命令行**。用实际路径、设备 ID、预览返回的计划 ID 和列表返回的 token 替换示例参数。关联和克隆二选一。分享前后须使用相同的未跟踪文件选择。

```sh
threadtote auto-sync workspace configure --enabled true
threadtote auto-sync run --push-only
threadtote auto-sync workspace preview /source/project --include notes.txt
threadtote auto-sync workspace share /source/project --include notes.txt --plan PLAN_ID

threadtote auto-sync workspace list --search /local/projects
threadtote auto-sync workspace link DEVICE TOKEN /local/projects/existing
threadtote auto-sync workspace clone DEVICE TOKEN /local/projects/new --changes
threadtote auto-sync run --pull-only
```

### CLI 预览和维护

用 `threadtote auto-sync overview` 查看待接收文件、项目匹配、本机改动和缓存状态。查看本机项目可用 `auto-sync workspace local`，无需连接同步位置。下表命令均接在 `threadtote auto-sync` 后。

| 操作 | 预览 | 核对后执行 |
| --- | --- | --- |
| 全部保留本机 | `resolve-all --keep-local` | 原命令追加 `--apply PLAN_ID`，已删除的文件留待单独处理 |
| 全部采用远端 | `resolve-all --use-remote` | 核对替换和恢复数量后追加 `--apply PLAN_ID` |
| 批量关联或克隆项目 | `restore-projects FOLDER` | 每选一个项目追加一次 `--apply ROW_ID` |
| 清理重复副本 | `cleanup preview` | `cleanup apply PLAN_ID` |
| 升级 Git 存储 | `cleanup preview-storage` | `cleanup migrate PLAN_ID` |
| Git 仓库瘦身 | `compact prepare` | `compact apply PLAN_ID` 会改写整个同步分支的历史 |
| 修复损坏的默认缓存 | `repair-cache` | `repair-cache --apply`，原目录保留为备份 |

**单项冲突**。例如运行 `threadtote auto-sync resolve --device laptop --agent codex --category guidance --path AGENTS.md --preview`。输出的 JSON 可能包含敏感内容。核对后将 `--preview` 换成 `--use-remote --review-hash HASH` 或 `--keep-local --review-hash HASH`，其中 HASH 用返回的 `review_hash` 替换。省略该参数会使用最新的待处理记录。传入它还能防止另一次同步更新记录后误用之前的选择。两端都会重新校验目标路径及双方版本。旧记录缺少校验信息或版本有变化时先重新同步。替换后请保存 `backup_path`。

**批量操作**。使用同一处理方式预览返回的 `plan`。同一目标有多个远端版本时请单独选择。批量恢复使用 `rows[].row_id`，HTTP 地址请在可信网络下核对。未提交改动仍需单独用 `workspace clone --changes` 恢复。部分成功时检查 `failed`（退出码 3），重新预览并只选择失败项。完成后可用 `run --pull-only` 更新会话路径。

**撤销**。瘦身前暂停所有设备的同步。预览会下载完整分支并验证本机备份，请保护好备份并预留两份仓库的空间。下一次提交前，瘦身可用返回的 `compacted` 执行 `compact restore REVISION`。去重和存储升级使用 `undo.revision` 执行 `cleanup undo REVISION`。

**其他命令**。使用 `threadtote preview-item CATEGORY PATH` 预览清单内容，`threadtote bundle-encrypted BUNDLE` 检查加密状态，`threadtote restore-report DEST` 读取恢复报告。`threadtote auto-sync configure FILE` 使用 `auto-sync status` 中的 `config` JSON 对象替换同步配置。`threadtote hooks save FILE` 使用包含 `hooks` 数组的 JSON 对象替换规则，仅使用可信文件并核对其中的命令。

## 更新 ThreadTote

- **桌面端**启动时会自动检查更新，也可以在「设置 → 通用 → 软件更新」中手动检查。应用会复用 30 分钟内查到的版本信息。网络异常时可重试，或点击「手动下载」打开发行页。发现新版后点「更新」，ThreadTote 会下载、验签、安装并重启。如果已安装的旧版仍通过 DMG 更新，先用 DMG 手动装一次支持应用内更新的版本。
- **CLI** 通过 Homebrew 安装的版本运行 `brew upgrade lee259/threadtote/threadtote`。通过发行压缩包独立安装的版本运行 `threadtote update` 检查更新，或运行 `threadtote update --apply` 安装更新。

桌面端的应用内更新适用于 Apple Silicon Mac 和 Windows x64，读取 GitHub 的最新稳定发行版。Windows 的当前用户 NSIS 安装器会关闭 ThreadTote、安装更新并重新启动应用。独立安装的 macOS CLI 更新包会按发行版中的 `SHA256SUMS` 核对。

### 构建签名桌面发行包

两个平台和后续发行版都使用 `src-tauri/updater.pub` 里的公钥。运行 `pnpm build:desktop:release` 时，将公钥内容放入 `TAURI_UPDATER_PUBLIC_KEY`，将配对的私钥内容或文件路径放入 `TAURI_SIGNING_PRIVATE_KEY`。私钥设有密码时再设置 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。

### CI 与发布

- 新的通用功能要在同一批改动中同时提供 CLI 和桌面端入口，更新 `src-tauri/src/bin/threadtote/parity.rs` 中的功能对应表，并用模拟数据验证共享 Rust 逻辑。Verify 会检查命令注册、关键参数和共享操作。平台专属功能需在对应表中注明例外原因。
- 分支推送和 PR 运行 Verify，覆盖格式、前端构建、单测和 Rust CLI 集成测试。纯文档改动跳过此流程，同一分支或 PR 的新检查会取消旧检查。
- 手动运行 Release，保持 `publish` 关闭，可进行完整的跨平台打包和安装验证。验证产物可从该次运行下载，不创建发行版。
- 推送版本标签或手动运行 Release 并开启 `publish`，会对同一提交执行检查、构建、安装验证和发布。发布直接使用已验证的构建产物。正式发布后验证 Windows 应用内升级，也可手动运行该检查。

把两个平台的 `release/bundle/release-assets` 产物放到同一个目录，从仓库根目录运行 `pnpm build:desktop:manifest <产物目录>`，使用仓库公钥校验两个更新包及其签名中的版本号，校验通过后生成包含两个平台的 `latest.json`。将清单、DMG、macOS 更新包、Windows 的 `ThreadTote-<version>-windows-x64-setup.exe` 以及两份更新签名 `.sig` 上传到对应的 `v<version>` 发行版。资产齐全后再发布，应用会从 GitHub 的最新稳定发行版读取清单。

## 开发与构建

需要 Node.js、pnpm、Rust 和 [Tauri 平台构建依赖](https://v2.tauri.app/start/prerequisites/)。在 Windows x64 上运行 `pnpm build:desktop --bundles nsis` 可从源码生成安装包。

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

## 验证

```text
pnpm run build
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo test --manifest-path src-tauri/Cargo.toml --locked --no-default-features --features cli
```

回归测试覆盖默认空选、显式选取、错误私钥、损坏的迁移包、路径碰撞、跨系统路径映射、Git 暂存区、工作区、Codex 原会话保留，以及 CLI 和桌面迁移核心双向互读。

[产品路线图](roadmap.zh-CN.md) · [MIT 许可证](../LICENSE)
