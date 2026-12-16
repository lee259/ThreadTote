import type { AutoSyncConfig, Desktop, Inventory } from "./protocol";

const noopUnlisten = () => Promise.resolve(() => {});

const demoConfig: AutoSyncConfig = {
  enabled: true,
  device_id: "macbook-pro",
  agents: ["codex", "claude-code"],
  interval_minutes: 15,
  auto_merge: true,
  share_workspaces: true,
  keep_running_in_background: true,
  transport: { kind: "git", repo_url: "git@github.com:lee259/agent-sync.git", branch: "main", local_clone: "" },
  schedule: { mode: "interval", minutes: 15 },
};

const codexInventory: Inventory = {
  sessions: ["sessions/rollout-2026-12-14-threadtote.jsonl", "sessions/rollout-2026-12-13-northstar.jsonl"],
  artifacts: ["plans/desktop-redesign.md"],
  skills: ["skills/frontend-standards/SKILL.md"],
  guidance: ["AGENTS.md"],
  memories: ["memories/architecture.md"],
  configuration: ["config.toml"],
  session_projects: [
    { project: "/Users/lee/Desktop/project/github/ThreadTote", sessions: ["sessions/rollout-2026-12-14-threadtote.jsonl"] },
    { project: "/Users/lee/Projects/Northstar", sessions: ["sessions/rollout-2026-12-13-northstar.jsonl"] },
  ],
  session_titles: {
    "sessions/rollout-2026-12-14-threadtote.jsonl": "重构桌面端信息架构与侧栏导航",
    "sessions/rollout-2026-12-13-northstar.jsonl": "排查窄屏焦点陷阱与 IME Escape",
  },
  session_activity_ms: {
    "sessions/rollout-2026-12-14-threadtote.jsonl": Date.now() - 12 * 60_000,
    "sessions/rollout-2026-12-13-northstar.jsonl": Date.now() - 3 * 3600_000,
  },
  session_sizes: {
    "sessions/rollout-2026-12-14-threadtote.jsonl": 184_200,
    "sessions/rollout-2026-12-13-northstar.jsonl": 96_400,
  },
  session_locations: {
    "sessions/rollout-2026-12-14-threadtote.jsonl": { git_root: "/Users/lee/Desktop/project/github/ThreadTote", within_codex_home: false },
    "sessions/rollout-2026-12-13-northstar.jsonl": { git_root: "/Users/lee/Projects/Northstar", within_codex_home: false },
  },
};

const claudeInventory: Inventory = {
  sessions: ["projects/threadtote/session-9f2a1c.jsonl", "projects/relay/session-3c21e4.jsonl"],
  artifacts: [],
  skills: ["skills/ui-review/SKILL.md"],
  guidance: ["CLAUDE.md"],
  memories: ["memories/ui-notes.md"],
  configuration: ["settings.json"],
  session_projects: [
    { project: "/Users/lee/Desktop/project/github/ThreadTote", sessions: ["projects/threadtote/session-9f2a1c.jsonl"] },
    { project: "/Users/lee/Projects/Relay", sessions: ["projects/relay/session-3c21e4.jsonl"] },
  ],
  session_titles: {
    "projects/threadtote/session-9f2a1c.jsonl": "设计 ThreadTote 新版桌面交互骨架",
    "projects/relay/session-3c21e4.jsonl": "优化增量同步冲突对比视图",
  },
  session_activity_ms: {
    "projects/threadtote/session-9f2a1c.jsonl": Date.now() - 5 * 60_000,
    "projects/relay/session-3c21e4.jsonl": Date.now() - 26 * 3600_000,
  },
  session_sizes: {
    "projects/threadtote/session-9f2a1c.jsonl": 142_000,
    "projects/relay/session-3c21e4.jsonl": 78_500,
  },
  session_locations: {
    "projects/threadtote/session-9f2a1c.jsonl": { git_root: "/Users/lee/Desktop/project/github/ThreadTote", within_codex_home: false },
    "projects/relay/session-3c21e4.jsonl": { git_root: "/Users/lee/Projects/Relay", within_codex_home: false },
  },
};

export function createBrowserPreviewDesktop(native: Desktop): Desktop {
  let currentConfig = { ...demoConfig };
  return {
    ...native,
    inventory: async agent => (agent === "claude-code" ? claudeInventory : codexInventory),
    onBundleOpened: noopUnlisten,
    onBundleDrag: noopUnlisten,
    onMenuAction: noopUnlisten,
    onAutoSyncCompleted: noopUnlisten,
    onAutoSyncProgress: noopUnlisten,
    syncMenuLanguage: async () => {},
    takeOpenedBundle: async () => null,
    checkUpdate: async () => ({ status: "current", current_version: "0.4.38" }),
    pick: async () => null,
    previewItem: async (_category, name) => ({
      kind: "session",
      cwd: "/Users/lee/Desktop/project/github/ThreadTote",
      timestamp: new Date().toISOString(),
      text: "浏览器预览模式：展示合成会话内容，完整数据请在原生 Tauri 桌面窗口中查看。",
      truncated: false,
      scanLimited: false,
      messageCount: 2,
      messagesTruncated: false,
      messages: [
        { role: "user", text: `Review 下 ${name} 的 UI 交互并重塑工作台骨架`, timestamp: new Date().toISOString(), truncated: false },
        { role: "assistant", text: "已升级为 macOS 原生双栏侧边栏 + ⌘K 命令面板 + 高留白卡片层级。", timestamp: new Date().toISOString(), truncated: false },
      ],
    }),
    getAutoSyncConfig: async () => ({
      config_path: "~/.threadtote/auto-sync.json",
      config: currentConfig,
      icloud_folder: "/Users/lee/Library/Mobile Documents/com~apple~CloudDocs/ThreadTote",
    }),
    saveAutoSyncConfig: async config => {
      currentConfig = config;
      return { config_path: "~/.threadtote/auto-sync.json", config: currentConfig };
    },
    getAutoSyncStatus: async () => ({
      configured: true,
      last_sync_at: Math.floor(Date.now() / 1000) - 120,
      total: 6,
      synced: 4,
      pending_new: 1,
      pending_update: 1,
      pending_removal: 0,
      items: [
        { key: "claude-code/sessions/projects/threadtote/session-9f2a1c.jsonl", agent: "claude-code", category: "sessions", relative_path: "projects/threadtote/session-9f2a1c.jsonl", status: "pending_new", bytes: 142_000 },
        { key: "codex/sessions/sessions/rollout-2026-12-14-threadtote.jsonl", agent: "codex", category: "sessions", relative_path: "sessions/rollout-2026-12-14-threadtote.jsonl", status: "pending_update", bytes: 184_200 },
      ],
    }),
    getIncomingSync: async () => ({
      devices: ["Mac Studio"],
      items: [
        { agent: "codex", category: "sessions", relative_path: "sessions/rollout-2026-12-13-northstar.jsonl", device_id: "Mac Studio", bytes: 96_400, review: false },
      ],
      projects: [],
    }),
    listSyncWorkspaces: async () => ({ enabled: true, local: [], remote: [], legacy: [] }),
    getAutoSyncHistory: async () => ({ history: [], pending_conflicts: [] }),
    getHooksConfig: async () => ({ config_path: "~/.threadtote/hooks.json", hooks: [] }),
    getHookLogs: async () => ({ log_path: "~/.threadtote/hooks.log", runs: [] }),
    getAutoSyncScheduler: async () => ({ supported: true, installed: false, backend: "launchd", detail: "" }),
    getAutostartStatus: async () => ({ supported: true, enabled: false, backend: "launchd", detail: "" }),
    setAutostartEnabled: async enabled => ({ supported: true, enabled, backend: "launchd", detail: "" }),
  };
}
