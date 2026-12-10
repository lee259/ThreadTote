import { type ReactNode, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { pill } from "../shared/appearance.css";
import { pathName } from "../shared/format";
import {
  IconBrain,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconFileText,
  IconGitBranch,
  IconMessage,
  IconPackage,
  IconPaperclip,
  IconSliders,
  IconSparkles,
} from "../shared/icons";
import type { Agent, AutoSyncProgress, ExportPreview } from "../tauri/protocol";
import * as previewStyles from "./ExportPreviewPanel.css";

export interface NormalizedWorkspace {
  source: string;
  branch?: string | null;
  head?: string | null;
  trackedFiles: string[];
  changes: string[];
}

export function getWorkspaces(plan: ExportPreview): NormalizedWorkspace[] {
  if (plan.workspaces && plan.workspaces.length > 0) {
    return plan.workspaces.map(ws => ({
      source: ws.source,
      branch: ws.branch,
      head: ws.head,
      trackedFiles: ws.tracked_files.filter(Boolean),
      changes: ws.changes.filter(Boolean),
    }));
  }
  if (plan.project) {
    return [{
      source: plan.project,
      branch: plan.project_branch,
      head: plan.project_head,
      trackedFiles: plan.project_tracked_files.filter(Boolean),
      changes: plan.project_tracked_changes.filter(Boolean),
    }];
  }
  return [];
}

type FileGroupKey =
  | "sessions"
  | "skills"
  | "memories"
  | "guidance"
  | "configuration"
  | "artifacts"
  | "other";

function classifyPreviewPath(path: string): FileGroupKey {
  const normalized = path.replace(/\\/g, "/");
  if (
    normalized.startsWith("sessions/") ||
    normalized.startsWith("archived_sessions/") ||
    (normalized.startsWith("projects/") && normalized.endsWith(".jsonl"))
  ) {
    return "sessions";
  }
  if (normalized.startsWith("skills/")) return "skills";
  if (
    normalized.startsWith("memories/") ||
    normalized.startsWith("memory/") ||
    normalized.includes("/memory/")
  ) {
    return "memories";
  }
  if (
    normalized === "AGENTS.md" ||
    normalized === "CLAUDE.md" ||
    normalized.endsWith("/AGENTS.md") ||
    normalized.endsWith("/CLAUDE.md")
  ) {
    return "guidance";
  }
  if (
    normalized === "config.toml" ||
    normalized === "settings.json" ||
    normalized === "settings.local.json" ||
    normalized === ".claude.json" ||
    normalized.endsWith(".toml") ||
    normalized.endsWith("settings.json")
  ) {
    return "configuration";
  }
  if (
    normalized.startsWith("attachments/") ||
    normalized.startsWith("plans/") ||
    normalized.startsWith("paste-cache/")
  ) {
    return "artifacts";
  }
  return "other";
}

const fileGroupMeta: Array<{ key: FileGroupKey; label: string; icon: ReactNode }> = [
  { key: "sessions", label: "Sessions", icon: <IconMessage size={14} /> },
  { key: "skills", label: "Skills", icon: <IconSparkles size={14} /> },
  { key: "memories", label: "Memories", icon: <IconBrain size={14} /> },
  { key: "guidance", label: "Instructions", icon: <IconFileText size={14} /> },
  { key: "configuration", label: "Configuration", icon: <IconSliders size={14} /> },
  { key: "artifacts", label: "Files & outputs", icon: <IconPaperclip size={14} /> },
  { key: "other", label: "Other files", icon: <IconPackage size={14} /> },
];

export function PreviewFileGroup({
  label,
  paths,
  collapsible,
  tone,
}: {
  label: string;
  paths: string[];
  collapsible?: boolean;
  tone?: "warning";
}) {
  const [open, setOpen] = useState(!collapsible);
  if (!paths.length) return null;

  return (
    <section className={previewStyles.card}>
      <div className={previewStyles.reviewGroupHead} data-open={open || undefined}>
        {collapsible ? (
          <button
            type="button"
            className="disclosure-btn"
            aria-expanded={open}
            onClick={() => setOpen(prev => !prev)}
          >
            {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
            <span>{label}</span>
            <span className={pill()}>{paths.length}</span>
          </button>
        ) : (
          <div className={previewStyles.reviewGroupTitle}>
            <h3>{label}</h3>
            <span className={pill({ tone: tone ?? "neutral" })}>{paths.length}</span>
          </div>
        )}
      </div>

      {open && (
        <ul className="mono-file-list" aria-label={label}>
          {paths.map((path, index) => (
            <li key={`${index}:${path}`} className="mono">
              {path}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function CategorizedFilesCard({
  paths,
  agent,
  syncingRemote,
  remoteSyncProgress,
  remoteSyncDone,
}: {
  paths: string[];
  agent?: Agent;
  syncingRemote?: boolean;
  remoteSyncProgress?: AutoSyncProgress;
  remoteSyncDone?: boolean;
}) {
  const { t } = useLanguage();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  if (!paths.length) return null;

  const grouped = new Map<FileGroupKey, string[]>();
  for (const path of paths) {
    const key = classifyPreviewPath(path);
    const list = grouped.get(key) ?? [];
    list.push(path);
    grouped.set(key, list);
  }
  const activeGroups = fileGroupMeta.filter(meta => (grouped.get(meta.key)?.length ?? 0) > 0);
  const categoryMap = remoteSyncProgress?.category_progress;

  return (
    <section className={previewStyles.card} aria-label={t("Explicitly selected files")}>
      <div className={previewStyles.reviewGroupHead} data-open="true">
        <div className={previewStyles.reviewGroupTitle}>
          <h3>{t("Explicitly selected files")}</h3>
          <span className={`${pill()} tabular`}>{paths.length}</span>
        </div>
      </div>
      <div>
        {activeGroups.map(group => {
          const items = grouped.get(group.key) ?? [];
          const defaultOpen = activeGroups.length === 1 && items.length <= 4;
          const isOpen = openGroups[group.key] ?? defaultOpen;
          const catProgress = agent && categoryMap ? categoryMap[`${agent}/${group.key}`] : undefined;
          const isActiveCategory = Boolean(
            syncingRemote
            && remoteSyncProgress?.current_agent === agent
            && remoteSyncProgress?.current_category === group.key,
          );
          const isDoneCategory = Boolean(
            (remoteSyncDone && !syncingRemote)
            || (syncingRemote && catProgress && catProgress.total > 0 && catProgress.done >= catProgress.total),
          );
          const showLiveBadge = Boolean(
            agent && group.key !== "other" && (syncingRemote || remoteSyncDone),
          );
          return (
            <div key={group.key} className={previewStyles.categoryRow}>
              <div className={previewStyles.categoryHead} data-open={isOpen || undefined}>
                <button
                  type="button"
                  className="disclosure-btn"
                  aria-expanded={isOpen}
                  onClick={() => setOpenGroups(prev => ({ ...prev, [group.key]: !isOpen }))}
                >
                  {isOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                  {group.icon}
                  <span>{t(group.label)}</span>
                  <span className={`${pill()} tabular`}>{items.length}</span>
                  {showLiveBadge && (
                    isDoneCategory ? (
                      <span className={previewStyles.syncBadge} data-state="done">
                        <IconCheck size={11} />
                        <span>{t("Synced")}</span>
                      </span>
                    ) : isActiveCategory || (catProgress && catProgress.done > 0) ? (
                      <span className={`${previewStyles.syncBadge} tabular`} data-state="active">
                        {catProgress ? `${catProgress.done}/${catProgress.total}` : t("Syncing…")}
                      </span>
                    ) : syncingRemote ? (
                      <span className={previewStyles.syncBadge}>{t("Waiting")}</span>
                    ) : null
                  )}
                </button>
              </div>
              {isOpen && (
                <ul className="mono-file-list" aria-label={t(group.label)}>
                  {items.map((path, index) => (
                    <li key={`${index}:${path}`} className="mono">
                      {path}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function WorkspaceRow({ workspace }: { workspace: NormalizedWorkspace }) {
  const { t } = useLanguage();
  const [showTracked, setShowTracked] = useState(false);
  const [showChanges, setShowChanges] = useState(false);

  return (
    <div className={previewStyles.workspaceItem}>
      <div className={previewStyles.workspaceItemHeader}>
        <div className={previewStyles.workspaceItemTitle}>
          <IconGitBranch size={14} />
          <span>{pathName(workspace.source)}</span>
        </div>
        {(workspace.branch || workspace.head) && (
          <span className={`${previewStyles.workspaceBranch} mono`}>
            {[workspace.branch, workspace.head?.slice(0, 12)].filter(Boolean).join(" · ")}
          </span>
        )}
      </div>

      <div className={`mono ${previewStyles.reviewProjectPath}`}>{workspace.source}</div>

      {(workspace.trackedFiles.length > 0 || workspace.changes.length > 0) && (
        <div className={previewStyles.workspaceToggleRow}>
          {workspace.trackedFiles.length > 0 && (
            <button
              type="button"
              className={previewStyles.workspaceToggleBtn}
              aria-expanded={showTracked}
              onClick={() => setShowTracked(prev => !prev)}
            >
              {showTracked ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
              <span className="tabular">{t("{0} tracked", workspace.trackedFiles.length)}</span>
            </button>
          )}
          {workspace.changes.length > 0 && (
            <button
              type="button"
              className={previewStyles.workspaceToggleBtn}
              data-tone="warning"
              aria-expanded={showChanges}
              onClick={() => setShowChanges(prev => !prev)}
            >
              {showChanges ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
              <span className="tabular">{t("{0} uncommitted", workspace.changes.length)}</span>
            </button>
          )}
        </div>
      )}

      {showChanges && workspace.changes.length > 0 && (
        <div className={previewStyles.inlineFileListBox}>
          <ul className="mono-file-list" aria-label={t("Uncommitted tracked changes")}>
            {workspace.changes.map((path, index) => (
              <li key={`${index}:${path}`} className="mono">{path}</li>
            ))}
          </ul>
        </div>
      )}

      {showTracked && workspace.trackedFiles.length > 0 && (
        <div className={previewStyles.inlineFileListBox}>
          <ul className="mono-file-list" aria-label={t("Tracked project files")}>
            {workspace.trackedFiles.map((path, index) => (
              <li key={`${index}:${path}`} className="mono">{path}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
