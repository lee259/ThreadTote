import { useLanguage } from "../i18n/i18n";
import type { AutoSyncHistoryEntry } from "../tauri/protocol";
import * as styles from "../settings/SettingsModal.css";

const triggerLabels = {
  manual: "Manual sync",
  automatic: "Automatic sync",
  command_line: "Command line / hook",
  unknown: "Unknown sync source",
} as const;

export function SyncHistoryList({ entries }: { entries: AutoSyncHistoryEntry[] }) {
  const { t, language, errorText } = useLanguage();
  return (
    <div className={styles.card}>
      {entries.map((entry, index) => {
        const when = new Date(entry.timestamp * 1000);
        const summary = entry.error ? errorText(entry.error) : t(
          "Pushed +{0} ~{1} -{2}, pulled +{3} ~{4}.",
          entry.pushed_added,
          entry.pushed_updated,
          entry.pushed_removed,
          entry.pulled_new,
          entry.pulled_updated,
        );
        return (
          <div key={`${entry.timestamp}-${index}`} className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{summary}</span>
              <span className={styles.desc}>
                <time dateTime={when.toISOString()}>{when.toLocaleString(language, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}</time>
                {" · "}<span>{t(triggerLabels[entry.trigger ?? "unknown"] ?? triggerLabels.unknown)}</span>
                {entry.conflicts.length > 0 ? ` · ${t("{0} conflicts", entry.conflicts.length)}` : ""}
                {entry.pending_removals ? ` · ${t("{0} remote removals pending confirmation.", entry.pending_removals)}` : ""}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
