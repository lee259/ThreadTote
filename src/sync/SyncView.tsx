import { pill } from "../shared/appearance.css";
import * as styles from "./SyncView.css";
import * as stage from "../shared/MigrationStage.css";
import * as workbench from "../shared/Workbench.css";
import { useLanguage } from "../i18n/i18n";
import { Alert, Button, Checkbox, NativeSelect } from "@mantine/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { RouteCard } from "../shared/RouteCard";
import { pathName } from "../shared/format";
import {
  IconAlertTriangle,
  IconFolder,
  IconRefresh,
  IconRestore,
  IconSync,
  IconTerminal,
} from "../shared/icons";
import { SyncResult, warningAlertClasses } from "./SyncResult";
import { SyncChanges } from "./SyncChanges";
import { HistoryPanel } from "./HistoryPanel";
import type { RestoreHistory, RestoreReport, SyncOptions, SyncReport, SyncRollback } from "../tauri/protocol";

export interface SyncViewProps {
  modeNav?: ReactNode;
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
  historyError?: string;
  rollback?: SyncRollback;
  onHistory: () => void;
  onRollback: (operation: string, plan?: string) => void;
  onCancelRollback: () => void;
  codexBin?: string;
  disabled: boolean;
  dragging: boolean;
  onPickBundle: () => void;
  onPickDestination: () => void;
  onPickIdentity: () => void;
  onPickCodex: () => void;
  onOpenKeyModal: () => void;
  onPreview: () => void;
  onApply: () => void;
  onBackToRestore: () => void;
  onOpenRestoreFolder: () => void;
}

export function SyncView({
  modeNav,
  bundlePath,
  bundleEncrypted,
  identityPath,
  syncDestination,
  syncPreview,
  syncResult,
  syncError,
  workspaces, options, onOptionsChange, history, historyError, rollback, onHistory, onRollback, onCancelRollback,
  codexBin,
  disabled,
  dragging,
  onPickBundle,
  onPickDestination,
  onPickIdentity,
  onPickCodex,
  onOpenKeyModal,
  onPreview,
  onApply,
  onBackToRestore,
  onOpenRestoreFolder,
}: SyncViewProps) {
  const { t, errorText } = useLanguage();
  const [backupOpen, setBackupOpen] = useState(false);
  const syncHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    syncHeading.current?.focus({ preventScroll: true });
    syncHeading.current?.scrollIntoView?.({ block: "start" });
  }, [syncPreview, syncResult, syncError]);

  const previewErrorTitle = t("Preview needs refreshing");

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
  return (
    <section className="view-shell" aria-label={t("Update from bundle")}>
      <div className={workbench.workbench}>
        <div className={workbench.sidebar}>
          {modeNav}
          <aside className={styles.sidebarContent} aria-label={t("Restore tools")}>
            <div>
              <div className={workbench.sectionLabel}>{t("Restore tools")}</div>
              <div className={styles.sidebarNav}>
                <button type="button" className={workbench.navButton} disabled={disabled} onClick={onBackToRestore}>
                  <IconRestore size={14} className={workbench.navIcon} />
                  <span className={styles.sidebarActionLabel}>{t("Import bundle")}</span>
                </button>
                <button type="button" className={workbench.navButton} data-active="true" aria-current="page" disabled={disabled}>
                  <IconSync size={14} className={workbench.navIcon} />
                  <span className={styles.sidebarActionLabel}>{t("Update from bundle")}</span>
                </button>
                <button type="button" className={workbench.navButton} disabled={disabled} onClick={onOpenRestoreFolder}>
                  <IconFolder size={14} className={workbench.navIcon} />
                  <span className={styles.sidebarActionLabel}>{t("Open existing restore folder")}</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
        <div className={workbench.main}>
          <header className={workbench.mainHeader} data-tauri-drag-region>
            <div className={workbench.mainHeaderTop} data-tauri-drag-region>
              <div className={workbench.mainTitleGroup}>
                <h1 tabIndex={-1} className={workbench.mainTitle} ref={syncPreview || syncResult || syncError ? undefined : syncHeading}>
                  {t("Update from bundle")}
                </h1>
                <p className="view-subtitle">{t("Incremental update: merge newer sessions into an existing restore folder without overwriting conflicts (Codex & Claude Code).")}</p>
              </div>
            </div>
          </header>
          <div className={styles.body}>
            <div className={styles.content}>
              <RouteCard
                bundlePath={bundlePath}
                bundleEncrypted={bundleEncrypted}
                destinationLabel={t("Existing restore folder")}
                destinationPlaceholder={t("Choose a previously restored folder")}
                destinationPath={syncDestination}
                destinationKind="sync"
                identityPath={identityPath}
                disabled={disabled}
                dragging={dragging}
                onPickBundle={onPickBundle}
                onPickDestination={onPickDestination}
                onPickIdentity={onPickIdentity}
                onOpenKeyModal={onOpenKeyModal}
              />

              {syncDestination && (
                <div className={styles.syncOptionsStrip}>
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
                  <Checkbox size="xs" label={t("Also merge portable configuration into the isolated Codex home")}
                    checked={options.mergeConfiguration} disabled={disabled}
                    onChange={event => onOptionsChange({ ...options, mergeConfiguration: event.currentTarget.checked })} />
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

              {(syncPreview || syncResult || syncError) && <div className="stage-card">
                <div className="stage-body">
                  {syncError ? (
                    <Alert
                      aria-label={previewErrorTitle}
                      classNames={warningAlertClasses}
                      icon={<IconAlertTriangle size={16} />}
                    >
                      <h2 className={styles.syncWarningTitle} tabIndex={-1} ref={syncHeading}>{previewErrorTitle}</h2>
                      {syncError}
                    </Alert>
                  ) : syncPreview ? (
                    <>
                      <div className={styles.syncStageSummary}>
                        <div className="stage-title-group">
                          <h2 tabIndex={-1} ref={syncHeading}>{t("Session sync preview")}</h2>
                          <span className="view-subtitle tabular">{t("Sessions: {0} · To write: {1}", previewSessions.length, syncNewCount + syncUpdateCount)}</span>
                        </div>
                        <div className="metric-pills">
                          {syncNewCount > 0 && (
                            <span className={pill()}>{t("New: {0}", syncNewCount)}</span>
                          )}
                          {syncUpdateCount > 0 && (
                            <span className={pill()}>{t("Updates: {0}", syncUpdateCount)}</span>
                          )}
                          {syncAttentionCount > 0 && (
                            <span className={pill({ tone: "warning" })}>{t("Needs attention: {0}", syncAttentionCount)}</span>
                          )}
                          {syncUnchangedCount > 0 && (
                            <span className={pill()}>{t("Already synced: {0}", syncUnchangedCount)}</span>
                          )}
                        </div>
                      </div>

                      <SyncChanges report={syncPreview} applied={false} />

                      {!canWriteSync && (
                        <p className="view-subtitle">{t("No sessions need to be written.")}</p>
                      )}
                    </>
                  ) : syncResult ? (
                    <SyncResult
                      syncResult={syncResult}
                      syncHeading={syncHeading}
                      backupOpen={backupOpen}
                      onToggleBackup={() => setBackupOpen(prev => !prev)}
                    />
                  ) : null}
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
                              {error && <p className={styles.syncChangeError} role="alert">{errorText(error.reason)}</p>}
                              <details className={stage.detail}><summary className={stage.disclosure}>{t("View configuration")}</summary><pre className="item-preview-text">{item.preview}</pre></details>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}
                </div>
              </div>}
              {syncDestination && <HistoryPanel history={history} error={historyError} rollback={rollback} onHistory={onHistory}
                onRollback={onRollback} onCancelRollback={onCancelRollback} disabled={disabled} />}
            </div>
          </div>
        </div>
      </div>
      <footer className="stage-footer">
        <div className={workbench.footerContent}>
          <div>
            {syncPreview && canWriteSync ? <p className={stage.metadata}>
              {t("Close any Codex instance using this folder before confirming.")}
            </p> : !syncPreview && !syncResult && !canPreview && <p className={stage.metadata}>
              {!bundlePath && !syncDestination ? t("Choose a bundle and an existing restore folder to preview changes.")
                : !bundlePath ? t("Select a .zip or .age migration bundle")
                  : bundleEncrypted && !identityPath ? t("Select the matching private key to preview.")
                    : t("Choose a previously restored folder")}
            </p>}
          </div>
          <div className={workbench.footerActions}>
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
