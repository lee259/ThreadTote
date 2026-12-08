import { describe, expect, it } from "vitest";
import type { AgentScopeSummary } from "./ExportView.types";
import { buildScopeGroups } from "./scopeGroups";

function makeScope(overrides: Partial<AgentScopeSummary> = {}): AgentScopeSummary {
  return {
    agent: "codex",
    inventory: {
      skills: ["skill-a"],
      sessions: ["sessions/old.jsonl", "sessions/new.jsonl", "sessions/home.jsonl"],
      artifacts: ["attachments/file.txt"],
      guidance: ["AGENTS.md"],
      memories: ["mem.md"],
      configuration: ["config.toml"],
      session_projects: [{ project: "/work/repo", sessions: ["sessions/old.jsonl", "sessions/new.jsonl"] }],
      session_locations: {
        "sessions/old.jsonl": { git_root: "/work/repo", within_codex_home: false },
        "sessions/new.jsonl": { git_root: "/work/repo", within_codex_home: false },
        "sessions/home.jsonl": { git_root: "/Users/me/.codex", within_codex_home: true },
      },
      session_titles: {
        "sessions/old.jsonl": "Older thread",
        "sessions/new.jsonl": "Newer thread",
      },
      session_activity_ms: {
        "sessions/old.jsonl": 1000,
        "sessions/new.jsonl": 5000,
        "sessions/home.jsonl": 2000,
      },
      memory_sizes: { "mem.md": 2048 },
    },
    selected: {
      skills: ["skill-a"],
      sessions: ["sessions/new.jsonl"],
      artifacts: [],
      guidance: ["AGENTS.md"],
      memories: ["mem.md"],
      configuration: ["config.toml"],
    },
    projects: ["/work/repo"],
    count: 5,
    includeWorkspaces: true,
    includeDependencies: false,
    selectedDependencies: [],
    knowledge: [],
    extras: "",
    ...overrides,
  };
}

describe("buildScopeGroups", () => {
  it("groups sessions by git root, sorts newest first, and separates unlinked and global items", () => {
    const { workspaces, unlinked, globalByCategory } = buildScopeGroups([makeScope()]);

    expect(workspaces).toHaveLength(1);
    const repo = workspaces[0]!;
    expect(repo.path).toBe("/work/repo");
    expect([...repo.agents]).toEqual(["codex"]);
    expect([...repo.included]).toEqual(["codex"]);
    expect(repo.items.map(item => item.title)).toEqual(["Newer thread", "Older thread"]);
    expect(repo.items[0]!.selected).toBe(true);
    expect(repo.items[1]!.selected).toBe(false);
    expect(repo.items[0]!.needsWorkspace).toBe(false);

    expect(unlinked).toHaveLength(1);
    expect(unlinked[0]!.path).toBe("sessions/home.jsonl");
    expect(unlinked[0]!.needsWorkspace).toBe(false);

    expect(globalByCategory.get("skills")?.map(item => item.path)).toEqual(["skill-a"]);
    expect(globalByCategory.get("artifacts")?.map(item => item.path)).toEqual(["attachments/file.txt"]);
    expect(globalByCategory.get("guidance")?.map(item => item.path)).toEqual(["AGENTS.md"]);
    expect(globalByCategory.get("memories")?.[0]?.sizeBytes).toBe(2048);
    expect(globalByCategory.get("configuration")?.map(item => item.path)).toEqual(["config.toml"]);
  });

  it("marks sessions as needsWorkspace when their git root is not in projects and formats Claude display paths", () => {
    const claudeScope = makeScope({
      agent: "claude-code",
      projects: [],
      inventory: {
        skills: [],
        sessions: ["projects/repo/thread-1.jsonl"],
        artifacts: [],
        guidance: [],
        memories: [],
        configuration: [],
        session_root: "/Users/me/.claude/projects",
        session_projects: [],
        session_locations: {
          "projects/repo/thread-1.jsonl": { git_root: "/work/repo", within_codex_home: false },
        },
        session_titles: { "projects/repo/thread-1.jsonl": "Claude thread" },
        session_activity_ms: { "projects/repo/thread-1.jsonl": 9000 },
      },
      selected: {
        skills: [],
        sessions: ["projects/repo/thread-1.jsonl"],
        artifacts: [],
        guidance: [],
        memories: [],
        configuration: [],
      },
    });

    const { workspaces } = buildScopeGroups([makeScope(), claudeScope]);
    expect(workspaces).toHaveLength(1);
    const repo = workspaces[0]!;
    expect([...repo.agents]).toEqual(["codex", "claude-code"]);
    expect([...repo.included]).toEqual(["codex"]);
    expect(repo.items[0]).toMatchObject({
      agent: "claude-code",
      title: "Claude thread",
      displayPath: "/Users/me/.claude/projects/repo/thread-1.jsonl",
      needsWorkspace: true,
    });
  });

  it("skips scopes whose inventory is undefined", () => {
    const result = buildScopeGroups([makeScope({ inventory: undefined })]);
    expect(result.workspaces).toEqual([]);
    expect(result.unlinked).toEqual([]);
    expect(result.globalByCategory.size).toBe(0);
  });
});
