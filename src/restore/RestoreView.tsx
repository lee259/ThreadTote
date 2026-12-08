import { inlineNote, pill, surfaceIcon } from "../shared/appearance.css";
import * as styles from "./RestoreView.css";
import { ClaudeProfile, ConfigurationPanel, LinkedCheckout, ReferenceList } from "./RestoreDetails";
import { CopyCommand, MemoryPanel, SessionVerificationPanel, VerificationList } from "./RestoreVerification";
import { DependencyPanel } from "./DependencyPanel";
import { useLanguage } from "../i18n/i18n";
import { Button, Progress } from "@mantine/core";
import { type ReactNode, useEffect, useRef } from "react";
import { ProviderRestoreList } from "./ProviderRestoreList";
import { RestoreSetup } from "./RestoreSetup";
import * as stage from "../shared/MigrationStage.css";
import * as workbench from "../shared/Workbench.css";
import { pathName } from "../shared/format";
import { agentName } from "../shared/agents";
import {
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconChevronRight,
  IconFolder,
  IconInfo,
  IconRefresh,
  IconRestore,
  IconSync,
} from "../shared/icons";
import type { ReconnectionCheck, ConfigurationAction, ConfigurationPlan, MemoryVerification, RestoreProgress, RestoreReport, SessionVerification } from "../tauri/protocol";

export interface RestoreViewProps {
  modeNav?: ReactNode;
  paths: { bundle: string; identity: string; destination: string; project: string };
  bundleEncrypted: boolean;
  dragging: boolean;
  restorePreview?: RestoreReport;
  restoreOperation?: { progress?: RestoreProgress };
  restoreError?: string;
  restored?: RestoreReport;
  configuration?: ConfigurationPlan;
  sessionCheck?: SessionVerification;
  sessionCheckError?: string;
  memoryCheck?: MemoryVerification;
  reconnection?: ReconnectionCheck;
  onCheckReconnection: () => void;
  codexBin?: string;
  disabled: boolean;
  onPickBundle: () => void;
  onPickDestination: () => void;
  onPickProject: () => void;
  onClearProject: () => void;
  onPickIdentity: () => void;
  onPickCodex: () => void;
  onOpenKeyModal: () => void;
  onOpenRestoreFolder: () => void;
  onOpenSync: () => void;
  onOpenProvider: (destination: string) => void;
  onBackToCombined?: () => void;
  onPreview: () => void;
  onConfirm: () => void;
  onOpenProject: (index?: number) => void;
  onRelink: (source: string) => void;
  onConfiguration: (action: ConfigurationAction, plan?: string) => void;
  onVerify: () => void;
  onVerifyMemories: () => void;
  onReset: () => void;
  onRestoreAnother: () => void;
}

export function RestoreView({
  modeNav,
  paths,
  bundleEncrypted,
  dragging,
  restorePreview,
  restoreOperation,
  restoreError,
  restored,
  configuration,
  sessionCheck,
  sessionCheckError,
  memoryCheck,
  reconnection,
  onCheckReconnection,
  codexBin,
  disabled,
  onPickBundle,
  onPickDestination,
  onPickProject,
  onClearProject,
  onPickIdentity,
  onPickCodex,
  onOpenKeyModal,
  onOpenRestoreFolder,
  onOpenSync,
  onOpenProvider,
  onBackToCombined,
  onPreview,
  onConfirm,
  onOpenProject,
  onRelink,
  onConfiguration,
  onVerify,
  onVerifyMemories,
  onReset,
  onRestoreAnother,
}: RestoreViewProps) {
  const { t } = useLanguage();
  const restoreHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    restoreHeading.current?.focus({ preventScroll: true });
    restoreHeading.current?.scrollIntoView?.({ block: "start" });
  }, [restorePreview, restored, restoreError]);

  const canPreview =
    Boolean(paths.bundle) &&
    Boolean(paths.destination) &&
    (!bundleEncrypted || Boolean(paths.identity));
  const report = restored ?? restorePreview;
  const isClaude = report?.agent === "claude-code";
  const isCombined = Boolean(report?.providers);
  const needsVerification = Boolean(!isClaude && restored?.native_candidates?.length && !sessionCheck);
  const claudeResume = restored?.claude_sessions?.filter(item => item.resume_command) ?? [];

  return (
    <section className="view-shell" aria-label={t("Restore bundle")}>
      <div className={workbench.workbench}>
        <div className={workbench.sidebar}>
          {modeNav}
          <aside className={styles.sidebarContent} aria-label={t(restorePreview ? "Restore folder" : "Restore tools")}>
            {report && (
              <dl className={styles.previewRoute}>
                {paths.bundle && (
                  <div className={styles.routeItem}>
                    <dt>{t("Migration bundle")}</dt>
                    <dd className={styles.routeValue} title={paths.bundle}>{pathName(paths.bundle)}</dd>
                  </div>
                )}
                <div className={styles.routeItem}>
                  <dt>{t("Restore folder")}</dt>
                  <dd className={styles.routeValue + " mono"}>{report.destination}</dd>
                </div>
              </dl>
            )}
            {!restorePreview && (
              <div>
                <div className={workbench.sectionLabel}>{t("Restore tools")}</div>
                <div className={styles.secondaryActions}>
                  <button type="button" className={workbench.navButton} data-active="true" aria-current="page" disabled={disabled}>
                    <IconRestore size={14} className={workbench.navIcon} />
                    <span className={styles.sidebarActionLabel}>{t("Import bundle")}</span>
                  </button>
                  <button type="button" className={workbench.navButton} disabled={disabled} onClick={onOpenSync}>
                    <IconSync size={14} className={workbench.navIcon} />
                    <span className={styles.sidebarActionLabel}>{t("Sync sessions")}</span>
                  </button>
                  <button type="button" className={workbench.navButton} disabled={disabled} onClick={onOpenRestoreFolder}>
                    <IconFolder size={14} className={workbench.navIcon} />
                    <span className={styles.sidebarActionLabel}>{t("Open existing restore folder")}</span>
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
        <div className={workbench.main}>
          <header className={workbench.mainHeader} data-tauri-drag-region>
            <div className={workbench.mainHeaderTop} data-tauri-drag-region>
              <div className="stage-title-group">
                {restorePreview ? (
                  <>
                    <h2 className={workbench.mainTitle} tabIndex={-1} ref={restoreHeading}>{t("Restore preview")}</h2>
                    <span className={pill()}>{isCombined ? t("Combined bundle") : isClaude ? "Claude Code" : "Codex"}</span>
                    {!isCombined && <span className={pill()}>{t("Files: {0}", restorePreview.selected_files.length)}</span>}
                  </>
                ) : restored ? (
                  <>
                    <span className={surfaceIcon({ shape: "status", tone: "success" })}><IconCheck size={15} /></span>
                    <h2 className={workbench.mainTitle} tabIndex={-1} ref={restoreHeading}>{t("Restore complete")}</h2>
                  </>
                ) : (
                  <div>
                    <h1 className={workbench.mainTitle} tabIndex={-1} ref={restoreError ? undefined : restoreHeading}>{t("Move in")}</h1>
                    <p className="view-subtitle">{t("Full restore into a new empty folder (best for first-time setup on a new computer).")}</p>
                  </div>
                )}
              </div>
              {restored && (
                <Button size="xs" variant="subtle" color="gray" disabled={disabled} onClick={onBackToCombined ?? onRestoreAnother}>
                  {onBackToCombined ? t("Back to combined restore") : t("Restore another bundle")}
                </Button>
              )}
            </div>
          </header>
          <div className={styles.body}>
            {restoreOperation ? (
              <RestoreProgressPanel progress={restoreOperation.progress} />
            ) : !restored && !restorePreview && (
              <div className={styles.content}>
                <RestoreSetup
                  paths={paths} bundleEncrypted={bundleEncrypted} disabled={disabled} dragging={dragging}
                  onPickBundle={onPickBundle} onPickDestination={onPickDestination} onPickIdentity={onPickIdentity}
                  onOpenKeyModal={onOpenKeyModal} onPickProject={onPickProject} onClearProject={onClearProject}
                />
              </div>
            )}
            {restoreError ? (
              <div className={styles.content} role="alert">
                <div className={inlineNote({ tone: "warning" })}>
                  <IconAlertTriangle size={17} />
                  <div className={styles.restoreErrorCopy}>
                    <h2 tabIndex={-1} ref={restoreHeading}>{t("Restore needs attention")}</h2>
                    <p>{restoreError}</p>
                  </div>
                </div>
              </div>
            ) : restorePreview ? (
              <div className={styles.content}>
                  {restorePreview.providers ? <ProviderRestoreList providers={restorePreview.providers} /> : <>
                  {restorePreview.linked_checkout && <LinkedCheckout checkout={restorePreview.linked_checkout} />}
                  <ClaudeProfile profile={restorePreview.claude_profile} restored={false} />

                  {(restorePreview.native_candidates?.length || restorePreview.archive_only?.length) ? (
                    <div className="verify-results">
                      {Boolean(restorePreview.native_candidates?.length) && (
                        <p className="view-subtitle">{t(isClaude
                          ? "Mapped sessions: {0}. Resume them in Claude Code after restoring."
                          : "Mapped sessions: {0}. You can verify them with Codex after restoring.", restorePreview.native_candidates?.length)}</p>
                      )}
                      <VerificationList
                        label={t("Will be archived only")}
                        tone="warning"
                        values={restorePreview.archive_only ?? []}
                      />
                    </div>
                  ) : null}

                  {!!restorePreview.workspaces?.length && (
                    <VerificationList label={t("Workspace destinations")}
                      values={restorePreview.workspaces.map(workspace => `${workspace.source} → ${workspace.destination}`)} />
                  )}
                  <ReferenceList references={restorePreview.references ?? []} onRelink={onRelink} disabled={disabled} />
                  {restorePreview.dependencies && <DependencyPanel agent={restorePreview.agent} checklist={restorePreview.dependencies} disabled={disabled} />}
                  <MemoryPanel stores={restorePreview.memory_stores ?? []} disabled={disabled} />
                  {restorePreview.selected_files.length > 0 ? (
                    <details className={stage.detail}>
                      <summary className={stage.disclosure}><IconChevronRight size={14} className={stage.disclosureIcon} />{t("Files in the bundle ({0})", restorePreview.selected_files.length)}</summary>
                      <ul
                        className="mono-file-list restore-file-scroll"
                        aria-label={t("Files in the bundle")}
                      >
                        {restorePreview.selected_files.map(file => (
                          <li key={file} className="mono">
                            {file}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <div className={inlineNote()}>
                      <IconInfo size={15} />
                      <span>{t("Bundle checked. Ready to restore to the selected folder.")}</span>
                    </div>
                  )}
                  </>}
              </div>
            ) : restored ? (
              <div className={styles.content}>
                  {restored.providers ? (
                    <ProviderRestoreList providers={restored.providers} disabled={disabled} onOpen={onOpenProvider} />
                  ) : <>
                  <div className="metric-pills">
                    <span className={pill()}>{isCombined ? t("Combined bundle") : isClaude ? "Claude Code" : "Codex"}</span>
                    <span className={pill({ tone: "success" })}>{t("Files restored: {0}", restored.selected_files.length)}</span>
                    {!isClaude && !sessionCheck && restored.native_candidates?.length ? (
                      <span className={pill()}>{t("Awaiting verification: {0}", restored.native_candidates.length)}</span>
                    ) : null}
                    {restored.archive_only?.length ? (
                      <span className={pill()}>{t("Archived originals: {0}", restored.archive_only.length)}</span>
                    ) : null}
                    {restored.skills_need_link?.length ? (
                      <span className={pill({ tone: "warning" })}>{t("Skill links needed: {0}", restored.skills_need_link.length)}</span>
                    ) : null}
                  </div>

                  {restored.skills_need_link?.length ? (
                    <div className={inlineNote({ tone: "warning" })}>
                      <IconAlertTriangle size={15} />
                      <span>{t("Skills that need links: {0}", restored.skills_need_link.join("、"))}</span>
                    </div>
                  ) : null}

                  {isClaude && claudeResume.length > 0 && (
                    <section className="verify-panel" aria-label={t("Resume in Claude Code")}>
                      <div className={styles.verifyPanelHead}>
                        <div>
                          <h3>{t("Resume in Claude Code")}</h3>
                          <p className="view-subtitle">{t("Run a resume command in your terminal and sign in to Claude Code if prompted.")}</p>
                        </div>
                      </div>
                      <ul className="mono-file-list restore-file-scroll">
                        {claudeResume.map(item => (
                          <li key={item.id} className="restore-resume-item">
                            <div className={styles.restoreSessionMeta}>
                              <strong>{pathName(item.cwd ?? "")}</strong>
                              <span className="mono item-preview-path">{item.id}</span>
                            </div>
                            <CopyCommand primary command={item.resume_command!} label={t("Copy resume command")}
                              ariaLabel={t("Copy resume command for {0}", item.id)} />
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  {!isClaude && restored.native_candidates?.length ? (
                    <SessionVerificationPanel
                      sessionCheck={sessionCheck}
                      sessionCheckError={sessionCheckError}
                      codexBin={codexBin}
                      disabled={disabled}
                      onPickCodex={onPickCodex}
                      onVerify={onVerify}
                    />
                  ) : null}
                  {restored.linked_checkout && <LinkedCheckout checkout={restored.linked_checkout} />}
                  <ClaudeProfile profile={restored.claude_profile} restored />
                  {!sessionCheck && (
                    <VerificationList label={t("Archived only")} tone="neutral" values={restored.archive_only ?? []} />
                  )}

                  <MemoryPanel stores={restored.memory_stores ?? []} check={memoryCheck}
                    onVerify={onVerifyMemories} onPickCodex={onPickCodex} codexBin={codexBin} disabled={disabled} />

                  {(restored.dependencies || restored.references?.length || restored.configuration?.length) ? (
                    <details className={stage.detail}>
                      <summary className={stage.disclosure}><IconChevronRight size={14} className={stage.disclosureIcon} />{t("Advanced restore details")}</summary>
                      <div className={styles.advancedContent}>
                        {restored.dependencies && <DependencyPanel agent={restored.agent} checklist={restored.dependencies} check={reconnection} onCheck={onCheckReconnection} disabled={disabled} />}
                        <ReferenceList references={restored.references ?? []} disabled={disabled} />
                        <ConfigurationPanel files={restored.configuration ?? []} plan={configuration}
                          onPlan={onConfiguration} disabled={disabled} />
                      </div>
                    </details>
                  ) : null}
                  {restored.workspaces?.slice(1).map((workspace, index) => (
                    <section key={workspace.destination} className="verify-panel">
                      <div className={styles.verifyPanelHead}>
                        <div><h3>{pathName(workspace.source)}</h3><p className="view-subtitle item-preview-path">{workspace.destination}</p></div>
                        <Button size="xs" variant="default" disabled={disabled} onClick={() => onOpenProject(index + 1)}>{t("Open project")}</Button>
                      </div>
                    </section>
                  ))}

                  {(restored.project_directory || restored.continue_command) && (
                    <section className="verify-panel" aria-label={t("Open restored workspace")}>
                      <div className={styles.verifyPanelHead}>
                        <div>
                          <h3>{t("Open restored workspace")}</h3>
                          {restored.project_directory && (
                            <p className="view-subtitle item-preview-path">{restored.project_directory}</p>
                          )}
                          {restored.continue_command && (
                            <p className="view-subtitle">{t("Run the copied command in {0}.", restored.command_shell === "powershell" ? " PowerShell " : t("Terminal"))}</p>
                          )}
                        </div>
                        <div className={styles.verifyPanelActions}>
                          {restored.project_directory && (
                            <Button size="xs" variant="default" disabled={disabled} onClick={() => onOpenProject()}>{t("Open project")}</Button>
                          )}
                          {restored.continue_command && (
                            <CopyCommand command={restored.continue_command} label={t("Copy launch command")} />
                          )}
                        </div>
                      </div>
                    </section>
                  )}
                  </>}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      {(!restored || needsVerification) && (
        <footer className="stage-footer">
          <div className={workbench.footerContent}>
              {restorePreview
                ? <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={onReset}>{t("Edit restore settings")}</Button>
                : <span className={stage.metadata}>{needsVerification
                  ? t("Verify the restored sessions to get resume commands.")
                  : !paths.bundle ? ""
                    : bundleEncrypted && !paths.identity ? t("Select the matching private key to preview.")
                      : !paths.destination ? t("Choose a restore folder to preview.")
                        : t("Restore writes to a separate folder and keeps the bundle intact.")}</span>}
              <div className={workbench.footerActions}>
                {restorePreview ? (
                  <>
                    <Button variant="subtle" leftSection={<IconRefresh size={14} />} disabled={disabled} onClick={onPreview}>{t("Refresh preview")}</Button>
                    <Button disabled={disabled} onClick={onConfirm}>{t("Confirm restore")}</Button>
                  </>
                ) : needsVerification ? (
                  <Button disabled={disabled} onClick={onVerify}>{t("Verify with Codex")}</Button>
                ) : paths.bundle ? (
                  <Button rightSection={<IconArrowRight size={15} />} disabled={!canPreview || disabled} onClick={onPreview}>{restoreError && canPreview ? t("Refresh preview") : t("Preview restore")}</Button>
                ) : (
                  <Button rightSection={<IconArrowRight size={15} />} disabled={disabled} onClick={onPickBundle}>{t("Choose file")}</Button>
                )}
              </div>
          </div>
        </footer>
      )}
    </section>
  );
}

function RestoreProgressPanel({ progress }: { progress?: RestoreProgress }) {
  const { t } = useLanguage();
  let label: string;
  switch (progress?.phase) {
    case "reading": label = t("Reading the migration bundle…"); break;
    case "checking": label = t("Checking {0} files…", agentName(progress.agent)); break;
    case "workspace": label = t("Rebuilding the {0} workspace…", agentName(progress.agent)); break;
    case "finishing": label = t("Preparing the restore result…"); break;
    default: label = t("Opening the migration bundle…");
  }
  const percent = progress && "percent" in progress ? progress.percent : undefined;
  return (
    <div className={styles.content}>
      <div className={styles.progressStatus}>
        <span role="status">{label}</span>
        {percent !== undefined && <span aria-hidden="true">{percent}%</span>}
      </div>
      <Progress.Root
        size={6}
        transitionDuration={0}
        role="progressbar"
        aria-label={label}
        aria-valuenow={percent}
        classNames={{ root: styles.progressTrack, section: styles.progressFill }}
      >
        <Progress.Section
          value={percent ?? 100}
          animated={percent === undefined}
          withAria={false}
        />
      </Progress.Root>
    </div>
  );
}
