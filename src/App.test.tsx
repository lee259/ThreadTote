// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Desktop, RestoreReport, SyncReport, UpdateDownloadProgress } from "./tauri/protocol";
import { DesktopApp } from "./App";
import { desktop } from "./tauri/native";

vi.mock("./tauri/native", () => ({
  desktop: {
    inventory: vi.fn(),
    onBundleOpened: vi.fn(),
    takeOpenedBundle: vi.fn(),
    checkUpdate: vi.fn(),
    installUpdate: vi.fn(),
    restartAfterUpdate: vi.fn(),
    pick: vi.fn(),
    previewItem: vi.fn(),
    previewExport: vi.fn(),
    saveExport: vi.fn(),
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
  },
}));
const api = vi.mocked(desktop);

beforeEach(() => {
  vi.resetAllMocks();
  api.onBundleOpened.mockResolvedValue(() => {});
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
  api.inventory.mockResolvedValue({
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

async function openSyncPreview(plan: SyncReport) {
  const user = userEvent.setup();
  api.bundleEncrypted.mockResolvedValue(false);
  api.pick.mockResolvedValueOnce("/tmp/new.zip").mockResolvedValueOnce("/tmp/work");
  api.syncSessions.mockResolvedValueOnce(plan);
  render(<DesktopApp />);
  await screen.findByRole("checkbox", { name: "keep-skill" });
  await user.click(screen.getByRole("button", { name: "同步会话" }));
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
  it("按来源 Agent 扫描和预览，恢复 Claude Code 后提供原会话续接命令", async () => {
    const user = userEvent.setup();
    const id = "7c2f98d0-7c84-4d26-8bc4-274236d7619e";
    const file = `projects/work/${id}.jsonl`;
    const memory = "projects/work/memory/MEMORY.md";
    const settings = "settings.json";
    const command = `CLAUDE_CONFIG_DIR=/tmp/received/claude claude --resume '${id}'`;
    api.inventory.mockResolvedValueOnce(await api.inventory()).mockResolvedValueOnce({
      agent: "claude-code", sessions: [file], skills: [], artifacts: [], guidance: ["CLAUDE.md"],
      session_root: "/tmp/.claude/projects",
      memories: [memory], configuration: [settings],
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
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.selectOptions(screen.getByRole("combobox", { name: "来源 Agent" }), "claude-code");
    expect(await screen.findByText("/tmp/.claude/projects")).toBeTruthy();
    expect(screen.getByText(/工作目录 · \/tmp\/\.codex\/worktrees\/example/)).toBeTruthy();
    expect(screen.queryByText(file)).toBeNull();
    api.previewItem.mockResolvedValueOnce({ kind: "text", text: "Example conversation", truncated: false });
    await user.click(screen.getByRole("button", { name: `预览 ${file}` }));
    const preview = await screen.findByRole("dialog", { name: "内容预览" });
    expect(within(preview).getByText(`/tmp/.claude/${file}`)).toBeTruthy();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(await screen.findByRole("checkbox", { name: file }));
    await user.click(screen.getByRole("tab", { name: /自动记忆/ }));
    await user.click(screen.getByRole("checkbox", { name: memory }));
    await user.click(screen.getByRole("tab", { name: /配置/ }));
    await user.click(screen.getByRole("checkbox", { name: settings }));
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    await screen.findByRole("heading", { name: "导出预览" });
    expect(api.previewExport).toHaveBeenCalledWith(expect.objectContaining({
      agent: "claude-code", sessions: [file], memories: [memory], configuration: [settings], skills: [],
    }), undefined);

    await user.click(screen.getByRole("button", { name: "导入并恢复" }));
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
    api.inventory.mockResolvedValue({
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

    await user.click(await screen.findByRole("tab", { name: /记忆/ }));
    const selected = await screen.findByRole("checkbox", { name: file });
    expect(selected).toHaveProperty("checked", false);
    expect(screen.queryByText("synthetic memory")).toBeNull();
    await user.click(screen.getByRole("button", { name: new RegExp(file, "i") }));
    await screen.findByText("synthetic memory");
    await user.click(screen.getByRole("button", { name: "关闭内容预览" }));
    await user.click(selected);
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    await screen.findByText(`codex/${file}`);
    expect(api.previewExport).toHaveBeenCalledWith(expect.objectContaining({ memories: [file] }), undefined);

    await user.click(screen.getByRole("button", { name: "导入并恢复" }));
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
    await user.click(await screen.findByRole("button", { name: "导入并恢复" }));
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await user.click(await screen.findByRole("button", { name: "关联已有 Git 仓库" }));
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    expect(await screen.findByText("来源项目的文件和改动保存在 /tmp/restored/project。")).toBeTruthy();
    expect(screen.getByRole("list", { name: "目标仓库保留的本地改动" }).textContent).toContain("M  tracked.txt");
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/move.zip", undefined, "/tmp/restored", undefined, {}, "/work/existing");
    await user.click(screen.getByRole("button", { name: "确认恢复" }));
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/move.zip", undefined, "/tmp/restored", "linked-plan", {}, "/work/existing");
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
    await user.click(await screen.findByRole("button", { name: "导入并恢复" }));
    await user.click(screen.getByRole("button", { name: "选择文件" }));
    await screen.findByText("workspaces.zip");
    await user.click(screen.getByRole("button", { name: "设置位置" }));
    await user.click(screen.getByRole("button", { name: "预览恢复内容" }));
    await user.click(await screen.findByRole("button", { name: "重新关联文件" }));
    await screen.findByText(target);
    await user.click(screen.getByRole("button", { name: "确认恢复" }));
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/workspaces.zip", undefined, "/tmp/restored", "relinked", { [source]: target });
    await user.click(await screen.findByRole("button", { name: "预览启用" }));
    expect(api.manageConfiguration).toHaveBeenLastCalledWith("/tmp/restored", "activate", undefined);
    await user.click(await screen.findByRole("button", { name: "确认启用" }));
    expect(api.manageConfiguration).toHaveBeenLastCalledWith("/tmp/restored", "activate", "settings");
  });

  it("重新打开已有恢复目录后仍能预览配置回滚", async () => {
    const user = userEvent.setup();
    api.pick.mockResolvedValueOnce("/tmp/restored");
    api.loadRestoreReport.mockResolvedValue({
      plan_id: "recorded", destination: "/tmp/restored", selected_files: [], configuration: ["config.toml"],
    });
    api.manageConfiguration.mockResolvedValue({
      plan_id: "rollback", action: "rollback", rollback_available: true, changed: [],
      items: [{ path: "config.toml", status: "remove" }],
    });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("button", { name: "导入并恢复" }));
    await user.click(screen.getByRole("button", { name: "打开已有恢复目录" }));
    await user.click(await screen.findByRole("button", { name: "预览回滚" }));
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

  it("按项目路径查找会话，勾选仍由用户决定", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.type(
      screen.getByRole("textbox", { name: "筛选候选项" }),
      "example-project",
    );
    const skillsTab = screen.getByRole("tab", { selected: true });
    await user.click(skillsTab);
    await user.keyboard("{ArrowRight}");
    const sessionsTab = screen.getByRole("tab", { name: /Codex 会话/, selected: true });
    const panel = screen.getByRole("tabpanel", { name: /Codex 会话/ });
    expect(document.activeElement).toBe(sessionsTab);
    expect(sessionsTab.getAttribute("aria-controls")).toBe(panel.id);
    expect(screen.getByText(/\/work\/example-project/)).toBeTruthy();
    expect(
      (
        (await screen.findByRole("checkbox", {
          name: "sessions/a.jsonl",
        })) as HTMLInputElement
      ).checked,
    ).toBe(false);
  });

  it("可以在勾选前查看内容，关闭后回到原条目", async () => {
    const user = userEvent.setup();
    api.previewItem.mockResolvedValue({ kind: "text", text: "Skill 示例正文", truncated: false });
    render(<DesktopApp />);
    const checkbox = await screen.findByRole("checkbox", { name: "keep-skill" }) as HTMLInputElement;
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

  it("导出预览提示原档会话，明确补选项目后重新生成预览", async () => {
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
        session_plan: [{ id: "a", path: session, cwd: path, status: "archive_only", suggested_project: path }],
      })
      .mockResolvedValueOnce({ ...plan, project: path });
    render(<DesktopApp />);
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.click(screen.getByRole("tab", { name: /Codex 会话/ }));
    await user.click(await screen.findByRole("checkbox", { name: session }));
    expect(screen.getByText("需要关联项目")).toBeTruthy();
    expect(screen.getByRole("button", { name: "关联 example-project" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    await screen.findByText(/恢复后只保留原档/);
    await user.click(screen.getByRole("button", { name: "一并迁移项目 example-project" }));
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    await screen.findByText("Git 项目范围");
    expect(api.previewExport).toHaveBeenLastCalledWith(expect.objectContaining({
      project: path,
      sessions: [session],
    }), undefined);
    expect(api.saveExport).not.toHaveBeenCalled();
  });

  it("默认空选，明确选择后才可预览并导出", async () => {
    const user = userEvent.setup();
    api.previewExport.mockResolvedValue({
      plan_id: "export-plan",
      files: ["shared/skills/keep-skill/SKILL.md"],
      project: null,
      project_tracked_files: [],
      project_tracked_changes: [],
    });
    api.saveExport
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ bundle: "/tmp/selected.age" });
    render(<DesktopApp />);
    const keep = (await screen.findByRole("checkbox", {
      name: "keep-skill",
    })) as HTMLInputElement;
    const skip = screen.getByRole("checkbox", {
      name: "skip-skill",
    }) as HTMLInputElement;
    const preview = screen.getByRole("button", {
      name: "预览导出内容",
    }) as HTMLButtonElement;
    expect(keep.checked).toBe(false);
    expect(skip.checked).toBe(false);
    expect(preview.disabled).toBe(true);

    await user.click(keep);
    await user.click(preview);
    await screen.findByText("shared/skills/keep-skill/SKILL.md");
    expect(api.previewExport).toHaveBeenCalledWith({
      sessions: [],
      artifacts: [],
      skills: ["keep-skill"],
      guidance: false,
      memories: [],
      configuration: [],
      project: undefined,
      projectFiles: [],
    }, undefined);
    expect(screen.queryByLabelText("接收设备公钥")).toBeNull();

    const save = screen.getByRole("button", {
      name: "保存迁移包",
    }) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await user.click(save);
    await waitFor(() => expect(save.disabled).toBe(false));
    expect(api.saveExport).toHaveBeenLastCalledWith(
      expect.objectContaining({ skills: ["keep-skill"] }),
      "export-plan",
      undefined,
    );
    expect(screen.queryByText(/已保存迁移包/)).toBeNull();

    await user.click(screen.getAllByRole("button", { name: "返回选择" })[0]!);
    await user.click(screen.getByText("迁移包选项"));
    await user.click(screen.getByRole("checkbox", { name: "使用接收设备公钥加密" }));
    expect(screen.getByRole("button", { name: "预览导出内容" })).toHaveProperty("disabled", true);
    await user.type(screen.getByLabelText("接收设备公钥"), "age1test");
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    expect(api.previewExport).toHaveBeenLastCalledWith(
      expect.objectContaining({ skills: ["keep-skill"] }),
      "age1test",
    );
    await user.click(await screen.findByRole("button", { name: "保存加密迁移包" }));
    await screen.findByText(/已保存迁移包/);
    expect(api.saveExport).toHaveBeenLastCalledWith(
      expect.objectContaining({ skills: ["keep-skill"] }),
      "export-plan",
      "age1test",
    );
    expect(
      (
        screen.getByRole("checkbox", {
          name: "keep-skill",
        }) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      (screen.getByLabelText("接收设备公钥") as HTMLInputElement).value,
    ).toBe("age1test");

    await user.click(screen.getByRole("checkbox", { name: "skip-skill" }));
    expect(
      screen.queryByRole("button", { name: "保存加密迁移包" }),
    ).toBeNull();
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    expect(api.previewExport).toHaveBeenLastCalledWith(
      expect.objectContaining({ skills: ["keep-skill", "skip-skill"] }),
      "age1test",
    );
  });

  it("切换页面后保留导出预览，保存时沿用原选择", async () => {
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

    await user.click(await screen.findByRole("checkbox", { name: "keep-skill" }));
    await user.click(screen.getByRole("button", { name: "预览导出内容" }));
    await screen.findByText("shared/skills/keep-skill/SKILL.md");
    await user.click(screen.getByRole("button", { name: "导入并恢复" }));
    await user.click(screen.getByRole("button", { name: /^导出工作环境/ }));
    await user.click(screen.getByRole("button", { name: "保存迁移包" }));

    expect(api.inventory).toHaveBeenCalledTimes(1);
    expect(api.previewExport).toHaveBeenCalledTimes(1);
    expect(api.saveExport).toHaveBeenCalledWith(api.previewExport.mock.calls[0]![0], "export-plan", undefined);
    await screen.findByText(/已保存迁移包/);
  });

  it("冷启动交接的加密包自动进入恢复页，仍需选择私钥和恢复目录", async () => {
    api.takeOpenedBundle.mockResolvedValueOnce("/tmp/接收 #1.age");
    api.bundleEncrypted.mockResolvedValueOnce(true);
    render(<DesktopApp />);

    await screen.findByRole("heading", { name: "导入并恢复" });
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

    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.click(screen.getByRole("button", { name: "导入并恢复" }));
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
    await user.click(await screen.findByRole("button", { name: "导入并恢复" }));
    await user.click(screen.getByRole("button", { name: "选择文件" }));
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
    expect(api.restore).toHaveBeenLastCalledWith("/tmp/second.zip", undefined, "/tmp/new-folder", "new-plan");
  });

  it("较早的原生交接读回应答晚到时，保留更新的包", async () => {
    api.bundleEncrypted.mockResolvedValue(false);
    render(<DesktopApp />);
    await screen.findByRole("checkbox", { name: "keep-skill" });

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
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.click(screen.getByRole("button", { name: "导入并恢复" }));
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
      ["/tmp/move.zip", undefined, "/tmp/restored"],
      ["/tmp/move.zip", undefined, "/tmp/restored", "restore-plan"],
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
    await user.click(await screen.findByRole("button", { name: "导入并恢复" }));
    await user.click(screen.getByRole("button", { name: "选择文件" }));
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
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.click(screen.getByRole("button", { name: "导入并恢复" }));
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

  it("支持分类全选与一键清空，且默认保持空选", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    const keep = (await screen.findByRole("checkbox", {
      name: "keep-skill",
    })) as HTMLInputElement;
    const skip = screen.getByRole("checkbox", {
      name: "skip-skill",
    }) as HTMLInputElement;
    expect(keep.checked).toBe(false);
    expect(skip.checked).toBe(false);

    await user.click(screen.getByRole("button", { name: "全选当前" }));
    expect(keep.checked).toBe(true);
    expect(skip.checked).toBe(true);
    expect(screen.getByText("已选 2 项")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "清空" }));
    expect(keep.checked).toBe(false);
    expect(skip.checked).toBe(false);
    expect(screen.getByText("已选 0 项")).toBeTruthy();
  });

  it("键盘可折叠会话分组，搜索展开命中分组后恢复原折叠状态", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const first = "sessions/first.jsonl";
    const second = "sessions/second.jsonl";
    api.inventory.mockResolvedValue({
      ...inventory,
      sessions: [first, second],
      session_projects: [
        { project: "/work/project one", sessions: [first] },
        { project: "/work/project two", sessions: [second] },
      ],
    });
    render(<DesktopApp />);

    await user.click(await screen.findByRole("tab", { name: /^Codex 会话/ }));
    const firstGroup = screen.getByRole("button", { name: /project one/ });
    const secondGroup = screen.getByRole("button", { name: /project two/ });
    const region = screen.getByRole("region", { name: /project one/ });
    expect(firstGroup.getAttribute("aria-controls")).toBe(region.id);
    expect(region.id).not.toMatch(/\s/);

    firstGroup.focus();
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toBe(secondGroup);
    await user.keyboard("{Enter}");
    expect(secondGroup.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: second })).toBeNull();

    const filter = screen.getByRole("textbox", { name: "筛选候选项" });
    await user.keyboard("{Control>}f{/Control}");
    expect(document.activeElement).toBe(filter);
    await user.keyboard("second");
    expect(screen.getByRole("checkbox", { name: second })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(screen.queryByRole("checkbox", { name: second })).toBeNull();
    expect(screen.getByRole("checkbox", { name: first })).toBeTruthy();
  });

  it("搜索结果中的会话批选只影响本组匹配项", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const matching = "sessions/matching.jsonl";
    const other = "sessions/other.jsonl";
    api.inventory.mockResolvedValue({
      ...inventory,
      sessions: [matching, other],
      session_projects: [{ project: "/work/example-project", sessions: [matching, other] }],
    });
    render(<DesktopApp />);

    await user.click(await screen.findByRole("tab", { name: /^Codex 会话/ }));
    await user.click(screen.getByRole("checkbox", { name: other }));
    const filter = screen.getByRole("textbox", { name: "筛选候选项" });
    await user.type(filter, "matching");
    await user.click(screen.getByRole("button", { name: "全选本组匹配项" }));
    expect(screen.getByRole("checkbox", { name: matching })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("button", { name: "取消本组匹配项" }));
    expect(screen.getByRole("checkbox", { name: matching })).toHaveProperty("checked", false);
    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(filter).toHaveProperty("value", "");
    expect(document.activeElement).toBe(filter);
    expect(screen.getByRole("checkbox", { name: other })).toHaveProperty("checked", true);
    await user.click(screen.getByRole("button", { name: `移除 ${other}` }));
    expect(screen.getByRole("checkbox", { name: other })).toHaveProperty("checked", false);
  });

  it("按最近活动排列会话，并可按标题筛选", async () => {
    const user = userEvent.setup();
    const inventory = await api.inventory();
    const older = "sessions/older.jsonl";
    const newer = "sessions/newer.jsonl";
    api.inventory.mockResolvedValue({
      ...inventory,
      sessions: [older, newer],
      session_projects: [{ project: "/work/example-project", sessions: [older, newer] }],
      session_titles: { [newer]: "整理项目依赖" },
      session_activity_ms: { [older]: 1_700_000_000_000, [newer]: 1_710_000_000_000 },
    });
    render(<DesktopApp />);
    await user.click(await screen.findByRole("tab", { name: /^Codex 会话/ }));

    const [firstSession] = screen.getAllByRole("checkbox", { name: /sessions\// });
    const recent = screen.getByRole("checkbox", { name: /整理项目依赖/ });
    expect(firstSession).toBe(recent);
    expect(screen.getByText("整理项目依赖")).toBeTruthy();
    await user.type(screen.getByRole("textbox", { name: "筛选候选项" }), "项目依赖");
    expect(screen.getByRole("checkbox", { name: /整理项目依赖/ })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: older })).toBeNull();
  });

  it("加密公钥格式不合法时显示实时行内校验提示", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.click(screen.getByText("迁移包选项"));
    await user.click(
      screen.getByRole("checkbox", { name: "使用接收设备公钥加密" }),
    );
    await user.type(screen.getByLabelText("接收设备公钥"), "bad-key");
    expect(
      screen.getByText("公钥格式无效，需以 age1 开头且仅含小写字母和数字"),
    ).toBeTruthy();
    await user.click(screen.getByText("迁移包选项"));
    expect(screen.getByText("需要接收设备公钥")).toBeTruthy();
  });

  it("侧边栏接收密钥弹窗可生成并展示接收公钥与私钥路径", async () => {
    const user = userEvent.setup();
    api.generateKey.mockResolvedValueOnce({
      identity: "/tmp/agent-migration.key",
      recipient: "age1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqq",
    });
    render(<DesktopApp />);
    await screen.findByRole("checkbox", { name: "keep-skill" });
    await user.click(screen.getByRole("button", { name: "接收密钥" }));
    const dialog = await screen.findByRole("dialog");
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
  });

  it("在侧栏提醒新版，显示下载和安装进度，成功后才重启", async () => {
    const user = userEvent.setup();
    let finishInstall: () => void = () => {};
    let report: (progress: UpdateDownloadProgress) => void = () => {};
    api.checkUpdate.mockResolvedValue({ status: "available", version: "0.3.1" });
    api.installUpdate.mockImplementationOnce((_, notify) => {
      report = notify;
      return new Promise(resolve => { finishInstall = resolve; });
    });

    render(<DesktopApp />);
    const sidebar = within(screen.getByRole("complementary", { name: "主导航" }));
    await sidebar.findByText("发现新版 0.3.1");
    expect(api.installUpdate).not.toHaveBeenCalled();
    await user.click(sidebar.getByRole("button", { name: "安装更新" }));
    expect(api.installUpdate).toHaveBeenCalledWith("0.3.1", expect.any(Function));
    expect(sidebar.getByRole("progressbar", { name: "正在准备下载…" }).getAttribute("aria-valuenow")).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "设置" }).disabled).toBe(true);

    await act(async () => report({ phase: "downloading", percent: 45 }));
    expect(sidebar.getByRole("progressbar", { name: "正在下载更新…" }).getAttribute("aria-valuenow")).toBe("45");
    await act(async () => report({ phase: "installing" }));
    expect(sidebar.getByRole("progressbar", { name: "正在验签并安装…" })).toBeTruthy();
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    await act(async () => finishInstall());
    await sidebar.findByText("正在重启 ThreadTote…");
    expect(api.restartAfterUpdate).toHaveBeenCalledTimes(1);
  });

  it("安装失败后可重试，重启失败后可以只重启", async () => {
    const user = userEvent.setup();
    api.checkUpdate.mockRejectedValueOnce("offline")
      .mockResolvedValue({ status: "available", version: "0.3.1" });
    api.installUpdate.mockRejectedValueOnce("Could not install the update. Invalid signature").mockResolvedValueOnce(undefined);
    api.restartAfterUpdate.mockRejectedValueOnce("Could not restart").mockResolvedValueOnce(undefined);

    render(<DesktopApp />);
    const sidebar = within(screen.getByRole("complementary", { name: "主导航" }));
    await user.click(await sidebar.findByRole("button", { name: "检查更新" }));
    await user.click(await sidebar.findByRole("button", { name: "安装更新" }));
    expect((await sidebar.findByRole("alert")).textContent).toBe("安装更新失败。Invalid signature");
    expect(api.restartAfterUpdate).not.toHaveBeenCalled();
    await user.click(sidebar.getByRole("button", { name: "安装更新" }));
    await sidebar.findByText("更新已安装，重启后生效。");
    await user.click(sidebar.getByRole("button", { name: "重启 ThreadTote" }));
    expect(api.installUpdate).toHaveBeenCalledTimes(2);
    expect(api.restartAfterUpdate).toHaveBeenCalledTimes(2);
  });

  it("在设置中切换浅色、深色和系统外观", async () => {
    const user = userEvent.setup();
    render(<DesktopApp />);
    await screen.findByRole("checkbox", { name: "keep-skill" });
    const settings = screen.getByRole("button", { name: "设置" });
    expect(screen.queryByRole("radio", { name: "深色" })).toBeNull();
    await user.click(settings);
    const dialog = await screen.findByRole("dialog", { name: "设置" });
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
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "设置" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(settings));
  });
});

it("uses English by default and persists the language chosen in Settings", async () => {
  localStorage.removeItem("agent-move.language");
  const user = userEvent.setup();
  const { unmount } = render(<DesktopApp />);
  await screen.findByRole("heading", { name: "Export workspace" });
  const skill = await screen.findByRole<HTMLInputElement>("checkbox", { name: "keep-skill" });
  await user.click(skill);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const settings = await screen.findByRole("dialog", { name: "Settings" });
  await user.click(within(settings).getByRole("radio", { name: "简体中文" }));
  await user.click(screen.getByRole("button", { name: "关闭设置" }));
  await screen.findByRole("heading", { name: "导出工作环境" });
  expect(document.documentElement.lang).toBe("zh-CN");
  expect(skill.checked).toBe(true);
  unmount();
  render(<DesktopApp />);
  await screen.findByRole("heading", { name: "导出工作环境" });
  await user.click(screen.getByRole("button", { name: "设置" }));
  const zhSettings = await screen.findByRole("dialog", { name: "设置" });
  await user.click(within(zhSettings).getByRole("radio", { name: "English" }));
  await user.click(screen.getByRole("button", { name: "Close settings" }));
  await screen.findByRole("heading", { name: "Export workspace" });
});
