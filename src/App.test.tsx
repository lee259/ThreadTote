// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoSyncHistoryEntry, AutoSyncProgress, AutoSyncReport, ConfigurationPlan, Desktop, MenuAction, RestoreProgress, RestoreReport, SyncReport, UpdateDownloadProgress } from "./tauri/protocol";
import { DesktopApp } from "./App";
import { desktop } from "./tauri/native";

function expectDraggableBackground(toolbar: HTMLElement) {
  expect(["", "true"]).toContain(toolbar.getAttribute("data-tauri-drag-region"));
  expect(toolbar.querySelector("button[data-tauri-drag-region], button [data-tauri-drag-region]")).toBeNull();
}

vi.mock("./tauri/native", () => ({
  desktop: {
    inventory: vi.fn(),
    onBundleOpened: vi.fn(),
    onBundleDrag: vi.fn(),
    onMenuAction: vi.fn(),
    syncMenuLanguage: vi.fn(),
    openExternalUrl: vi.fn().mockResolvedValue(undefined),
    takeOpenedBundle: vi.fn(),
    checkUpdate: vi.fn(),
    installUpdate: vi.fn(),
    restartAfterUpdate: vi.fn(),
    pick: vi.fn(),
    previewItem: vi.fn(),
    previewExport: vi.fn(),
    saveExport: vi.fn(),
    previewExportSet: vi.fn(),
    cancelExportPreview: vi.fn().mockResolvedValue(undefined),
    saveExportSet: vi.fn(),
    generateKey: vi.fn(),
    bundleEncrypted: vi.fn(),
    restore: vi.fn(),
    openRestoredProject: vi.fn(),
    loadRestoreReport: vi.fn(),
    verifyRestoredSessions: vi.fn(),
    verifyRestoredMemories: vi.fn(),
    manageConfiguration: vi.fn(),
    syncSessions: vi.fn(),
    checkReconnection: vi.fn(),
    restoreHistory: vi.fn(),
    rollbackSync: vi.fn(),
    getHooksConfig: vi.fn(),
    saveHooksConfig: vi.fn(),
    testHook: vi.fn(),
    getHookLogs: vi.fn(),
    getAutoSyncConfig: vi.fn(),
    saveAutoSyncConfig: vi.fn(),
    configureWorkspaces: vi.fn(),
    listSyncWorkspaces: vi.fn(),
    planProjects: vi.fn(),
    restoreProjects: vi.fn(),
    previewWorkspaceChanges: vi.fn(),
    shareWorkspaceChanges: vi.fn(),
    restoreSyncWorkspace: vi.fn(),
    getIncomingSync: vi.fn(),
    syncCleanup: vi.fn(),
    compactSyncHistory: vi.fn(),
    repairGitCache: vi.fn(),
    getAutoSyncStatus: vi.fn(),
    runAutoSync: vi.fn(),
    runWorkbenchSync: vi.fn(),
    pushSelectionToRemote: vi.fn(),
    cancelAutoSync: vi.fn().mockResolvedValue(undefined),
    installClaudeSyncHook: vi.fn(),
    installCodexSyncHook: vi.fn(),
    testAutoSyncConnection: vi.fn().mockResolvedValue({ ok: true, transport: "git", detail: "Connected", remote_devices: [] }),
    getAutoSyncHistory: vi.fn().mockResolvedValue({ history: [], pending_conflicts: [] }),
    previewAutoSyncConflict: vi.fn(),
    resolveAutoSyncConflict: vi.fn().mockResolvedValue({ resolved: true, resolution: "keep_local", local_path: "", remaining_conflicts: [] }),
    getAutoSyncScheduler: vi.fn().mockResolvedValue({ supported: true, installed: false, backend: "launchd", detail: "" }),
    installAutoSyncScheduler: vi.fn().mockResolvedValue({ supported: true, installed: true, backend: "launchd", detail: "" }),
    uninstallAutoSyncScheduler: vi.fn().mockResolvedValue({ supported: true, installed: false, backend: "launchd", detail: "" }),
    getAutostartStatus: vi.fn().mockResolvedValue({ supported: true, enabled: false, backend: "launchd", detail: "" }),
    setAutostartEnabled: vi.fn().mockResolvedValue({ supported: true, enabled: true, backend: "launchd", detail: "" }),
    onAutoSyncCompleted: vi.fn().mockResolvedValue(() => {}),
    onAutoSyncProgress: vi.fn().mockResolvedValue(() => {}),
  },
}));
const api = vi.mocked(desktop);

beforeEach(() => {
  vi.resetAllMocks();
  api.onBundleOpened.mockResolvedValue(() => {});
  api.onBundleDrag.mockResolvedValue(() => {});
  api.onMenuAction.mockResolvedValue(() => {});
  api.syncMenuLanguage.mockResolvedValue(undefined);
  api.getHooksConfig.mockResolvedValue({ config_path: "/tmp/hooks.toml", hooks: [] });
  api.saveHooksConfig.mockImplementation(async hooks => ({ config_path: "/tmp/hooks.toml", hooks }));
  api.getHookLogs.mockResolvedValue({ log_path: "/tmp/hook-runs.jsonl", runs: [] });
  api.getAutoSyncConfig.mockResolvedValue({
    config_path: "/tmp/sync.toml",
    config: {
      enabled: false,
      transport: { kind: "git", repo_url: "", branch: "main", local_clone: "/tmp/sync-repo" },
      device_id: "test-mac",
      agents: ["codex", "claude-code"],
      recipient: null,
      identity: null,
      interval_minutes: 15,
      auto_merge: true,
    },
  });
  api.getIncomingSync.mockResolvedValue({ devices: [], items: [] });
  api.getAutoSyncStatus.mockResolvedValue({
    configured: false,
    total: 0,
    synced: 0,
    pending_new: 0,
    pending_update: 0,
    last_sync_at: null,
    items: [],
  });
  api.takeOpenedBundle.mockResolvedValue(null);
  api.checkUpdate.mockResolvedValue({ status: "current", current_version: "0.3.0" });
  window.localStorage.clear();
  window.localStorage.setItem("agent-move.language", "zh-CN");
  document.documentElement.removeAttribute("data-mantine-color-scheme");
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  });
  api.inventory.mockImplementation(async agent => agent === "claude-code" ? {
    sessions: [], skills: [], artifacts: [], guidance: [], memories: [], configuration: [], session_projects: [],
  } : {
    skills: ["keep-skill", "skip-skill"],
    sessions: ["sessions/a.jsonl"],
    artifacts: ["generated_images/skip.png"],
    guidance: [],
    memories: [],
    configuration: [],
    session_projects: [
      { project: "/work/example-project", sessions: ["sessions/a.jsonl"] },
    ],
    session_locations: {
      "sessions/a.jsonl": { git_root: "/work/example-project", within_codex_home: false },
    },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function waitForExportReady() {
  await screen.findByRole("region", { name: "导出清单" });
  await waitFor(() => expect(screen.getByRole("button", { name: "导入" })).toHaveProperty("disabled", false));
}

async function openGlobalCategory(user: ReturnType<typeof userEvent.setup>, name: RegExp | string) {
  await waitForExportReady();
  await user.click(screen.getByRole("tab", { name: "全局与选项" }));
  await user.click(await screen.findByRole("button", { name }));
}

async function openOptions(user: ReturnType<typeof userEvent.setup>) {
  await waitForExportReady();
  await user.click(screen.getByRole("tab", { name: "全局与选项" }));
  await user.click(screen.getByRole("button", { name: "选项与额外文件" }));
}

async function previewBundle(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "导出" }));
  await user.click(screen.getByRole("button", { name: "预览迁移包" }));
}

async function openSyncPreview(plan: SyncReport) {
  const user = userEvent.setup();
  api.bundleEncrypted.mockResolvedValue(false);
  api.pick.mockResolvedValueOnce("/tmp/new.zip").mockResolvedValueOnce("/tmp/work");
  api.syncSessions.mockResolvedValueOnce(plan);
  render(<DesktopApp />);
  await screen.findByRole("region", { name: "导出清单" });
  await waitFor(() => expect(screen.getByRole("button", { name: "导入" })).toHaveProperty("disabled", false));
  await user.click(screen.getByRole("button", { name: "导入" }));
  await user.click(screen.getByRole("button", { name: "从迁移包更新" }));
  await user.click(await screen.findByRole("button", { name: "选择文件" }));
  await screen.findByText("new.zip");
  await user.click(screen.getByRole("button", { name: "设置位置" }));
  await user.click(screen.getByRole("button", { name: "预览会话同步" }));
  await screen.findByRole("heading", { name: "会话同步预览" });
  return user;
}

const syncPlan: SyncReport = {
  destination: "/tmp/work",
  plan_id: "plan-1",
  sessions: [
    { id: "a", path: "sessions/a.jsonl", action: "fast_forward" },
    { id: "b", path: "sessions/b.jsonl", action: "conflict" },
  ],
};

describe("桌面迁移", () => {
  it("默认包含两个 Provider，确认后写入一个迁移包，导入后可打开各自的结果", async () => {
    const user = userEvent.setup();
    const claude = { agent: "claude-code" as const, sessions: [], session_projects: [],
      artifacts: [], guidance: ["CLAUDE.md"], skills: [], memories: [], configuration: [] };
    api.inventory.mockResolvedValueOnce(await api.inventory()).mockResolvedValueOnce(claude);
    const fields = { files: [], project: null, project_tracked_files: [], project_tracked_changes: [] };
    api.previewExportSet.mockResolvedValue({
      ...fields, plan_id: "combined", providers: [
        { ...fields, plan_id: "codex", agent: "codex", files: ["codex/AGENTS.md"] },
        { ...fields, plan_id: "claude", agent: "claude-code", files: ["claude/CLAUDE.md"] },
      ],
    });
    let finishSave!: () => void;
    api.saveExportSet.mockImplementationOnce(() => new Promise(resolve => {
      finishSave = () => resolve({ bundle: "/tmp/both.zip" });
    }));
    api.pick.mockResolvedValueOnce("/tmp/both.zip").mockResolvedValueOnce("/tmp/received");
    api.bundleEncrypted.mockResolvedValue(false);
    const codexRestore = { agent: "codex" as const, destination: "/tmp/received/codex", plan_id: "restore",
      selected_files: ["codex/AGENTS.md"] };
    const claudeRestore = { agent: "claude-code" as const, destination: "/tmp/received/claude-code",
      plan_id: "restore", selected_files: ["claude/CLAUDE.md"] };
    const restored = { plan_id: "restore", destination: "/tmp/received", selected_files: [],
      providers: [codexRestore, claudeRestore] };
    let reportProgress: (progress: RestoreProgress) => void = () => {};
    let finishPreview: () => void = () => {};
    let finishRestore: () => void = () => {};
    api.restore
      .mockImplementationOnce((...args) => {
        reportProgress = progress => args[6]?.(progress);
        return new Promise(resolve => { finishPreview = () => resolve(restored); });
      })
      .mockImplementationOnce((...args) => {
        reportProgress = progress => args[6]?.(progress);
        return new Promise(resolve => { finishRestore = () => resolve(restored); });
      });
    api.loadRestoreReport
      .mockRejectedValueOnce(new Error("Provider report temporarily unavailable"))
      .mockResolvedValueOnce(claudeRestore)
      .mockResolvedValueOnce(codexRestore);

    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    const scope = () => within(screen.getByRole("group", { name: "打包范围" }));
    for (const name of ["Codex", "Claude Code"]) {
      expect(scope().getByRole("checkbox", { name: `将 ${name} 加入迁移包`, checked: true })).toBeTruthy();
    }
    const claudeToggle = scope().getByRole("checkbox", { name: "将 Claude Code 加入迁移包" });
    await user.click(claudeToggle);
    expect(screen.queryByRole("button", { name: "在这台电脑导入" })).toBeNull();
    expect(screen.getByRole("button", { name: "ZIP，未加密" })).toBeTruthy();
    expect(scope().getByRole("checkbox", { name: "将 Claude Code 加入迁移包", checked: false })).toBeTruthy();
    await user.click(scope().getByRole("checkbox", { name: "将 Claude Code 加入迁移包" }));
    await previewBundle(user);
    await screen.findByRole("heading", { name: "迁移包预览" });
    expect(screen.getByText("claude/CLAUDE.md")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "保存迁移包" }));
    const reportSave = api.saveExportSet.mock.calls[0]![3]!;
    expect(reportSave).toBeTypeOf("function");
    await act(async () => reportSave({ phase: "packing", provider_index: 0, provider_total: 2, completed: 25, total: 100 }));
    expect(screen.getByRole("progressbar", { name: "正在打包文件" }).getAttribute("aria-valuenow")).toBe("25");
    expect(screen.getByText("Claude Code · 25%")).toBeTruthy();
    await act(async () => reportSave({ phase: "workspaces", provider_index: 1, provider_total: 2, completed: 3, total: 27 }));
    expect(screen.getByText("Codex · 3 / 27")).toBeTruthy();
    await act(async () => reportSave({ phase: "writing", provider_index: 0, provider_total: 1, completed: 90, total: 100 }));
    expect(screen.getByRole("progressbar", { name: "正在写入迁移包" }).getAttribute("aria-valuenow")).toBe("90");
    await act(async () => finishSave());
    await screen.findByText("/tmp/both.zip");
    expect(api.saveExportSet).toHaveBeenCalledTimes(1);
    expect(api.saveExportSet).toHaveBeenCalledWith([
      expect.objectContaining({ sessions: ["sessions/a.jsonl"] }),
      expect.objectContaining({ agent: "claude-code", guidance: true }),
    ], "combined", undefined, expect.any(Function));

    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("both.zip");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await act(async () => reportProgress({ phase: "reading", percent: 25 }));
    expect(screen.getByRole("progressbar", { name: "正在读取迁移包" }).getAttribute("aria-valuenow")).toBe("25");
    await act(async () => finishPreview());
    const route = within(await screen.findByRole("complementary", { name: "恢复目录" }));
    expect(route.getByText("both.zip")).toBeTruthy();
    expect(route.getByText("/tmp/received")).toBeTruthy();
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    expect(screen.getByRole("progressbar", { name: "正在打开迁移包" }).getAttribute("aria-valuenow")).toBeNull();
    await act(async () => reportProgress({ phase: "checking", agent: "claude-code", percent: 42 }));
    expect(screen.getByRole("progressbar", { name: "正在校验 Claude Code 文件" }).getAttribute("aria-valuenow")).toBe("42");
    await user.click(screen.getByRole("button", { name: "导出" }));
    await user.click(screen.getByRole("button", { name: "导入" }));
    expect(screen.getByRole("progressbar", { name: "正在校验 Claude Code 文件" }).getAttribute("aria-valuenow")).toBe("42");
    await act(async () => reportProgress({ phase: "workspace", agent: "claude-code" }));
    expect(screen.getByRole("progressbar", { name: "正在重建 Claude Code 工作区" }).getAttribute("aria-valuenow")).toBeNull();
    await act(async () => finishRestore());
    await screen.findByRole("heading", { name: "恢复完成" });
    await act(async () => reportProgress({ phase: "finishing" }));
    expect(screen.queryByRole("progressbar")).toBeNull();
    await user.click(screen.getByRole("button", { name: "查看 Claude Code 恢复结果" }));
    await screen.findByText(/Provider report temporarily unavailable/);
    expect(screen.getByRole("button", { name: "查看 Codex 恢复结果" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "查看 Claude Code 恢复结果" }));
    await user.click(await screen.findByRole("button", { name: "返回组合恢复结果" }));
    await user.click(screen.getByRole("button", { name: "查看 Codex 恢复结果" }));
    await screen.findByRole("button", { name: "返回组合恢复结果" });
    expect(api.loadRestoreReport.mock.calls).toEqual([
      ["/tmp/received/claude-code"], ["/tmp/received/claude-code"], ["/tmp/received/codex"],
    ]);
    expect(api.restore).toHaveBeenCalledTimes(2);
  });

  it("按来源 Agent 扫描和预览，恢复 Claude Code 后提供原会话续接命令", async () => {
    const user = userEvent.setup();
    const id = "7c2f98d0-7c84-4d26-8bc4-274236d7619e";
    const file = `projects/work/${id}.jsonl`;
    const memory = "projects/work/memory/MEMORY.md";
    const settings = "settings.json";
    const rule = "rules/team.md";
    const command = `CLAUDE_CONFIG_DIR=/tmp/received/claude claude --resume '${id}'`;
    api.inventory.mockResolvedValueOnce(await api.inventory()).mockResolvedValueOnce({
      agent: "claude-code", sessions: [file], skills: [], artifacts: [], guidance: ["CLAUDE.md"],
      session_root: "/tmp/.claude/projects",
      memories: [memory], configuration: [settings, rule],
      session_projects: [{ project: "/tmp/.codex/worktrees/example", sessions: [file] }],
    });
    api.previewExport.mockResolvedValue({
      agent: "claude-code", plan_id: "claude-export", files: [file], project: null,
      project_tracked_files: [], project_tracked_changes: [],
    });
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick.mockResolvedValueOnce("/tmp/claude.zip").mockResolvedValueOnce("/tmp/received");
    const report = {
      agent: "claude-code" as const, plan_id: "claude-restore", destination: "/tmp/received",
      selected_files: [file], native_candidates: [id],
      claude_profile: {
        memories: [{ source: "projects/work/memory", destination: "/tmp/received/claude/projects/received/memory",
          files: ["MEMORY.md"], index_included: true }],
        settings: "/tmp/received/claude/settings.json",
      },
    };
    api.restore.mockResolvedValueOnce(report).mockResolvedValueOnce({
      ...report, claude_sessions: [{ id, source: file, cwd: "/tmp/received/project", resume_command: command }],
    });
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(within(screen.getByRole("group", { name: "打包范围" })).getByRole("button", { name: /Claude Code/ }));
    api.previewItem.mockResolvedValueOnce({ kind: "text", text: "Example conversation", truncated: false });
    await user.click(screen.getByRole("button", { name: `预览 ${file}` }));
    const preview = await screen.findByRole("dialog", { name: "内容预览" });
    expect(within(preview).getByText(`/tmp/.claude/${file}`)).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await openGlobalCategory(user, /记忆/);
    expect(screen.getByRole("checkbox", { name: "MEMORY.md" })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("button", { name: /^配置/ }));
    expect(screen.getByRole("checkbox", { name: settings })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("button", { name: /^规则/ }));
    expect(screen.getByRole("checkbox", { name: "team.md" })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("checkbox", { name: "将 Codex 加入迁移包" }));
    await previewBundle(user);
    await screen.findByRole("heading", { name: "迁移包预览" });
    expect(api.previewExport).toHaveBeenCalledWith(expect.objectContaining({
      agent: "claude-code", sessions: [file], memories: [memory], configuration: [settings, rule], skills: [],
    }), undefined, expect.any(Function));

    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("claude.zip");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    const profile = await screen.findByRole("region", { name: "Claude Code 配置目录" });
    expect(within(profile).getByText("包含 MEMORY.md。")).toBeTruthy();
    expect(within(profile).getByText("已将可移植偏好恢复到隔离配置目录。")).toBeTruthy();
    const panel = await screen.findByRole("region", { name: "在 Claude Code 中续接" });
    await user.click(within(panel).getByRole("button", { name: new RegExp(id) }));
    expect(await navigator.clipboard.readText()).toBe(command);
    expect(api.verifyRestoredSessions).not.toHaveBeenCalled();
  });

  it("选取记忆时先预览内容，恢复后单独验证摘要", async () => {
    const user = userEvent.setup();
    const file = "memories/memory_summary.md";
    const command = "CODEX_HOME=/tmp/restored/codex codex -c 'memories.version=\"v1\"'";
    const store = { version: "v1" as const, directory: "memories", path: "/tmp/restored/codex/memories", files: 1, bytes: 17 };
    api.inventory.mockResolvedValueOnce({
      sessions: [], artifacts: [], skills: [], guidance: [], session_projects: [],
      memories: [file], configuration: [], memory_sizes: { [file]: 17 },
    });
    api.previewItem.mockResolvedValue({ kind: "text", text: "synthetic memory", truncated: false });
    api.previewExport.mockResolvedValue({
      plan_id: "export-memory-plan", files: [`codex/${file}`], project: null,
      project_tracked_files: [], project_tracked_changes: [],
    });
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick.mockResolvedValueOnce("/tmp/memory.zip").mockResolvedValueOnce("/tmp/restored");
    const report = { plan_id: "restore-memory-plan", destination: "/tmp/restored", selected_files: [`codex/${file}`] };
    api.restore.mockResolvedValueOnce({
      ...report, memory_stores: [{ ...store, status: "will_restore" }],
    }).mockResolvedValueOnce({
      ...report, memory_stores: [{ ...store, status: "restored_unverified", launch_command: command }],
    });
    api.verifyRestoredMemories.mockResolvedValue({
      verified: [{ version: "v1", status: "summary_readable" }], failed: [],
    });
    render(<DesktopApp />);

    await openGlobalCategory(user, /记忆/);
    const selected = await screen.findByRole("checkbox", { name: "memory_summary.md" });
    expect(selected).toHaveProperty("checked", true);
    expect(screen.queryByText("synthetic memory")).toBeNull();
    await user.click(screen.getByRole("button", { name: `预览 ${file}` }));
    await screen.findByText("synthetic memory");
    await user.click(screen.getByRole("button", { name: "关闭内容预览" }));
    await previewBundle(user);
    await screen.findByText(`codex/${file}`);
    expect(api.previewExport).toHaveBeenCalledWith(expect.objectContaining({ memories: [file] }), undefined, expect.any(Function));

    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("memory.zip");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await screen.findByText("将恢复到隔离的 Codex 目录");
    await user.click(screen.getByRole("button", { name: "确认恢复" }));
    await screen.findByText("文件已恢复，摘要待验证。");
    await user.click(screen.getByRole("button", { name: "验证记忆" }));
    await screen.findByText("已验证 Codex 可读取摘要");
    expect(api.verifyRestoredMemories).toHaveBeenCalledWith("/tmp/restored", undefined);
    await user.click(screen.getByRole("button", { name: "复制 v1 记忆启动命令" }));
    expect(await navigator.clipboard.readText()).toBe(command);
  });

  it("关联已有仓库后，预览和确认使用同一个目标", async () => {
    const user = userEvent.setup();
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick.mockImplementation(async kind => {
      if (kind === "bundle") return "/tmp/move.zip";
      if (kind === "destination") return "/tmp/restored";
      if (kind === "project") return "/work/existing";
      return null;
    });
    api.restore.mockResolvedValue({
      destination: "/tmp/restored",
      selected_files: [],
      plan_id: "linked-plan",
      linked_checkout: {
        path: "/work/existing", head: "matching-head", branch: "work",
        changes: ["M  tracked.txt"], snapshot_directory: "/tmp/restored/project",
      },
    });
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await user.click(await screen.findByText("恢复选项"));
    await user.click(screen.getByRole("button", { name: "关联已有 Git 仓库" }));
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    expect(await screen.findByText("来源项目的文件和改动保存在 /tmp/restored/project。")).toBeTruthy();
    expect(screen.getByRole("list", { name: "目标仓库保留的本地改动" }).textContent).toContain("M  tracked.txt");
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/move.zip", undefined, "/tmp/restored", undefined, {}, "/work/existing", expect.any(Function));
    await user.click(screen.getByRole("button", { name: "确认恢复" }));
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/move.zip", undefined, "/tmp/restored", "linked-plan", {}, "/work/existing", expect.any(Function));
  });

  it("重绑缺失文件后携带新计划恢复，再单独确认配置启用", async () => {
    const user = userEvent.setup();
    const source = "/old/guide.pdf";
    const target = "/new/guide.pdf";
    const base = { destination: "/tmp/restored", selected_files: ["configuration/config.toml"] };
    const reference = { session_id: "thread-1", source, target: null, status: "missing" as const };
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick.mockResolvedValueOnce("/tmp/workspaces.zip").mockResolvedValueOnce("/tmp/restored").mockResolvedValueOnce(target);
    api.restore.mockResolvedValueOnce({ ...base, plan_id: "base", references: [reference] })
      .mockResolvedValueOnce({ ...base, plan_id: "relinked", references: [{ ...reference, target, status: "linked" }] })
      .mockResolvedValueOnce({ ...base, plan_id: "relinked", configuration: ["config.toml"] });
    const plan = {
      plan_id: "settings", action: "activate" as const, rollback_available: false, changed: [],
      items: [{ path: "config.toml", status: "create" as const, preview: 'model = "fixture"' }],
    };
    api.manageConfiguration.mockResolvedValueOnce(plan).mockResolvedValueOnce({ ...plan, changed: ["config.toml"], rollback_available: true });
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("workspaces.zip");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await user.click(await screen.findByRole("button", { name: "重新关联文件" }));
    await screen.findByText(target);
    await user.click(screen.getByRole("button", { name: "确认恢复" }));
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/workspaces.zip", undefined, "/tmp/restored", "relinked", { [source]: target }, undefined, expect.any(Function));
    await user.click(await screen.findByText("高级恢复详情"));
    await user.click(screen.getByRole("button", { name: "预览启用" }));
    expect(api.manageConfiguration).toHaveBeenLastCalledWith("/tmp/restored", "activate", undefined);
    await user.click(await screen.findByRole("button", { name: "确认启用" }));
    expect(api.manageConfiguration).toHaveBeenLastCalledWith("/tmp/restored", "activate", "settings");
  });

  it("能从 Claude Code 的恢复报告预览并确认启用便携 MCP", async () => {
    const user = userEvent.setup();
    const destination = "/tmp/restored/claude-code";
    api.pick.mockResolvedValueOnce(destination);
    api.loadRestoreReport.mockResolvedValue({
      agent: "claude-code", plan_id: "recorded", destination, selected_files: ["configuration/.claude.json"],
      configuration: [".claude.json"],
    });
    const plan: ConfigurationPlan = {
      plan_id: "claude-mcp", action: "activate", rollback_available: false, changed: [],
      items: [{ path: ".claude.json", status: "create", preview: '{"mcpServers": {}}' }],
    };
    api.manageConfiguration
      .mockResolvedValueOnce(plan)
      .mockResolvedValueOnce({ ...plan, rollback_available: true, changed: [".claude.json"], items: [] });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "导入" }));
    await user.click(screen.getByRole("button", { name: "打开已有恢复目录" }));
    await user.click(await screen.findByText("高级恢复详情"));
    await user.click(screen.getByRole("button", { name: "预览启用" }));
    expect(api.manageConfiguration).toHaveBeenLastCalledWith(destination, "activate", undefined);
    expect(await screen.findByText("将启用")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "确认启用" }));
    expect(api.manageConfiguration).toHaveBeenLastCalledWith(destination, "activate", "claude-mcp");
  });

  it("重新打开已有恢复目录后仍能预览配置回滚", async () => {
    const user = userEvent.setup();
    api.pick.mockResolvedValueOnce("/tmp/restored");
    api.loadRestoreReport.mockResolvedValue({
      plan_id: "recorded", destination: "/tmp/restored", selected_files: [], configuration: ["config.toml"],
      dependencies: { unreadable: [], entries: [{
        kind: "plugin", name: "review", workspace: null, enabled: true, marketplace: "fixture-market",
        marketplace_source: "https://github.com/example/fixture-market.git", version: "1.2.3", transport: null, environment: [],
      }] },
    });
    api.manageConfiguration.mockResolvedValue({
      plan_id: "rollback", action: "rollback", rollback_available: true, changed: [],
      items: [{ path: "config.toml", status: "remove" }],
    });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "导入" }));
    await user.click(screen.getByRole("button", { name: "打开已有恢复目录" }));
    await user.click(await screen.findByText("高级恢复详情"));
    const checklist = within(screen.getByRole("region", { name: "Codex 重连清单" }));
    expect(checklist.getByText(/review@fixture-market · 1\.2\.3/)).toBeTruthy();
    expect(checklist.getByText("市场来源：https://github.com/example/fixture-market.git")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "预览回滚" }));
    await screen.findByRole("button", { name: "确认回滚" });
    expect(api.loadRestoreReport).toHaveBeenCalledWith("/tmp/restored");
    expect(api.manageConfiguration).toHaveBeenLastCalledWith("/tmp/restored", "rollback", undefined);
    expect(api.restore).not.toHaveBeenCalled();
  });

  it("同步到已有目录时先展示写入范围，确认时提交同一个方案", async () => {
    const user = await openSyncPreview(syncPlan);
    api.syncSessions.mockResolvedValueOnce({ ...syncPlan, applied: ["a"] });
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "会话同步预览" }),
    );
    expect(screen.getByText("2 个会话 · 1 个待写入")).toBeTruthy();
    const changes = within(
      screen.getByRole("list", { name: "会话变更清单" }),
    ).getAllByRole("listitem");
    expect(within(changes[0]!).getByText("b.jsonl")).toBeTruthy();
    expect(within(changes[0]!).getByText("冲突，保留目标")).toBeTruthy();
    expect(within(changes[1]!).getByText("更新会话")).toBeTruthy();
    expect(api.pick).toHaveBeenLastCalledWith("syncDestination");
    expect(api.syncSessions).toHaveBeenLastCalledWith(
      "/tmp/new.zip",
      undefined,
      "/tmp/work",
    );
    await user.click(screen.getByRole("button", { name: "确认同步" }));
    await screen.findByText("已写入 1 个会话。");
    expect(api.syncSessions).toHaveBeenLastCalledWith(
      "/tmp/new.zip",
      undefined,
      "/tmp/work",
      "plan-1",
      undefined,
    );
    expect(window.localStorage.getItem("agent-move.last-sync-destination")).toBe(
      "/tmp/work",
    );
  });

  it("同步预览过期后，沿用原包和目标目录重新预览，再由用户确认新方案", async () => {
    const user = await openSyncPreview(syncPlan);
    const updatedPlan: SyncReport = { ...syncPlan, plan_id: "plan-2" };
    api.syncSessions
      .mockRejectedValueOnce("迁移包或目标会话已经变化，请重新预览")
      .mockResolvedValueOnce(updatedPlan)
      .mockResolvedValueOnce({ ...updatedPlan, applied: ["a"] });
    await user.click(screen.getByRole("button", { name: "确认同步" }));
    const alert = await screen.findByRole("alert", { name: "需要重新预览" });
    expect(document.activeElement).toBe(within(alert).getByRole("heading", { name: "需要重新预览" }));
    expect(
      within(alert).getByText("迁移包或目标会话已经变化，请重新预览"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "确认同步" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新预览" }));
    const confirm = await screen.findByRole("button", { name: "确认同步" });
    expect(api.pick).toHaveBeenCalledTimes(2);
    expect(api.syncSessions.mock.calls).toEqual([
      ["/tmp/new.zip", undefined, "/tmp/work"],
      ["/tmp/new.zip", undefined, "/tmp/work", "plan-1", undefined],
      ["/tmp/new.zip", undefined, "/tmp/work"],
    ]);
    await user.click(confirm);
    await screen.findByText("已写入 1 个会话。");
    expect(api.syncSessions).toHaveBeenLastCalledWith(
      "/tmp/new.zip",
      undefined,
      "/tmp/work",
      "plan-2",
      undefined,
    );
  });

  it("从恢复历史预览回滚，再确认同一操作", async () => {
    api.restoreHistory.mockResolvedValue({
      destination: "/tmp/work",
      restored_at: 1_700_000_000,
      operations: [{ id: "sync-operation", timestamp: 1_700_000_001, changes: 1, recoverable: 1, rolled_back: 0 }],
    });
    const rollback = {
      operation_id: "sync-operation",
      plan_id: "rollback-preview",
      items: [{ path: "codex/rules/new.rules", status: "remove_added" as const }],
      changed: [],
      errors: [],
    };
    api.rollbackSync
      .mockResolvedValueOnce(rollback)
      .mockResolvedValueOnce({ ...rollback, changed: ["codex/rules/new.rules"] });
    const user = await openSyncPreview(syncPlan);
    await user.click(screen.getByRole("button", { name: "查看记录" }));
    await user.click(await screen.findByRole("button", { name: "预览同步回滚" }));
    await screen.findByText("codex/rules/new.rules");
    await user.click(screen.getByRole("button", { name: "确认同步回滚" }));
    await screen.findByText("已回滚 1 个文件");
    expect(api.rollbackSync.mock.calls).toEqual([
      ["/tmp/work", "sync-operation", undefined],
      ["/tmp/work", "sync-operation", "rollback-preview"],
    ]);
  });

  it("同步已写入时，刷新历史失败仍保留同步结果", async () => {
    const user = await openSyncPreview(syncPlan);
    const history = { destination: "/tmp/work", operations: [] };
    api.restoreHistory
      .mockResolvedValueOnce(history)
      .mockRejectedValueOnce(new Error("History unavailable"))
      .mockResolvedValueOnce(history);
    api.syncSessions.mockResolvedValueOnce({ ...syncPlan, applied: ["a"] });

    await user.click(screen.getByRole("button", { name: "查看记录" }));
    const refresh = await screen.findByRole("button", { name: "刷新记录" });
    await user.click(screen.getByRole("button", { name: "确认同步" }));
    await screen.findByText("已写入 1 个会话。");
    expect(await screen.findByText("History unavailable")).toBeTruthy();
    await user.click(refresh);
    await waitFor(() => expect(screen.queryByText("History unavailable")).toBeNull());
    expect(screen.getByText("已写入 1 个会话。")).toBeTruthy();
  });

  it("文件已写入但 Codex 无法读取时，分别显示写入、备份和验证结果", async () => {
    const user = await openSyncPreview(syncPlan);
    api.syncSessions.mockResolvedValueOnce({
      ...syncPlan,
      applied: ["a"],
      backup_directory: "/tmp/work/backup",
      verification: {
        verified: [],
        failed: [{ id: "a", reason: "无法读取会话历史" }],
        archive_only: [],
      },
    });
    await user.click(screen.getByRole("button", { name: "确认同步" }));
    const result = await screen.findByRole("heading", { name: "会话同步结果" });
    expect(document.activeElement).toBe(result);
    expect(screen.getByText("已写入 1 个会话。")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "备份目录" }));
    expect(screen.getByText("/tmp/work/backup")).toBeTruthy();
    expect(
      screen.getByText("Codex 可读取 0 个会话，验证失败 1 个。"),
    ).toBeTruthy();
    const row = screen.getByText("a.jsonl").closest("li")!;
    expect(within(row).getByText("已写入")).toBeTruthy();
    expect(within(row).getByText("验证失败")).toBeTruthy();
    expect(within(row).getByText("无法读取会话历史")).toBeTruthy();
  });

  it("同步写入后无法执行验证时，显示错误并保留写入结果", async () => {
    const user = await openSyncPreview(syncPlan);
    api.syncSessions.mockResolvedValueOnce({
      ...syncPlan,
      applied: ["a"],
      verification_error: "Codex CLI unavailable",
    });

    await user.click(screen.getByRole("button", { name: "确认同步" }));
    const alert = await screen.findByRole("alert", { name: "无法完成读取验证" });
    expect(within(alert).getByText("Codex CLI unavailable")).toBeTruthy();
    expect(screen.getByText("已写入 1 个会话。")).toBeTruthy();
  });

  it("只有已同步会话时，明确提示无需写入并允许单独验证", async () => {
    const unchanged: SyncReport = {
      ...syncPlan,
      sessions: [{ id: "a", path: "sessions/a.jsonl", action: "unchanged" }],
    };
    const user = await openSyncPreview(unchanged);
    api.syncSessions.mockResolvedValueOnce({
      ...unchanged,
      applied: [],
      verification: {
        verified: [{ id: "a", turns: 1 }],
        failed: [],
        archive_only: [],
      },
    });
    expect(screen.getByText("本次无需写入会话。")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "验证已有会话" }));
    await screen.findByText("Codex 可读取 1 个会话，验证失败 0 个。");
    expect(screen.getByText("已写入 0 个会话。")).toBeTruthy();
  });

  it("按项目路径查找会话并保留默认勾选", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await waitForExportReady();
    await user.type(
      screen.getByRole("textbox", { name: "搜索工作区或内容" }),
      "example-project",
    );
    expect(screen.getByText(/\/work\/example-project/)).toBeTruthy();
    expect(
      (
        (await screen.findByRole("checkbox", {
          name: "a.jsonl",
        })) as HTMLInputElement
      ).checked,
    ).toBe(true);
  });

  it("可以查看查看内容，关闭后回到原条目", async () => {
    const user = userEvent.setup();
    api.previewItem.mockResolvedValue({ kind: "text", text: "Skill 示例正文", truncated: false });
    render(<DesktopApp />);
    await openGlobalCategory(user, /共享 Skill/);
    const checkbox = await screen.findByRole("checkbox", { name: "keep-skill" }) as HTMLInputElement;
    await user.click(checkbox);
    const preview = screen.getByRole("button", { name: "预览 keep-skill" });

    await user.click(preview);
    const dialog = await screen.findByRole("dialog", { name: "内容预览" });
    await within(dialog).findByText("Skill 示例正文");
    expect(api.previewItem).toHaveBeenCalledWith("skills", "keep-skill");
    expect(checkbox.checked).toBe(false);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(preview));
    expect(checkbox.checked).toBe(false);
    expect(api.previewExport).not.toHaveBeenCalled();
    await user.click(checkbox);
    expect(checkbox.checked).toBe(true);
  });

  it("迁移包预览提示原档会话，明确补选项目后重新生成预览", async () => {
    const user = userEvent.setup();
    const path = "/work/example-project";
    const session = "sessions/a.jsonl";
    const plan = {
      plan_id: "export-plan",
      files: [`original/${session}`],
      project: null,
      project_tracked_files: [],
      project_tracked_changes: [],
    };
    api.previewExport
      .mockResolvedValueOnce({
        ...plan,
        session_plan: [
          { id: "a", path: session, cwd: path, status: "archive_only", suggested_project: path },
          { id: "b", path: "sessions/b.jsonl", cwd: path, status: "archive_only", suggested_project: null, reason: "session_id_mismatch" },
        ],
      })
      .mockResolvedValueOnce({ ...plan, project: path });
    render(<DesktopApp />);
    await openOptions(user);
    const codexOptions = screen.getByRole("region", { name: "Codex 选项" });
    await user.click(within(codexOptions).getByRole("checkbox", { name: "包含关联工作区" }));
    await user.click(screen.getByRole("tab", { name: "工作区" }));
    expect(screen.getByText("续接需要工作区")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "预览迁移包" }));
    await screen.findByText(/1 个会话的工作目录无法映射/);
    expect(screen.getByText(/1 个会话的文件名与记录 ID 不一致/)).toBeTruthy();
    expect(api.saveExport).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "一并迁移项目 example-project" }));
    await screen.findByText("Git 项目范围");
    expect(api.previewExport).toHaveBeenLastCalledWith(expect.objectContaining({
      project: path,
      sessions: [session],
    }), undefined, expect.any(Function));
    expect(api.saveExport).not.toHaveBeenCalled();
  });

  it.each([true, false])("从预览补选 Claude Code 的工作区时命中正确的 Provider（组合包：%s）", async combined => {
    const user = userEvent.setup();
    const path = "/work/claude-workspace";
    const session = "projects/example/session.jsonl";
    const codex = await api.inventory();
    api.inventory.mockResolvedValueOnce(codex).mockResolvedValueOnce({
      ...codex,
      skills: [], artifacts: [], session_locations: {},
      sessions: [session], session_projects: [{ project: path, sessions: [session] }],
    });
    const fields = { files: [], project: null, project_tracked_files: [], project_tracked_changes: [] };
    const claude = {
      ...fields,
      agent: "claude-code" as const,
      plan_id: "claude-old",
      session_plan: [{ id: "a", path: session, cwd: path, status: "archive_only" as const, suggested_project: path }],
    };
    const updatedClaude = { ...claude, plan_id: "claude-new", project: path, session_plan: [] };
    if (combined) {
      const codexPlan = { ...fields, agent: "codex" as const, plan_id: "codex", project: "/work/example-project" };
      api.previewExportSet
        .mockResolvedValueOnce({ ...fields, plan_id: "old", providers: [codexPlan, claude] })
        .mockResolvedValueOnce({ ...fields, plan_id: "new", providers: [codexPlan, updatedClaude] });
    } else {
      api.previewExport.mockResolvedValueOnce(claude).mockResolvedValueOnce(updatedClaude);
    }

    render(<DesktopApp />);
    if (!combined) await user.click(screen.getByRole("checkbox", { name: "将 Codex 加入迁移包" }));
    await previewBundle(user);
    await user.click(await screen.findByRole("button", { name: "一并迁移项目 claude-workspace" }));

    const updatedSelection = expect.objectContaining({ agent: "claude-code", project: path, sessions: [session] });
    await waitFor(() => {
      if (combined) {
        expect(api.previewExportSet).toHaveBeenLastCalledWith([
          expect.objectContaining({ project: "/work/example-project" }), updatedSelection,
        ], undefined, expect.any(Function));
      } else {
        expect(api.previewExport).toHaveBeenLastCalledWith(updatedSelection, undefined, expect.any(Function));
      }
    });
    expect(await screen.findByRole("button", { name: "保存迁移包" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "一并迁移项目 claude-workspace" })).toBeNull();
  });

  it("默认全选，取消保存后保留范围，重试时使用当前计划", async () => {
    const user = userEvent.setup();
    api.previewExport.mockResolvedValue({
      plan_id: "export-plan", files: [], project: null,
      project_tracked_files: [], project_tracked_changes: [],
    });
    api.saveExport.mockResolvedValueOnce(null).mockResolvedValueOnce({ bundle: "/tmp/selected.age" });
    render(<DesktopApp />);

    await openGlobalCategory(user, /共享 Skill/);
    const skip = screen.getByRole("checkbox", { name: "skip-skill" });
    expect(skip).toHaveProperty("checked", true);
    await user.click(skip);
    await user.click(screen.getByRole("button", { name: "预览迁移包" }));
    await user.click(await screen.findByRole("button", { name: "保存迁移包" }));
    await waitFor(() => expect(api.saveExport).toHaveBeenCalledWith(expect.objectContaining({
      sessions: ["sessions/a.jsonl"], skills: ["keep-skill"], project: "/work/example-project",
    }), "export-plan", undefined, expect.any(Function)));
    expect(screen.getByRole("heading", { name: "迁移包预览" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "迁移包已准备好" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "返回选择" }));
    await openOptions(user);
    const codexOptions = screen.getByRole("region", { name: "Codex 选项" });
    await user.click(within(codexOptions).getByRole("checkbox", { name: "包含关联工作区" }));
    await user.click(screen.getByRole("checkbox", { name: "使用接收设备公钥加密" }));
    expect(screen.getByRole("button", { name: "预览迁移包" })).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText("接收设备公钥"), "age1test");
    await user.click(screen.getByRole("button", { name: "预览迁移包" }));
    await user.click(await screen.findByRole("button", { name: "保存加密迁移包" }));
    await screen.findByRole("heading", { name: "迁移包已准备好" });
    expect(api.saveExport).toHaveBeenLastCalledWith(expect.objectContaining({
      sessions: ["sessions/a.jsonl"], skills: ["keep-skill"], project: undefined,
    }), "export-plan", "age1test", expect.any(Function));
    expect(screen.getByText("/tmp/selected.age")).toBeTruthy();
  });

  it("同一工作区展示两个 Agent，取消工作区保留会话并更新预估体积", async () => {
    const user = userEvent.setup();
    const project = "/work/Northstar";
    const codex = "sessions/north.jsonl";
    const claude = "projects/north/session.jsonl";
    api.inventory.mockImplementation(async agent => {
      const file = agent === "claude-code" ? claude : codex;
      return {
        sessions: [file], artifacts: [], skills: [], guidance: [], memories: [], configuration: [],
        session_projects: [{ project, sessions: [file] }],
        session_locations: { [file]: { git_root: project, within_codex_home: false } },
        session_titles: { [file]: agent === "claude-code" ? "发布清单" : "修复跳转" },
        session_sizes: { [file]: 1024 },
        workspace_object_sizes: agent === "claude-code" ? undefined : { [project]: 1024 * 1024 },
      };
    });
    api.previewExportSet.mockResolvedValue({
      plan_id: "plan", files: [], project: null, project_tracked_files: [], project_tracked_changes: [],
    });
    render(<DesktopApp />);
    await screen.findByText("已测源数据约 1.0 MiB（部分大小未知）");
    expect(screen.getByText(/1 个 Git 工作区/)).toBeTruthy();
    const search = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.type(search, "Northstar");
    const matched = screen.getByRole("button", { name: /Northstar/ });
    expect(matched.getAttribute("aria-current")).toBe("page");
    const include = screen.getByRole("checkbox", { name: `包含 Git 工作区 ${project}` });
    expect(include).toHaveProperty("checked", true);
    await user.click(include);
    expect(screen.getByRole("checkbox", { name: "修复跳转" })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "发布清单" })).toHaveProperty("checked", true);
    expect(screen.getAllByText("续接需要工作区")).toHaveLength(1);
    expect(screen.getByText(/本组已选的 2 个会话/)).toBeTruthy();
    api.previewItem.mockResolvedValueOnce({ kind: "text", text: "Northstar session preview", truncated: false });
    await user.click(screen.getByRole("button", { name: `预览 ${codex}` }));
    await screen.findByText("Northstar session preview");
    await user.click(screen.getByRole("button", { name: "关闭内容预览" }));
    expect(screen.getByText(/Git 对象约 2.0 KiB/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "导出", pressed: true })).toBeTruthy();
    await user.click(screen.getByRole("tab", { name: "全局与选项" }));
    await user.click(screen.getByRole("button", { name: "选项与额外文件" }));
    await user.click(screen.getByRole("tab", { name: "工作区" }));
    expect(screen.getByRole("textbox", { name: "搜索工作区或内容" })).toHaveProperty("value", "Northstar");
    expect(screen.getByRole("checkbox", { name: `包含 Git 工作区 ${project}` })).toHaveProperty("checked", false);

    await user.click(screen.getByRole("button", { name: "预览迁移包" }));
    await screen.findByRole("heading", { name: "迁移包预览" });
    expect(api.previewExportSet).toHaveBeenCalledWith([
      expect.objectContaining({ sessions: [codex], project: undefined }),
      expect.objectContaining({ agent: "claude-code", sessions: [claude], project: undefined }),
    ], undefined, expect.any(Function));
    expect(api.saveExportSet).not.toHaveBeenCalled();
  });

  it("两个 Agent 都没有可迁移内容时，启动后进入搬入", async () => {
    api.inventory.mockResolvedValue({
      sessions: [], artifacts: [], skills: [], guidance: [], memories: [], configuration: [], session_projects: [],
    });
    render(<DesktopApp />);
    await screen.findByRole("heading", { name: "导入" });
    expect(api.inventory.mock.calls).toEqual([[], ["claude-code"]]);
    expect(api.previewExport).not.toHaveBeenCalled();
  });

  it("保存因计划过期而失败时，保留范围并重新生成计划", async () => {
    const user = userEvent.setup();
    const plan = { files: [], project: null, project_tracked_files: [], project_tracked_changes: [] };
    const path = "shared/skills/keep-skill/SKILL.md";
    api.previewExport.mockResolvedValueOnce({ ...plan, plan_id: "old", file_fingerprints: { [path]: ["before", 12, 0] } })
      .mockResolvedValueOnce({ ...plan, plan_id: "fresh", file_fingerprints: { [path]: ["after", 15, 0] } });
    api.saveExport.mockRejectedValueOnce("The export inputs changed. Refresh the preview.")
      .mockResolvedValueOnce({ bundle: "/tmp/fresh.zip" });
    render(<DesktopApp />);
    const create = await screen.findByRole("button", { name: "预览迁移包" });
    await waitFor(() => expect(create).toHaveProperty("disabled", false));
    await user.click(create);
    await user.click(await screen.findByRole("button", { name: "保存迁移包" }));
    await screen.findByText("迁移包预览需要更新");
    expect(screen.queryByRole("button", { name: "保存迁移包" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新预览" }));
    await screen.findByText("1 个文件或工作区有变动");
    await user.click(screen.getByRole("button", { name: "任务详情" }));
    await screen.findByText(path);
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "保存迁移包" }));
    await screen.findByText("/tmp/fresh.zip");
    expect(api.saveExport.mock.calls.map(([selection, planId]) => [selection.skills, planId])).toEqual([
      [["keep-skill", "skip-skill"], "old"], [["keep-skill", "skip-skill"], "fresh"],
    ]);
  });

  it("切换页面后保留迁移包预览，保存时沿用原选择", async () => {
    const user = userEvent.setup();
    api.previewExport.mockResolvedValue({
      plan_id: "export-plan",
      files: ["shared/skills/keep-skill/SKILL.md"],
      project: null,
      project_tracked_files: [],
      project_tracked_changes: [],
    });
    api.saveExport.mockResolvedValue({ bundle: "/tmp/selected.zip" });
    render(<DesktopApp />);

    await openGlobalCategory(user, /共享 Skill/);
    await user.click(await screen.findByRole("checkbox", { name: "keep-skill" }));
    await previewBundle(user);
    await screen.findByText("shared/skills/keep-skill/SKILL.md");
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(screen.getByRole("button", { name: "导出" }));
    await user.click(screen.getByRole("button", { name: "保存迁移包" }));

    expect(api.inventory).toHaveBeenCalledTimes(2);
    expect(api.previewExport).toHaveBeenCalledTimes(1);
    expect(api.saveExport).toHaveBeenCalledWith(api.previewExport.mock.calls[0]![0], "export-plan", undefined, expect.any(Function));
    await screen.findByRole("heading", { name: "迁移包已准备好" });
  });

  it("冷启动交接的加密包自动进入恢复页，仍需选择私钥和恢复目录", async () => {
    api.takeOpenedBundle.mockResolvedValueOnce("/tmp/接收 #1.age");
    api.bundleEncrypted.mockResolvedValueOnce(true);
    render(<DesktopApp />);

    await screen.findByRole("heading", { name: "导入" });
    await screen.findByText("接收 #1.age");
    expect(screen.getByRole("button", { name: "预览恢复内容" })).toHaveProperty("disabled", true);
    expect(api.bundleEncrypted).toHaveBeenCalledWith("/tmp/接收 #1.age");
    expect(api.restore).not.toHaveBeenCalled();
  });

  it("运行中接收新包时清除上一个恢复目录", async () => {
    const user = userEvent.setup();
    const unopened = "/tmp/second.zip";
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick.mockResolvedValueOnce("/tmp/first.zip").mockResolvedValueOnce("/tmp/old-folder");
    render(<DesktopApp />);

    await screen.findByRole("region", { name: "导出清单" });
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("first.zip");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "预览恢复内容" })).toHaveProperty("disabled", false));
    api.takeOpenedBundle.mockResolvedValueOnce(unopened);
    api.onBundleOpened.mock.calls[0]![0]();

    await screen.findByText("second.zip");
    expect(screen.queryByText("old-folder")).toBeNull();
    expect(screen.getByRole("button", { name: "预览恢复内容" })).toHaveProperty("disabled", true);
    expect(api.restore).not.toHaveBeenCalled();
  });

  it("手动换包成功才清掉旧位置与密钥，校验失败仍保留原来的表单", async () => {
    const user = userEvent.setup();
    api.pick.mockResolvedValueOnce("/tmp/first.age")
      .mockResolvedValueOnce("/tmp/first.key")
      .mockResolvedValueOnce("/tmp/old-folder")
      .mockResolvedValueOnce("/tmp/broken.zip")
      .mockResolvedValueOnce("/tmp/replacement.age");
    api.bundleEncrypted.mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("Invalid bundle format"))
      .mockResolvedValueOnce(true);
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await user.click(await screen.findByRole("button", { name: "选择私钥" }));
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await screen.findByRole("alert");
    expect(screen.getByText("first.age")).toBeTruthy();
    expect(screen.getByText("/tmp/first.key")).toBeTruthy();
    expect(screen.getByText("old-folder")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await screen.findByText("replacement.age");
    expect(screen.queryByText("/tmp/first.key")).toBeNull();
    expect(screen.queryByText("old-folder")).toBeNull();
    expect(screen.getByRole("button", { name: "预览恢复内容" })).toHaveProperty("disabled", true);
    expect(api.restore).not.toHaveBeenCalled();
  });

  it("打开 Claude Code 的恢复报告时保留原来的 Codex 同步目录", async () => {
    const user = userEvent.setup();
    localStorage.setItem("agent-move.last-sync-destination", "/tmp/codex-recovery");
    api.loadRestoreReport.mockImplementation(async path => ({
      agent: path === "/tmp/claude-recovery" ? "claude-code" : "codex",
      destination: path, plan_id: "report", selected_files: ["skills/example.md"],
    }));
    api.pick.mockResolvedValueOnce("/tmp/claude-recovery");
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "导入" }));
    await user.click(screen.getByRole("button", { name: "打开已有恢复目录" }));
    await screen.findByRole("heading", { name: "恢复完成" });
    expect(localStorage.getItem("agent-move.last-sync-destination")).toBe("/tmp/codex-recovery");
    await user.click(screen.getByRole("button", { name: "从迁移包更新" }));
    expect(await screen.findByText("/tmp/codex-recovery")).toBeTruthy();
  });

  it("拖入迁移包只打开来源，设置位置和确认前不会写入", async () => {
    const user = userEvent.setup();
    api.bundleEncrypted.mockResolvedValue(false);
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "导入" }));
    await screen.findByText("将迁移包拖到这里");
    const [drag] = api.onBundleDrag.mock.lastCall!;
    await act(async () => drag({ type: "drop", paths: ["/tmp/a.zip", "/tmp/b.zip"] }));
    await screen.findByText("请拖入一个 .zip 或 .age 迁移包。");
    expect(api.bundleEncrypted).not.toHaveBeenCalled();
    await act(async () => drag({ type: "drop", paths: ["/tmp/move.zip"] }));
    await screen.findByText("move.zip");
    expect(screen.getByRole("button", { name: "预览恢复内容" })).toHaveProperty("disabled", true);
    expect(api.restore).not.toHaveBeenCalled();
  });

  it("预览期间收到新迁移包后，旧计划不能再确认", async () => {
    const user = userEvent.setup();
    api.pick
      .mockResolvedValueOnce("/tmp/first.zip")
      .mockResolvedValueOnce("/tmp/old-folder")
      .mockResolvedValueOnce("/tmp/new-folder");
    api.bundleEncrypted.mockResolvedValue(false);
    let resolvePreview!: (report: RestoreReport) => void;
    api.restore
      .mockImplementationOnce(() => new Promise(resolve => { resolvePreview = resolve; }))
      .mockResolvedValue({
        destination: "/tmp/new-folder",
        selected_files: [],
        plan_id: "new-plan",
      });
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));

    api.takeOpenedBundle.mockResolvedValueOnce("/tmp/second.zip");
    await act(async () => api.onBundleOpened.mock.calls[0]![0]());
    await act(async () => resolvePreview({
      destination: "/tmp/old-folder",
      selected_files: [],
      plan_id: "old-plan",
    }));

    await screen.findByText("second.zip");
    expect(screen.queryByRole("button", { name: "确认恢复" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/second.zip", undefined, "/tmp/new-folder", "new-plan", undefined, undefined, expect.any(Function));
  });

  it("较早的原生交接读回应答晚到时，保留更新的包", async () => {
    api.bundleEncrypted.mockResolvedValue(false);
    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });

    let resolveFirst!: (path: string) => void;
    api.takeOpenedBundle
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockResolvedValueOnce("/tmp/newest.zip");
    const receive = api.onBundleOpened.mock.calls[0]![0];
    await act(async () => {
      receive();
      receive();
    });
    await screen.findByText("newest.zip");
    await act(async () => resolveFirst("/tmp/earlier.zip"));

    expect(screen.getByText("newest.zip")).toBeTruthy();
    expect(api.bundleEncrypted).toHaveBeenCalledTimes(1);
  });

  it("普通迁移包直接预览并恢复，无需私钥", async () => {
    const user = userEvent.setup();
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick
      .mockResolvedValueOnce("/tmp/move.zip")
      .mockResolvedValueOnce("/tmp/restored");
    const report = {
      plan_id: "restore-plan",
      destination: "/tmp/restored",
      selected_files: [],
      native_candidates: ["example-id"],
      archive_only: ["archive-id"],
      project_directory: "/tmp/restored/project",
    };
    const resume = "CODEX_HOME=/tmp/restored/codex codex resume -C /tmp/restored/project example-id";
    api.restore.mockResolvedValueOnce(report).mockResolvedValueOnce({
      ...report,
      continue_command: "CODEX_HOME=/tmp/restored/codex codex -C /tmp/restored/project",
    });
    api.openRestoredProject.mockResolvedValue(undefined);
    api.verifyRestoredSessions.mockRejectedValueOnce("Codex CLI unavailable").mockResolvedValue({
      verified: [{ id: "example-id", turns: 1, resume_command: resume }],
      failed: [],
      archive_only: ["archive-id"],
    });
    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("/tmp/move.zip");
    expect(screen.queryByText("本机私钥")).toBeNull();
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await screen.findByRole("list", { name: "恢复后仅保留原档" });
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    await screen.findByRole("heading", { name: "恢复完成" });
    expect(screen.getByText("/tmp/restored")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "打开项目" }));
    await waitFor(() => expect(api.openRestoredProject).toHaveBeenCalledWith("/tmp/restored"));
    await user.click(screen.getByRole("button", { name: "复制启动命令" }));
    expect(await navigator.clipboard.readText()).toBe("CODEX_HOME=/tmp/restored/codex codex -C /tmp/restored/project");
    await user.click(screen.getByRole("button", { name: "用 Codex 验证" }));
    const verificationError = await screen.findByRole("alert");
    expect(within(verificationError).getByText("Codex CLI unavailable")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "用 Codex 验证" }));
    await screen.findByText("Codex 可读取 1 个会话，验证失败 0 个。");
    await user.click(screen.getByRole("button", { name: "复制续用命令 example-id" }));
    expect(await navigator.clipboard.readText()).toBe(resume);
    expect(api.verifyRestoredSessions).toHaveBeenCalledWith(
      "/tmp/restored",
      undefined,
    );
    expect(api.restore.mock.calls).toEqual([
      ["/tmp/move.zip", undefined, "/tmp/restored", undefined, undefined, undefined, expect.any(Function)],
      ["/tmp/move.zip", undefined, "/tmp/restored", "restore-plan", undefined, undefined, expect.any(Function)],
    ]);
  });

  it("恢复预览失效后显示原因，重新预览并确认新计划", async () => {
    const user = userEvent.setup();
    api.bundleEncrypted.mockResolvedValue(false);
    api.pick.mockResolvedValueOnce("/tmp/move.zip").mockResolvedValueOnce("/tmp/restored");
    const report = { destination: "/tmp/restored", selected_files: [], plan_id: "new-plan" };
    api.restore.mockResolvedValueOnce({ ...report, plan_id: "old-plan" })
      .mockRejectedValueOnce("迁移包已变化，请重新预览")
      .mockResolvedValue(report);
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("迁移包已变化，请重新预览")).toBeTruthy();
    expect(document.activeElement).toBe(within(alert).getByRole("heading"));
    expect(screen.queryByRole("button", { name: "确认恢复" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "重新预览" }));
    await user.click(await screen.findByRole("button", { name: "确认恢复" }));
    expect(api.restore.mock.calls.map(call => call[3])).toEqual([undefined, "old-plan", undefined, "new-plan"]);
  });

  it("错误私钥阻止导入，改选后仅在预览完成时可恢复", async () => {
    const user = userEvent.setup();
    const selected: Record<Parameters<Desktop["pick"]>[0], string | null> = {
      bundle: "/tmp/selected.age",
      identity: "/tmp/wrong.key",
      projectsFolder: null,
      project: null,
      destination: "/tmp/restored",
      syncDestination: null,
      codex: null,
      knowledge: null,
      reference: null,
    };
    api.pick.mockImplementation((kind: Parameters<Desktop["pick"]>[0]) =>
      Promise.resolve(selected[kind]),
    );
    api.bundleEncrypted.mockResolvedValue(true);
    api.restore.mockRejectedValueOnce("私钥不匹配，或者迁移包已损坏");
    api.restore.mockResolvedValue({
      plan_id: "restore-plan",
      destination: "/tmp/restored",
      selected_files: ["shared/skills/keep-skill/SKILL.md"],
    });
    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("/tmp/selected.age");
    await user.click(screen.getByRole("button", { name: "选择私钥" }));
    await screen.findByText("/tmp/wrong.key");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await screen.findByText("私钥不匹配，或者迁移包已损坏");
    expect(screen.queryByRole("button", { name: "确认恢复" })).toBeNull();
    selected.identity = "/tmp/right.key";
    await user.click(screen.getByRole("button", { name: "选择私钥" }));
    await screen.findByText("/tmp/right.key");
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await screen.findByText("shared/skills/keep-skill/SKILL.md");
    await user.click(screen.getByRole("button", { name: "确认恢复" }));
    await screen.findByRole("heading", { name: "恢复完成" });
    expect(screen.getByText("/tmp/restored")).toBeTruthy();
    expect(api.restore.mock.calls.map(call => call[3])).toEqual([
      undefined,
      undefined,
      "restore-plan",
    ]);
  });

  it("支持分类全选与一键清空，初始项目均已选", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await openGlobalCategory(user, /共享 Skill/);
    const keep = (await screen.findByRole("checkbox", { name: "keep-skill" })) as HTMLInputElement;
    const skip = screen.getByRole("checkbox", { name: "skip-skill" }) as HTMLInputElement;
    expect(keep.checked).toBe(true);
    expect(skip.checked).toBe(true);

    await user.click(screen.getByRole("button", { name: "清空" }));
    expect(keep.checked).toBe(false);
    expect(skip.checked).toBe(false);
    expect(screen.getAllByText("已选 0 项").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "全选本组" }));
    expect(keep.checked).toBe(true);
    expect(skip.checked).toBe(true);
    expect(screen.getAllByText("已选 2 项").length).toBeGreaterThan(0);
  });

  it("快捷键可聚焦搜索，搜索命中分组并在清空后恢复全部工作区", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const first = "sessions/first.jsonl";
    const second = "sessions/second.jsonl";
    api.inventory.mockResolvedValueOnce({
      ...inventory,
      sessions: [first, second],
      session_projects: [
        { project: "/work/project one", sessions: [first] },
        { project: "/work/project two", sessions: [second] },
      ],
      session_locations: {
        [first]: { git_root: "/work/project one", within_codex_home: false },
        [second]: { git_root: "/work/project two", within_codex_home: false },
      },
    });
    render(<DesktopApp />);
    await waitForExportReady();

    const filter = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.keyboard("{Control>}f{/Control}");
    expect(document.activeElement).toBe(filter);
    await user.keyboard("second");
    expect(screen.getByRole("checkbox", { name: "second.jsonl" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(screen.getByRole("button", { name: /project one/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /project two/ })).toBeTruthy();
  });

  it("搜索结果中的会话批选只影响本组匹配项", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const matching = "sessions/matching.jsonl";
    const other = "sessions/other.jsonl";
    api.inventory.mockResolvedValueOnce({
      ...inventory,
      sessions: [matching, other],
      session_projects: [{ project: "/work/example-project", sessions: [matching, other] }],
      session_locations: {
        [matching]: { git_root: "/work/example-project", within_codex_home: false },
        [other]: { git_root: "/work/example-project", within_codex_home: false },
      },
    });
    render(<DesktopApp />);
    await waitForExportReady();

    const filter = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.click(screen.getByRole("checkbox", { name: "matching.jsonl" }));
    await user.type(filter, "matching");
    await user.click(screen.getByRole("button", { name: "全选本组匹配项" }));
    expect(screen.getByRole("checkbox", { name: "matching.jsonl" })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("button", { name: "取消本组匹配项" }));
    expect(screen.getByRole("checkbox", { name: "matching.jsonl" })).toHaveProperty("checked", false);
    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(filter).toHaveProperty("value", "");
    expect(document.activeElement).toBe(filter);
    expect(screen.getByRole("checkbox", { name: "other.jsonl" })).toHaveProperty("checked", true);
  });

  it("可组合项目和标题关键词，并且批量取消只影响筛选中的会话", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const billing = "sessions/checkout.jsonl";
    const storefront = "sessions/storefront.jsonl";
    const reporting = "sessions/reporting.jsonl";
    api.inventory.mockResolvedValueOnce({
      ...inventory,
      sessions: [billing, storefront, reporting],
      session_projects: [
        { project: "/work/billing", sessions: [billing, reporting] },
        { project: "/work/storefront", sessions: [storefront] },
      ],
      session_locations: {
        [billing]: { git_root: "/work/billing", within_codex_home: false },
        [reporting]: { git_root: "/work/billing", within_codex_home: false },
        [storefront]: { git_root: "/work/storefront", within_codex_home: false },
      },
      session_titles: {
        [billing]: "修复退款计算",
        [storefront]: "修复退款计算",
        [reporting]: "整理报表",
      },
    });
    render(<DesktopApp />);
    await waitForExportReady();

    const filter = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.type(filter, "退款 BILLING");
    expect(screen.getByRole("checkbox", { name: "修复退款计算" })).toHaveProperty("checked", true);
    expect(screen.queryByRole("checkbox", { name: "整理报表" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "取消本组匹配项" }));
    expect(screen.getByRole("checkbox", { name: "修复退款计算" })).toHaveProperty("checked", false);

    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    await user.click(screen.getByRole("button", { name: /billing/ }));
    expect(screen.getByRole("checkbox", { name: "整理报表" })).toHaveProperty("checked", true);
  });

  it("按最近活动排列会话，并可按标题筛选", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const older = "sessions/older.jsonl";
    const newer = "sessions/newer.jsonl";
    api.inventory.mockResolvedValueOnce({
      ...inventory,
      sessions: [older, newer],
      session_projects: [{ project: "/work/example-project", sessions: [older, newer] }],
      session_locations: {
        [older]: { git_root: "/work/example-project", within_codex_home: false },
        [newer]: { git_root: "/work/example-project", within_codex_home: false },
      },
      session_titles: { [newer]: "整理项目依赖" },
      session_activity_ms: { [older]: 1_700_000_000_000, [newer]: 1_710_000_000_000 },
    });
    render(<DesktopApp />);
    await waitForExportReady();

    const list = screen.getByRole("list");
    const checkboxes = within(list).getAllByRole("checkbox");
    const recent = within(list).getByRole("checkbox", { name: "整理项目依赖" });
    expect(checkboxes[0]).toBe(recent);
    await user.type(screen.getByRole("textbox", { name: "搜索工作区或内容" }), "项目依赖");
    expect(screen.getByRole("checkbox", { name: "整理项目依赖" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "older.jsonl" })).toBeNull();
  });

  it("加密公钥格式不合法时显示实时行内校验提示", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "ZIP，未加密" }));
    await user.click(
      screen.getByRole("checkbox", { name: "使用接收设备公钥加密" }),
    );
    await user.type(screen.getByLabelText("接收设备公钥"), "bad-key");
    expect(
      screen.getByText("公钥格式无效，需以 age1 开头且仅含小写字母和数字"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "需要接收设备公钥" })).toBeTruthy();
  });

  it("密钥生成失败时在最上层对话框提示，关闭后返回设置", async () => {
    const user = userEvent.setup();
    api.generateKey.mockRejectedValueOnce(new Error("Fixture key error"));
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("button", { name: "设置" }));
    await user.click(screen.getByRole("button", { name: "接收密钥" }));
    const keys = within(await screen.findByRole("dialog", { name: "加密接收设置" }));
    await user.click(keys.getByRole("button", { name: "生成接收密钥" }));
    expect((await keys.findByRole("alert")).textContent).toBe("Fixture key error");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "加密接收设置" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "设置" })).toBeTruthy();
    expect(screen.queryByText("Fixture key error")).toBeNull();
  });

  it("从设置打开接收密钥，可生成并复制公钥", async () => {
    const user = userEvent.setup();
    api.generateKey.mockResolvedValueOnce({
      identity: "/tmp/agent-migration.key",
      recipient: "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
    });
    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    const settingsButton = screen.getByRole("button", { name: "设置" });
    expect(screen.queryByRole("button", { name: "接收密钥" })).toBeNull();
    await user.click(settingsButton);
    const settings = await screen.findByRole("region", { name: "设置" });
    await user.click(within(settings).getByRole("button", { name: "接收密钥" }));
    const dialog = await screen.findByRole("dialog", { name: "加密接收设置" });
    await user.click(
      within(dialog).getByRole("button", { name: "生成接收密钥" }),
    );
    await within(dialog).findByText("/tmp/agent-migration.key");
    const pubInput = within(dialog).getByLabelText(
      "接收设备公钥",
    ) as HTMLInputElement;
    expect(pubInput.value).toBe("age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqq");
    await user.click(within(dialog).getByRole("button", { name: "复制" }));
    await within(dialog).findByRole("button", { name: "已复制" });
    await user.keyboard("{Escape}");
    await screen.findByRole("region", { name: "设置" });
  });

  it("切换搬出、搬入及同步时保持同一组主导航", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    const nav = () => within(screen.getByRole("navigation", { name: "迁移方式" }));
    const sidebar = document.querySelector(".app-sidebar");
    expect(sidebar).toBeTruthy();
    const tabNames = () => {
      expect(document.querySelectorAll(".app-sidebar")).toHaveLength(1);
      expect(sidebar?.contains(screen.getByRole("navigation", { name: "迁移方式" }))).toBe(true);
      return nav().getAllByRole("button").map(button => button.textContent);
    };
    const moveIn = () => nav().getByRole("button", { name: "导入" });
    expect(tabNames()).toEqual(["同步", "导出", "导入"]);
    expect(moveIn().getAttribute("aria-pressed")).toBe("false");

    await user.click(moveIn());
    const restore = within(await screen.findByRole("region", { name: "导入" }));
    expect(tabNames()).toEqual(["同步", "导出", "导入"]);
    const toolbar = restore.getByRole("complementary", { name: "恢复工具" });
    expectDraggableBackground(toolbar);
    const restoreTools = within(toolbar);
    expect(restoreTools.getAllByRole("button").map(button => button.textContent)).toEqual([
      "导入迁移包", "从迁移包更新", "打开已有恢复目录",
    ]);
    await user.click(restoreTools.getByRole("button", { name: "从迁移包更新" }));
    await screen.findByRole("heading", { name: "从迁移包更新" });
    expect(tabNames()).toEqual(["同步", "导出", "导入"]);
    expect(moveIn().getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /将迁移包拖到这里/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "选择文件" }).closest("footer")).toBeTruthy();
    const syncTools = within(screen.getByRole("complementary", { name: "恢复工具" }));
    expect(syncTools.getAllByRole("button").map(button => button.textContent)).toEqual([
      "导入迁移包", "从迁移包更新", "打开已有恢复目录",
    ]);

    await user.click(syncTools.getByRole("button", { name: "导入迁移包" }));
    await screen.findByRole("heading", { name: "导入" });
    await user.click(nav().getByRole("button", { name: "导出" }));
    expect(tabNames()).toEqual(["同步", "导出", "导入"]);
    expect(moveIn().getAttribute("aria-pressed")).toBe("false");
  });

  it("在导航栏提醒新版，显示下载和安装进度，成功后才重启", async () => {
    const user = userEvent.setup();
    let finishInstall: () => void = () => {};
    let report: (progress: UpdateDownloadProgress) => void = () => {};
    api.checkUpdate.mockResolvedValue({ status: "available", version: "0.3.1" });
    api.installUpdate.mockImplementationOnce((_, notify) => {
      report = notify;
      return new Promise(resolve => { finishInstall = resolve; });
    });

    render(<DesktopApp />);
    const settingsButton = await screen.findByRole("button", { name: "设置", description: "发现新版 0.3.1" });
    expect(api.installUpdate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "安装更新" })).toBeNull();
    await user.click(settingsButton);
    const settings = within(await screen.findByRole("region", { name: "设置" }));
    await user.click(settings.getByRole("button", { name: "安装更新" }));
    expect(api.installUpdate).toHaveBeenCalledWith("0.3.1", expect.any(Function));
    expect(settings.getByRole("progressbar", { name: "正在准备下载…" }).getAttribute("aria-valuenow")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "关闭设置" }).disabled).toBe(true);

    await act(async () => report({ phase: "downloading", percent: null, received: 1024, total: null }));
    expect(settings.getByText("1.0 KiB")).toBeTruthy();
    expect(settings.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
    await act(async () => report({ phase: "downloading", percent: 45, received: 4608, total: 10240 }));
    expect(settings.getByText("4.5 KiB / 10.0 KiB")).toBeTruthy();
    expect(settings.getByRole("progressbar", { name: "正在下载更新…" }).getAttribute("aria-valuenow")).toBe("45");
    await act(async () => report({ phase: "installing" }));
    expect(settings.getByRole("progressbar", { name: "正在验签并安装…" })).toBeTruthy();
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    await act(async () => finishInstall());
    await settings.findByText("正在重启 ThreadTote…");
    expect(api.restartAfterUpdate).toHaveBeenCalledTimes(1);
  });

  it("菜单复用启动检查，安装时不再检查版本", async () => {
    const user = userEvent.setup();
    const offer = { status: "available" as const, version: "0.4.23" };
    let completeStartup!: (status: typeof offer) => void;
    let report!: (progress: UpdateDownloadProgress) => void;
    let finish!: () => void;
    api.checkUpdate.mockImplementationOnce(() => new Promise(resolve => { completeStartup = resolve; }))
      .mockResolvedValueOnce(offer);
    api.installUpdate.mockImplementationOnce((_, notify) => {
      report = notify;
      return new Promise(resolve => { finish = resolve; });
    });
    render(<DesktopApp />);
    await waitForExportReady();
    await act(async () => api.onMenuAction.mock.calls[0]![0]("check-update"));
    expect(api.checkUpdate).toHaveBeenCalledTimes(1);
    await act(async () => completeStartup(offer));
    await user.click(await screen.findByRole("button", { name: "安装更新" }));
    expect(api.checkUpdate).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "安装更新" })).toBeNull();
    expect(screen.getByRole("progressbar", { name: "正在准备下载…" })).toBeTruthy();
    await act(async () => report({ phase: "downloading", percent: 37 }));
    expect(screen.getByRole("progressbar", { name: "正在下载更新…" }).getAttribute("aria-valuenow")).toBe("37");
    await act(async () => finish());
  });

  it("安装时版本已失效会清除旧提示，重新检查后显示新版本", async () => {
    const user = userEvent.setup();
    api.checkUpdate.mockResolvedValueOnce({ status: "available", version: "0.4.24" })
      .mockResolvedValueOnce({ status: "available", version: "0.4.25" });
    api.installUpdate.mockRejectedValueOnce("This update is no longer available. Check again.");
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "设置" }));
    await user.click(await screen.findByRole("button", { name: "安装更新" }));
    await screen.findByText("此更新已不可用，请重新检查。");
    expect(screen.queryByText("发现新版 0.4.24")).toBeNull();
    await user.click(screen.getByRole("button", { name: "检查更新" }));
    await within(screen.getByRole("region", { name: "设置" })).findByText("发现新版 0.4.25");
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
  });

  it("手动检查离线时保留下载入口，恢复连接后可重新检查", async () => {
    const user = userEvent.setup();
    api.checkUpdate.mockRejectedValueOnce("Could not reach the update server. Check your connection and retry.")
      .mockResolvedValueOnce({ status: "current", current_version: "0.4.25" });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "设置" }));
    await screen.findByRole("link", { name: "手动下载" });
    await user.click(screen.getByRole("button", { name: "检查更新" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(api.checkUpdate).toHaveBeenCalledTimes(2);
    expect(api.installUpdate).not.toHaveBeenCalled();
  });

  it("更新包下载失败时提供手动下载并保留重试，不触发重启", async () => {
    const user = userEvent.setup();
    api.checkUpdate.mockResolvedValue({ status: "available", version: "0.4.25" });
    api.installUpdate.mockRejectedValueOnce("Update download failed. Check your connection and retry.");
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "设置" }));
    await user.click(await screen.findByRole("button", { name: "安装更新" }));
    await user.click(await screen.findByRole("link", { name: "手动下载" }));
    expect(api.openExternalUrl).toHaveBeenCalledWith("https://github.com/lee259/ThreadTote/releases/latest");
    expect(screen.getByRole("alert").textContent).toContain("更新包下载失败");
    expect(screen.getByText("重试更新")).toBeTruthy();
    expect(screen.getByRole("button", { name: "安装更新" })).toBeTruthy();
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
  });

  it("安装失败后可重试，重启失败后可以只重启", async () => {
    const user = userEvent.setup();
    api.checkUpdate.mockRejectedValueOnce("offline")
      .mockResolvedValue({ status: "available", version: "0.3.1" });
    api.installUpdate.mockRejectedValueOnce("Could not install the update. Invalid signature").mockResolvedValueOnce(undefined);
    api.restartAfterUpdate.mockRejectedValueOnce("Could not restart ThreadTote. LaunchServices refused the request.").mockResolvedValueOnce(undefined);

    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "设置" }));
    const settings = within(await screen.findByRole("region", { name: "设置" }));
    await user.click(await settings.findByRole("button", { name: "检查更新" }));
    await user.click(await settings.findByRole("button", { name: "安装更新" }));
    expect((await settings.findByRole("alert")).textContent).toBe("安装更新失败。Invalid signature");
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    await user.click(settings.getByRole("button", { name: "安装更新" }));
    await settings.findByText("更新已安装，重启后生效。");
    expect(settings.getByRole("alert").textContent).toBe("无法重启 ThreadTote。LaunchServices refused the request.");
    await user.click(settings.getByRole("button", { name: "重启 ThreadTote" }));
    expect(api.installUpdate).toHaveBeenCalledTimes(2);
    expect(api.restartAfterUpdate).toHaveBeenCalledTimes(2);
  });

  it("在设置中切换浅色、深色和系统外观", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    const settings = screen.getByRole("button", { name: "设置" });
    expect(screen.queryByRole("radio", { name: "深色" })).toBeNull();
    await user.click(settings);
    const dialog = await screen.findByRole("region", { name: "设置" });
    fireEvent.click(within(dialog).getByRole("radio", { name: "深色" }));
    expect(document.querySelector("[data-mantine-disable-transition]")).toBeNull();
    expect(
      document.documentElement.getAttribute("data-mantine-color-scheme"),
    ).toBe("dark");
    await user.click(within(dialog).getByRole("radio", { name: "浅色" }));
    expect(
      document.documentElement.getAttribute("data-mantine-color-scheme"),
    ).toBe("light");
    const system = within(dialog).getByRole<HTMLInputElement>("radio", { name: "系统" });
    await user.click(system);
    expect(system.checked).toBe(true);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("region", { name: "设置" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "设置" })));
  });

  it("导出完成后可复制路径，点击在本机搬入时自动带入刚导出的包", async () => {
    const user = userEvent.setup();
    api.previewExport.mockResolvedValue({
      plan_id: "export-ready",
      files: ["codex/sessions/a.jsonl"],
      project: null,
      project_tracked_files: [],
      project_tracked_changes: [],
    });
    api.saveExport.mockResolvedValue({ bundle: "/tmp/exported.zip", bundle_bytes: 2048 });
    api.bundleEncrypted.mockResolvedValue(false);

    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    await previewBundle(user);
    await user.click(await screen.findByRole("button", { name: "保存迁移包" }));
    await screen.findByText("/tmp/exported.zip");
    await user.click(screen.getByRole("button", { name: "复制路径" }));
    expect(await navigator.clipboard.readText()).toBe("/tmp/exported.zip");
    await user.click(screen.getByRole("button", { name: "在这台电脑导入" }));
    await screen.findByText("exported.zip");
    expect(api.bundleEncrypted).toHaveBeenCalledWith("/tmp/exported.zip");
  });

  it("导入空拖拽区可直接点击选文件，同步页也支持拖入迁移包并留在同步页", async () => {
    const user = userEvent.setup();
    api.pick.mockResolvedValueOnce("/tmp/clicked.zip");
    api.bundleEncrypted.mockResolvedValue(false);

    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: /将迁移包拖到这里/ }));
    await screen.findByText("clicked.zip");

    await user.click(screen.getByRole("button", { name: "从迁移包更新" }));
    await screen.findByRole("heading", { name: "从迁移包更新" });
    await waitFor(() => expect(api.onBundleDrag).toHaveBeenCalled());
    const [drag] = api.onBundleDrag.mock.lastCall!;
    act(() => drag({ type: "drop", paths: ["/tmp/sync-drop.zip"] }));
    await screen.findByText("sync-drop.zip");
    expect(screen.getByRole("heading", { name: "从迁移包更新" })).toBeTruthy();
  });

  it("工作台提示已排除的 Agent、支持清空搜索并可直达选项面板", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await waitForExportReady();
    await user.click(screen.getByRole("checkbox", { name: "将 Codex 加入迁移包" }));
    await screen.findByText(/Codex 当前未加入迁移包/);
    const search = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.type(search, "example");
    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(search).toHaveProperty("value", "");
    await user.click(screen.getByRole("button", { name: "加入 Codex" }));
    expect(screen.queryByText(/Codex 当前未加入迁移包/)).toBeNull();
    await user.click(screen.getByRole("tab", { name: "全局与选项" }));
    await user.click(screen.getByRole("button", { name: "选项与额外文件" }));
    await screen.findByRole("heading", { name: "选项与额外文件" });
  });

  it("同步回滚预览显示上下文并可取消，密钥弹窗在生成期间禁止关闭", async () => {
    const user = userEvent.setup();
    api.restoreHistory.mockResolvedValue({
      restored_at: 1700000000,
      operations: [{ id: "op-1", timestamp: 1700003600, changes: 1, recoverable: 1, rolled_back: 0 }],
    });
    api.rollbackSync.mockResolvedValue({
      operation_id: "op-1",
      plan_id: "rb-1",
      items: [{ path: "sessions/a.jsonl", status: "restore_backup" }],
      changed: [],
      errors: [],
    });
    let resolveKey!: (value: { identity: string; recipient: string }) => void;
    api.generateKey.mockReturnValue(new Promise(resolve => { resolveKey = resolve; }));
    window.localStorage.setItem("agent-move.last-sync-destination", "/tmp/work");

    render(<DesktopApp />);
    await screen.findByRole("region", { name: "导出清单" });
    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(screen.getByRole("button", { name: "从迁移包更新" }));
    await user.click(await screen.findByRole("button", { name: "查看记录" }));
    await user.click(await screen.findByRole("button", { name: "预览同步回滚" }));
    await screen.findByRole("heading", { name: /同步回滚预览/ });
    await user.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("heading", { name: /同步回滚预览/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "设置" }));
    await user.click(await screen.findByRole("button", { name: "接收密钥" }));
    const keyDialog = await screen.findByRole("dialog", { name: "加密接收设置" });
    const closeBtn = within(keyDialog).getByRole("button", { name: "关闭加密接收设置" });
    await user.click(within(keyDialog).getByRole("button", { name: "生成接收密钥" }));
    expect(closeBtn).toHaveProperty("disabled", true);
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "加密接收设置" })).toBeTruthy();
    act(() => resolveKey({ identity: "/tmp/key.txt", recipient: "age1example" }));
    await waitFor(() => expect(closeBtn).toHaveProperty("disabled", false));
  });

  it("自定义范围支持整组取消/全选，导入与同步底栏明确提示前置缺失项", async () => {
    const user = userEvent.setup();
    api.pick.mockResolvedValueOnce("/tmp/secret.age");
    api.bundleEncrypted.mockResolvedValue(true);

    render(<DesktopApp />);
    await waitForExportReady();
    const clearButtons = screen.getAllByRole("button", { name: "取消本组" });
    await user.click(clearButtons[0]!);
    expect(screen.getByRole("button", { name: "全选本组" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "全选本组" }));
    expect(screen.queryByRole("button", { name: "全选本组" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "导入" }));
    await user.click(await screen.findByRole("button", { name: "选择文件" }));
    await screen.findByText("请先选择匹配的本机私钥后再预览。");
    expect(screen.queryByRole("button", { name: "生成接收密钥" })).toBeNull();
    expect(screen.getByText(/新生成的密钥无法解密/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "从迁移包更新" }));
    await screen.findByText("请先选择匹配的本机私钥后再预览。");
    expect(screen.queryByRole("button", { name: "生成接收密钥" })).toBeNull();
    expect(screen.getByText(/新生成的密钥无法解密/)).toBeTruthy();
  });
});

it("uses English by default and persists the language chosen in Settings", async () => {
  localStorage.removeItem("agent-move.language");
  const user = userEvent.setup();
  const { unmount } = render(<DesktopApp />);
  await screen.findByRole("heading", { name: "Move out" });
  expect(screen.getByText("Bundle scope")).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Workspaces" })).toBeTruthy();
  const codex = await screen.findByRole("checkbox", { name: "Include Codex in the bundle", checked: true });
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const settings = await screen.findByRole("region", { name: "Settings" });
  await user.click(within(settings).getByRole("radio", { name: "简体中文" }));
  await user.click(screen.getByRole("button", { name: "关闭设置" }));
  await screen.findByRole("heading", { name: "导出" });
  expect(screen.getByText("打包范围")).toBeTruthy();
  expect(screen.getByRole("tab", { name: "工作区" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "预览迁移包" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("zh-CN");
  expect(codex).toHaveProperty("checked", true);
  unmount();
  render(<DesktopApp />);
  await screen.findByRole("heading", { name: "导出" });
  await user.click(screen.getByRole("button", { name: "设置" }));
  const zhSettings = await screen.findByRole("region", { name: "设置" });
  await user.click(within(zhSettings).getByRole("radio", { name: "English" }));
  await user.click(screen.getByRole("button", { name: "Close settings" }));
  await screen.findByRole("heading", { name: "Move out" });
  expect(screen.getByText("Bundle scope")).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Workspaces" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Preview export" })).toBeTruthy();
});

it("handles native menu actions and syncs menu language", async () => {
  let dispatchMenu: ((action: MenuAction) => void) | undefined;
  api.onMenuAction.mockImplementation(async notify => {
    dispatchMenu = notify;
    return () => {};
  });
  api.pick.mockResolvedValueOnce("/tmp/from-menu.zip");
  api.bundleEncrypted.mockResolvedValueOnce(false);

  render(<DesktopApp />);
  await waitForExportReady();
  expect(api.syncMenuLanguage).toHaveBeenCalledWith("zh-CN");
  expect(dispatchMenu).toBeDefined();

  await act(async () => {
    dispatchMenu?.("settings");
  });
  await screen.findByRole("region", { name: "设置" });

  await act(async () => {
    dispatchMenu?.("view-sync");
  });
  expect(screen.getByRole("dialog", { name: "设置" })).toBeTruthy();
  fireEvent.keyDown(window, { key: "Escape" });
  await act(async () => dispatchMenu?.("view-sync"));
  expect(screen.getByRole("button", { name: "同步" }).getAttribute("aria-pressed")).toBe("true");
  await act(async () => dispatchMenu?.("view-export"));
  expect(screen.getByRole("button", { name: "导出" }).getAttribute("aria-pressed")).toBe("true");
  await act(async () => dispatchMenu?.("view-import"));
  expect(screen.getByRole("button", { name: "导入" }).getAttribute("aria-pressed")).toBe("true");
  await act(async () => dispatchMenu?.("update-from-bundle"));
  await screen.findByRole("heading", { name: "从迁移包更新" });

  await act(async () => {
    dispatchMenu?.("open-bundle");
  });
  await screen.findByText("from-menu.zip");
  expect(api.pick).toHaveBeenCalledWith("bundle");
});

it("selects plugins, MCP servers, and hooks by default and toggles them with clear/select all", async () => {
  const user = userEvent.setup();
  api.inventory.mockImplementation(async agent => agent === "claude-code" ? {
    sessions: [], skills: [], artifacts: [], guidance: [], memories: [], configuration: [], session_projects: [],
    dependencies: {
      unreadable: [],
      entries: [
        { kind: "plugin", name: "superpowers", workspace: null, enabled: true, marketplace: "claude-plugins-official", version: "1.0.0", transport: null, environment: [] },
        { kind: "mcp", name: "context7", workspace: null, enabled: true, marketplace: null, version: null, transport: "http", environment: [] },
        { kind: "hook", name: "PreToolUse", workspace: null, enabled: true, marketplace: null, version: null, transport: null, environment: [] },
      ],
    },
  } : {
    skills: ["keep-skill"], sessions: [], artifacts: [], guidance: [], memories: [], configuration: [], session_projects: [],
  });

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("tab", { name: "全局与选项" }));

  expect(screen.getByRole("button", { name: /^插件 1$/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^MCP 服务 1$/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Hooks 1$/ })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "清空" }));
  expect(screen.getByRole("button", { name: /^插件 0$/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^MCP 服务 0$/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Hooks 0$/ })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "全选" }));
  expect(screen.getByRole("button", { name: /^插件 1$/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^MCP 服务 1$/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Hooks 1$/ })).toBeTruthy();
});

it("toggles auto-sync controls without crashing or resetting state", async () => {
  const user = userEvent.setup();
  api.saveAutoSyncConfig.mockImplementation(async config => ({ config_path: "/tmp/sync.toml", config }));

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "设置" }));
  await user.click(screen.getByRole("button", { name: "自动同步" }));

  const enableSwitch = await screen.findByRole("switch", { name: "后台自动同步" });
  expect(enableSwitch).toHaveProperty("checked", false);
  await user.click(enableSwitch);
  expect(enableSwitch).toHaveProperty("checked", true);

  await user.click(screen.getByRole("button", { name: "高级设置" }));
  await user.click(screen.getByRole("radio", { name: "每天" }));
  await user.click(screen.getByRole("button", { name: "保存设置" }));
  expect(api.saveAutoSyncConfig).toHaveBeenCalledWith(expect.objectContaining({
    enabled: true,
    schedule: { mode: "daily", hour: 18, minute: 30 },
  }));
});

it("adds and saves custom cross-device path mappings in auto-sync settings", async () => {
  const user = userEvent.setup();
  api.saveAutoSyncConfig.mockImplementation(async config => ({ config_path: "/tmp/sync.toml", config }));

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "设置" }));
  await user.click(screen.getByRole("button", { name: "自动同步" }));

  await user.click(await screen.findByRole("button", { name: "高级设置" }));
  await user.click(screen.getByRole("button", { name: "添加路径映射" }));
  await user.type(screen.getByLabelText("远端路径前缀"), "/Users/work/repo");
  await user.type(screen.getByLabelText("本机路径前缀"), "/Users/home/code");
  await user.click(screen.getByRole("button", { name: "保存设置" }));

  expect(api.saveAutoSyncConfig).toHaveBeenCalledWith(expect.objectContaining({
    path_mappings: [{ remote_prefix: "/Users/work/repo", local_prefix: "/Users/home/code" }],
  }));
});

it("enables auto-sync, turns on launch at login, and syncs in one click without CLI", async () => {
  const user = userEvent.setup();
  api.getAutostartStatus.mockResolvedValue({ supported: true, enabled: false, backend: "launchd", detail: "" });
  api.setAutostartEnabled.mockResolvedValue({ supported: true, enabled: true, backend: "launchd", detail: "" });
  api.installCodexSyncHook.mockResolvedValue({ settings_path: "/tmp/.codex/hooks.json", installed: true });
  api.installClaudeSyncHook.mockResolvedValue({ settings_path: "/tmp/.claude/settings.json", installed: true });
  api.saveAutoSyncConfig.mockImplementation(async config => ({ config_path: "/tmp/sync.toml", config }));
  api.runAutoSync.mockResolvedValue({
    timestamp: 1700000000,
    direction: "both",
    device_id: "test-mac",
    pushed_added: 2,
    pushed_updated: 0,
    pushed_removed: 0,
    pushed_unchanged: 0,
    pulled_new: 1,
    pulled_updated: 0,
    pulled_skipped: 0,
    conflicts: [],
    backup_directory: null,
    hooks_ran: [],
  });

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "设置" }));
  await user.click(screen.getByRole("button", { name: "自动同步" }));

  await user.click(await screen.findByRole("button", { name: "高级设置" }));
  const enableButton = await screen.findByRole("button", { name: "一键开启并同步" });
  expect(enableButton).toHaveProperty("disabled", true);

  await user.type(screen.getByLabelText("仓库地址"), "git@github.com:team/sync.git");
  expect(enableButton).toHaveProperty("disabled", false);

  await user.click(enableButton);

  await waitFor(() => {
    expect(api.saveAutoSyncConfig).toHaveBeenCalledWith(expect.objectContaining({
      enabled: true,
      keep_running_in_background: true,
      transport: expect.objectContaining({ kind: "git", repo_url: "git@github.com:team/sync.git" }),
    }));
    expect(api.setAutostartEnabled).toHaveBeenCalledWith(true);
    expect(api.installAutoSyncScheduler).not.toHaveBeenCalled();
    expect(api.runAutoSync).toHaveBeenCalledWith("both", undefined, expect.any(String));
  });
});

it("shows a dismissible header update banner and re-checks silently after reconnect", async () => {
  const user = userEvent.setup();
  const baseTime = 1_700_000_000_000;
  const nowSpy = vi.spyOn(Date, "now").mockReturnValue(baseTime);
  try {
    api.checkUpdate
      .mockResolvedValueOnce({ status: "current", current_version: "0.4.11" })
      .mockResolvedValueOnce({ status: "available", version: "0.4.12" });

    render(<DesktopApp />);
    await waitForExportReady();
    expect(screen.queryByRole("button", { name: /发现新版/ })).toBeNull();

    // Advance past resume cooldown and simulate network reconnect
    nowSpy.mockReturnValue(baseTime + 31 * 60 * 1000);
    window.dispatchEvent(new Event("online"));

    const bannerBtn = await screen.findByRole("button", { name: "发现新版 v0.4.12" });
    expect(bannerBtn).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "暂不提醒此版本" }));
    expect(screen.queryByRole("button", { name: "发现新版 v0.4.12" })).toBeNull();
  } finally {
    nowSpy.mockRestore();
  }
});

it("opens auto-sync in Settings and fills detected iCloud Drive folder", async () => {
  const user = userEvent.setup();
  api.getAutoSyncConfig.mockResolvedValue({
    config_path: "/tmp/sync.toml",
    icloud_folder: "/Users/test/Library/Mobile Documents/com~apple~CloudDocs/ThreadTote",
    config: {
      enabled: false,
      transport: { kind: "git", repo_url: "", branch: "main", local_clone: "/tmp/sync-repo" },
      device_id: "test-mac",
      agents: ["codex", "claude-code"],
      recipient: null,
      identity: null,
      interval_minutes: 15,
      auto_merge: true,
    },
  });

  render(<DesktopApp />);
  await waitForExportReady();

  await user.click(screen.getByRole("button", { name: "设置" }));
  await user.click(screen.getByRole("button", { name: "自动同步" }));
  await user.click(await screen.findByRole("radio", { name: "共享目录" }));
  await user.click(screen.getByRole("button", { name: "iCloud Drive" }));

  expect((screen.getByLabelText("同步目录") as HTMLInputElement).value).toBe(
    "/Users/test/Library/Mobile Documents/com~apple~CloudDocs/ThreadTote",
  );
});

it("edits the destination from export through Settings and returns to the same preview without pushing", async () => {
  const user = userEvent.setup();
  const current = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...current, config: { ...current.config, enabled: false,
    transport: { kind: "git", repo_url: "https://example.invalid/team/repo.git", branch: "main", local_clone: "/tmp/mirror" } } });
  api.saveAutoSyncConfig.mockImplementation(async config => ({ config, config_path: "/tmp/test.toml" }));
  api.previewExport.mockResolvedValue({ plan_id: "export-address", files: ["sessions/a.jsonl"],
    project: null, project_tracked_files: [], project_tracked_changes: [] });
  render(<DesktopApp />);
  await previewBundle(user);
  const opener = await screen.findByRole("button", { name: "同步设置" });
  await user.click(opener);
  const settings = within(await screen.findByRole("dialog", { name: "设置" }));
  expect(await settings.findByLabelText("仓库地址")).toHaveProperty("value", "https://example.invalid/team/repo.git");
  const branch = settings.getByLabelText("分支");
  await user.clear(branch);
  await user.type(branch, "desktop");
  await user.click(settings.getByRole("button", { name: "保存设置" }));
  await user.click(settings.getByRole("button", { name: "关闭设置" }));
  expect(await screen.findByText("team/repo · desktop")).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(opener));
  expect(api.pushSelectionToRemote).not.toHaveBeenCalled();
  expect(api.runAutoSync).not.toHaveBeenCalled();
});

it("configures remote sync once from Export Preview and pushes selected items", async () => {
  const user = userEvent.setup();
  api.previewExport.mockResolvedValue({
    plan_id: "preview-remote",
    files: ["shared/skills/keep-skill/SKILL.md"],
    project: null,
    project_tracked_files: [],
    project_tracked_changes: [],
  });
  api.getAutoSyncConfig.mockResolvedValue({
    config_path: "/tmp/sync.toml",
    icloud_folder: "/Users/test/Library/Mobile Documents/com~apple~CloudDocs/ThreadTote",
    config: {
      enabled: false,
      transport: { kind: "git", repo_url: "", branch: "main", local_clone: "/tmp/sync-repo" },
      device_id: "test-mac",
      agents: ["codex", "claude-code"],
      recipient: null,
      identity: null,
      interval_minutes: 15,
      auto_merge: true,
    },
  });
  api.saveAutoSyncConfig.mockImplementation(async config => ({
    config_path: "/tmp/sync.toml",
    config,
  }));
  api.setAutostartEnabled.mockResolvedValue({
    supported: true,
    enabled: true,
    backend: "launchd",
    detail: "",
  });
  api.pushSelectionToRemote.mockResolvedValue({
    timestamp: 1700000000,
    direction: "push",
    device_id: "test-mac",
    pushed_added: 2,
    pushed_updated: 1,
    pushed_removed: 0,
    pushed_unchanged: 0,
    pulled_new: 0,
    pulled_updated: 0,
    pulled_skipped: 0,
    conflicts: [],
    hooks_ran: [],
  });

  render(<DesktopApp />);
  await previewBundle(user);

  await user.click(await screen.findByRole("button", { name: "推送选中文件" }));
  const settings = within(await screen.findByRole("dialog", { name: "设置" }));
  expect(await settings.findByLabelText("仓库地址")).toBeTruthy();
  expect(settings.getByRole("button", { name: "测试连接" })).toBeTruthy();
  expect(settings.getByLabelText("分支")).toHaveProperty("value", "main");

  await user.click(screen.getByRole("radio", { name: "共享目录" }));
  await user.click(screen.getByRole("button", { name: "iCloud Drive" }));
  const background = screen.getByRole("checkbox", { name: "同时开启后台自动同步与开机自启" });
  expect(background).toHaveProperty("checked", false);
  await user.click(background);
  await user.click(screen.getByRole("button", { name: "保存并推送文件" }));

  await waitFor(() => expect(api.saveAutoSyncConfig).toHaveBeenCalledWith(expect.objectContaining({
    enabled: true,
    keep_running_in_background: true,
    transport: {
      kind: "folder",
      path: "/Users/test/Library/Mobile Documents/com~apple~CloudDocs/ThreadTote",
    },
  })));
  expect(api.setAutostartEnabled).toHaveBeenCalledWith(true);
  await waitFor(() => expect(api.pushSelectionToRemote).toHaveBeenCalledTimes(1));
  const syncedNotices = await screen.findAllByText("已同步到远端（新增 2，更新 1）。");
  expect(syncedNotices.length).toBeGreaterThanOrEqual(1);
});

it("shows synced and pending items in the Sync workbench tab", async () => {
  const user = userEvent.setup();
  api.getAutoSyncConfig.mockResolvedValue({
    config_path: "/tmp/sync.toml",
    config: {
      enabled: true,
      transport: { kind: "git", repo_url: "https://example.test/team/threadtote-sync", branch: "main", local_clone: "/tmp/sync-repo" },
      device_id: "test-mac",
      agents: ["codex", "claude-code"],
      recipient: null,
      identity: null,
      interval_minutes: 15,
      auto_merge: true,
    },
  });
  api.getAutoSyncStatus.mockResolvedValue({
    configured: true,
    total: 2,
    synced: 1,
    pending_new: 1,
    pending_update: 0,
    last_sync_at: 1700000000,
    items: [
      {
        key: "codex/skills/keep-skill/SKILL.md",
        agent: "codex",
        category: "skills",
        relative_path: "keep-skill/SKILL.md",
        bytes: 116 * 1024 * 1024,
        status: "pending_chunked",
      },
      {
        key: "codex/skills/skip-skill/SKILL.md",
        agent: "codex",
        category: "skills",
        relative_path: "skip-skill/SKILL.md",
        bytes: 64,
        status: "synced",
      },
    ],
  });

  render(<DesktopApp />);
  await screen.findByRole("region", { name: "自动同步" });

  await user.click(await screen.findByRole("button", { name: "本机文件" }));
  fireEvent.keyDown(window, { key: "f", metaKey: true });
  expect(document.activeElement?.id).toBe("bundle-scope-search");
  expect(screen.getByRole("button", { name: "同步" }).getAttribute("aria-pressed")).toBe("true");
  await user.click(await screen.findByRole("tab", { name: "全局文件" }));
  await user.click(await screen.findByRole("button", { name: /共享 Skill/ }));
  await screen.findByText("keep-skill");
  expect(screen.getByText("待上传")).toBeTruthy();
  expect(screen.getByText("skip-skill")).toBeTruthy();

  await user.click(screen.getByRole("tab", { name: /未同步/ }));
  expect(screen.getByText("keep-skill")).toBeTruthy();
  expect(screen.queryByText("skip-skill")).toBeNull();
});

it("shows completed writes and incoming issues together in the sync result", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config,
    enabled: true,
    transport: { kind: "folder", path: "/tmp/shared-fixture" },
  } });
  api.runWorkbenchSync.mockResolvedValue({
    timestamp: 1700000000, direction: "both", device_id: "receiver",
    pushed_added: 0, pushed_updated: 0, pushed_removed: 0, pushed_unchanged: 0,
    pulled_new: 1, pulled_updated: 0, pulled_skipped: 0, conflicts: [], hooks_ran: [],
    pulled_recovered: 1,
    pull_issues: [{
      device_id: "sender", relative_path: "AGENTS.md",
      reason: "The remote copy has not arrived. Try syncing again.",
    }],
    recording_error: "Could not record sync history: fixture",
  });

  render(<DesktopApp />);
  const syncButton = await screen.findByRole("button", { name: "立即同步" });
  await user.click(syncButton);
  await screen.findByText("同步需要处理");
  await waitFor(() => expect(api.getIncomingSync).toHaveBeenLastCalledWith(true));
  expect(screen.getByText(/已拉取 1.*已恢复 1 项中断的接收记录.*1 个接收条目待处理.*同步记录保存失败/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "任务详情" }));
  expect(await screen.findByText(/远端副本尚未到达/)).toBeTruthy();
  expect(screen.getByText("sender · AGENTS.md")).toBeTruthy();
  expect(screen.getByText("无法写入同步历史：fixture")).toBeTruthy();
});

describe("conflict resolution on the sync page", () => {
  const file = { device_id: "laptop", agent: "claude-code" as const, category: "configuration",
    relative_path: "settings.json", reason: "File changed on both devices; local copy was preserved.", review_hash: "v1" };
  const other = { ...file, agent: "codex" as const, relative_path: "config.toml" };
  const missing = { ...other, relative_path: "old.toml", local_missing: true,
    reason: "The local copy is missing. Choose whether to restore it from the remote copy." };

  async function open(items: (typeof file | typeof other)[]) {
    const user = userEvent.setup();
    const current = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...current, config: {
      ...current.config, enabled: true, transport: { kind: "folder", path: "/tmp/shared" },
    } });
    api.getAutoSyncStatus.mockResolvedValueOnce({ ...await desktop.getAutoSyncStatus(), configured: true, pending_conflicts: items });
    api.getIncomingSync.mockResolvedValue({ devices: ["laptop"], items: [] });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "处理冲突（" + items.length + "）" }));
    expect(screen.queryByText("没有待同步文件")).toBeNull();
    return { user, modal: within(await screen.findByRole("dialog", { name: "处理冲突" })) };
  }

  it("compares on demand, confirms all replacements and shows the backup directory", async () => {
    api.previewAutoSyncConflict.mockResolvedValueOnce({ local_path: "/fixture/settings.json", local_bytes: 8, remote_bytes: 9,
      binary: false, truncated: false, lines: [{ local: 7, remote: null, text: "old value" }, { local: null, remote: 8, text: "new value" }] });
    api.resolveAutoSyncConflict.mockResolvedValueOnce({ resolved: true, resolution: "use_remote", local_path: "", backup_path: "/fixture/backup", remaining_conflicts: [] });
    const { user, modal } = await open([file, other, missing]);
    expect(api.previewAutoSyncConflict).not.toHaveBeenCalled();
    await user.click(modal.getAllByRole("button", { name: "查看差异" })[0]!);
    expect(api.previewAutoSyncConflict).toHaveBeenCalledWith(file);
    await modal.findByText("本机 第 7 行");
    expect(modal.getByText("远端 第 8 行")).toBeTruthy();
    expect(modal.getByText(/new value/)).toBeTruthy();
    await user.click(modal.getByRole("button", { name: "返回冲突清单" }));
    await user.click(modal.getByRole("button", { name: "全部采用远端（3）" }));
    expect(modal.getByText(/替换 2 个本机文件，恢复 1 个/)).toBeTruthy();
    expect(api.resolveAutoSyncConflict).not.toHaveBeenCalled();
    await user.click(modal.getByRole("button", { name: "确认全部采用远端" }));
    expect(api.resolveAutoSyncConflict).toHaveBeenCalledWith({ conflicts: [file, other, missing], resolution: "use_remote" });
    await modal.findByText("/fixture/backup");
  });

  it("keeps the conflict list position through compare, navigation and replacement review", async () => {
    const preview = { local_path: "/tmp/demo", local_bytes: 2, remote_bytes: 3, binary: false, truncated: false, lines: [] };
    api.previewAutoSyncConflict.mockResolvedValue(preview);
    const { user, modal } = await open([file, other, missing]);
    const diff = modal.getAllByRole("button", { name: "查看差异" })[1]!;
    const list = diff.parentElement!.parentElement!.parentElement!;
    list.scrollTop = 180;
    await user.click(diff);
    await user.click(await modal.findByRole("button", { name: "下一个冲突" }));
    expect(api.previewAutoSyncConflict).toHaveBeenLastCalledWith(missing);
    await user.click(modal.getByRole("button", { name: "上一个冲突" }));
    await user.click(modal.getByRole("button", { name: "采用远端" }));
    await user.keyboard("{Escape}");
    expect(modal.getByText("2 / 3")).toBeTruthy();
    await user.keyboard("{Escape}");
    const current = modal.getAllByRole("button", { name: "查看差异" })[1]!;
    expect(current).toBe(document.activeElement);
    expect(current.parentElement!.parentElement!.parentElement!.scrollTop).toBe(180);
    expect(api.resolveAutoSyncConflict).not.toHaveBeenCalled();
  });

  it("prevents choosing multiple remote versions of the same file", async () => {
    const { modal } = await open([file, { ...file, device_id: "desktop" }]);
    expect(modal.getByRole("button", { name: "全部采用远端（2）" }).hasAttribute("disabled")).toBe(true);
    expect(modal.getByText(/同一文件有多个来源/)).toBeTruthy();
  });

  it("ignores a delayed comparison after backing out to a different conflict", async () => {
    const value = { local_path: "/tmp/current", local_bytes: 1, remote_bytes: 1, binary: false, truncated: false, lines: [] };
    let finish!: (preview: typeof value) => void;
    api.previewAutoSyncConflict.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(value);
    const { user, modal } = await open([file, other]);
    await user.click(modal.getAllByRole("button", { name: "查看差异" })[0]!);
    await user.click(modal.getByRole("button", { name: "返回冲突清单" }));
    await user.click(modal.getAllByRole("button", { name: "查看差异" })[1]!);
    await modal.findByText("/tmp/current");
    await act(async () => finish({ ...value, local_path: "/tmp/stale" }));
    expect(modal.queryByText("/tmp/stale")).toBeNull();
    expect(modal.getByText("/tmp/current")).toBeTruthy();
  });

  it("keeps existing local files in one call and leaves deleted files for individual review", async () => {
    api.resolveAutoSyncConflict.mockResolvedValue({ resolved: true, resolution: "keep_local", local_path: "", remaining_conflicts: [missing] });
    const { user, modal } = await open([file, other, missing]);
    await user.click(modal.getByRole("button", { name: "全部保留本机（2）" }));
    expect(api.resolveAutoSyncConflict).toHaveBeenCalledTimes(1);
    expect(api.resolveAutoSyncConflict).toHaveBeenCalledWith({ conflicts: [file, other], resolution: "keep_local" });
    expect(await modal.findByRole("button", { name: "保持删除" })).toBeTruthy();
    expect(modal.queryByText("settings.json")).toBeNull();
    expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  });

  it("requires explicit replacement, shows the backup path and clears the resolved entry", async () => {
    api.resolveAutoSyncConflict.mockResolvedValue({ resolved: true, resolution: "use_remote", local_path: "settings.json",
      backup_path: "/tmp/saved/settings.json", remaining_conflicts: [] });
    const { user, modal } = await open([file]);
    await user.click(modal.getByRole("button", { name: "采用远端" }));
    expect(modal.getByText(/设备 laptop/)).toBeTruthy();
    expect(api.resolveAutoSyncConflict).not.toHaveBeenCalled();
    await user.click(modal.getByRole("button", { name: "备份并替换" }));
    expect(api.resolveAutoSyncConflict).toHaveBeenCalledWith({ conflicts: [file], resolution: "use_remote" });
    await modal.findByText("/tmp/saved/settings.json");
    await user.click(modal.getByRole("button", { name: "关闭" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "处理冲突（1）" })).toBeNull());
  });

  it("retains the list if the local file changed since discovery", async () => {
    api.resolveAutoSyncConflict.mockRejectedValue(new Error("The conflict changed. Sync again before choosing a version."));
    const { user, modal } = await open([file]);
    await user.click(modal.getByRole("button", { name: "保留本机" }));
    expect((await modal.findByRole("alert")).textContent).toContain("冲突状态已变化");
    expect(modal.getByText("settings.json")).toBeTruthy();
  });
});

it("keeps the sync navigation, destination, controls and expanded history when returning to overview", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "https://example.invalid/fixture/sync.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  const run: AutoSyncHistoryEntry = {
    timestamp: 1700000000, trigger: "manual", direction: "both", device_id: "fixture",
    pushed_added: 0, pushed_updated: 0, pushed_removed: 0, pushed_unchanged: 0,
    pulled_new: 0, pulled_updated: 0, pulled_skipped: 0, conflicts: [],
  };
  api.getAutoSyncHistory.mockResolvedValue({ pending_conflicts: [], history: [
    run, { ...run, timestamp: run.timestamp - 60, conflicts: [{
      device_id: "second", agent: "codex", category: "configuration", relative_path: "config.toml",
      reason: "File changed on both devices; local copy was preserved.",
    }] },
  ] });
  render(<DesktopApp />);
  const nav = await screen.findByRole("navigation", { name: "设备同步" });
  expectDraggableBackground(nav);
  const controls = () => [
    screen.getByRole("navigation", { name: "设备同步" }),
    screen.getByText("fixture/sync · main"),
    screen.getByRole("switch", { name: "后台自动同步" }),
    screen.getByRole("button", { name: "同步设置" }),
    screen.getByRole("button", { name: "立即同步" }),
  ];
  const original = controls();
  const checks = api.getIncomingSync.mock.calls.length;
  expect(api.getAutoSyncHistory).not.toHaveBeenCalled();
  for (const [step, name] of ["同步记录", "同步概览", "同步记录"].entries()) {
    const tab = within(nav).getByRole("button", { name });
    await user.click(tab);
    expect(tab.getAttribute("aria-current")).toBe("page");
    expect(nav.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
    controls().forEach((element, i) => expect(element).toBe(original[i]));
    if (name === "同步概览") {
      expect(screen.queryByRole("region", { name: "同步记录" })).toBeNull();
      continue;
    }
    const region = screen.getByRole("region", { name });
    const history = within(region);
    if (step === 0) {
      await user.click(await history.findByRole("button", { name: "查看详情" }));
      region.scrollTop = 96;
    }
    expect(history.getByText(/两台设备都修改了这个文件/)).toBeTruthy();
    expect(history.getByText("当前没有需要接收或上传的变更")).toBeTruthy();
  }
  expect(screen.getByRole("region", { name: "同步记录" }).scrollTop).toBe(96);
  expect(api.getAutoSyncHistory).toHaveBeenCalledTimes(1);
  expect(api.getIncomingSync).toHaveBeenCalledTimes(checks);
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
});

it("opens cross-workspace pending files and sync history from the Sync workbench", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, transport: { kind: "git", repo_url: "file:///tmp/bare.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  api.inventory.mockResolvedValueOnce({
    sessions: ["sessions/a.jsonl", "sessions/b.jsonl"], skills: [], artifacts: [], guidance: [], memories: [], configuration: [],
    session_projects: [
      { project: "/work/alpha-project", sessions: ["sessions/a.jsonl"] },
      { project: "/work/beta-project", sessions: ["sessions/b.jsonl"] },
    ],
    session_titles: { "sessions/a.jsonl": "First pending session", "sessions/b.jsonl": "Second pending session" },
  });
  const pending = await desktop.getAutoSyncStatus();
  api.getAutoSyncStatus.mockResolvedValue({ ...pending, configured: true, total: 3675, synced: 3673, pending_new: 1, pending_update: 1,
    items: [
      { key: "codex/sessions/a.jsonl", agent: "codex", category: "sessions", relative_path: "sessions/a.jsonl", bytes: 128, status: "pending_update" },
      { key: "codex/sessions/b.jsonl", agent: "codex", category: "sessions", relative_path: "sessions/b.jsonl", bytes: 90 * 1024 * 1024, status: "pending_chunked" },
    ],
  });
  const historyEntry: AutoSyncHistoryEntry = {
    timestamp: 1700000000, direction: "both", device_id: "test-mac", pushed_added: 3,
    pushed_updated: 0, pushed_removed: 0, pushed_unchanged: 6, pulled_new: 0, pulled_updated: 0,
    pulled_skipped: 1, conflicts: [],
  };
  api.getAutoSyncHistory.mockResolvedValue({ pending_conflicts: [], history: [
    { ...historyEntry, trigger: "manual" },
    { ...historyEntry, timestamp: 1699999999, pushed_added: 2, trigger: "automatic" },
    { ...historyEntry, timestamp: 1699999998, pushed_added: 1, trigger: "command_line" },
    { ...historyEntry, timestamp: 1699999997, pushed_added: 0 },
  ] });
  let resolveFirstPreview: (result: Awaited<ReturnType<Desktop["previewItem"]>>) => void = () => {};
  api.previewItem.mockImplementationOnce(() => new Promise(resolve => { resolveFirstPreview = resolve; }));
  api.previewItem.mockResolvedValueOnce({ kind: "text", text: "Second preview content", truncated: false });

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "同步" }));
  const pendingButton = await screen.findByRole("button", { name: "查看全部清单" });
  expect(screen.queryByText(/3673 个已同步/)).toBeNull();
  await user.click(pendingButton);
  const dialog = await screen.findByRole("dialog", { name: "全部待同步" });
  const pendingDialog = within(dialog);
  expect(pendingDialog.getByText("First pending session")).toBeTruthy();
  expect(pendingDialog.getByText("Second pending session")).toBeTruthy();
  expect(pendingDialog.getByText("alpha-project")).toBeTruthy();
  expect(pendingDialog.getByText("beta-project")).toBeTruthy();
  expect(pendingDialog.getByText("90.0 MiB")).toBeTruthy();
  const firstPreview = pendingDialog.getByRole("button", { name: "预览 sessions/a.jsonl" });
  const secondPreview = pendingDialog.getByRole("button", { name: "预览 sessions/b.jsonl" });
  await user.click(firstPreview);
  const back = await screen.findByRole("button", { name: "返回待同步清单" });
  expect(screen.getAllByRole("dialog")).toEqual([dialog]);
  expect(pendingDialog.queryByRole("list", { name: "全部待同步" })).toBeNull();
  expect(back).toBe(document.activeElement);
  await user.click(back);
  expect(pendingDialog.getByRole("list", { name: "全部待同步" })).toBeTruthy();
  expect(firstPreview).toBe(document.activeElement);
  await user.click(secondPreview);
  expect(await pendingDialog.findByText("Second preview content")).toBeTruthy();
  await act(async () => resolveFirstPreview({ kind: "text", text: "Stale preview content", truncated: false }));
  expect(screen.queryByText("Stale preview content")).toBeNull();
  expect(pendingDialog.getByText("Second preview content")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(document.activeElement).toBe(secondPreview);
  expect(pendingDialog.getByRole("list", { name: "全部待同步" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "查看全部清单" })).toBe(document.activeElement);

  await user.click(screen.getByRole("button", { name: "同步记录" }));
  const history = within(await screen.findByRole("region", { name: "同步记录" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: "同步记录" }).getAttribute("aria-current")).toBe("page");
  expect(await history.findByText(/^上传新增 3$/)).toBeTruthy();
  expect(history.getByText("手动同步")).toBeTruthy();
  expect(history.getByText("自动同步")).toBeTruthy();
  expect(history.getByText("命令行 / Hook")).toBeTruthy();
  expect(history.getByText("来源未知")).toBeTruthy();
  expect(api.getAutoSyncHistory).toHaveBeenCalledWith(20);
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
});

it("starts workbench sync directly, keeps progress across tabs, and preserves confirmed pushes after cancellation", async () => {
  const user = userEvent.setup();
  let progress: (value: AutoSyncProgress) => void = () => {};
  let fail: (message: string) => void = () => {};
  api.onAutoSyncProgress.mockImplementation(async callback => {
    progress = callback;
    return () => {};
  });
  const config = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...config, config: {
    ...config.config, transport: { kind: "git", repo_url: "file:///tmp/bare.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  const pending = await desktop.getAutoSyncStatus();
  api.getAutoSyncStatus.mockResolvedValue({
    ...pending, configured: true, total: 2, pending_new: 2, plan_id: "checked-plan",
    items: ["AGENTS.md", "notes.md"].map(relative_path => ({
      key: `codex/guidance/${relative_path}`, agent: "codex", category: "guidance", relative_path, bytes: 100, status: "pending_new",
    })),
  });
  let finishRefresh: () => void = () => {};
  api.getAutoSyncStatus.mockImplementationOnce(() => new Promise(resolve => {
    finishRefresh = () => resolve(pending);
  }));
  api.runWorkbenchSync.mockImplementation(() => new Promise<AutoSyncReport>((_, reject) => { fail = reject; }));
  api.cancelAutoSync.mockResolvedValue(undefined);

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "同步" }));
  await user.click(await screen.findByRole("button", { name: "立即同步" }));
  expect(api.runWorkbenchSync).toHaveBeenCalledWith(undefined, expect.any(String));
  expect(api.getAutoSyncStatus).not.toHaveBeenCalledWith(true);
  await act(async () => { finishRefresh(); });
  await act(async () => progress({ stage: "git_fetching" }));
  expect(screen.getByRole("progressbar", { name: "正在拉取 Git 最新快照…" }).hasAttribute("aria-valuenow")).toBe(false);
  await act(async () => progress({ stage: "git_receiving", completed: 3, total: 25, transfer: "1.23 MiB · 90.00 KiB/s" }));
  expect(screen.getByRole("progressbar", { name: "正在接收 Git 对象…" }).getAttribute("aria-valuenow")).toBe("12");
  expect(screen.getByText("3/25 · 1.23 MiB · 90.00 KiB/s")).toBeTruthy();
  expect(screen.queryByText("本轮已确认推送 0 个文件")).toBeNull();
  await act(async () => progress({ stage: "git_download", completed: 64, total: 128 }));
  expect(screen.getByRole("progressbar", { name: "正在下载缺少的内容…" }).getAttribute("aria-valuenow")).toBe("50");
  await act(async () => progress({ stage: "pushing", completed: 1, total: 2 }));
  expect(screen.getByRole("progressbar", { name: "正在检查本机改动…" }).getAttribute("aria-valuenow")).toBe("50");
  const runningDetails = screen.getByRole("button", { name: "任务详情" });
  await user.click(runningDetails);
  const runningDialog = await screen.findByRole("dialog");
  await act(async () => progress({ stage: "pushing", completed: 1, total: 2, current_file: "AGENTS.md" }));
  expect(within(runningDialog).getByText("AGENTS.md")).toBeTruthy();
  await act(async () => progress({ stage: "uploading", completed: 1, total: 2 }));
  expect(screen.getByText("本轮已确认推送 0 个文件")).toBeTruthy();
  expect(screen.getByRole("button", { name: "任务详情" })).toBe(runningDetails);
  expect(runningDetails.getAttribute("aria-expanded")).toBe("true");
  await user.keyboard("{Escape}");
  expect(runningDetails.getAttribute("aria-expanded")).toBe("false");


  await user.click(screen.getByRole("button", { name: "导出" }));
  await act(async () => {
    progress({ stage: "pushed", synced_keys: ["codex/guidance/AGENTS.md"] });
    progress({ stage: "pulling" });
  });
  await user.click(screen.getByRole("button", { name: "同步" }));
  const task = within(screen.getByRole("region", { name: "任务状态" }));
  expect(task.getByRole("progressbar").getAttribute("aria-valuenow")).toBeNull();
  expect(task.getByText("本轮已确认推送 1 个文件")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "取消" }));
  expect(api.cancelAutoSync).toHaveBeenCalledWith(api.runWorkbenchSync.mock.lastCall?.[1]);
  api.getAutoSyncStatus.mockResolvedValue({ ...pending, configured: true, total: 2, synced: 1, pending_new: 1 });
  await act(async () => fail("Sync cancelled."));
  const outcome = within(screen.getByRole("region", { name: "任务状态" }));
  expect(outcome.getByText("同步已取消")).toBeTruthy();
  expect(outcome.getByText("本轮已确认推送 1 个文件 · 1 个本地文件待同步")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "导出" }));
  await user.click(screen.getByRole("button", { name: "同步" }));
  expect(await screen.findByText("本轮已确认推送 1 个文件 · 1 个本地文件待同步")).toBeTruthy();

  await act(async () => {
    progress({ run_id: "tray-2", source: "background", stage: "connecting" });
    progress({ run_id: "tray-2", source: "background", stage: "pushed", synced_keys: ["codex/guidance/notes.md"] });
    progress({ run_id: "tray-2", source: "background", stage: "failed", error: "Git fetch unavailable" });
    progress({ run_id: "tray-2", source: "background", stage: "idle" });
  });
  const backgroundOutcome = within(screen.getByRole("region", { name: "任务状态" }));
  expect(backgroundOutcome.getByText(/Git fetch unavailable.*本轮已确认推送 1 个文件/)).toBeTruthy();
});

it("submits a removal plan only through the separate review action", async () => {
  const user = userEvent.setup();
  const config = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...config, config: {
    ...config.config, transport: { kind: "folder", path: "/tmp/sync" },
  } });
  const pending = await desktop.getAutoSyncStatus();
  api.getAutoSyncStatus.mockImplementation(async (_, removalsOnly) => removalsOnly ? {
    ...pending, configured: true, pending_removal: 1, plan_id: "removals-only",
    items: [{ key: "codex/guidance/AGENTS.md", agent: "codex", category: "guidance", relative_path: "AGENTS.md",
      bytes: 100, status: "pending_removal" }],
  } : { ...pending, pending_removal: 1, items: [{ key: "codex/guidance/AGENTS.md", agent: "codex", category: "guidance",
    relative_path: "AGENTS.md", bytes: 100, status: "pending_removal" }] });
  api.runWorkbenchSync.mockImplementation(() => new Promise<AutoSyncReport>(() => {}));

  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "同步" }));
  await user.click(await screen.findByRole("button", { name: "核对移除项" }));
  const list = within(await screen.findByRole("list", { name: "待移除的远端文件" }));
  expect(list.getAllByText("AGENTS.md")).toHaveLength(2);
  expect(list.getByText("待从同步目标移除")).toBeTruthy();
  expect(api.getAutoSyncStatus).toHaveBeenCalledWith(false, true);
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "确认移除并同步" }));
  expect(api.runWorkbenchSync).toHaveBeenLastCalledWith("removals-only", expect.any(String));
});

it("aligns Cmd/Ctrl+1/2/3 shortcuts with the Sync, Export, and Import tabs and exposes Settings as a modal dialog", async () => {
  const user = userEvent.setup();
  render(<DesktopApp />);
  await waitForExportReady();

  fireEvent.keyDown(window, { key: "1", metaKey: true });
  expect(screen.getByRole("button", { name: "同步" }).getAttribute("aria-pressed")).toBe("true");

  fireEvent.keyDown(window, { key: "2", ctrlKey: true });
  expect(screen.getByRole("button", { name: "导出" }).getAttribute("aria-pressed")).toBe("true");

  fireEvent.keyDown(window, { key: "3", metaKey: true });
  expect(screen.getByRole("button", { name: "导入" }).getAttribute("aria-pressed")).toBe("true");

  await user.click(screen.getByRole("button", { name: "设置" }));
  const dialog = await screen.findByRole("dialog", { name: "设置" });
  expect(dialog.getAttribute("aria-modal")).toBe("true");
});

it("accepts a dropped migration bundle from the Export view and switches to Import", async () => {
  api.bundleEncrypted.mockResolvedValue(false);
  render(<DesktopApp />);
  await waitForExportReady();

  await waitFor(() => expect(api.onBundleDrag).toHaveBeenCalled());
  const [drag] = api.onBundleDrag.mock.lastCall!;

  await act(async () => {
    drag({ type: "enter", paths: ["/tmp/incoming-bundle.zip"] });
  });
  expect(screen.getByText("将迁移包拖到这里")).toBeTruthy();

  await act(async () => {
    drag({ type: "drop", paths: ["/tmp/incoming-bundle.zip"] });
  });
  await waitFor(() => {
    expect(screen.getByRole("button", { name: "导入" }).getAttribute("aria-pressed")).toBe("true");
  });
  expect(screen.getByText("incoming-bundle.zip")).toBeTruthy();
});

it("shows incoming files before first sync and repairs the cache before retrying", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "file:///fixture.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  const status = await desktop.getAutoSyncStatus();
  api.getAutoSyncStatus.mockResolvedValue({ ...status, configured: true, can_repair_cache: true });
  api.getIncomingSync.mockResolvedValue({ devices: ["fixture-mac"], items: [
    { device_id: "fixture-mac", agent: "codex", relative_path: "sessions/remote.jsonl", category: "sessions", bytes: 10, review: false },
  ] });
  let resume = () => {};
  api.repairGitCache.mockImplementation(async onProgress => {
    onProgress?.({ stage: "receiving", percent: 42 });
    await new Promise<void>(resolve => { resume = resolve; });
    api.getAutoSyncStatus.mockResolvedValue({ ...status, configured: true });
    api.getIncomingSync.mockResolvedValue({ devices: ["fixture-mac"], items: [] });
    return "/tmp/backup-fixture";
  });
  api.runWorkbenchSync.mockResolvedValue({
    timestamp: 1700000000, direction: "both", device_id: "receiver", pushed_added: 0, pushed_updated: 0,
    pushed_removed: 0, pushed_unchanged: 0, pulled_new: 1, pulled_updated: 0, pulled_skipped: 0, conflicts: [], hooks_ran: [],
  });
  render(<DesktopApp />);
  await screen.findByText("Git 同步缓存需要修复");
  await user.click(await screen.findByRole("button", { name: "查看全部清单" }));
  const dialog = within(await screen.findByRole("dialog", { name: "全部待同步" }));
  expect(dialog.getByText("sessions/remote.jsonl")).toBeTruthy();
  expect(dialog.getByText(/fixture-mac · Codex · 待下载/)).toBeTruthy();
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  await user.click(await screen.findByRole("button", { name: "修复并同步" }));
  expect(await screen.findByText("正在接收 Git 对象…")).toBeTruthy();
  expect(screen.getByText("42%")).toBeTruthy();
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  await act(async () => resume());
  await screen.findByText(/缓存备份：.*backup-fixture/);
  await screen.findByText("没有待同步文件");
  expect(api.repairGitCache).toHaveBeenCalledBefore(api.runWorkbenchSync);
  expect(api.runWorkbenchSync).toHaveBeenCalledTimes(1);
});

it("does not show an empty remote queue or start sync after failed SSH repair", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "git@github.com:fixture/team.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true, can_repair_cache: true });
  api.getIncomingSync.mockRejectedValue(new Error("Permission denied (publickey)"));
  api.repairGitCache.mockRejectedValue(new Error("Could not clone fixture"));
  render(<DesktopApp />);
  await screen.findByText(/SSH 认证失败/);
  expect(screen.queryByText("没有待同步文件")).toBeNull();
  await user.click(screen.getByRole("button", { name: "修复并同步" }));
  await screen.findByText(/Could not clone fixture/);
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "排查建议" }));
  const help = within(await screen.findByRole("dialog", { name: "Git 同步排查建议" }));
  expect(help.getByText("ssh -T git@github.com")).toBeTruthy();
  expect(help.getByText("https://github.com/fixture/team.git")).toBeTruthy();
  expect(help.getByText(/先验证新缓存/)).toBeTruthy();
});

it("keeps the current overview without repeating the remote check when Git is locked", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "https://example.invalid/fixture.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true, can_repair_cache: false });
  api.runWorkbenchSync.mockRejectedValueOnce("The Git sync cache is locked. Wait for the previous transfer to finish and retry.");
  render(<DesktopApp />);
  await user.click(await screen.findByRole("button", { name: "立即同步" }));
  await screen.findByText(/Git 同步缓存被锁定/);
  expect(api.getIncomingSync).toHaveBeenCalledTimes(1);
  expect(api.repairGitCache).not.toHaveBeenCalled();
});

it("explains a Git HTTPS connection failure without another automatic remote request", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "https://example.invalid/fixture.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true, can_repair_cache: true });
  api.repairGitCache.mockRejectedValue(new Error("Could not reach Git repository: fatal: unable to access 'https://example.invalid/fixture.git/': Failed to connect to example.invalid port 443 after 21098 ms: Couldn't connect to server"));
  render(<DesktopApp />);
  await user.click(await screen.findByRole("button", { name: "修复并同步" }));
  await screen.findByText(/无法连接 example.invalid:443.*代理/);
  expect(api.getIncomingSync).toHaveBeenCalledTimes(1);
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  expect(screen.queryByText("没有待同步文件")).toBeNull();
  await user.click(screen.getByRole("button", { name: "重试" }));
  expect(api.getIncomingSync).toHaveBeenCalledTimes(2);
});

it("keeps retry visible and the complete diagnostic accessible when the remote fails", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  const raw = "fatal: " + "nested/".repeat(100) + "fixture.jsonl";
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config,
    transport: { kind: "folder", path: "/shared" } } });
  api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true,
    items: [{ key: "demo", category: "sessions", agent: "codex", relative_path: "session.jsonl", bytes: 12, status: "pending_new" }] });
  api.getIncomingSync.mockRejectedValue(new Error(raw));
  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "同步" }));
  await screen.findByRole("button", { name: "重试" });
  expect(screen.getByRole("button", { name: "本机 1 项待同步" })).toBeTruthy();
  expect(screen.queryByText(raw)).toBeNull();
  await user.click(screen.getByRole("button", { name: "任务详情" }));
  expect(await screen.findByText(raw)).toBeTruthy();
});

it("keeps the Git long-path error visible without flooding the workbench with checkout progress", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "file:///fixture.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true, can_repair_cache: true });
  const progress = "Updating files: 3% (114/3775)\r";
  const path = `devices/sender/claude/sessions/projects/${"workspace-".repeat(19)}/fixture.jsonl`;
  api.repairGitCache.mockRejectedValue(new Error(
    `Could not clone sync repository: Cloning into 'mirror'...\n${progress}error: unable to create file ${path}: Filename too long\n${progress.repeat(100)}`,
  ));
  render(<DesktopApp />);
  await user.click(await screen.findByRole("button", { name: "修复并同步" }));
  const task = await screen.findByRole("region", { name: "任务状态" });
  expect(task.textContent).toContain("路径过长");
  expect(task.textContent).toContain("fixture.jsonl");
  expect(task.textContent).not.toContain("Updating files");
  await user.click(within(task).getByRole("button", { name: "排查建议" }));
  const help = within(await screen.findByRole("dialog", { name: "Git 同步排查建议" }));
  expect(help.getByText("git config --global core.longpaths true")).toBeTruthy();
  expect(help.getByText(/所有 Git 仓库启用长路径/)).toBeTruthy();
  expect(help.getByText(/验证新缓存/)).toBeTruthy();
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
});

it("offers a copy-only GitHub proxy test from settings after a timeout", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, transport: { kind: "git", repo_url: "https://github.com/fixture/team.git", branch: "main", local_clone: "/tmp/mirror" },
  } });
  api.testAutoSyncConnection.mockRejectedValue(new Error("Failed to connect to github.com port 443 after 21098 ms"));
  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "设置" }));
  await user.click(screen.getByRole("button", { name: "自动同步" }));
  await user.click(await screen.findByRole("button", { name: "测试连接" }));
  await user.click(await screen.findByRole("button", { name: "排查建议" }));
  const help = within(await screen.findByRole("dialog", { name: "Git 同步排查建议" }));
  const input = help.getByRole("textbox", { name: /代理端口/ });
  await user.type(input, "70000");
  expect(help.queryByText(/git config --global/)).toBeNull();
  await user.clear(input);
  await user.type(input, "7897");
  const cmd = "git -c http.https://github.com.proxy=http://127.0.0.1:7897 ls-remote --heads https://github.com/fixture/team.git";
  expect(help.getByText(cmd)).toBeTruthy();
  await user.click(help.getAllByRole("button", { name: "复制命令" })[1]!);
  expect(await navigator.clipboard.readText()).toBe(cmd);
  expect(api.testAutoSyncConnection).toHaveBeenCalledTimes(1);
  expect(api.saveAutoSyncConfig).not.toHaveBeenCalled();
});

it("surfaces incoming Claude files independently of local inventory and the first page", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: {
    ...existing.config, enabled: true, transport: { kind: "folder", path: "/tmp/shared" },
  } });
  api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true, pending_new: 1, items: [
    { agent: "codex", category: "guidance", relative_path: "AGENTS.md", bytes: 10, key: "codex/guidance/AGENTS.md", status: "pending_new" },
  ] });
  const file = { device_id: "fixture", agent: "claude-code" as const, category: "sessions", bytes: 5, review: false };
  api.getIncomingSync.mockResolvedValue({ devices: ["fixture"], items: [
    { ...file, agent: "codex", relative_path: "sessions/other.jsonl" },
    ...Array.from({ length: 60 }, (_, index) => ({ ...file, relative_path: `projects/test/${index}.jsonl` })),
    { ...file, category: "skills", relative_path: "example/SKILL.md" },
    { ...file, category: "memories", relative_path: "projects/test/memory/MEMORY.md" },
    { ...file, category: "configuration", relative_path: "settings.json" },
  ] });
  render(<DesktopApp />);
  expect(screen.queryByRole("table", { name: "文件明细" })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "按应用查看" }));
  const incoming = await screen.findByRole("button", { name: "Claude Code · 63 个文件待接收" });
  expect(screen.queryByRole("tab", { name: "全局文件" })).toBeNull();
  expect(screen.getByRole("heading", { name: "有 65 项更改" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "查看全部清单" })).toBeTruthy();
  await user.click(incoming);
  const panel = within(await screen.findByRole("dialog", { name: "全部待同步" }));
  expect(panel.getByRole("combobox", { name: "筛选 Agent" })).toHaveProperty("value", "claude-code");
  expect(panel.getByRole("button", { name: "会话 60" })).toBeTruthy();
  expect(panel.queryByText("sessions/other.jsonl")).toBeNull();
  await user.click(panel.getByRole("button", { name: "共享 Skill 1" }));
  expect(panel.getByText("example/SKILL.md")).toBeTruthy();
  await user.click(panel.getByRole("button", { name: "记忆 1" }));
  expect(panel.getByText("projects/test/memory/MEMORY.md")).toBeTruthy();
  await user.click(panel.getByRole("button", { name: "配置 1" }));
  expect(panel.getByText("settings.json")).toBeTruthy();
  await user.selectOptions(panel.getByRole("combobox"), "all");
  await user.click(panel.getByRole("button", { name: "本机待同步 1" }));
  expect(panel.getByText("AGENTS.md", { selector: "span.mono" })).toBeTruthy();
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "本机文件" }));
  expect(screen.getByRole("button", { name: "Claude Code 0 个会话" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Codex 1 个会话" })).toBeTruthy();
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
});

describe("Git workspace sync", () => {
  const project = { source: "/Users/example/Projects/demo", origin: "https://example.invalid/org/demo.git", branch: "feature", head: "a".repeat(40), sessions: 3 };
  const peer = { ...project, device: "source", token: "approved-version", matched: null, local_head: null, changes: 1024 };
  const listing = { enabled: true, remote: [peer], local: [project], legacy: [] };
  function setup(matched: string | null = null, root = project.source) {
    api.inventory.mockResolvedValue({
      sessions: ["sessions/demo.jsonl"], session_projects: [{ project: root, sessions: ["sessions/demo.jsonl"] }],
      session_locations: { "sessions/demo.jsonl": { git_root: root, within_codex_home: false } },
      skills: [], configuration: [], memories: [], artifacts: [], guidance: [],
    });
    api.getAutoSyncConfig.mockResolvedValue({ config_path: "/tmp/sync.toml", config: {
      device_id: "receiver", enabled: true, agents: ["codex", "claude-code"], interval_minutes: 15, auto_merge: true,
      transport: { kind: "git", repo_url: "https://example.invalid/team/sync.git", branch: "main", local_clone: "/tmp/cache" },
    } });
    api.getIncomingSync.mockResolvedValue({ devices: [peer.device], projects: [
      { ...peer, source: "/remote/demo", matched, local_head: matched ? "b".repeat(40) : null,
        session_keys: ["codex/sessions/sessions/peer.jsonl"] },
    ], items: [
      { device_id: peer.device, agent: "codex", category: "sessions", relative_path: "sessions/peer.jsonl", bytes: 20, review: false },
      { device_id: peer.device, agent: "codex", category: "guidance", relative_path: "AGENTS.md", bytes: 2, review: false },
    ] });
    api.getAutoSyncHistory.mockResolvedValue({ history: [], pending_conflicts: [] });
    render(<DesktopApp />);
  }

  async function open(matched: string | null = null, local = false) {
    const user = userEvent.setup();
    setup(matched);
    const panel = within(await screen.findByRole("region", { name: "同步概览" }));
    expect(screen.queryByRole("button", { name: "Git 工作区" })).toBeNull();
    const row = await panel.findByRole("button", { name: local || matched ? /Projects\/demo/ : /remote\/demo/ });
    expect(api.listSyncWorkspaces).not.toHaveBeenCalled();
    await user.click(row);
    if (!local) await panel.findByText(project.origin);
    return { user, panel };
  }

  it.each([[true, "已共享仓库地址"], [false, "需要处理"]] as const)(
    "shows published origin status (%s) without expanding or scanning", async (available, label) => {
      api.getAutoSyncStatus.mockResolvedValueOnce({ ...await desktop.getAutoSyncStatus(), shared_origins: { [project.source]: available } });
      setup();
      const panel = within(await screen.findByRole("region", { name: "同步概览" }));
      await panel.findByRole("button", { name: new RegExp("Projects/demo.*" + label) });
      expect(await panel.findByRole("button", { name: /remote\/demo.*待关联/ })).toBeTruthy();
      expect(api.listSyncWorkspaces).not.toHaveBeenCalled();
    });

  it("keeps a folder search result in unlinked projects until the user confirms", async () => {
    api.pick.mockResolvedValueOnce("/local");
    api.listSyncWorkspaces.mockResolvedValueOnce({ ...listing, remote: [{ ...peer, matched: "/local/demo" }] });
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: /待关联项目/ }));
    await user.click(panel.getByRole("button", { name: "在目录中查找仓库" }));
    expect(await panel.findByText("待确认关联")).toBeTruthy();
    expect(panel.getByRole("button", { name: "使用匹配仓库" })).toBeTruthy();
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
  });

  it("reviews a single folder, selects only links by default and retries only the failed clone", async () => {
    const user = userEvent.setup();
    const second = { ...peer, token: "two", source: "/remote/tools", origin: "http://git.example.invalid/tools.git" };
    api.getIncomingSync.mockResolvedValueOnce({ devices: ["source"], projects: [{ ...peer, source: "/remote/demo" }, second], items: [] });
    api.pick.mockResolvedValueOnce("/local");
    const rows = [{ token: peer.token, link: true, path: "/local/existing" }, { token: "two", link: false, path: "/local/tools" }];
    api.planProjects.mockResolvedValueOnce({ folder: "/local", rows });
    api.restoreProjects.mockResolvedValueOnce([{ token: peer.token, error: null }, { token: "two", error: "Offline" }])
      .mockResolvedValueOnce([{ token: "two", error: null }]);
    setup();
    await user.click(await screen.findByRole("button", { name: "批量恢复" }));
    const dialog = within(await screen.findByRole("dialog", { name: "批量恢复" }));
    expect(dialog.getByRole("checkbox", { name: "demo" })).toHaveProperty("checked", true);
    expect(dialog.getByRole("checkbox", { name: "tools" })).toHaveProperty("checked", false);
    expect(api.restoreProjects).not.toHaveBeenCalled();
    await user.click(dialog.getByRole("checkbox", { name: "tools" }));
    expect(dialog.getByText(/HTTP 传输未加密/)).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "确认恢复" }));
    expect(api.restoreProjects).toHaveBeenLastCalledWith("/local", rows, expect.any(Function));
    await user.click(await dialog.findByRole("button", { name: "仅重试失败项" }));
    expect(api.restoreProjects).toHaveBeenLastCalledWith("/local", [rows[1]], expect.any(Function));
    await dialog.findByText(/已关联 2 个项目/);
    await user.click(dialog.getByRole("button", { name: "关闭" }));
    await screen.findByRole("button", {name:/拉取文件并更新/});
  });

  it("sends only search matches to the batch restore preview", async () => {
    const user = userEvent.setup();
    api.getIncomingSync.mockResolvedValueOnce({ devices: ["source"], items: [], projects: [
      { ...peer, source: "/remote/demo" }, { ...peer, source: "/remote/tools", token: "more" },
    ] });
    api.pick.mockResolvedValueOnce("/fixture");
    api.planProjects.mockResolvedValueOnce({ folder: "/fixture", rows: [{ token: "more", link: false, path: "/fixture/tools" }] });
    setup();
    await user.type(await screen.findByRole("textbox", { name: "搜索项目" }), "tools");
    await user.click(await screen.findByRole("button", { name: "恢复匹配项目（1）" }));
    expect(api.planProjects).toHaveBeenCalledWith("/fixture", ["more"]);
    expect(api.restoreProjects).not.toHaveBeenCalled();
  });

  it("uses the same local objects for the overview and the global browser", async () => {
    const user = userEvent.setup();
    const existing = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
      transport: { kind: "folder", path: "/tmp/display-counts" }, agents: ["codex"] } });
    const inventory = await desktop.inventory("codex");
    api.inventory.mockResolvedValue({ ...inventory, skills: ["demo"], configuration: ["config.toml", "rules/test.rules"] });
    api.getAutoSyncStatus.mockResolvedValue({ ...await desktop.getAutoSyncStatus(), configured: true, items:
      ["SKILL.md", "readme.md", "assets/example"].map(name => ({
        agent: "codex" as const, category: "skills", key: "codex/skills/demo/" + name,
        relative_path: "demo/" + name, bytes: 12, status: "synced" as const,
      })) });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: /全局环境/ }));
    await screen.findByText(/共享 Skill 1 个（3 个文件）.*配置 1 · 规则 1/);
    await user.click(screen.getByRole("button", { name: "浏览本机文件" }));
    expect(await screen.findByRole("button", { name: "共享 Skill 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "规则 1" })).toBeTruthy();
  });

  it("keeps child checkout actions separate and includes collapsed worktrees in search", async () => {
    const user = userEvent.setup();
    const root = "/repos/primary";
    const extra = "/home/.codex/worktrees/login/feature";
    const sessions = ["a.jsonl", "b.jsonl"];
    api.inventory.mockResolvedValue({
      sessions, session_projects: [], skills: [], configuration: [], memories: [], artifacts: [], guidance: [],
      session_locations: {
        "a.jsonl": { git_root: root, within_codex_home: false },
        "b.jsonl": { git_root: extra, within_codex_home: false },
      },
      worktree_parents: { [extra]: root },
    });
    const existing = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config,
      enabled: true, transport: { kind: "folder", path: "/tmp/test-folder" }, agents: ["codex"] } });
    render(<DesktopApp />);
    const toggle = await screen.findByRole("button", { name: /关联工作树（1）/ });
    expect(screen.queryByRole("button", { name: /login\/feature/ })).toBeNull();
    await user.click(toggle);
    expect(screen.getByRole("button", { name: /login\/feature/ })).toBeTruthy();
    await user.click(toggle);
    await user.type(screen.getByRole("textbox", {name: "搜索项目"}), "feature");
    expect(screen.getByRole("button", { name: /login\/feature/ })).toBeTruthy();
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
  });

  it("shows the HTTP source and warning before a user-initiated clone", async () => {
    const user = userEvent.setup();
    const origin = "http://git.example.invalid:8080/team/demo.git";
    api.getIncomingSync.mockResolvedValueOnce({ devices: ["source"], projects: [{ ...peer, source: "/remote/demo", origin }], items: [] });
    setup();
    const row = await screen.findByRole("button", { name: /remote\/demo.*待关联/ });
    await user.click(row);
    await user.click(await screen.findByRole("button", { name: "克隆到新目录" }));
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(origin)).toBeTruthy();
    expect(dialog.getByText(/HTTP 传输未加密/)).toBeTruthy();
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
  });

  it("explains manual linking when a source has no portable address", async () => {
    const user = userEvent.setup();
    api.getIncomingSync.mockResolvedValueOnce({ devices: ["source"], projects: [{ ...peer, source: "/remote/demo", origin: null }], items: [] });
    setup();
    await user.click(await screen.findByRole("button", { name: /remote\/demo.*需要处理/ }));
    expect(screen.getByText(/来源设备未共享仓库地址/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "克隆到新目录" })).toBeNull();
  });

  it("shows code preview for a Windows verbatim inventory path and a Git checkout path", async () => {
    const user = userEvent.setup();
    const source = String.raw`D:\work\workspace`;
    api.listSyncWorkspaces.mockResolvedValue({ ...listing, local: [{ ...project, source }] });
    setup(source, String.raw`\\?\D:\work\workspace`);
    const current = within(await screen.findByRole("region", { name: "同步概览" }));
    await user.click((await current.findAllByRole("button", { name: /workspace/ }))[0]!);
    expect(await current.findByRole("button", { name: "预览代码改动" })).toBeTruthy();
    expect(current.getAllByRole("button", { name: /workspace/ }).filter(row => row.hasAttribute("data-project"))).toHaveLength(1);
    expect(api.previewWorkspaceChanges).not.toHaveBeenCalled();
  });

  it("shows only changes for the chosen project or global environment and keeps sync unfiltered", async () => {
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: "查看待同步文件" }));
    const detail = within(await screen.findByRole("dialog", { name: "demo" }));
    expect(detail.getByText("peer.jsonl")).toBeTruthy();
    expect(detail.queryByText("AGENTS.md")).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(panel.getByRole("button", { name: /全局环境/ }));
    await user.click(panel.getByRole("button", { name: "查看待同步文件" }));
    const global = within(await screen.findByRole("dialog", { name: "全局环境" }));
    expect(global.getByText("AGENTS.md")).toBeTruthy();
    expect(global.queryByText("peer.jsonl")).toBeNull();
    await user.keyboard("{Escape}");
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
    expect(api.listSyncWorkspaces).not.toHaveBeenCalled();
    api.runWorkbenchSync.mockImplementationOnce(() => new Promise(() => {}));
    await user.click(screen.getByRole("button", { name: "立即同步" }));
    expect(api.runWorkbenchSync).toHaveBeenCalledWith(undefined, expect.any(String));
  });

  it("keeps the project filter, scroll and expanded details across sync tabs", async () => {
    api.listSyncWorkspaces.mockResolvedValue(listing);
    const { user, panel } = await open(null, true);
    const region = () => screen.getByRole("region", { name: "同步概览" });
    await panel.findByRole("button", { name: "预览代码改动" });
    await user.type(panel.getByRole("textbox"), "demo");
    region().scrollTop = 108;
    await user.click(screen.getByRole("button", { name: "同步记录" }));
    await user.click(screen.getByRole("button", { name: "同步概览" }));
    expect(panel.getByRole("textbox")).toHaveProperty("value", "demo");
    expect(panel.getByRole("button", { name: "预览代码改动" })).toBeTruthy();
    expect(region().scrollTop).toBe(108);
    expect(api.listSyncWorkspaces).toHaveBeenCalledTimes(1);
  });

  it("reuses discovery if a local project is reopened before the first response", async () => {
    let finish!: () => void;
    api.listSyncWorkspaces.mockImplementation(() => new Promise(resolve => { finish = () => resolve(listing); }));
    const { user, panel } = await open(null, true);
    const row = panel.getByRole("button", { name: /Projects\/demo/ });
    await user.click(row);
    await user.click(row);
    expect(api.listSyncWorkspaces).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(await panel.findByRole("button", { name: "预览代码改动" })).toBeTruthy();
  });

  it("collects unmatched projects without starting a clone", async () => {
    const { user, panel } = await open();
    await user.click(panel.getByRole("button", { name: /待关联项目/ }));
    expect(panel.queryByRole("button", { name: /Projects\/demo/ })).toBeNull();
    expect(panel.getByRole("button", { name: /remote\/demo/ })).toBeTruthy();
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
  });

  it("rechecks local details after sync without blanking the current list", async () => {
    let finish!: () => void;
    api.listSyncWorkspaces.mockResolvedValueOnce(listing).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ ...listing, local: [{ ...project, branch: "after-sync" }] });
    }));
    api.runWorkbenchSync.mockResolvedValueOnce({ timestamp: 2, direction: "both", device_id: "test-mac",
      pushed_added: 0, pushed_updated: 0, pushed_removed: 0, pushed_unchanged: 0,
      pulled_new: 0, pulled_updated: 0, pulled_skipped: 0, conflicts: [], hooks_ran: [] });
    const { user, panel } = await open(null, true);
    await panel.findByRole("button", { name: "预览代码改动" });
    await user.click(screen.getByRole("button", { name: "立即同步" }));
    await waitFor(() => expect(api.listSyncWorkspaces).toHaveBeenCalledTimes(2));
    expect(panel.getByText(/feature ·/)).toBeTruthy();
    await act(async () => finish());
    expect(await panel.findByText(/after-sync/)).toBeTruthy();
  });

  it("discards previous project details when the destination changes", async () => {
    const { user, panel } = await open();
    const current = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...current, config: {
      ...current.config, transport: { kind: "folder", path: "/tmp/new-target" },
    } });
    api.getIncomingSync.mockResolvedValue({ devices: [], items: [] });
    await user.click(screen.getByRole("button", { name: "刷新同步状态" }));
    await screen.findByText("new-target");
    expect(panel.queryByText(project.origin)).toBeNull();
  });

  it("backs out of workspace confirmation and clears the search before closing", async () => {
    api.listSyncWorkspaces.mockResolvedValue(listing);
    const { user, panel } = await open();
    await user.type(panel.getByRole("textbox"), "demo");
    await user.click(panel.getByRole("button", { name: "克隆到新目录" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(panel.getByRole("textbox")).toHaveProperty("value", "demo");
    await user.keyboard("{Escape}");
    expect(panel.getByRole("textbox")).toHaveProperty("value", "");
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "Git 工作区" })).toBeNull();
    expect(screen.getByRole("heading", { name: "同步概览" })).toBeTruthy();
  });

  it("requires a destination and explicit opt-in for changes before cloning", async () => {
    api.listSyncWorkspaces.mockResolvedValue(listing);
    api.pick.mockResolvedValue("D:\\Projects");
    api.restoreSyncWorkspace.mockResolvedValue({ path: "D:\\Projects\\demo", sessions: 3 });
    const { user, panel } = await open();
    expect(api.restoreSyncWorkspace).not.toHaveBeenCalled();
    await user.click(panel.getByRole("button", { name: "克隆到新目录" }));
    expect(await screen.findByRole("button", { name: "克隆并关联" })).toHaveProperty("disabled", true);
    const changes = screen.getByRole("checkbox", { name: /恢复已分享/ });
    expect(changes).toHaveProperty("checked", false);
    await user.click(changes);
    await user.click(screen.getByRole("button", { name: "选择上级目录" }));
    await user.click(screen.getByRole("button", { name: "克隆并关联" }));
    expect(api.restoreSyncWorkspace).toHaveBeenCalledWith(expect.objectContaining({
      action: "clone", device: "source", token: "approved-version", path: "D:\\Projects\\demo", changes: true,
    }));
    expect(await panel.findByRole("button", { name: /拉取文件并更新/ })).toBeTruthy();
    expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  });

  it("links a match, keeps local changes and refreshes sessions by pulling only", async () => {
    api.listSyncWorkspaces.mockResolvedValue({ ...listing, remote: [{ ...peer, matched: "/local/demo", local_head: "b".repeat(40) }] });
    api.restoreSyncWorkspace.mockResolvedValue({ path: "/local/demo", sessions: 3 });
    api.runAutoSync.mockResolvedValue({ timestamp: 1, direction: "pull", device_id: "receiver", pushed_added: 0,
      pushed_updated: 0, pushed_removed: 0, pushed_unchanged: 0, pulled_new: 1, pulled_updated: 0,
      pulled_skipped: 0, conflicts: [], hooks_ran: [] });
    const { user, panel } = await open(project.source);
    expect(panel.getByText(/本机提交与来源不同/)).toBeTruthy();
    await user.click(panel.getByRole("button", { name: "使用匹配仓库" }));
    await user.click(await screen.findByRole("button", { name: "确认关联" }));
    expect(api.restoreSyncWorkspace).toHaveBeenCalledWith(expect.objectContaining({ action: "link", path: "/local/demo" }));
    await user.click(await panel.findByRole("button", { name: /拉取文件并更新/ }));
    expect(api.runAutoSync).toHaveBeenCalledWith("pull", undefined, expect.any(String));
  });

  it("previews again when the untracked selection changes and shares only on confirmation", async () => {
    api.listSyncWorkspaces.mockResolvedValue(listing);
    api.previewWorkspaceChanges.mockImplementation(async (_, include) => ({
      files: ["tracked.txt"], untracked: ["chosen.txt", "private.txt"], encrypted: false,
      head: project.head, bytes: 203, plan: include.length ? "new-plan" : "first-plan",
    }));
    api.shareWorkspaceChanges.mockResolvedValue({ bytes: 203 });
    const { user, panel } = await open(null, true);
    await user.click(await panel.findByRole("button", { name: "预览代码改动" }));
    expect((await screen.findByRole("checkbox", { name: "private.txt" }))).toHaveProperty("checked", false);
    expect(screen.getByText(/未加密。/)).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "chosen.txt" }));
    expect(api.shareWorkspaceChanges).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "分享选中的改动" }));
    expect(api.shareWorkspaceChanges).toHaveBeenCalledWith(project.source, ["chosen.txt"], "new-plan");
  });
});

it("connects from Sync using one settings form and does not start a transfer on save", async () => {
  const user = userEvent.setup();
  api.saveAutoSyncConfig.mockImplementation(async config => {
    const saved = { config, config_path: "/tmp/test.toml" };
    api.getAutoSyncConfig.mockResolvedValue(saved);
    return saved;
  });
  render(<DesktopApp />);
  await waitForExportReady();
  await user.click(screen.getByRole("button", { name: "同步" }));
  await user.click(await screen.findByRole("button", { name: "设置同步目标" }));
  const settings = within(screen.getByRole("dialog", { name: "设置" }));
  const address = settings.getByLabelText("仓库地址");
  await user.type(address, "https://example.invalid/team/repo.git");
  expect(address).toHaveProperty("value", "https://example.invalid/team/repo.git");
  await user.click(settings.getByRole("button", { name: "保存设置" }));
  await user.click(settings.getByRole("button", { name: "关闭设置" }));
  expect(await screen.findByRole("heading", { name: "同步概览" })).toBeTruthy();
  expect(screen.getByText("team/repo · main")).toBeTruthy();
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  expect(api.runAutoSync).not.toHaveBeenCalled();
  expect(api.setAutostartEnabled).not.toHaveBeenCalled();
});

it("drills into a remote category, searches beyond the first page and keeps local browsing separate", async () => {
  const user = userEvent.setup();
  const current = await desktop.getAutoSyncConfig();
  api.saveAutoSyncConfig.mockImplementation(async config => ({ config, config_path: "/tmp/sync.toml" }));
  api.getAutoSyncConfig.mockResolvedValue({ ...current, config: { ...current.config, enabled: true,
    transport: { kind: "folder", path: "/shared" } } });
  api.getIncomingSync.mockResolvedValue({ devices: ["studio"], items: Array.from({ length: 65 }, (_, i) => ({
    agent: "claude-code", category: "memories", device_id: "studio", bytes: 10, relative_path: `notes/topic-${i}.md`, review: false,
  })) });
  render(<DesktopApp />);
  await user.click(await screen.findByRole("button", { name: "按应用查看" }));
  await user.click(await screen.findByRole("button", { name: "Claude Code 的文件分类" }));
  await user.click(await screen.findByRole("button", { name: "待接收 · Claude Code · 记忆 65" }));
  const pending = within(await screen.findByRole("dialog", { name: "全部待同步" }));
  expect(pending.getByRole("button", { name: "记忆 65" }).getAttribute("aria-pressed")).toBe("true");
  expect(pending.getByText("已显示 50 / 65 个文件")).toBeTruthy();
  await user.click(pending.getByRole("button", { name: "显示更多文件" }));
  expect(pending.getByText("已显示 65 / 65 个文件")).toBeTruthy();
  await user.type(pending.getByRole("searchbox"), "no-match");
  await user.click(pending.getByRole("button", { name: "清除搜索" }));
  expect(pending.getByRole("searchbox")).toBe(document.activeElement);
  expect(pending.getByText("已显示 50 / 65 个文件")).toBeTruthy();
  await user.type(pending.getByRole("searchbox"), "topic-64");
  expect(pending.getByText("notes/topic-64.md")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(pending.getByRole("searchbox")).toHaveProperty("value", "");
  await user.click(pending.getByRole("button", { name: "重置筛选" }));
  expect(pending.getByRole("combobox")).toHaveProperty("value", "all");
  expect(pending.getByRole("button", { name: "记忆 65" }).getAttribute("aria-pressed")).toBe("false");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "本机文件" }));
  await user.click(screen.getByRole("tab", { name: "全局文件" }));
  expect(screen.queryByRole("heading", { name: "同步概览" })).toBeNull();
  await user.click(screen.getByRole("switch", { name: "后台自动同步" }));
  await waitFor(() => expect(api.saveAutoSyncConfig).toHaveBeenCalledWith(expect.objectContaining({ enabled: false })));
  await user.click(screen.getByRole("switch", { name: "后台自动同步" }));
  await waitFor(() => expect(api.saveAutoSyncConfig).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: true })));
  expect(api.setAutostartEnabled).not.toHaveBeenCalled();
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
});

describe("Git history compaction", () => {
  const preview = { plan: "bound-to-branch", tip: "abc123", tree: "def456", backup: "/tmp/fixture.bundle",
    files: 5, commits: 7, snapshot_bytes: 1024, history_bytes: 2048, backup_bytes: 3072 };
  async function open() {
    const user = userEvent.setup();
    const current = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...current, config: { ...current.config, enabled: true,
      transport: { kind: "git", repo_url: "https://example.invalid/team/sync.git", branch: "main", local_clone: "/tmp/cache" } } });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "同步设置" }));
    await user.click(await screen.findByRole("button", { name: "仓库瘦身" }));
    const modal = within(await screen.findByRole("dialog", { name: "仓库瘦身" }));
    expect(api.compactSyncHistory).not.toHaveBeenCalled();
    await user.click(modal.getByRole("button", { name: "备份并预览" }));
    return { user, modal };
  }

  it("separates preview, explicit rewrite and lease-bound restore", async () => {
    api.compactSyncHistory.mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ ...preview, compacted: "new-root" }).mockResolvedValueOnce(preview);
    const { user, modal } = await open();
    await modal.findByText(preview.backup);
    expect(modal.getByText(/仅历史占用约 2.0 KiB/)).toBeTruthy();
    const apply = modal.getByRole("button", { name: "确认瘦身" });
    expect(apply).toHaveProperty("disabled", true);
    await user.click(modal.getByRole("checkbox"));
    await user.click(apply);
    expect(api.compactSyncHistory).toHaveBeenLastCalledWith({ action: "apply", plan: preview.plan }, expect.any(String), expect.any(Function), expect.objectContaining({ branch: "main" }));
    const restore = await modal.findByRole("button", { name: "恢复原历史" });
    expect(restore).toHaveProperty("disabled", true);
    await user.click(modal.getByRole("checkbox"));
    await user.click(restore);
    await modal.findByText("已恢复原有历史。");
    expect(api.compactSyncHistory).toHaveBeenLastCalledWith({ action: "restore", revision: "new-root" }, expect.any(String), expect.any(Function), expect.objectContaining({ branch: "main" }));
    expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  });

  it("invalidates the confirmation on a concurrent push", async () => {
    api.compactSyncHistory.mockResolvedValueOnce(preview).mockRejectedValueOnce("The sync branch changed. Prepare a new history backup.");
    const { user, modal } = await open();
    await user.click(await modal.findByRole("checkbox"));
    await user.click(modal.getByRole("button", { name: "确认瘦身" }));
    await modal.findByText("同步分支已变化，请重新备份并预览。");
    expect(modal.queryByRole("button", { name: "确认瘦身" })).toBeNull();
    expect(modal.getByRole("button", { name: "备份并预览" })).toBeTruthy();
  });
});

describe("Git duplicate cleanup", () => {
  const preview = {
    plan: "checked-tip", bytes: 412,
    rows: [{ device: "windows", key: "codex/sessions/a.jsonl.zst", keep_device: "mac",
      keep_key: "codex/sessions/a.jsonl", bytes: 412, reason: "paths" as const }],
    skipped: ["divergent.jsonl"],
  };

  async function open() {
    const user = userEvent.setup();
    const existing = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
      transport: { kind: "git", repo_url: "file:///tmp/fixture.git", branch: "main", local_clone: "/tmp/cache" },
    } });
    api.getIncomingSync.mockResolvedValue({ devices: ["mac"], items: [], duplicate_candidates: 2 });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "同步设置" }));
    const trigger = await screen.findByRole("button", { name: /预览去重/ });
    expect(api.syncCleanup).not.toHaveBeenCalled();
    await user.click(trigger);
    const modal = within(await screen.findByRole("dialog", { name: "清理重复副本" }));
    await modal.findByText("windows / codex/sessions/a.jsonl.zst");
    return { user, modal };
  }

  it("returns to the storage trigger on Escape without closing settings", async () => {
    api.syncCleanup.mockResolvedValueOnce(preview);
    const { user, modal } = await open();
    modal.getByRole("button", { name: "移除 1 份副本" }).focus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "清理重复副本" })).toBeNull();
    const settings = within(screen.getByRole("dialog", { name: "设置" }));
    expect(settings.getByRole("button", { name: "预览去重" })).toBe(document.activeElement);
    expect(api.syncCleanup).toHaveBeenCalledTimes(1);
  });

  it("previews both paths, blocks filtered confirmation and requires explicit undo", async () => {
    api.syncCleanup.mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ removed: 1, undo: { revision: "published", count: 1 } })
      .mockResolvedValueOnce({ restored: 1 });
    const { user, modal } = await open();
    expect(modal.getByText("mac / codex/sessions/a.jsonl")).toBeTruthy();
    expect(modal.getByText("divergent.jsonl")).toBeTruthy();
    expect(api.syncCleanup).toHaveBeenCalledTimes(1);
    const remove = modal.getByRole("button", { name: "移除 1 份副本" });
    await user.type(modal.getByRole("searchbox"), "mac");
    expect(remove).toHaveProperty("disabled", true);
    await user.clear(modal.getByRole("searchbox"));
    await user.click(remove);
    expect(api.syncCleanup).toHaveBeenLastCalledWith({ action: "apply", plan: "checked-tip" }, expect.any(Function));
    await user.click(await modal.findByRole("button", { name: "撤销清理" }));
    expect(api.syncCleanup).toHaveBeenCalledTimes(2);
    await user.click(modal.getByRole("button", { name: "确认恢复副本" }));
    expect(api.syncCleanup).toHaveBeenLastCalledWith({ action: "undo", revision: "published" }, expect.any(Function));
    expect(await modal.findByText("已恢复 1 份副本。")).toBeTruthy();
    expect(api.runWorkbenchSync).not.toHaveBeenCalled();
  });

  it("discards a stale plan and only retries the preview", async () => {
    api.syncCleanup.mockResolvedValueOnce(preview)
      .mockRejectedValueOnce(new Error("The sync snapshot changed. Preview duplicates again."))
      .mockResolvedValueOnce({ plan: "new", rows: [], skipped: [] });
    const { user, modal } = await open();
    await user.click(modal.getByRole("button", { name: "移除 1 份副本" }));
    expect(await modal.findByText("同步快照已变化，请重新预览去重清单。")).toBeTruthy();
    await user.click(modal.getByRole("button", { name: "重新预览" }));
    expect(await modal.findByText("未找到可安全清理的副本")).toBeTruthy();
    expect(api.syncCleanup).toHaveBeenLastCalledWith({ action: "preview" }, expect.any(Function));
  });
});

it("requires a verified storage preview and device compatibility confirmation before migration", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "file:///tmp/fixture.git", branch: "main", local_clone: "/tmp/cache" } } });
  api.getIncomingSync.mockResolvedValue({ devices: ["mac"], items: [], legacy_files: 4 });
  api.syncCleanup.mockResolvedValueOnce({ plan: "checked-tip", count: 4, bytes: 1234, devices: { mac: 2, win: 2 } })
    .mockResolvedValueOnce({ migrated: 4, undo: { revision: "after", count: 4 } })
    .mockResolvedValueOnce({ restored: 4 });
  render(<DesktopApp />);
  expect(screen.queryByRole("button", { name: /预览存储升级/ })).toBeNull();
  await user.click(await screen.findByRole("button", { name: "同步设置" }));
  await user.click(await screen.findByRole("button", { name: /预览存储升级/ }));
  const modal = within(await screen.findByRole("dialog", { name: "升级 Git 存储" }));
  const confirm = await modal.findByRole("button", { name: "确认升级存储" });
  expect(confirm).toHaveProperty("disabled", true);
  expect(api.syncCleanup).toHaveBeenCalledWith({ action: "preview_storage" }, expect.any(Function));
  expect(modal.getByText("win")).toBeTruthy();
  await user.click(modal.getByRole("checkbox"));
  await user.click(confirm);
  expect(api.syncCleanup).toHaveBeenLastCalledWith({ action: "migrate", plan: "checked-tip" }, expect.any(Function));
  await user.click(await modal.findByRole("button", { name: "撤销升级" }));
  expect(api.syncCleanup).toHaveBeenCalledTimes(2);
  await user.click(modal.getByRole("button", { name: "恢复原存储格式" }));
  expect(api.syncCleanup).toHaveBeenLastCalledWith({ action: "undo", revision: "after" }, expect.any(Function));
  expect(await modal.findByText("已将 4 个文件恢复为升级前的存储格式。")).toBeTruthy();
});

it("starts the remote check before the local inventory completes and reuses fresh results on tab changes", async () => {
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "file:///tmp/overview.git", branch: "main", local_clone: "/tmp/cache" } } });
  const status = await desktop.getAutoSyncStatus();
  let finish!: () => void;
  api.getAutoSyncStatus.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(status); }));
  api.getIncomingSync.mockResolvedValue({ devices: ["mac-demo"], items: [
    { device_id: "mac-demo", category: "sessions", relative_path: "demo.jsonl", bytes: 20, review: false, agent: "codex" },
  ] });
  const user = userEvent.setup();
  render(<DesktopApp />);
  await screen.findByRole("button", { name: "待接收 1" });
  await act(async () => finish());
  const localChecks = api.getAutoSyncStatus.mock.calls.length;
  await user.click(screen.getByRole("button", { name: "导出" }));
  await user.click(screen.getByRole("button", { name: "同步" }));
  await screen.findByRole("button", { name: "待接收 1" });
  expect(api.getAutoSyncStatus).toHaveBeenCalledTimes(localChecks);
  expect(api.getIncomingSync).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "刷新同步状态" }));
  await waitFor(() => expect(api.getIncomingSync).toHaveBeenCalledTimes(2));
});

it("reuses the new confirmed snapshot when a background sync finishes on another tab", async () => {
  const user = userEvent.setup();
  let progress!: (value: AutoSyncProgress) => void;
  api.onAutoSyncProgress.mockImplementation(async fn => { progress = fn; return () => {}; });
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "file:///tmp/overview.git", branch: "main", local_clone: "/tmp/cache" } } });
  api.getIncomingSync.mockResolvedValueOnce({ devices: ["studio"], items: [
    { device_id: "studio", category: "sessions", relative_path: "demo.jsonl", bytes: 20, review: false, agent: "codex" },
  ] }).mockResolvedValue({ devices: ["studio"], items: [] });
  render(<DesktopApp />);
  await screen.findByRole("button", { name: "待接收 1" });
  await user.click(screen.getByRole("button", { name: "导出" }));
  await act(async () => {
    progress({ run_id: "background", source: "background", stage: "connecting" });
    progress({ run_id: "background", source: "background", stage: "completed" });
    progress({ run_id: "background", source: "background", stage: "idle" });
  });
  expect(api.getIncomingSync).toHaveBeenLastCalledWith(true);
  await user.click(screen.getByRole("button", { name: "同步" }));
  await screen.findByText("没有待同步文件");
  expect(api.getIncomingSync).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole("button", { name: "待接收 1" })).toBeNull();
});

it("marks stale manifests, hides promisor internals and retries only the failed remote check", async () => {
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
    transport: { kind: "git", repo_url: "file:///tmp/overview.git", branch: "main", local_clone: "/tmp/cache" } } });
  const raw = "git show 1234:devices/device/index.json failed: fatal: could not fetch 1234 from promisor remote";
  api.getIncomingSync.mockResolvedValueOnce({ devices: ["device"], stale_error: raw, legacy_files: 5, items: [
    { device_id: "device", category: "sessions", relative_path: "x", bytes: 2, review: false, agent: "codex" },
  ] }).mockResolvedValueOnce({ devices: ["device"], items: [] });
  const user = userEvent.setup();
  render(<DesktopApp />);
  await screen.findByText("上次检查结果");
  expect(screen.queryByText(/promisor remote/)).toBeNull();
  expect(screen.queryByRole("button", { name: /预览存储升级/ })).toBeNull();
  expect(screen.getByRole("button", { name: /1 项待同步 · 含缓存/ })).toBeTruthy();
  const scans = api.getAutoSyncStatus.mock.calls.length;
  await user.click(screen.getByRole("button", { name: "重试" }));
  await screen.findByText("没有待同步文件");
  expect(api.getAutoSyncStatus).toHaveBeenCalledTimes(scans);
  expect(api.runWorkbenchSync).not.toHaveBeenCalled();
});

it("shows the completed provider while scanning, allows navigation and keeps rows during rescan", async () => {
  const user = userEvent.setup();
  const codex = await desktop.inventory();
  const claude = await desktop.inventory("claude-code");
  let finish!: () => void;
  api.inventory.mockResolvedValueOnce(codex).mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve(claude);
  }));
  render(<DesktopApp />);
  await screen.findByText("正在扫描 Claude Code 文件…");
  expect(screen.getByRole("button", { name: /example-project/ })).toBeTruthy();
  expect(screen.queryByText("没有匹配内容")).toBeNull();
  expect(screen.getByRole("button", { name: "预览迁移包" })).toHaveProperty("disabled", true);
  await user.click(screen.getByRole("button", { name: "导入" }));
  expect(screen.getByRole("heading", { name: "导入" })).toBeTruthy();
  await act(async () => finish());
  await user.click(screen.getByRole("button", { name: "导出" }));
  api.inventory.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(codex); }));
  await user.click(screen.getByRole("button", { name: "重新扫描" }));
  await screen.findByText("正在扫描 Codex 文件…");
  expect(screen.getByRole("button", { name: /example-project/ })).toBeTruthy();
  await act(async () => finish());
  expect(screen.queryByText("正在扫描 Codex 文件…")).toBeNull();
});

it("syncs additions in one click even with pending removals, and cancels review without deleting", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true, transport: { kind: "folder", path: "/tmp/example" } } });
  const snapshot = await desktop.getAutoSyncStatus();
  const removal = { key: "codex/guidance/AGENTS.md", agent: "codex" as const, category: "guidance", relative_path: "AGENTS.md", bytes: 10, status: "pending_removal" as const };
  api.getAutoSyncStatus.mockImplementation(async (_, review) => ({
    ...snapshot, configured: true, pending_removal: 1, plan_id: review ? "verified" : undefined,
    items: review ? [removal] : [removal, { ...removal, key: "new", status: "pending_new", relative_path: "new.md" }],
  }));
  render(<DesktopApp />);
  api.runWorkbenchSync.mockResolvedValueOnce({ timestamp: 1, direction: "both", device_id: "test-mac",
    pushed_added: 1, pushed_updated: 0, pushed_removed: 0, pushed_unchanged: 0, pending_removals: 1,
    pulled_new: 0, pulled_updated: 0, pulled_skipped: 0, conflicts: [], hooks_ran: [] });
  await screen.findByRole("button", { name: "核对移除项" });
  expect(screen.getByRole("heading", { name: "有 1 项更改" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "待上传 1" })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "立即同步" }));
  await screen.findByText("同步完成");
  expect(api.runWorkbenchSync).toHaveBeenCalledWith(undefined, expect.any(String));
  expect(api.getAutoSyncStatus).not.toHaveBeenCalledWith(false, true);
  await user.click(screen.getByRole("button", { name: "核对移除项" }));
  await screen.findByRole("button", { name: "确认移除并同步" });
  await user.click(screen.getByRole("button", { name: "返回" }));
  expect(api.runWorkbenchSync).toHaveBeenCalledTimes(1);
});

it("uses one status as checks finish independently and keeps the last list during refresh", async () => {
  const user = userEvent.setup();
  const existing = await desktop.getAutoSyncConfig();
  api.getAutoSyncConfig.mockResolvedValue({ ...existing, config: { ...existing.config, enabled: true,
    transport: { kind: "folder", path: "/tmp/status-demo" } } });
  const local = await desktop.getAutoSyncStatus();
  let finishLocal!: () => void;
  let finishRemote!: () => void;
  const incoming = { devices: ["source"], items: [
    { device_id: "source", category: "sessions", relative_path: "x", bytes: 2, review: false, agent: "codex" as const },
  ] };
  api.getAutoSyncStatus.mockImplementationOnce(() => new Promise(resolve => { finishLocal = () => resolve(local); }));
  api.getIncomingSync.mockImplementation(() => new Promise(resolve => { finishRemote = () => resolve(incoming); }));
  render(<DesktopApp />);
  await screen.findByText("正在对比本机和其他设备…");
  expect(screen.queryByText("检查中…")).toBeNull();
  expect(screen.queryByText("没有待同步文件")).toBeNull();
  await act(async () => finishLocal());
  expect(screen.getByText("正在检查其他设备…")).toBeTruthy();
  expect(screen.queryByText("正在对比本机和其他设备…")).toBeNull();
  await act(async () => finishRemote());
  const count = await screen.findByRole("button", { name: "待接收 1" });
  await user.click(screen.getByRole("button", { name: "刷新同步状态" }));
  await screen.findByText("正在检查其他设备…");
  expect(screen.getByRole("button", { name: "待接收 1" })).toBe(count);
  expect(screen.getByRole("button", { name: "刷新同步状态" })).toHaveProperty("disabled", true);
  await act(async () => finishRemote());
  expect(screen.queryByText("正在检查其他设备…")).toBeNull();
  expect(screen.queryByText("上次检查结果")).toBeNull();
});

describe("workbench interaction safeguards", () => {
  async function settings(tab = "自动同步") {
    const user = userEvent.setup();
    const current = await desktop.getAutoSyncConfig();
    api.getAutoSyncConfig.mockResolvedValue({ ...current, config: { ...current.config,
      transport: { kind: "git", repo_url: "https://example.invalid/team/demo.git", branch: "main", local_clone: "/tmp/cache" },
    } });
    api.saveAutoSyncConfig.mockImplementation(async config => ({ config_path: "/tmp/sync.toml", config }));
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "设置" }));
    const panel = within(await screen.findByRole("dialog", { name: "设置" }));
    await user.click(panel.getByRole("button", { name: tab }));
    return { user, panel };
  }

  it("protects drafts on Escape and backdrop, keeps storage visible and only closes on successful save", async () => {
    const { user, panel } = await settings();
    const input = await panel.findByLabelText("分支");
    await user.type(input, "-new");
    expect(panel.getByRole("button", { name: "仓库瘦身" })).toHaveProperty("disabled", true);
    await user.keyboard("{Escape}");
    const confirm = within(await screen.findByRole("dialog", { name: "有未保存的更改" }));
    await user.click(confirm.getByRole("button", { name: "继续编辑" }));
    expect(input).toHaveProperty("value", "main-new");
    expect(api.saveAutoSyncConfig).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole("dialog", { name: "设置" }).parentElement!);
    api.saveAutoSyncConfig.mockRejectedValueOnce("fixture write failed");
    await user.click(await screen.findByRole("button", { name: "保存并关闭" }));
    expect((await panel.findByRole("alert")).textContent).toContain("fixture write failed");
    expect(input).toHaveProperty("value", "main-new");
    await user.click(panel.getByRole("button", { name: "关闭设置" }));
    await user.click(await screen.findByRole("button", { name: "保存并关闭" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "设置" })).toBeNull());
    expect(api.saveAutoSyncConfig).toHaveBeenLastCalledWith(expect.objectContaining({ transport: expect.objectContaining({ branch: "main-new" }) }));
    expect(api.runAutoSync).not.toHaveBeenCalled();
  });

  it("remembers the settings scroll and does not save an unrelated draft while toggling", async () => {
    const { user, panel } = await settings();
    const sharing = await panel.findByRole("switch", { name: "同步项目关联信息" });
    const pane = panel.getByRole("region", { name: "设置" }).querySelector("[data-sync]")!;
    await user.click(sharing);
    expect(api.saveAutoSyncConfig).toHaveBeenCalledWith(expect.objectContaining({ share_workspaces: false }));
    expect(panel.getByRole("button", { name: "仓库瘦身" })).toHaveProperty("disabled", false);
    api.saveAutoSyncConfig.mockRejectedValueOnce("cannot save");
    await user.click(sharing);
    expect((await panel.findByRole("alert")).textContent).toContain("cannot save");
    expect(sharing).toHaveProperty("checked", false);
    await user.type(panel.getByLabelText("分支"), "-draft");
    await user.click(sharing);
    expect(api.saveAutoSyncConfig).toHaveBeenCalledTimes(2);
    pane.scrollTop = 234;
    await user.click(panel.getByRole("button", { name: "通用" }));
    expect(pane.scrollTop).toBe(0);
    await user.click(panel.getByRole("button", { name: "自动同步" }));
    expect(pane.scrollTop).toBe(234);
    await user.click(panel.getByRole("button", { name: "关闭设置" }));
    await user.click(await screen.findByRole("button", { name: "放弃更改" }));
    expect(api.saveAutoSyncConfig).toHaveBeenCalledTimes(2);
  });

  it("retains failed hook input, blocks duplicate names and confirms deletion", async () => {
    const { user, panel } = await settings("生命周期 Hooks");
    const id = await panel.findByLabelText("Hook 名称");
    const command = panel.getByLabelText("执行命令");
    const add = panel.getByRole("button", { name: "添加 Hook" });
    await user.type(id, "report");
    await user.type(command, "example");
    api.saveHooksConfig.mockRejectedValueOnce("fixture hook error");
    await user.click(add);
    expect((await panel.findByRole("alert")).textContent).toContain("fixture hook error");
    expect(id).toHaveProperty("value", "report");
    expect(command).toHaveProperty("value", "example");
    await user.click(add);
    expect(command).toHaveProperty("value", "");
    await user.type(id, "report ");
    await user.type(command, "other");
    expect(add).toHaveProperty("disabled", true);
    expect(panel.getByText(/该名称已被使用/)).toBeTruthy();
    await user.click(panel.getByRole("button", { name: "删除" }));
    await user.click(await screen.findByRole("button", { name: "取消" }));
    expect(api.saveHooksConfig).toHaveBeenCalledTimes(2);
    await user.click(panel.getByRole("button", { name: "删除" }));
    await user.click(await screen.findByRole("button", { name: "确认删除" }));
    expect(api.saveHooksConfig).toHaveBeenLastCalledWith([]);
  });

  it("does not claim a failed clipboard write and retries with the full path", async () => {
    const user = userEvent.setup();
    const path = "/fixture/" + "very-long-folder/".repeat(20) + "test.age";
    api.pick.mockResolvedValueOnce(path);
    api.bundleEncrypted.mockResolvedValueOnce(true);
    const clipboard = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(new Error("denied"));
    try {
      render(<DesktopApp />);
      await waitForExportReady();
      await user.click(screen.getByRole("button", { name: "导入" }));
      await user.click(screen.getByRole("button", { name: "选择文件" }));
      await user.click(await screen.findByRole("button", { name: "复制 test.age 的路径" }));
      expect(screen.queryByRole("button", { name: "已复制" })).toBeNull();
      await user.click(await screen.findByRole("button", { name: "复制失败" }));
      await screen.findByRole("button", { name: "已复制" });
      expect(clipboard).toHaveBeenLastCalledWith(path);
    } finally { clipboard.mockRestore(); }
  });

  it("blocks update installation while another settings section has unsaved edits", async () => {
    api.checkUpdate.mockResolvedValue({ status: "available", version: "0.5.0" });
    const { user, panel } = await settings();
    await user.type(await panel.findByLabelText("分支"), "-draft");
    await user.click(panel.getByRole("button", { name: "通用" }));
    const install = await panel.findByRole("button", { name: "安装更新" });
    expect(install).toHaveProperty("disabled", true);
    expect(panel.getByText(/安装更新或重启前/)).toBeTruthy();
    await user.click(panel.getByRole("button", { name: "自动同步" }));
    await user.click(panel.getByRole("button", { name: "保存设置" }));
    await user.click(panel.getByRole("button", { name: "通用" }));
    expect(panel.getByRole("button", { name: "安装更新" })).toHaveProperty("disabled", false);
    expect(api.installUpdate).not.toHaveBeenCalled();
  });

  it("retains an incomplete hook draft when switching sections and attempting to close", async () => {
    const { user, panel } = await settings("生命周期 Hooks");
    const id = await panel.findByLabelText("Hook 名称");
    await user.type(id, "unfinished");
    await user.click(panel.getByRole("button", { name: "通用" }));
    await user.click(panel.getByRole("button", { name: "关闭设置" }));
    await user.click(await screen.findByRole("button", { name: "保存并关闭" }));
    expect(await panel.findByLabelText("Hook 名称")).toHaveProperty("value", "unfinished");
    expect(api.saveHooksConfig).not.toHaveBeenCalled();
    expect(panel.getByRole("alert").textContent).toContain("请填写");
  });

  it("keeps nonmatching export selections and only offers group actions during search", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await openGlobalCategory(user, /共享 Skill/);
    const field = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.type(field, "skip-skill");
    expect(screen.queryByRole("button", { name: "清空" })).toBeNull();
    expect(screen.getByText(/显示 1 项 · 已选 1 项/)).toBeTruthy();
    expect(screen.getByText(/迁移包共选/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "取消本组匹配项" }));
    await user.click(field);
    await user.keyboard("{Escape}");
    expect(field).toHaveProperty("value", "");
    expect(screen.getByRole("checkbox", { name: "keep-skill" })).toHaveProperty("checked", true);
    expect(screen.getByRole("checkbox", { name: "skip-skill" })).toHaveProperty("checked", false);
  });

  it("executes the Tab-focused option in the command palette on Enter", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await screen.findByRole("button", { name: "预览迁移包" });
    await user.keyboard("{Control>}k{/Control}");
    const list = await screen.findByRole("listbox", { name: "命令列表" });
    const syncOption = within(list).getAllByRole("option")[0]!;
    syncOption.focus();
    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(await screen.findByRole("region", { name: "导入" })).toBeTruthy();
  });
});
