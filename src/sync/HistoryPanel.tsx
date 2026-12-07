import * as styles from "./SyncView.css";
import { Button } from "@mantine/core";
import { useEffect, useRef } from "react";
import { useLanguage } from "../i18n/i18n";
import type { RestoreHistory, SyncRollback } from "../tauri/protocol";

export function HistoryPanel({ history, error, rollback, onHistory, onRollback, onCancelRollback, disabled }: {
  history?: RestoreHistory;
  error?: string;
  rollback?: SyncRollback;
  onHistory: () => void;
  onRollback: (operation: string, plan?: string) => void;
  onCancelRollback: () => void;
  disabled: boolean;
}) {
  const { language, t, errorText } = useLanguage();
  const rollbackHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!rollback) return;
    rollbackHeading.current?.focus({ preventScroll: true });
    rollbackHeading.current?.scrollIntoView?.({ block: "nearest" });
  }, [rollback]);
  const rollbackOperation = rollback
    ? history?.operations.find(item => item.id === rollback.operation_id)
    : undefined;
  const rollbackLabel = rollbackOperation
    ? new Date(rollbackOperation.timestamp * 1000).toLocaleString(language)
    : rollback?.operation_id;
  const canConfirmRollback = Boolean(
    rollback && !rollback.changed.length && !rollback.errors.length
    && rollback.items.some(item => item.status === "remove_added" || item.status === "restore_backup"),
  );
  return (
    <section className="stage-card" aria-label={t("Restore history")}>
      <div className="stage-body">
        <div className="stage-header-row">
          <div className="stage-title-group"><h2>{t("Restore history")}</h2></div>
          <Button size="xs" variant="default" disabled={disabled} onClick={onHistory}>{t(history ? "Refresh history" : "Show history")}</Button>
        </div>
        {error && <p className={styles.syncChangeError} role="alert">{error}</p>}
        {history?.restored_at && <p className="view-subtitle">{t("Initial restore: {0}", new Date(history.restored_at * 1000).toLocaleString(language))}</p>}
        {history && (history.operations.length ? <ul className="mono-file-list restore-file-scroll">
          {history.operations.map(item => (
            <li key={item.id} className="restore-resume-item">
              <div>
                <strong>{new Date(item.timestamp * 1000).toLocaleString(language)}</strong>
                <div className="view-subtitle">{t("Files in operation: {0}", item.changes)} · {t("Can roll back: {0}", item.recoverable)}{Boolean(item.rolled_back) && ` · ${t("At previous state: {0}", item.rolled_back)}`}</div>
              </div>
              {item.recoverable > 0 && <Button size="xs" variant="default" disabled={disabled}
                onClick={() => onRollback(item.id)}>{t("Preview sync rollback")}</Button>}
            </li>
          ))}
        </ul> : <p className="view-subtitle">{t("No sync operations recorded.")}</p>)}
        {rollback && (
          <div className="verify-results">
            <div className="stage-header-row">
              <h3 tabIndex={-1} ref={rollbackHeading}>
                {rollback.changed.length
                  ? t("Sync rollback result · {0}", rollbackLabel ?? "")
                  : t("Sync rollback preview · {0}", rollbackLabel ?? "")}
              </h3>
              <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled} onClick={onCancelRollback}>
                {t("Close")}
              </Button>
            </div>
            {!!rollback.changed.length && <p role="status">{t("Files rolled back: {0}", rollback.changed.length)}</p>}
            <ul className="mono-file-list restore-file-scroll">
              {rollback.items.map(item => (
                <li key={item.path}>
                  <span className="mono item-preview-path">{item.path}</span>
                  <div className="view-subtitle">{t(rollback.changed.includes(item.path) ? "Rolled back" : {
                    already_rolled_back: "Already at the previous state",
                    remove_added: "Remove the added file",
                    restore_backup: "Restore the backup",
                    backup_unavailable: "Backup unavailable. File kept.",
                    changed_kept: "Changed since sync. File kept.",
                  }[item.status])}</div>
                </li>
              ))}
            </ul>
            {rollback.errors.map(error => <p key={error.id} role="alert">{error.id} · {errorText(error.reason)}</p>)}
            {canConfirmRollback && (
              <div className="stage-footer-actions">
                <Button size="xs" variant="subtle" disabled={disabled} onClick={onCancelRollback}>
                  {t("Cancel")}
                </Button>
                <Button size="xs" disabled={disabled} onClick={() => onRollback(rollback.operation_id, rollback.plan_id)}>
                  {t("Confirm sync rollback")}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
