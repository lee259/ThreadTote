import { pill, surfaceIcon } from "../shared/appearance.css";
import styles from "./SyncView.module.css";
import { Alert, Button, CopyButton } from "@mantine/core";
import type { RefObject } from "react";
import { useLanguage } from "../i18n/i18n";
import { IconAlertTriangle, IconCheck, IconChevronDown, IconChevronRight, IconCopy } from "../shared/icons";
import type { SyncReport } from "../tauri/protocol";
import { SyncChanges } from "./SyncChanges";

export const warningAlertClasses = {
  root: styles.syncWarningBox,
  body: styles.syncWarningBody,
  icon: styles.syncWarningIcon,
  message: styles.syncWarningMessage,
};

export function SyncResult({ syncResult, syncHeading, backupOpen, onToggleBackup }: {
  syncResult: SyncReport;
  syncHeading: RefObject<HTMLHeadingElement | null>;
  backupOpen: boolean;
  onToggleBackup: () => void;
}) {
  const { t, errorText } = useLanguage();
  const hasResultIssues = Boolean(
    syncResult.verification_error || syncResult.verification?.failed.length || syncResult.errors?.length ||
    syncResult.sessions.some(item => item.action === "conflict" || item.action === "unmapped" || item.action === "target_ahead")
  );

  return (
    <>
      <div className="stage-header-row">
        <div className="stage-title-group">
          <span className={surfaceIcon({ shape: "status", tone: hasResultIssues ? "warning" : "success" })}>
            {hasResultIssues ? <IconAlertTriangle size={15} /> : <IconCheck size={15} />}
          </span>
          <h2 tabIndex={-1} ref={syncHeading}>{t("Session sync result")}</h2>
        </div>
        <span className={pill({ tone: syncResult.applied?.length ? "success" : "neutral" })}>{t("Sessions written: {0}.", syncResult.applied?.length ?? 0)}</span>
      </div>

      {syncResult.verification_error && (
        <Alert
          classNames={warningAlertClasses}
          icon={<IconAlertTriangle size={16} />}
          title={t("Could not complete verification")}
        >
          {errorText(syncResult.verification_error)}
        </Alert>
      )}

      {syncResult.verification && (
        <div className="verify-summary" role="status">{t("Codex readable: {0} · Verification failed: {1}", syncResult.verification.verified.length, syncResult.verification.failed.length)}</div>
      )}

      {syncResult.backup_directory && (
        <div className={styles.backupDisclosure}>
          <button
            type="button"
            className="disclosure-btn"
            aria-expanded={backupOpen}
            onClick={onToggleBackup}
          >
            {backupOpen ? (
              <IconChevronDown size={15} />
            ) : (
              <IconChevronRight size={15} />
            )}
            <span>{t("Backup folder")}</span>
          </button>
          {backupOpen && (
            <div className={styles.backupPathRow}>
              <code className="mono">{syncResult.backup_directory}</code>
              <CopyButton value={syncResult.backup_directory}>
                {({ copied, copy }) => (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    leftSection={
                      copied ? <IconCheck size={12} /> : <IconCopy size={12} />
                    }
                    onClick={copy}
                  >
                    {copied ? t("Copied") : t("Copy")}
                  </Button>
                )}
              </CopyButton>
            </div>
          )}
        </div>
      )}
      <SyncChanges report={syncResult} applied />
    </>
  );
}
