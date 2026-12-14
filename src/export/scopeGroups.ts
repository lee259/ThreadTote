import type { Translate } from "../i18n/i18n";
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
  linkedSessions?: string[];
  linkedSessionTitle?: string;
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
        const linkedSessions = category === "memories"
          ? inventory.memory_sessions?.[path]
          : category === "artifacts"
            ? inventory.artifact_sessions?.[path]
            : undefined;
        const linkedRoots = new Set(linkedSessions?.map(session => inventory.session_locations?.[session])
          .map(location => location && !location.within_codex_home ? location.git_root : null).filter(Boolean));
        const inferred = linkedRoots.size === 1 ? [...linkedRoots][0] : undefined;
        const linkedRoot = category === "sessions"
          ? (!location?.within_codex_home ? location?.git_root : undefined)
          : category === "memories"
            ? inventory.memory_workspaces?.[path] ?? inferred
            : category === "artifacts"
              ? inventory.artifact_workspaces?.[path] ?? inferred
              : undefined;
        const firstLinked = linkedSessions?.[0];
        const linkedSessionTitle = firstLinked
          ? (inventory.session_titles?.[firstLinked] ?? parseSessionPath(firstLinked).title)
          : undefined;
        const item: ScopeItem = {
          agent,
          category,
          path,
          displayPath: agent === "claude-code" && category === "sessions" && inventory.session_root
            ? `${inventory.session_root}/${path.replace(/^projects\//, "")}`
            : undefined,
          title: category === "sessions" ? inventory.session_titles?.[path] ?? parseSessionPath(path).title : pathName(path),
          activityMs: category === "sessions" ? inventory.session_activity_ms?.[path] : undefined,
          sizeBytes: category === "sessions" ? inventory.session_sizes?.[path] : category === "memories" ? inventory.memory_sizes?.[path] : undefined,
          selected: included.has(path),
          needsWorkspace: category === "sessions" && !location?.within_codex_home && (!linkedRoot || !chosen.has(linkedRoot)),
          project: linkedRoot ?? null,
          linkedSessions,
          linkedSessionTitle,
        };
        if (linkedRoot) {
          const group = workspace(linkedRoot);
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

  const categoryOrder: Record<CategoryKey, number> = {
    sessions: 0,
    memories: 1,
    artifacts: 2,
    skills: 3,
    guidance: 4,
    configuration: 5,
  };
  for (const group of workspaces.values()) {
    group.items.sort((a, b) =>
      categoryOrder[a.category] - categoryOrder[b.category]
      || (b.activityMs ?? 0) - (a.activityMs ?? 0)
      || a.path.localeCompare(b.path),
    );
  }
  unlinked.sort((a, b) => (b.activityMs ?? 0) - (a.activityMs ?? 0));
  return { workspaces: [...workspaces.values()], unlinked, globalByCategory };
}

export type ItemSection = {
  key: string;
  label?: string;
  items: ScopeItem[];
};

function directoryGroup(category: CategoryKey, path: string, t: Translate): { key: string; label: string } {
  if (category === "artifacts") {
    if (path.startsWith("plans/")) return { key: "dir:plans", label: t("Plans") };
    if (path.startsWith("paste-cache/")) return { key: "dir:paste-cache", label: t("Paste cache") };
    if (path.startsWith("generated_images/")) return { key: "dir:generated_images", label: t("Generated images") };
  }
  if (category === "memories") {
    if (path.includes("rollout_summaries/")) return { key: "dir:rollout_summaries", label: t("Session summaries") };
    const projectMatch = /^projects\/([^/]+)\/memory\//.exec(path);
    if (projectMatch) return { key: `dir:project:${projectMatch[1]}`, label: projectMatch[1]! };
  }
  const slash = path.indexOf("/");
  if (slash > 0) {
    const head = path.slice(0, slash);
    return { key: `dir:${head}`, label: head };
  }
  return { key: "dir:other", label: t("Other files") };
}

export function buildItemSections(
  group: { workspace?: WorkspaceGroup; category?: CategoryKey; items: ScopeItem[] },
  t: Translate,
): ItemSection[] {
  if (!group.items.length) return [];
  if (group.workspace) {
    const buckets = new Map<CategoryKey, ScopeItem[]>();
    for (const item of group.items) {
      const list = buckets.get(item.category) ?? [];
      list.push(item);
      buckets.set(item.category, list);
    }
    if (buckets.size === 1 && buckets.has("sessions")) {
      return [{ key: "sessions", items: group.items }];
    }
    const labels: Partial<Record<CategoryKey, string>> = {
      sessions: t("Sessions"),
      memories: t("Workspace memories"),
      artifacts: t("Linked plans & files"),
    };
    const order: CategoryKey[] = ["sessions", "memories", "artifacts"];
    return order
      .filter(category => buckets.has(category))
      .map(category => ({
        key: `ws:${category}`,
        label: labels[category] ?? category,
        items: buckets.get(category)!,
      }));
  }
  if (group.category === "artifacts" || group.category === "memories") {
    const sections = new Map<string, ItemSection>();
    for (const item of group.items) {
      const { key, label } = directoryGroup(group.category, item.path, t);
      const existing = sections.get(key);
      if (existing) existing.items.push(item);
      else sections.set(key, { key, label, items: [item] });
    }
    const list = [...sections.values()];
    if (list.length === 1 && list[0]!.key === "dir:other") {
      return [{ key: "all", items: group.items }];
    }
    return list;
  }
  return [{ key: "all", items: group.items }];
}
