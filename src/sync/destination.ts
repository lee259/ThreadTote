import { pathName } from "../shared/format";
import type { AutoSyncConfig } from "../tauri/protocol";

export function gitWebUrl(repoUrl: string): string | null {
  const trimmed = repoUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed.replace(/\.git$/, "");
  }
  const sshMatch = trimmed.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  return sshMatch ? `https://${sshMatch[1]}/${sshMatch[2]}` : null;
}

export function destinationLabel(config: AutoSyncConfig): string {
  if (config.transport.kind === "git") {
    const parts = config.transport.repo_url.trim().replace(/\.git$/, "").split(/[/:]/).filter(Boolean);
    const repository = parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : config.transport.repo_url;
    return [repository, config.transport.branch].filter(Boolean).join(" · ");
  }
  const p = config.transport.path.trim();
  return p.includes("com~apple~CloudDocs") ? `iCloud Drive / ${pathName(p)}` : (pathName(p) || p);
}
