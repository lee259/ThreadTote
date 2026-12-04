import "./sync.css";
import { useLanguage } from "../i18n/i18n";
import { Button, Checkbox, CopyButton, NativeSelect } from "@mantine/core";
import { type RefObject, useState } from "react";
import { RouteCard } from "../shared/RouteCard";
import { parseSessionPath, pathName } from "../shared/format";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconRefresh,
  IconSync,
  IconTerminal,
} from "../shared/icons";
import { HistoryPanel } from "./HistoryPanel";
import type { RestoreHistory, RestoreReport, SyncOptions, SyncReport, SyncRollback } from "../tauri/protocol";

const SYNC_LABELS: Record<SyncReport["sessions"][number]["action"], string> = {
  new: "New session",
  fast_forward: "Update session",
  unchanged: "Already synced",
  target_ahead: "Destination is ahead",
  conflict: "Conflict, destination kept",
  unmapped: "Could not map work directory",
};

const SYNC_ORDER = [
  "conflict",
  "unmapped",
  "target_ahead",
  "new",
  "fast_forward",
  "unchanged",
] as const;

export interface SyncViewProps {
  bundlePath: string;
  bundleEncrypted: boolean;
  identityPath: string;
  syncDestination: string;
  syncPreview?: SyncReport;
  syncResult?: SyncReport;
  syncError?: string;
  workspaces?: RestoreReport["workspaces"];
  options: SyncOptions;
  onOptionsChange: (options: SyncOptions) => void;
  history?: RestoreHistory;
  rollback?: SyncRollback;
  onHistory: () => void;
  onRollback: (operation: string, plan?: string) => void;
  codexBin?: string;
  syncHeading: RefObject<HTMLHeadingElement | null>;
  disabled: boolean;
  onPickBundle: () => void;
  onPickDestination: () => void;
  onPickIdentity: () => void;
  onPickCodex: () => void;
  onOpenKeyModal: () => void;
  onPreview: () => void;
  onApply: () => void;
}

function SyncChanges({ report, applied }: { report: SyncReport; applied: boolean }) {
  const { t, errorText } = useLanguage();
  const written = new Set(report.applied);
  const writeErrors = new Map(report.errors?.map(error => [error.id, error.reason]));
  const readErrors = new Map(report.verification?.failed.map(error => [error.id, error.reason]));
  const readable = new Set(report.verification?.verified.map(item => item.id));
  const rows = SYNC_ORDER.flatMap(action =>
    report.sessions.filter(session => session.action === action),
  );

  if (rows.length === 0) {
    return <p className="view-subtitle">{t("This bundle has no sessions.")}</p>;
  }

  return (
    <ul className="sync-changes" aria-label={t("Session changes list")}>
      {rows.map(session => {
        const parsed = parseSessionPath(session.path, session.id);
        const writes = session.action === "new" || session.action === "fast_forward";
        const writeError = writeErrors.get(session.id);
        const readError = readErrors.get(session.id);
        const didWrite = written.has(session.id);
        const label =
          applied && writes
            ? didWrite
              ? t("Written")
              : t("Write failed")
            : t(SYNC_LABELS[session.action]);
        const attention = session.action === "conflict" || session.action === "unmapped" || session.action === "target_ahead";
        const tone = applied && writes ? (didWrite ? "success" : "danger") : attention ? "warning" : "neutral";

        return (
          <li key={session.id} className="sync-change">
            <div className="sync-change-main" title={session.path}>
              <div className="sync-change-file">
                <span className="sync-change-name tabular">{parsed.title}</span>
                {parsed.shortId && (
                  <span className="sync-change-id mono">{parsed.shortId}</span>
                )}
              </div>
              <span className="sync-change-path mono">{session.path}</span>
            </div>
            <div className="sync-change-status">
              <span
                className="pill"
                data-tone={tone}
              >
                {label}
              </span>
              {readable.has(session.id) && <span className="pill" data-tone="success">{t("Codex readable")}</span>}
              {readError && <span className="pill" data-tone="danger">{t("Verification failed")}</span>}
            </div>
            {writeError && <span className="sync-change-error">{errorText(writeError)}</span>}
            {readError && <span className="sync-change-error">{errorText(readError)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function SyncView({
  bundlePath,
  bundleEncrypted,
  identityPath,
  syncDestination,
  syncPreview,
  syncResult,
  syncError,
  workspaces, options, onOptionsChange, history, rollback, onHistory, onRollback,
  codexBin,
  syncHeading,
  disabled,
  onPickBundle,
  onPickDestination,
  onPickIdentity,
  onPickCodex,
  onOpenKeyModal,
  onPreview,
  onApply,
}: SyncViewProps) {
  const { t, errorText } = useLanguage();
  const [backupOpen, setBackupOpen] = useState(false);

  const previewSessions = syncPreview?.sessions ?? [];
  const syncNewCount = previewSessions.filter(item => item.action === "new").length;
  const syncUpdateCount = previewSessions.filter(item => item.action === "fast_forward").length;
  const syncUnchangedCount = previewSessions.filter(item => item.action === "unchanged").length;
  const syncAttentionCount = previewSessions.filter(
    item =>
      item.action === "conflict" ||
      item.action === "unmapped" ||
      item.action === "target_ahead",
  ).length;
  const canWriteSync = syncNewCount + syncUpdateCount > 0 || syncPreview?.configuration?.some(item => item.status === "create");
  const canPreview =
    Boolean(bundlePath) &&
    Boolean(syncDestination) &&
    (!bundleEncrypted || Boolean(identityPath));

  const showConfirmAction = Boolean(syncPreview && (canWriteSync || syncUnchangedCount > 0));
  const configuration = (syncPreview ?? syncResult)?.configuration;
  const hasResultIssues = Boolean(syncResult && (
    syncResult.verification_error || syncResult.verification?.failed.length || syncResult.errors?.length ||
    syncResult.sessions.some(item => item.action === "conflict" || item.action === "unmapped" || item.action === "target_ahead")
  ));

  return (
    <section className="view-shell" aria-label={t("Sync Codex sessions")}>
      <header className="view-head">
        <div className="view-head-copy">
          <h1>{t("Sync Codex sessions")}</h1>
          <p className="view-subtitle">{t("Apply newer sessions to an existing restore folder. Updated files are backed up and can be verified.")}</p>
        </div>
      </header>

      <div className="flow-scroll">
        <div className="flow-container">
          <RouteCard
            bundlePath={bundlePath}
            bundleEncrypted={bundleEncrypted}
            destinationLabel={t("Existing restore folder")}
            destinationPlaceholder={t("Choose a previously restored folder")}
            destinationPath={syncDestination}
            destinationKind="sync"
            identityPath={identityPath}
            disabled={disabled}
            onPickBundle={onPickBundle}
            onPickDestination={onPickDestination}
            onPickIdentity={onPickIdentity}
            onOpenKeyModal={onOpenKeyModal}
          />

          {syncDestination && (
            <div className="stage-card">
              <div className="stage-body">
                {!!workspaces?.length && <NativeSelect label={t("Workspace to sync")}
                  data={[{ value: "all", label: t("All workspaces") }, ...workspaces.map((item, index) => ({
                    value: String(index), label: `${pathName(item.source)} · ${item.source}`,
                  }))]}
                  value={options.workspace === undefined ? "all" : String(options.workspace)}
                  onChange={event => {
                    const value = event.currentTarget.value;
                    onOptionsChange({ ...options, workspace: value === "all" ? undefined : Number(value) });
                  }}
                  disabled={disabled} />}
                <Checkbox label={t("Also merge portable configuration into the isolated Codex home")}
                  checked={options.mergeConfiguration} disabled={disabled}
                  onChange={event => onOptionsChange({ ...options, mergeConfiguration: event.currentTarget.checked })} />
              </div>
            </div>
          )}

          {(syncPreview || syncResult || codexBin) && (
            <div className="cli-strip">
              <div className="cli-strip-info">
                <IconTerminal size={14} />
                <span>{t("Codex CLI for verification")}</span>
                {codexBin ? (
                  <code className="mono" title={codexBin}>
                    {codexBin}
                  </code>
                ) : (
                  <span className="view-subtitle">{t("The local executable is detected automatically.")}</span>
                )}
              </div>
              <Button size="xs" variant="default" disabled={disabled} onClick={onPickCodex}>{t("Choose Codex CLI")}</Button>
            </div>
          )}

          <div className="stage-card">
            <div className="stage-body">
              {syncError ? (
                <div className="sync-warning-box" role="alert">
                  <div className="sync-warning-head">
                    <IconAlertTriangle size={17} />
                    <h2 tabIndex={-1} ref={syncHeading}>{t("Preview needs refreshing")}</h2>
                  </div>
                  <p className="sync-warning-text">{syncError}</p>
                </div>
              ) : syncPreview ? (
                <>
                  <div className="sync-stage-summary">
                    <div className="stage-title-group">
                      <h2 tabIndex={-1} ref={syncHeading}>{t("Session sync preview")}</h2>
                      <span className="view-subtitle tabular">{t("Sessions: {0} · To write: {1}", previewSessions.length, syncNewCount + syncUpdateCount)}</span>
                    </div>
                    <div className="metric-pills">
                      {syncNewCount > 0 && (
                        <span className="pill" data-tone="neutral">{t("New: {0}", syncNewCount)}</span>
                      )}
                      {syncUpdateCount > 0 && (
                        <span className="pill" data-tone="neutral">{t("Updates: {0}", syncUpdateCount)}</span>
                      )}
                      {syncAttentionCount > 0 && (
                        <span className="pill" data-tone="warning">{t("Needs attention: {0}", syncAttentionCount)}</span>
                      )}
                      {syncUnchangedCount > 0 && (
                        <span className="pill" data-tone="neutral">{t("Already synced: {0}", syncUnchangedCount)}</span>
                      )}
                    </div>
                  </div>

                  <SyncChanges report={syncPreview} applied={false} />

                  {!canWriteSync && (
                    <p className="view-subtitle">{t("No sessions need to be written.")}</p>
                  )}
                </>
              ) : syncResult ? (
                <>
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <span className="status-badge-icon" data-tone={hasResultIssues ? "warning" : "success"}>
                        {hasResultIssues ? <IconAlertTriangle size={15} /> : <IconCheck size={15} />}
                      </span>
                      <h2 tabIndex={-1} ref={syncHeading}>{t("Session sync result")}</h2>
                    </div>
                    <span className="pill" data-tone={syncResult.applied?.length ? "success" : "neutral"}>{t("Sessions written: {0}.", syncResult.applied?.length ?? 0)}</span>
                  </div>

                  {syncResult.verification_error && (
                    <div className="sync-warning-box" role="alert">
                      <div className="sync-warning-head">
                        <IconAlertTriangle size={16} />
                        <strong>{t("Could not complete verification")}</strong>
                      </div>
                      <p className="sync-warning-text">{errorText(syncResult.verification_error)}</p>
                    </div>
                  )}

                  {syncResult.verification && (
                    <div className="verify-summary" role="status">{t("Codex readable: {0} · Verification failed: {1}", syncResult.verification.verified.length, syncResult.verification.failed.length)}</div>
                  )}

                  {syncResult.backup_directory && (
                    <div className="backup-disclosure">
                      <button
                        type="button"
                        className="disclosure-btn"
                        aria-expanded={backupOpen}
                        onClick={() => setBackupOpen(prev => !prev)}
                      >
                        {backupOpen ? (
                          <IconChevronDown size={15} />
                        ) : (
                          <IconChevronRight size={15} />
                        )}
                        <span>{t("Backup folder")}</span>
                      </button>
                      {backupOpen && (
                        <div className="backup-path-row">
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
              ) : (
                <div className="stage-empty-body">
                  <span className="stage-empty-icon">
                    <IconSync size={22} />
                  </span>
                  <div className="stage-empty-copy">
                    <h2>{t("Session changes")}</h2>
                    <p>{t("Choose a bundle and an existing restore folder to preview changes.")}</p>
                  </div>
                </div>
              )}
              {!!configuration?.length && (
                <section className="verify-panel">
                  <h3>{t("Configuration merge")}</h3>
                  {!!syncResult?.configuration_applied?.length && <p>{t("Configuration files changed: {0}", syncResult.configuration_applied.length)}</p>}
                  <ul className="mono-file-list restore-file-scroll">
                    {configuration.map(item => {
                      const error = syncResult?.errors?.find(entry => entry.id === item.path);
                      const written = syncResult?.configuration_applied?.includes(item.path);
                      return (
                        <li key={item.path}>
                          <span className="mono item-preview-path">{item.path}</span>
                          <p className="view-subtitle">{t({
                            create: written ? "Written" : error ? "Write failed" : "Will activate",
                            unchanged: "Already present",
                            conflict_skipped: "Conflict. Existing file kept.",
                          }[item.status])}</p>
                          {error && <p className="sync-change-error" role="alert">{errorText(error.reason)}</p>}
                          <details><summary>{t("View configuration")}</summary><pre className="item-preview-text">{item.preview}</pre></details>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}
            </div>
          </div>
          {syncDestination && <HistoryPanel history={history} rollback={rollback} onHistory={onHistory}
            onRollback={onRollback} disabled={disabled} />}
        </div>
      </div>
      <footer className="stage-footer">
        <div className="stage-footer-content">
          {syncPreview && canWriteSync && (
            <span className="stage-footer-note">
              {t("Close any Codex instance using this folder before confirming.")}
            </span>
          )}
          <div className="stage-footer-actions">
            {showConfirmAction ? (
              <>
                <Button
                  variant="subtle"
                  leftSection={<IconRefresh size={14} />}
                  disabled={disabled}
                  onClick={onPreview}
                >{t("Refresh preview")}</Button>
                <Button disabled={disabled} onClick={onApply}>
                  {canWriteSync ? t("Confirm sync") : t("Verify existing sessions")}
                </Button>
              </>
            ) : (
              <Button variant={syncResult ? "default" : "filled"} disabled={disabled || !canPreview} onClick={onPreview}>
                {syncError || syncResult || syncPreview ? t("Refresh preview") : t("Preview sync")}
              </Button>
            )}
          </div>
        </div>
      </footer>
    </section>
  );
}
