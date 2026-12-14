import { CopyAction } from "../shared/CopyAction";
import { transferSummary } from "./transferSummary";
import { Button } from "@mantine/core";
import { useState } from "react";
import { SyncPullIssues } from "./SyncPullIssues";
import { useLanguage } from "../i18n/i18n";
import type { AutoSyncHistoryEntry } from "../tauri/protocol";
import * as styles from "../settings/SettingsModal.css";

const triggerLabels = {
  manual: "Manual sync",
  automatic: "Automatic sync",
  command_line: "Command line / hook",
  unknown: "Unknown sync source",
} as const;

export function historyGroups(entries: AutoSyncHistoryEntry[]) {
  const groups: { first: AutoSyncHistoryEntry; repeats: AutoSyncHistoryEntry[] }[] = [];
  const quiet = (entry: AutoSyncHistoryEntry) => entry.trigger === "automatic" && !entry.error &&
    !entry.conflicts.length && !entry.pull_issues?.length && !entry.backup_directory &&
    !(entry.pulled_new || entry.pulled_updated || entry.pulled_recovered || entry.pushed_added || entry.pushed_updated || entry.pushed_removed);
  for (const entry of entries) {
    const last = groups.at(-1);
    if (last && quiet(entry) && quiet(last.first) && entry.direction === last.first.direction &&
      entry.device_id === last.first.device_id && (entry.pending_removals ?? 0) === (last.first.pending_removals ?? 0)) {
      last.repeats.push(entry);
    } else groups.push({ first: entry, repeats: [] });
  }
  return groups;
}

export function SyncHistoryList({ entries }: { entries: AutoSyncHistoryEntry[] }) {
  const { t, language, errorText } = useLanguage();
  const [expanded, setExpanded] = useState<number>();
  return (
    <div className={styles.card}>
      {historyGroups(entries).map(({ first: entry, repeats }, index) => {
        const when = new Date(entry.timestamp * 1000);
        const attention = entry.error || entry.conflicts.length || entry.pull_issues?.length;
        const summary = transferSummary(t, entry) || (attention ? t("Issues during this sync")
          : entry.pending_removals ? t("No files transferred")
          : entry.pulled_recovered ? t("Sync complete") : t("No changes to send or receive"));
        return (
          <div key={`${entry.timestamp}-${index}`} className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={attention ? styles.historyWarning : styles.label}>{summary}</span>
              <span className={styles.desc}>
                <time dateTime={when.toISOString()}>{when.toLocaleString(language, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}</time>
                {" · "}<span>{t(triggerLabels[entry.trigger ?? "unknown"] ?? triggerLabels.unknown)}</span>
                {entry.error ? ` · ${errorText(entry.error)}` : ""}
                {entry.pulled_recovered ? ` · ${t("{0} receives recovered after interruption", entry.pulled_recovered)}` : ""}
                {entry.pull_issues?.length ? ` · ${t("{0} incoming items need attention", entry.pull_issues.length)}` : ""}
                {entry.conflicts.length > 0 ? ` · ${t("{0} conflicts", entry.conflicts.length)}` : ""}
                {entry.pending_removals ? ` · ${t("{0} removals awaited review at the time", entry.pending_removals)}` : ""}
              </span>
              {repeats.length > 0 && <div className={styles.desc}>
                <Button variant="subtle" aria-expanded={expanded === index}
                  onClick={() => setExpanded(expanded === index ? undefined : index)}>
                  {expanded === index ? t("Hide details") : t("Show {0} earlier checks with the same result", repeats.length)}
                </Button>
                {expanded === index && repeats.map((run, i) => {
                  const time = new Date(run.timestamp * 1000);
                  return <div key={i}><time dateTime={time.toISOString()}>{time.toLocaleString(language)}</time> · {summary}</div>;
                })}
              </div>}
              {Boolean(entry.backup_directory || entry.pull_issues?.length || entry.conflicts.length) && <div className={styles.desc}>
                <Button variant="subtle" aria-expanded={expanded === index}
                  onClick={() => setExpanded(expanded === index ? undefined : index)}>
                  {t(expanded === index ? "Hide details" : "Show details")}
                </Button>
                {expanded === index && <>
                  {entry.backup_directory && <div>
                    <code>{entry.backup_directory}</code> <CopyAction value={entry.backup_directory} label={t("Copy path")} />
                  </div>}
                  {entry.pull_issues?.length ? <SyncPullIssues issues={entry.pull_issues} /> : null}
                  {entry.conflicts.map(item => <div key={JSON.stringify([item.device_id, item.agent, item.category, item.relative_path])}>
                    <code>{item.device_id} · {item.relative_path}</code> · {errorText(item.reason)}
                  </div>)}
                </>}
              </div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
