import type { SyncReport } from "./protocol";

export const CATEGORIES = [
  ["skills", "Skills"],
  ["sessions", "Sessions"],
  ["artifacts", "Files & outputs"],
  ["guidance", "Instructions"],
] as const;

export type CategoryKey = (typeof CATEGORIES)[number][0];

export const SYNC_LABELS: Record<SyncReport["sessions"][number]["action"], string> = {
  new: "New session",
  fast_forward: "Update session",
  unchanged: "Already synced",
  target_ahead: "Destination is ahead",
  conflict: "Conflict, destination kept",
  unmapped: "Could not map work directory",
};

export const SYNC_ORDER = [
  "conflict",
  "unmapped",
  "target_ahead",
  "new",
  "fast_forward",
  "unchanged",
] as const;

export const SYNC_DESTINATION_KEY = "agent-move.last-sync-destination";

export const RECIPIENT_REGEX = /^age1[0-9a-z]+$/;

export function isValidRecipient(value: string): boolean {
  return RECIPIENT_REGEX.test(value.trim());
}

export function pathName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

export function parentPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx <= 0) return "";
  return normalized.slice(0, idx);
}

const ROLLOUT_FULL_RE = /^rollout-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(.+)\.jsonl$/;
const ROLLOUT_PREFIX_RE = /^rollout-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-/;

export interface ParsedSession {
  title: string;
  shortId?: string;
  filename: string;
  isRollout: boolean;
}

export function parseSessionPath(path: string, sessionId?: string): ParsedSession {
  const filename = pathName(path);
  const fullMatch = ROLLOUT_FULL_RE.exec(filename);
  if (fullMatch) {
    const [, date, hh, mm, ss, tail] = fullMatch;
    const shortId = sessionId ? sessionId.slice(-8) : tail ? tail.slice(-8) : undefined;
    return {
      title: `${date} ${hh}:${mm}:${ss}`,
      shortId,
      filename,
      isRollout: true,
    };
  }
  const prefixMatch = ROLLOUT_PREFIX_RE.exec(filename);
  if (prefixMatch) {
    const [, date, hh, mm, ss] = prefixMatch;
    return {
      title: `${date} ${hh}:${mm}:${ss}`,
      shortId: sessionId ? sessionId.slice(-8) : undefined,
      filename,
      isRollout: true,
    };
  }
  return {
    title: filename,
    shortId: sessionId ? sessionId.slice(-8) : undefined,
    filename,
    isRollout: false,
  };
}

export function parseExtraProjectFiles(raw: string): string[] {
  return [...new Set(raw.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];
}
