import { Button } from "@mantine/core";
import { Fragment, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentLogos, agentName } from "../shared/agents";
import { surfaceIcon } from "../shared/appearance.css";
import { IconSync, IconCheck, IconChevronDown, IconChevronRight, IconExport, IconHistory, IconRestore, IconTrash } from "../shared/icons";
import { CATEGORIES } from "../export/selection";
import type { Agent, AutoSyncStatusItem, IncomingStatus } from "../tauri/protocol";
import type { PendingView } from "./SyncActivity";
import * as styles from "./SyncOverview.css";

interface OverviewProps {
  incoming?: IncomingStatus;
  local?: AutoSyncStatusItem[];
  failed: boolean;
  localFailed?: boolean;
  cached?: boolean;
  showEmpty: boolean;
  agents: Agent[];
  lastSync?: number | null;
  onHistory: () => void;
  onReview: () => void;
  reviewDisabled: boolean;
  onOpen: (view: PendingView) => void;
}

export function SyncOverview({ incoming, local, failed, localFailed, cached, showEmpty, agents, lastSync, onHistory, onReview, reviewDisabled, onOpen }: OverviewProps) {
  const { t, language } = useLanguage();
  const [details, setDetails] = useState(false);
  const [expanded, setExpanded] = useState<Partial<Record<Agent, boolean>>>({});
  const removals = local?.filter(item => item.status === "pending_removal");
  const uploads = local?.filter(item => item.status !== "pending_removal");
  const transfers = [
    { direction: "incoming", label: t("Incoming"), icon: IconRestore, items: incoming?.items, error: failed },
    { direction: "local", label: t("Uploads"), icon: IconExport, items: uploads, error: localFailed },
  ] as const;
  const columns = [
    ...transfers,
    ...(removals?.length ? [{ direction: "removals", label: t("To remove"), icon: IconTrash, items: removals, error: localFailed } as const] : []),
  ] as const;
  const total = uploads && incoming && !cached && !failed && !localFailed
    ? uploads.length + incoming.items.length : undefined;
  const ready = showEmpty && Boolean(incoming?.devices.length || lastSync || removals?.length) && total === 0;
  const DetailsIcon = details ? IconChevronDown : IconChevronRight;
  const source = incoming?.devices.join(", ");

  function countCell(column: typeof columns[number], agent: Agent, count?: number, category?: typeof CATEGORIES[number]) {
    const { direction, label } = column;
    const name = category
      ? t("{0} · {1} · {2}", label, agentName(agent), `${t(category[1])} ${count}`)
      : t(direction === "incoming" ? "{0} · {1} incoming files" : direction === "local"
        ? "{0} · {1} outgoing files" : "{0} · {1} removals", agentName(agent), count);
    return <td key={direction} data-removal={direction === "removals" || undefined}>
      {count ? <button className={styles.count} type="button" aria-label={name}
        onClick={() => onOpen({ direction, agent, category: category?.[0] })}>{count}</button>
        : <span className={styles.blank}>{count ?? "—"}</span>}
    </td>;
  }

  return <div className={styles.body}>
    {ready ? <div className={styles.ready}>
      <span className={surfaceIcon({ shape: "route", tone: "success" })}><IconCheck size={18} /></span>
      <strong>{t("No changes to send or receive")}</strong>
    </div> : <div className={styles.panel}>
      <div className={styles.hero}>
        <span className={styles.symbol}><IconSync size={25} /></span>
        <div>
          <h2>{total ? t(total === 1 ? "1 change" : "{0} changes", total) : t("Sync contents")}</h2>
          <div className={styles.summary}>
            {transfers.map(({ label, direction, items, error }) => {
              const text = label + " " + (items?.length ?? (error ? t("Unavailable") : "—"));
              return items?.length ? <button key={direction} type="button" onClick={() => onOpen({ direction, agent: "all" })}>{text}</button>
                : <span key={direction}>{text}</span>;
            })}
            {cached && <span className={styles.cached}>{t("Previous check")}</span>}
          </div>
        </div>
        <button type="button" className={styles.detailsToggle} aria-expanded={details} onClick={() => setDetails(!details)}>
          {t(details ? "Hide breakdown" : "View by app")}<DetailsIcon size={14} />
        </button>
      </div>
      {details && <table className={styles.table} aria-label={t("Files by agent")}>
        <thead><tr>
          <th scope="col">{t("Files by agent")}</th>
          {columns.map(({ direction, label, icon: Icon }) => <th key={direction} scope="col">
            <span className={styles.direction}><Icon size={14} />{label}</span>
          </th>)}
        </tr></thead>
        <tbody>
          {agents.map(agent => {
            const groups = columns.map(({ items }) => items?.filter(file => file.agent === agent));
            const categories = CATEGORIES.filter(([key]) => groups.some(files => files?.some(file => file.category === key)));
            const open = Boolean(expanded[agent] && categories.length);
            const Chevron = open ? IconChevronDown : IconChevronRight;
            return <Fragment key={agent}>
              <tr>
                <th scope="row"><button type="button" className={styles.agent} disabled={!categories.length}
                  aria-expanded={open} aria-label={t("File types for {0}", agentName(agent))}
                  onClick={() => setExpanded(prev => ({ ...prev, [agent]: !open }))}>
                  <Chevron size={14} /><img src={agentLogos[agent]} width="17" height="17" alt="" />{agentName(agent)}
                </button></th>
                {columns.map((column, i) => countCell(column, agent, groups[i]?.length))}
              </tr>
              {open && categories.map(category => <tr key={category[0]} className={styles.category}>
                <th scope="row">{t(category[1])}</th>
                {columns.map((column, i) => countCell(column, agent, groups[i]?.filter(file => file.category === category[0]).length, category))}
              </tr>)}
            </Fragment>;
          })}
        </tbody>
      </table>}
    </div>}
    {!!removals?.length && <div className={styles.review}>
      <span>{t("{0} remote copies will stay in place unless you confirm removal.", removals.length)}</span>
      <Button variant="subtle" color="gray" disabled={reviewDisabled} onClick={onReview}>{t("Review removals")}</Button>
    </div>}
    <div className={styles.meta}>
      {source && <span className={styles.source} title={source}>{t("Other devices: {0}", source)}</span>}
      {lastSync ? <button className={styles.history} type="button" onClick={onHistory}>
        <IconHistory size={13} />{t("Last sync {0}", new Date(lastSync * 1000).toLocaleString(language, { dateStyle: "short", timeStyle: "short" }))}
      </button> : null}
    </div>
  </div>;
}
