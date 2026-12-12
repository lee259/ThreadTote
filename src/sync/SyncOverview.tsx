import { useLanguage } from "../i18n/i18n";
import { agentLogos, agentName } from "../shared/agents";
import { surfaceIcon } from "../shared/appearance.css";
import { IconCheck, IconChevronRight, IconExport, IconHistory, IconRestore, IconTrash } from "../shared/icons";
import { CATEGORIES } from "../export/selection";
import type { Agent, AutoSyncStatusItem, IncomingStatus } from "../tauri/protocol";
import type { PendingView } from "./SyncActivity";
import * as styles from "./SyncOverview.css";

interface OverviewProps {
  incoming?: IncomingStatus;
  local?: AutoSyncStatusItem[];
  failed: boolean;
  showEmpty: boolean;
  agents: Agent[];
  lastSync?: number | null;
  onHistory: () => void;
  onCleanup: (mode: "duplicates" | "storage") => void;
  cleanupDisabled: boolean;
  onOpen: (view: PendingView) => void;
}

export function SyncOverview({ incoming, local, failed, showEmpty, agents, lastSync, onHistory, onOpen, onCleanup, cleanupDisabled }: OverviewProps) {
  const { t, language } = useLanguage();
  const uploads = local?.filter(item => item.status !== "pending_removal");
  const removals = local?.filter(item => item.status === "pending_removal");
  const unknown = failed ? t("Unavailable") : t("Checking…");
  const directions = [
    { direction: "incoming", title: t("From other devices"), items: incoming?.items, icon: IconRestore,
      description: incoming?.devices.join(", ") || t("No other devices") },
    { direction: "local", title: t("From this device"), items: uploads, icon: IconExport, description: t("New and updated files") },
  ] as const;
  const rows = agents.map(agent => ({
    agent,
    columns: directions.map(column => {
      const files = column.items?.filter(file => file.agent === agent);
      const counts = new Map<string, number>();
      for (const file of files ?? []) counts.set(file.category, (counts.get(file.category) ?? 0) + 1);
      return { ...column, total: files?.length, counts };
    }),
  }));
  const categories = CATEGORIES.filter(([key]) => rows.some(row => row.columns.some(col => col.counts.has(key))));
  const ready = showEmpty && Boolean(incoming?.devices.length) && incoming?.items.length === 0 && local?.length === 0 && !failed;
  const history = lastSync ? <button className={styles.history} type="button" onClick={onHistory}>
    <IconHistory size={13} />{t("Last sync {0}", new Date(lastSync * 1000).toLocaleString(language, { dateStyle: "short", timeStyle: "short" }))}
  </button> : null;
  const candidates = incoming?.duplicate_candidates ?? 0;
  const legacy = incoming?.legacy_files ?? 0;
  const cleanup = <>
    {(legacy > 0 || incoming?.storage_undo) && (
      <button type="button" className={styles.cleanup} onClick={() => onCleanup("storage")} disabled={cleanupDisabled}>
        <span>{legacy ? t("{0} Git files use legacy storage", legacy) : t("Storage upgrade can be undone")}</span>
        <strong>{legacy ? t("Preview storage upgrade") : t("Review undo")}</strong><IconChevronRight size={14} />
      </button>
    )}
    {(candidates > 0 || incoming?.cleanup_undo) && (
    <button type="button" className={styles.cleanup} onClick={() => onCleanup("duplicates")} disabled={cleanupDisabled}>
      <span>{candidates ? t("{0} possible duplicate copies in Git", candidates) : t("Last duplicate cleanup")}</span>
      <strong>{candidates ? t("Preview cleanup") : t("Review undo")}</strong><IconChevronRight size={14} />
    </button>
    )}
  </>;
  if (ready) return <div className={styles.body}>
    {cleanup}
    <div className={styles.ready}>
      <span className={surfaceIcon({ shape: "route", tone: "success" })}><IconCheck size={18} /></span>
      <strong>{t("No changes to send or receive")}</strong>
      <span className={styles.peers}>{incoming?.devices.join(", ")}</span>
      {history}
    </div>
  </div>;
  return <div className={styles.body}>
    <div className={styles.columns}>
      {directions.map(({ direction, title, items, icon: Icon, description }) =>
        <button key={direction} type="button" className={styles.heading} disabled={!items?.length}
          onClick={() => onOpen({ direction, agent: "all" })}>
          <span className={styles.direction}><span className={surfaceIcon({ shape: "route", tone: items?.length ? "accent" : "neutral" })}><Icon size={16} /></span>
          {title}</span>
          {Boolean(items?.length) && <IconChevronRight size={15} />}
          <span className={styles.summary}><strong className={styles.total}>{items?.length ?? "—"}</strong>
          <span className={styles.description} title={items ? description : unknown}>{items ? description : unknown}</span></span>
        </button>)}
    </div>
    {Boolean(removals?.length) && <button type="button" className={styles.removals}
      onClick={() => onOpen({ agent: "all", direction: "removals" })}>
      <IconTrash size={14} />{t("{0} remote removals pending confirmation.", removals?.length)}<IconChevronRight size={14} />
    </button>}
    {cleanup}
    <div className={styles.subheading}>
      <strong>{t("Files by agent")}</strong>
      {history}
    </div>
    <div className={styles.columns}>
      {rows.map(({ agent, columns }) => (
        <section key={agent} className={styles.section} aria-label={agentName(agent)}>
          <div className={styles.row}>
            <strong className={styles.agent}><img src={agentLogos[agent]} width="17" height="17" alt="" />{agentName(agent)}</strong>
            {columns.map(({direction, total, title, icon: Icon}) => <button type="button" key={direction}
              className={styles.agentCount} disabled={!total} title={title}
              aria-label={t(direction === "incoming" ? "{0} · {1} incoming files" : "{0} · {1} outgoing files", agentName(agent), total ?? "—")}
              onClick={() => onOpen({ agent, direction })}>
              <Icon size={13} /><strong>{total ?? "—"}</strong>
            </button>)}
          </div>
          {categories.map(([category, label]) => (
            <div className={styles.row} key={category}>
              <span className={styles.category}>{t(label)}</span>
              {columns.map(({direction, counts, title, items}) => {
                const count = counts.get(category);
                const name = t("{0} · {1} · {2}", title, agentName(agent), `${t(label)} ${count ?? 0}`);
                return count ? <button key={direction} type="button" className={styles.count}
                  aria-label={name} title={name} onClick={() => onOpen({ agent, direction, category })}>{count}</button>
                  : <span key={direction} className={styles.blank} title={items ? title : unknown}>{items ? "0" : "—"}</span>;
              })}
            </div>
          ))}
        </section>
      ))}
    </div>
    <p className={styles.note}>{t("Select a count to see files. Sync checks all enabled agents.")}</p>
  </div>;
}
