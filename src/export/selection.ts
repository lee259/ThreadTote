import type { Inventory } from "../tauri/protocol";

export const CATEGORIES = [
  ["skills", "Skills"],
  ["sessions", "Sessions"],
  ["artifacts", "Files & outputs"],
  ["guidance", "Instructions"],
  ["memories", "Memories"],
  ["configuration", "Configuration"],
] as const;

export const CONFIG_SUBGROUPS: readonly { key: string; label: string; description: string; match: (path: string) => boolean }[] = [
  { key: "global:configuration:agents", label: "Subagents", description: "Custom subagent definitions (agents/).", match: path => path.startsWith("agents/") },
  { key: "global:configuration:commands", label: "Slash commands", description: "Custom slash commands and prompt templates (commands/ and prompts/).", match: path => path.startsWith("commands/") || path.startsWith("prompts/") },
  { key: "global:configuration:rules", label: "Rules", description: "Global rule files (rules/).", match: path => path.startsWith("rules/") },
];

export type CategoryKey = (typeof CATEGORIES)[number][0];

export type ExportSelectionState = Pick<Inventory, CategoryKey>;

const RECIPIENT_REGEX = /^age1[0-9a-z]+$/;

export function isValidRecipient(value: string): boolean {
  return RECIPIENT_REGEX.test(value.trim());
}

export function parseExtraProjectFiles(raw: string): string[] {
  return [...new Set(raw.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
}

export function allItems(inventory: Inventory): ExportSelectionState {
  return {
    skills: inventory.skills,
    sessions: inventory.sessions,
    artifacts: inventory.artifacts,
    guidance: inventory.guidance,
    memories: inventory.memories,
    configuration: inventory.configuration ?? [],
  };
}

export function associatedWorkspaces(inventory: Inventory, sessions: string[]): string[] {
  return Array.from(new Set(sessions.flatMap(path => {
    const location = inventory.session_locations?.[path];
    return location?.git_root && !location.within_codex_home ? [location.git_root] : [];
  })));
}
