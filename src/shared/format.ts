export function pathName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}

export function parentPath(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx <= 0) return "";
  return normalized.slice(0, idx);
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GiB`;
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
