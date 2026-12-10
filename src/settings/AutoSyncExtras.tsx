import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import type {
  AutoSyncConflict,
  AutoSyncConflictResolution,
  AutoSyncHistoryEntry,
} from "../tauri/protocol";
import * as styles from "./SettingsModal.css";

interface AutoSyncExtrasProps {
  disabled: boolean;
  history: AutoSyncHistoryEntry[];
  pendingConflicts: AutoSyncConflict[];
  onResolveConflict: (conflict: AutoSyncConflict, resolution: AutoSyncConflictResolution) => void;
}

export function AutoSyncExtras({
  disabled,
  history,
  pendingConflicts,
  onResolveConflict,
}: AutoSyncExtrasProps) {
  const { t, language } = useLanguage();

  return (
    <>
      {pendingConflicts.length > 0 && (
        <div className={styles.groupSection}>
          <h2 className={styles.groupTitle}>{t("Pending conflicts ({0})", pendingConflicts.length)}</h2>
          <div className={styles.card}>
            {pendingConflicts.map(conflict => (
              <div
                key={`${conflict.device_id}:${conflict.agent}:${conflict.category}:${conflict.relative_path}`}
                className={styles.settingRow}
              >
                <div className={styles.settingCopy}>
                  <span className={`${styles.label} mono`}>{conflict.relative_path}</span>
                  <span className={styles.desc}>
                    {t("From {0} · {1}", conflict.device_id, conflict.reason)}
                  </span>
                </div>
                <div className={styles.actionRow}>
                  <Button
                    size="compact-xs"
                    variant="default"
                    disabled={disabled}
                    onClick={() => onResolveConflict(conflict, "keep_local")}
                  >
                    {t("Keep local")}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="orange"
                    disabled={disabled}
                    onClick={() => onResolveConflict(conflict, "use_remote")}
                  >
                    {t("Use remote")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {history.length > 0 && (
        <div className={styles.groupSection}>
          <h2 className={styles.groupTitle}>{t("Recent sync runs")}</h2>
          <div className={styles.card}>
            {history.slice(0, 4).map((entry, index) => {
              const when = new Date(entry.timestamp * 1000).toLocaleString(language, {
                dateStyle: "short",
                timeStyle: "short",
              });
              const summary = t(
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
                      {when} · {entry.device_id}
                      {entry.conflicts.length > 0 ? ` · ${t("{0} conflicts", entry.conflicts.length)}` : ""}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
}
