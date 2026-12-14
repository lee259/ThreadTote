import { useSyncExternalStore } from "react";
import type { AgentScopeSummary } from "../export/ExportView.types";
import { checkoutKey } from "../sync/projectGroups";

const pinKey = "threadtote.pinned-workspaces";
const event = "threadtote-pins-changed";
const subscribe = (notify: () => void) => {
  window.addEventListener(event, notify);
  return () => window.removeEventListener(event, notify);
};
function readPins() {
  try { return localStorage.getItem(pinKey) ?? "[]"; } catch { return "[]"; }
}
export function usePins() {
  const raw = useSyncExternalStore(subscribe, readPins);
  let pins = new Set<string>();
  try {
    const values: unknown = JSON.parse(raw);
    if (Array.isArray(values)) pins = new Set(values.filter(value => typeof value === "string"));
  } catch { /* Fall back to an empty preference. */ }
  function toggle(root: string) {
    const next = new Set(pins);
    if (!next.delete(root)) next.add(root);
    localStorage.setItem(pinKey, JSON.stringify([...next]));
    window.dispatchEvent(new Event(event));
  }
  return { pins, toggle, pinVersion: raw };
}

export function parentPaths(scopes: AgentScopeSummary[]) {
  const parents = new Map<string, string>();
  for (const { inventory } of scopes) {
    for (const [child, parent] of Object.entries(inventory?.worktree_parents ?? {})) {
      parents.set(checkoutKey(child), checkoutKey(parent));
    }
  }
  return parents;
}

// Only Git can establish parentage. The path convention is a display hint
// for orphaned tool checkouts, and never decides ownership or file routing.
export function workspaceTree<T>(rows: T[], path: (item: T) => string, parents: Map<string, string>,
  pins: Set<string>, changed: (item: T) => boolean, activity: (item: T) => number) {
  const roots = new Set(rows.map(path));
  const children = new Map<string, T[]>();
  const temporary: T[] = [];
  const main: T[] = [];
  for (const row of rows) {
    const root = path(row);
    const parent = parents.get(root);
    if (parent && roots.has(parent) && parent !== root && !parents.has(parent)) {
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(row);
    } else if ((parent || /[/\\]\.(?:codex|t3|agent-console|claude)[/\\](?:worktrees|scratch)[/\\]/i.test(root))
      && !pins.has(root) && !changed(row)) temporary.push(row);
    else main.push(row);
  }
  const scores = new Map(rows.map(row => {
    const related = [row, ...children.get(path(row)) ?? []];
    return [row, { pinned: related.some(item => pins.has(path(item))), changed: related.some(changed),
      at: related.reduce((at, item) => Math.max(at, activity(item)), 0) }];
  }));
  function compare(a: T, b: T) {
    const left = scores.get(a)!;
    const right = scores.get(b)!;
    return Number(right.pinned) - Number(left.pinned) || Number(right.changed) - Number(left.changed) ||
      right.at - left.at || path(a).localeCompare(path(b));
  }
  for (const set of children.values()) set.sort(compare);
  return { main: main.sort(compare), temporary: temporary.sort(compare), children };
}
