import { Button } from "@mantine/core";
import { SyncHistoryList } from "../sync/SyncHistoryList";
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
  const { t, errorText } = useLanguage();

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
                    {t("From {0} · {1}", conflict.device_id, errorText(conflict.reason))}
                  </span>
                </div>
                <div className={styles.actionRow}>
                  <Button
                    size="compact-xs"
                    variant="default"
                    disabled={disabled}
                    onClick={() => onResolveConflict(conflict, "keep_local")}
                  >
                    {t(conflict.local_missing ? "Keep deleted" : "Keep local")}
                  </Button>
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="orange"
                    disabled={disabled}
                    onClick={() => onResolveConflict(conflict, "use_remote")}
                  >
                    {t(conflict.local_missing ? "Restore remote copy" : "Use remote")}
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
          <SyncHistoryList entries={history.slice(0, 4)} />
        </div>
      )}
    </>
  );
}
