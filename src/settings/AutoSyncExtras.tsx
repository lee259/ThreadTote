import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import type {
  AutoSyncConflict,
  AutoSyncConflictResolution,
  AutoSyncHistoryEntry,
  AutoSyncSchedulerStatus,
} from "../tauri/protocol";
import * as styles from "./SettingsModal.css";

interface AutoSyncExtrasProps {
  disabled: boolean;
  scheduler?: AutoSyncSchedulerStatus;
  history: AutoSyncHistoryEntry[];
  pendingConflicts: AutoSyncConflict[];
  onInstallScheduler: () => void;
  onUninstallScheduler: () => void;
  onResolveConflict: (conflict: AutoSyncConflict, resolution: AutoSyncConflictResolution) => void;
}

export function AutoSyncExtras({
  disabled,
  scheduler,
  history,
  pendingConflicts,
  onInstallScheduler,
  onUninstallScheduler,
  onResolveConflict,
}: AutoSyncExtrasProps) {
  const { t, language } = useLanguage();

  return (
    <>
      {scheduler?.supported && (
        <div className={styles.groupSection}>
          <h2 className={styles.groupTitle}>{t("Background service")}</h2>
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <span className={styles.label}>
                  {scheduler.installed
                    ? t("OS background scheduler active ({0})", scheduler.backend)
                    : t("Run sync when app is closed")}
                </span>
                <span className={styles.desc}>
                  {scheduler.installed
                    ? t("Scheduled via {0}. Re-install after changing the schedule.", scheduler.backend)
                    : t("Install a native {0} task using the threadtote CLI so sync keeps running in the background.", scheduler.backend)}
                </span>
              </div>
              <div className={styles.actionRow}>
                <Button size="xs" variant="default" disabled={disabled} onClick={onInstallScheduler}>
                  {scheduler.installed ? t("Update task") : t("Install task")}
                </Button>
                {scheduler.installed && (
                  <Button size="xs" variant="subtle" color="red" disabled={disabled} onClick={onUninstallScheduler}>
                    {t("Remove")}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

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
            {history.slice(0, 6).map((entry, index) => {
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
