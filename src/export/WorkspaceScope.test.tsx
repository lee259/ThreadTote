// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGUAGE_KEY, LanguageProvider, useLanguage } from "../i18n/i18n";
import type { AgentScopeSummary, ScopeEditorState } from "./ExportView.types";
import { WorkspaceScope } from "./WorkspaceScope";

function LanguageToggle() {
  const { language, setLanguage } = useLanguage();
  return (
    <button type="button" onClick={() => setLanguage(language === "zh-CN" ? "en" : "zh-CN")}>
      toggle-lang
    </button>
  );
}

function makeScopes(): AgentScopeSummary[] {
  return [
    {
      agent: "codex",
      inventory: {
        skills: ["deploy-skill"],
        sessions: ["sessions/alpha.jsonl", "sessions/beta.jsonl"],
        artifacts: ["attachments/note.txt"],
        guidance: ["AGENTS.md"],
        memories: ["mem.md"],
        configuration: ["config.toml"],
        session_projects: [{ project: "/work/alpha-app", sessions: ["sessions/alpha.jsonl", "sessions/beta.jsonl"] }],
        session_locations: {
          "sessions/alpha.jsonl": { git_root: "/work/alpha-app", within_codex_home: false },
          "sessions/beta.jsonl": { git_root: "/work/alpha-app", within_codex_home: false },
        },
        session_titles: {
          "sessions/alpha.jsonl": "Fix login redirect",
          "sessions/beta.jsonl": "Refactor billing API",
        },
        session_activity_ms: {
          "sessions/alpha.jsonl": 2000,
          "sessions/beta.jsonl": 1000,
        },
      },
      selected: {
        skills: ["deploy-skill"],
        sessions: ["sessions/alpha.jsonl", "sessions/beta.jsonl"],
        artifacts: ["attachments/note.txt"],
        guidance: ["AGENTS.md"],
        memories: ["mem.md"],
        configuration: ["config.toml"],
      },
      projects: ["/work/alpha-app"],
      count: 7,
      includeWorkspaces: true,
      includeDependencies: false,
      selectedDependencies: [],
      knowledge: [],
      extras: "",
    },
    {
      agent: "claude-code",
      inventory: {
        skills: [],
        sessions: ["projects/beta/chat.jsonl"],
        artifacts: [],
        guidance: [],
        memories: [],
        configuration: [],
        session_projects: [{ project: "/work/beta-lib", sessions: ["projects/beta/chat.jsonl"] }],
        session_locations: {
          "projects/beta/chat.jsonl": { git_root: "/work/beta-lib", within_codex_home: false },
        },
        session_titles: {
          "projects/beta/chat.jsonl": "Write Claude unit tests",
        },
        session_activity_ms: {
          "projects/beta/chat.jsonl": 3000,
        },
      },
      selected: {
        skills: [],
        sessions: ["projects/beta/chat.jsonl"],
        artifacts: [],
        guidance: [],
        memories: [],
        configuration: [],
      },
      projects: ["/work/beta-lib"],
      count: 1,
      includeWorkspaces: true,
      includeDependencies: false,
      selectedDependencies: [],
      knowledge: [],
      extras: "",
    },
  ];
}

function Harness(overrides: {
  agentScopes?: AgentScopeSummary[];
  canExport?: boolean;
  bundleCount?: number;
  onToggleAgent?: ReturnType<typeof vi.fn>;
  onToggleFile?: ReturnType<typeof vi.fn>;
  onBatchToggleFiles?: ReturnType<typeof vi.fn>;
  onClearAgents?: ReturnType<typeof vi.fn>;
  onSelectAllAgents?: ReturnType<typeof vi.fn>;
  onDependenciesChange?: ReturnType<typeof vi.fn>;
  onToggleDependency?: ReturnType<typeof vi.fn>;
  onBatchToggleDependencies?: ReturnType<typeof vi.fn>;
  onPreviewItem?: ReturnType<typeof vi.fn>;
  onPreview?: ReturnType<typeof vi.fn>;
} = {}) {
  const exportHeading = useRef<HTMLHeadingElement>(null);
  const scopeScroll = useRef(0);
  const [editor, setEditor] = useState<ScopeEditorState>({
    filter: "all",
    query: "",
    section: "workspaces",
  });
  return (
    <MantineProvider>
      <LanguageProvider>
        <LanguageToggle />
        <WorkspaceScope
          agentScopes={overrides.agentScopes ?? makeScopes()}
          includedAgents={["codex", "claude-code"]}
          disabled={false}
          scanning={false}
          canExport={overrides.canExport ?? true}
          bundleCount={overrides.bundleCount ?? 8}
          bundleWorkspaceCount={2}
          sourceBytes={4096}
          incompleteSourceSize={false}
          missingBundleWorkspaces={0}
          exportHeading={exportHeading}
          scopeEditor={editor}
          scopeScroll={scopeScroll}
          onScopeEditorChange={setEditor}
          onToggleAgent={overrides.onToggleAgent ?? vi.fn()}
          onToggleFile={overrides.onToggleFile ?? vi.fn()}
          onBatchToggleFiles={overrides.onBatchToggleFiles ?? vi.fn()}
          onToggleWorkspace={vi.fn()}
          onClearAgents={overrides.onClearAgents ?? vi.fn()}
          onSelectAllAgents={overrides.onSelectAllAgents ?? vi.fn()}
          onWorkspacesChange={vi.fn()}
          onDependenciesChange={overrides.onDependenciesChange ?? vi.fn()}
          onToggleDependency={overrides.onToggleDependency ?? vi.fn()}
          onBatchToggleDependencies={overrides.onBatchToggleDependencies ?? vi.fn()}
          onPickProject={vi.fn()}
          onRemoveProject={vi.fn()}
          onPickKnowledge={vi.fn()}
          onRemoveKnowledge={vi.fn()}
          onExtrasChange={vi.fn()}
          onScan={vi.fn()}
          onPreview={overrides.onPreview ?? vi.fn()}
          encrypted={false}
          needsKey={false}
          encryption={<div>Encryption mock</div>}
          onPreviewItem={overrides.onPreviewItem ?? vi.fn()}
        />
      </LanguageProvider>
    </MantineProvider>
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem(LANGUAGE_KEY, "zh-CN");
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
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WorkspaceScope", () => {
  it("keeps the search input mounted in the header when a query matches nothing, and clears on Escape or button", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const input = screen.getByPlaceholderText("搜索工作区或内容") as HTMLInputElement;
    await user.type(input, "zzzz-no-match");

    // Input must stay mounted and hold the exact query even when 0 groups match
    expect(document.getElementById("bundle-scope-search")).toBe(input);
    expect(input.value).toBe("zzzz-no-match");
    expect(screen.getAllByText("没有匹配的内容").length).toBeGreaterThan(0);

    // Clear via Escape key
    await user.keyboard("{Escape}");
    expect(input.value).toBe("");
    expect(screen.getByText("Fix login redirect")).toBeTruthy();

    // Clear via clear button
    await user.type(input, "billing");
    expect(screen.getByText("Refactor billing API")).toBeTruthy();
    expect(screen.queryByText("Fix login redirect")).toBeNull();
    await user.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(input.value).toBe("");
    expect(screen.getByText("Fix login redirect")).toBeTruthy();
  });

  it("supports multi-term search across workspace path and session title", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const input = screen.getByPlaceholderText("搜索工作区或内容");
    await user.type(input, "alpha-app billing");
    expect(screen.getByText("Refactor billing API")).toBeTruthy();
    expect(screen.queryByText("Fix login redirect")).toBeNull();
  });

  it("switches between Workspaces, Global categories, and Options & extra files", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByRole("tab", { name: "全局与选项" }));
    expect(screen.getByRole("button", { name: /指导文件/ })).toBeTruthy();
    expect(screen.queryByText("Codex 指导文件")).toBeNull();

    await user.click(screen.getByRole("button", { name: /指导文件/ }));
    expect(screen.getByText("AGENTS.md")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "选项与额外文件" }));
    expect(screen.getByText("Encryption mock")).toBeTruthy();
  });

  it("triggers agent filter, batch toggle, and row preview callbacks", async () => {
    const user = userEvent.setup();
    const onBatchToggleFiles = vi.fn();
    const onPreviewItem = vi.fn();
    const onToggleAgent = vi.fn();
    render(<Harness onBatchToggleFiles={onBatchToggleFiles} onPreviewItem={onPreviewItem} onToggleAgent={onToggleAgent} />);

    // Filter by Claude Code by clicking its name
    await user.click(screen.getByRole("button", { name: /Claude Code/ }));
    expect(screen.getByText("Write Claude unit tests")).toBeTruthy();
    expect(screen.queryByText("Fix login redirect")).toBeNull();

    // Click again to clear filter
    await user.click(screen.getByRole("button", { name: /Claude Code/ }));
    expect(screen.getByText("Fix login redirect")).toBeTruthy();

    // Toggle Codex checkbox
    await user.click(screen.getByRole("checkbox", { name: "将 Codex 加入迁移包" }));
    expect(onToggleAgent).toHaveBeenCalledWith("codex");

    // Batch toggle group
    await user.click(screen.getByRole("button", { name: "取消本组" }));
    expect(onBatchToggleFiles).toHaveBeenCalledWith(
      [
        expect.objectContaining({ agent: "codex", category: "sessions", path: "sessions/alpha.jsonl" }),
        expect.objectContaining({ agent: "codex", category: "sessions", path: "sessions/beta.jsonl" }),
      ],
      false,
    );

    // Preview row
    await user.click(screen.getByRole("button", { name: "预览 sessions/alpha.jsonl" }));
    expect(onPreviewItem).toHaveBeenCalledWith(
      expect.objectContaining({
        category: "sessions",
        path: "sessions/alpha.jsonl",
        name: "Fix login redirect",
      }),
      "codex",
    );
  });

  it("updates sidebar, tabs, search placeholder, and footer when language switches", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByText("打包范围")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "工作区" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "预览迁移包" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "toggle-lang" }));

    expect(screen.getByText("Bundle scope")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Workspaces" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Search workspaces and content")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Preview export" })).toBeTruthy();
  });

  it("shows detected plugins, MCP servers, and hooks under Global and toggles individual items", async () => {
    const user = userEvent.setup();
    const onToggleDependency = vi.fn();
    const scopes = makeScopes();
    scopes[1]!.inventory!.dependencies = {
      unreadable: [],
      entries: [
        {
          kind: "plugin",
          name: "figma",
          workspace: null,
          enabled: true,
          marketplace: "claude-plugins-official",
          marketplace_source: "https://github.com/anthropics/claude-plugins-official",
          version: "1.2.3",
          transport: null,
          environment: [],
        },
        {
          kind: "mcp",
          name: "github",
          workspace: null,
          enabled: true,
          marketplace: null,
          version: null,
          transport: "http",
          environment: ["GITHUB_TOKEN"],
        },
      ],
    };

    render(<Harness agentScopes={scopes} onToggleDependency={onToggleDependency} />);

    await user.click(screen.getByRole("tab", { name: "全局与选项" }));
    await user.click(screen.getByRole("button", { name: /^插件/ }));

    expect(screen.getByText("figma@claude-plugins-official")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "figma@claude-plugins-official" }));
    expect(onToggleDependency).toHaveBeenCalledWith("plugin/figma@claude-plugins-official", true, "claude-code");

    await user.click(screen.getByRole("button", { name: /^MCP 服务/ }));
    expect(screen.getByText("github")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "github" }));
    expect(onToggleDependency).toHaveBeenCalledWith("mcp/github", true, "claude-code");
  });

  it("splits subagents, slash commands, and rules out of general configuration", async () => {
    const user = userEvent.setup();
    const scopes = makeScopes();
    scopes[0]!.inventory!.configuration = ["config.toml", "agents/reviewer.toml", "prompts/ship.md", "rules/default.rules"];
    scopes[0]!.selected.configuration = ["config.toml", "agents/reviewer.toml", "prompts/ship.md", "rules/default.rules"];
    scopes[1]!.inventory!.configuration = ["settings.json", "commands/deploy.md", "rules/style.md"];
    scopes[1]!.selected.configuration = ["settings.json", "commands/deploy.md", "rules/style.md"];

    render(<Harness agentScopes={scopes} />);
    await user.click(screen.getByRole("tab", { name: "全局与选项" }));

    expect(screen.getByRole("button", { name: /^配置 2$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^子代理 1$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^斜杠命令 2$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^规则 2$/ })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: /^斜杠命令 2$/ }));
    expect(screen.getByText("prompts/ship.md")).toBeTruthy();
    expect(screen.getByText("commands/deploy.md")).toBeTruthy();
  });

  it("groups linked memories and plans under workspaces and organizes global artifacts by folder", async () => {
    const user = userEvent.setup();
    const onBatchToggleFiles = vi.fn();
    const scopes = makeScopes();
    scopes[1]!.inventory!.memories = ["projects/-repo/memory/MEMORY.md"];
    scopes[1]!.selected.memories = ["projects/-repo/memory/MEMORY.md"];
    scopes[1]!.inventory!.memory_workspaces = { "projects/-repo/memory/MEMORY.md": "/work/alpha-app" };
    scopes[1]!.inventory!.memory_sessions = { "projects/-repo/memory/MEMORY.md": ["projects/beta/chat.jsonl"] };
    scopes[1]!.inventory!.artifacts = ["plans/ship.md", "paste-cache/a1.txt", "paste-cache/a2.txt"];
    scopes[1]!.selected.artifacts = ["plans/ship.md", "paste-cache/a1.txt", "paste-cache/a2.txt"];
    scopes[1]!.inventory!.artifact_workspaces = { "plans/ship.md": "/work/alpha-app" };
    scopes[1]!.inventory!.artifact_sessions = { "plans/ship.md": ["projects/beta/chat.jsonl"] };

    render(<Harness agentScopes={scopes} onBatchToggleFiles={onBatchToggleFiles} />);

    // Workspace alpha-app shows filter pills for Sessions, Workspace memories, and Linked plans & files
    expect(screen.getByRole("button", { name: /^项目记忆 1$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^关联计划与附件 1$/ })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /^项目记忆 1$/ }));
    expect(screen.getByText("MEMORY.md")).toBeTruthy();
    expect(screen.getAllByText(/关联会话：/).length).toBeGreaterThan(0);

    // Unlinked paste-cache remains under Global -> Files & outputs with folder filter pills
    await user.click(screen.getByRole("tab", { name: "全局与选项" }));
    await user.click(screen.getByRole("button", { name: /^附件和生成物 3$/ }));
    await user.click(screen.getByRole("button", { name: /^剪贴板缓存 2$/ }));
    await user.click(screen.getByRole("button", { name: "取消本组" }));
    expect(onBatchToggleFiles).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ path: "paste-cache/a1.txt", category: "artifacts" }),
        expect.objectContaining({ path: "paste-cache/a2.txt", category: "artifacts" }),
      ]),
      false,
    );
  });

  it("offers a Clear filter action in empty states and explains why export is disabled when nothing is selected", async () => {
    const user = userEvent.setup();
    render(<Harness canExport={false} bundleCount={0} />);

    expect(screen.getByText("至少选择一项内容才能创建迁移包。")).toBeTruthy();
    expect((screen.getByRole("button", { name: "预览迁移包" }) as HTMLButtonElement).disabled).toBe(true);

    const search = screen.getByRole("textbox", { name: "搜索工作区或内容" });
    await user.type(search, "nonexistent-item-xyz");
    const clearButtons = screen.getAllByRole("button", { name: "清空筛选" });
    expect(clearButtons.length).toBeGreaterThanOrEqual(2);

    await user.click(clearButtons[clearButtons.length - 1]!);
    expect((search as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Fix login redirect")).toBeTruthy();
  });
});
