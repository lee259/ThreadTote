import { describe, expect, it } from "vitest";
import type { AgentScopeSummary } from "../export/ExportView.types";
import type { AutoSyncStatusItem, IncomingStatus, PeerProject } from "../tauri/protocol";
import { checkoutKey, fileId, groupProjects } from "./projectGroups";

const local = "/work/demo";
const session = "sessions/local.jsonl";
const scope: AgentScopeSummary = {
  agent: "codex", projects: [local], scanning: false, includeWorkspaces: true,
  includeDependencies: false, selectedDependencies: [], knowledge: [], extras: "", count: 4,
  selected: { skills: [], configuration: [], memories: [], guidance: [], sessions: [], artifacts: [] },
  inventory: {
    sessions: [session], session_projects: [{ project: local, sessions: [session] }],
    session_locations: { [session]: { git_root: local, within_codex_home: false } },
    skills: ["review"], guidance: [], configuration: ["config.toml"], artifacts: ["plan.md"],
    memories: ["note.md"], memory_sessions: { "note.md": [session] },
    artifact_workspaces: { "plan.md": local },
  },
};
const peer: PeerProject = {
  device: "windows", source: "D:/code/demo", matched: local, local_head: null, changes: null,
  origin: "https://example.invalid/team/demo.git", head: "1".repeat(40), branch: "main", sessions: 1,
  token: "first", session_keys: ["claude/sessions/projects/demo/a.jsonl"], memory_prefix: "projects/demo/memory/",
};
function item(category: string, relative_path: string): AutoSyncStatusItem {
  return { agent: "codex", category, relative_path, key: "codex/" + category + "/" + relative_path,
    bytes: 10, status: "pending_new" };
}
function received(category: string, relative_path: string, device_id = "windows"): IncomingStatus["items"][number] {
  return { category, relative_path, device_id, review: false, bytes: 4, agent: "claude-code" };
}

describe("project and environment overview", () => {
  it("matches verbatim drive and UNC paths without merging unrelated roots", () => {
    expect(checkoutKey(String.raw`\\?\C:\work\repo`)).toBe(String.raw`C:\work\repo`);
    expect(checkoutKey(String.raw`\\?\UNC\server\share\repo`)).toBe(String.raw`\\server\share\repo`);
    expect(checkoutKey("/tmp/Repo")).not.toBe(checkoutKey("/tmp/repo"));
  });

  it("counts each transfer exactly once across agents, project memories, global files and removals", () => {
    const localFiles = [item("sessions", session), item("memories", "note.md"), item("artifacts", "plan.md"),
      item("skills", "review/SKILL.md"), { ...item("configuration", "config.toml"), status: "pending_removal" as const }];
    const incoming = [received("sessions", "projects/demo/a.jsonl"), received("memories", "projects/demo/memory/MEMORY.md"),
      received("configuration", "settings.json"), received("sessions", "projects/demo/a.jsonl", "other")];
    const groups = groupProjects([scope], ["codex", "claude-code"], localFiles, {
      projects: [peer], devices: ["windows", "other"], items: incoming,
    });
    expect(groups.projects).toHaveLength(1);
    expect(groups.projects[0]).toMatchObject({ root: local, local: true, outgoing: 3, incoming: 2 });
    expect(groups.global).toMatchObject({ incoming: 1, outgoing: 1, removals: 1 });
    expect(groups.other.incoming).toBe(1);
    const keys = [...groups.projects, groups.global, groups.other].flatMap(group => [...group.keys]);
    expect(keys.sort()).toEqual([...localFiles, ...incoming].map(fileId).sort());
  });

  it("keeps identical project names separate and rejects ambiguous session associations", () => {
    const groups = groupProjects([scope], ["codex", "claude-code"], [], {
      devices: ["windows"], projects: [{ ...peer, matched: null },
        { ...peer, token: "second", source: "D:/other/demo", matched: null }],
      items: [received("sessions", "projects/demo/a.jsonl"), received("memories", "projects/demo/memory/a.md")],
    });
    expect(groups.projects).toHaveLength(3);
    expect(groups.other.incoming).toBe(2);
  });

  it("keeps previously synced remote projects available for later cloning", () => {
    const groups = groupProjects([], ["claude-code"], [], { devices: ["windows"], projects: [peer], items: [] });
    expect(groups.projects[0]?.peers).toEqual([peer]);
    expect(groups.projects[0]?.keys.size).toBe(0);
  });
});

it("counts a skill once in the inventory but keeps every transfer selectable", () => {
  const files = ["SKILL.md", "assets/a.svg", "bin/tool"].map(name => item("skills", "review/" + name));
  const result = groupProjects([scope], ["codex"], files);
  expect(result.global.categories.get("skills")).toBe(1);
  expect(result.global.outgoing).toBe(3);
  expect(result.global.keys.size).toBe(3);
  expect(result.projects[0]?.categories.get("sessions")).toBe(1);
});
