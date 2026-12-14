import { allItems, CONFIG_SUBGROUPS, CATEGORIES } from "../export/selection";
import type { AgentScopeSummary } from "../export/ExportView.types";
import type { Agent, AutoSyncStatusItem, IncomingStatus, PeerProject } from "../tauri/protocol";

type FileItem = Pick<AutoSyncStatusItem, "agent" | "category" | "relative_path"> & { device_id?: string };
export type FileGroup = { title: string; keys: Set<string> };
export type ProjectGroup = {
  id: string;
  root?: string;
  local: boolean;
  peers: PeerProject[];
  keys: Set<string>;
  categories: Map<string, number>;
  activity: number;
  incoming: number;
  outgoing: number;
  removals: number;
};

export function fileId(file: FileItem) {
  return JSON.stringify([file.device_id ?? null, file.agent, file.category, file.relative_path]);
}

function bucket(id: string, root?: string): ProjectGroup {
  return { id, root, local: false, peers: [], keys: new Set(), categories: new Map(),
    activity: 0, incoming: 0, outgoing: 0, removals: 0 };
}

// Windows canonicalization adds a verbatim prefix that Git strips. Preserve
// the original inventory path for browsing and the Git path for operations.
export function checkoutKey(path: string) {
  if (path.startsWith("\\\\?\\UNC\\")) return "\\\\" + path.slice(8);
  if (path.startsWith("\\\\?\\")) return path.slice(4);
  return path;
}

// Only a verified checkout match may merge projects from different devices.
// A folder name or similar-looking remote path is not a repository identity.
export function groupProjects(scopes: AgentScopeSummary[], agents: Agent[], items: AutoSyncStatusItem[],
  incoming?: IncomingStatus) {
  const projects = new Map<string, ProjectGroup>();
  const global = bucket("global");
  const other = bucket("other");
  const localRoots = new Map<string, string>();
  const remoteSessions = new Map<string, ProjectGroup | null>();
  const remoteMemories = new Map<string, ProjectGroup | null>();
  const project = (id: string, root: string) => {
    let value = projects.get(id);
    if (!value) { value = bucket(id, root); projects.set(id, value); }
    return value;
  };
  const localProject = (root: string) => project(JSON.stringify(["local", checkoutKey(root)]), root);
  const associate = (map: Map<string, ProjectGroup | null>, key: string, group: ProjectGroup) => {
    map.set(key, map.has(key) && map.get(key) !== group ? null : group);
  };
  for (const { agent, inventory } of scopes) {
    if (!inventory || !agents.includes(agent)) continue;
    const sessions = new Map<string, string>();
    for (const { project: root, sessions: names } of inventory.session_projects) {
      if (root) for (const name of names) sessions.set(name, root);
    }
    for (const name of inventory.sessions) {
      const location = inventory.session_locations?.[name];
      const root = location ? !location.within_codex_home && location.git_root : sessions.get(name);
      if (!root) { sessions.delete(name); continue; }
      sessions.set(name, root);
      localRoots.set(fileId({ agent, category: "sessions", relative_path: name }), root);
      const group = localProject(root);
      group.local = true;
      group.activity = Math.max(group.activity, inventory.session_activity_ms?.[name] ?? 0);
    }
    for (const [category, paths, roots, links] of [
      ["memories", inventory.memories, inventory.memory_workspaces, inventory.memory_sessions],
      ["artifacts", inventory.artifacts, inventory.artifact_workspaces, inventory.artifact_sessions],
    ] as const) {
      for (const name of paths) {
        const candidates = new Set(links?.[name]?.map(key => sessions.get(key)).filter(Boolean));
        const root = roots?.[name] ?? (candidates.size === 1 ? [...candidates][0] : undefined);
        if (root) localRoots.set(fileId({ agent, category, relative_path: name }), root);
      }
    }
  }
  for (const peer of incoming?.projects ?? []) {
    const group = peer.matched ? localProject(peer.matched)
      : project(JSON.stringify(["remote", peer.device, peer.source]), peer.source);
    group.peers.push(peer);
    for (const key of peer.session_keys ?? []) associate(remoteSessions, JSON.stringify([peer.device, key]), group);
    if (peer.memory_prefix) associate(remoteMemories, JSON.stringify([peer.device, peer.memory_prefix]), group);
  }
  function classify(file: FileItem) {
    const { category, relative_path: path, device_id: device, agent } = file;
    if (!device) {
      const root = localRoots.get(fileId(file));
      if (root) return localProject(root);
    } else if (category === "sessions") {
      const key = (agent === "codex" ? "codex" : "claude") + "/sessions/" + path;
      return remoteSessions.get(JSON.stringify([device, key])) ?? other;
    } else if (agent === "claude-code" && category === "memories") {
      const prefix = /^projects\/[^/]+\/memory\//.exec(path)?.[0];
      if (prefix) return remoteMemories.get(JSON.stringify([device, prefix])) ?? other;
    }
    return category === "sessions" || (device && category === "memories" && path.startsWith("projects/")) ? other : global;
  }
  // Local summaries use the same inventory objects as the browser. Transfer
  // rows remain file-granular, including every file inside a skill folder.
  const inventoryAgents = new Set<Agent>();
  const counted = new Set<string>();
  function count(file: FileItem) {
    const path = file.category === "skills" ? file.relative_path.split("/")[0]! : file.relative_path;
    const key = fileId({ ...file, relative_path: path });
    if (counted.has(key)) return;
    counted.add(key);
    const group = classify(file);
    if (!file.device_id && group.root) group.local = true;
    const subgroup = file.category === "configuration" && CONFIG_SUBGROUPS.find(c => c.match(file.relative_path));
    const label = subgroup ? subgroup.label : file.category;
    group.categories.set(label, (group.categories.get(label) ?? 0) + 1);
  }
  for (const { agent, inventory } of scopes) {
    if (!inventory || !agents.includes(agent)) continue;
    inventoryAgents.add(agent);
    const all = allItems(inventory);
    for (const [category] of CATEGORIES) {
      for (const relative_path of all[category]) count({ agent, category, relative_path });
    }
  }
  function add(file: FileItem, type: "incoming" | "outgoing" | "removals" | "synced" | "excluded_size") {
    const group = classify(file);
    if (!file.device_id && !inventoryAgents.has(file.agent) && type !== "removals") count(file);
    if (type === "synced" || type === "excluded_size") return;
    group.keys.add(fileId(file));
    group[type]++;
  }
  for (const item of items) {
    add(item, item.status === "pending_removal" ? "removals" :
      item.status === "synced" || item.status === "excluded_size" ? item.status : "outgoing");
  }
  for (const item of incoming?.items ?? []) add(item, "incoming");
  const rows = [...projects.values()].sort((a, b) => b.keys.size - a.keys.size || a.root!.localeCompare(b.root!));
  return { projects: rows, other, global };
}
