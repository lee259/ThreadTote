import { parseSessionPath, pathName } from "../shared/format";
import type { Agent } from "../tauri/protocol";
import type { AgentScopeSummary } from "./ExportView.types";
import { allItems, CATEGORIES, type CategoryKey } from "./selection";

export type ScopeItem = {
  agent: Agent;
  category: CategoryKey;
  path: string;
  displayPath?: string;
  title: string;
  activityMs?: number;
  sizeBytes?: number;
  selected: boolean;
  needsWorkspace: boolean;
  project?: string | null;
};

export type WorkspaceGroup = {
  path: string;
  agents: Set<Agent>;
  included: Set<Agent>;
  items: ScopeItem[];
};

export function buildScopeGroups(scopes: AgentScopeSummary[]) {
  const workspaces = new Map<string, WorkspaceGroup>();
  const unlinked: ScopeItem[] = [];
  const globalByCategory = new Map<CategoryKey, ScopeItem[]>();

  function workspace(path: string) {
    const group = workspaces.get(path) ?? { path, agents: new Set<Agent>(), included: new Set<Agent>(), items: [] };
    workspaces.set(path, group);
    return group;
  }

  for (const { agent, inventory, projects, selected } of scopes) {
    if (!inventory) continue;
    const all = allItems(inventory);
    const chosen = new Set(projects);
    for (const project of projects) {
      const group = workspace(project);
      group.agents.add(agent);
      group.included.add(agent);
    }
    for (const [category] of CATEGORIES) {
      const included = new Set(selected[category]);
      for (const path of all[category]) {
        const location = category === "sessions" ? inventory.session_locations?.[path] : undefined;
        const root = location?.git_root;
        const item: ScopeItem = {
          agent,
          category,
          path,
          displayPath: agent === "claude-code" && category === "sessions" && inventory.session_root
            ? `${inventory.session_root}/${path.replace(/^projects\//, "")}`
            : undefined,
          title: category === "sessions" ? inventory.session_titles?.[path] ?? parseSessionPath(path).title : pathName(path),
          activityMs: category === "sessions" ? inventory.session_activity_ms?.[path] : undefined,
          sizeBytes: category === "memories" ? inventory.memory_sizes?.[path] : undefined,
          selected: included.has(path),
          needsWorkspace: category === "sessions" && !location?.within_codex_home && (!root || !chosen.has(root)),
          project: root ?? null,
        };
        if (root && !location?.within_codex_home) {
          const group = workspace(root);
          group.agents.add(agent);
          group.items.push(item);
        } else if (category === "sessions") {
          unlinked.push(item);
        } else {
          const bucket = globalByCategory.get(category) ?? [];
          bucket.push(item);
          globalByCategory.set(category, bucket);
        }
      }
    }
  }

  for (const group of workspaces.values()) {
    group.items.sort((a, b) => (b.activityMs ?? 0) - (a.activityMs ?? 0));
  }
  unlinked.sort((a, b) => (b.activityMs ?? 0) - (a.activityMs ?? 0));
  return { workspaces: [...workspaces.values()], unlinked, globalByCategory };
}
