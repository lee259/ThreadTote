import { inlineNote, pill, surfaceIcon } from "../shared/appearance.css";
import * as styles from "./RestoreView.css";
import { ClaudeProfile, ConfigurationPanel, LinkedCheckout, ReferenceList } from "./RestoreDetails";
import { CopyCommand, MemoryPanel, SessionVerificationPanel, VerificationList } from "./RestoreVerification";
import { DependencyPanel } from "./DependencyPanel";
import { useLanguage } from "../i18n/i18n";
import { Button } from "@mantine/core";
import { useEffect, useRef } from "react";
import { ProviderRestoreList } from "./ProviderRestoreList";
import { RestoreSetup } from "./RestoreSetup";
import * as stage from "../shared/MigrationStage.css";
import { pathName } from "../shared/format";
import {
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconChevronRight,
  IconInfo,
  IconRefresh,
} from "../shared/icons";
import type { ReconnectionCheck, ConfigurationAction, ConfigurationPlan, MemoryVerification, RestoreReport, SessionVerification } from "../tauri/protocol";

export interface RestoreViewProps {
  paths: { bundle: string; identity: string; destination: string; project: string };
  bundleEncrypted: boolean;
  dragging: boolean;
  restorePreview?: RestoreReport;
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
  paths,
  bundleEncrypted,
  dragging,
  restorePreview,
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
  const isClaude = (restored ?? restorePreview)?.agent === "claude-code";
  const isCombined = Boolean((restored ?? restorePreview)?.providers);
  const needsVerification = Boolean(!isClaude && restored?.native_candidates?.length && !sessionCheck);
  const claudeResume = restored?.claude_sessions?.filter(item => item.resume_command) ?? [];

  return (
    <section className="view-shell" aria-label={t("Restore bundle")}>
      <div className={stage.body}>
        <div className={`${stage.stage} ${stage.taskPanel}`}>
          {!restored && !restorePreview && (
            <div className={stage.taskContent}>
              <div className={stage.intro}>
                <h1 className={stage.heading} tabIndex={-1} ref={restoreError ? undefined : restoreHeading}>{t("Move in")}</h1>
                <p className={stage.metadata}>{t("On the new computer, open a bundle and choose where to restore it.")}</p>
              </div>
              <RestoreSetup
                paths={paths} bundleEncrypted={bundleEncrypted} disabled={disabled} dragging={dragging}
                onPickBundle={onPickBundle} onPickDestination={onPickDestination} onPickIdentity={onPickIdentity}
                onOpenKeyModal={onOpenKeyModal} onPickProject={onPickProject} onClearProject={onClearProject}
              />
            </div>
          )}
          {restoreError ? (
            <div className={stage.content} role="alert">
              <div className={inlineNote({ tone: "warning" })}>
                <IconAlertTriangle size={17} />
                <div className={styles.restoreErrorCopy}>
                  <h2 tabIndex={-1} ref={restoreHeading}>{t("Restore needs attention")}</h2>
                  <p>{restoreError}</p>
                </div>
              </div>
            </div>
          ) : restorePreview ? (
            <div className={stage.content}>
                <div className="stage-header-row">
                  <div className="stage-title-group">
                    <h2 className={stage.heading} tabIndex={-1} ref={restoreHeading}>{t("Restore preview")}</h2>
                    <span className={pill()}>{isCombined ? t("Combined bundle") : isClaude ? "Claude Code" : "Codex"}</span>
                    {!isCombined && <span className={pill()}>{t("Files: {0}", restorePreview.selected_files.length)}</span>}
                  </div>
                </div>
                <dl className={styles.previewRoute}>
                  <div className={styles.routeItem}><dt>{t("Migration bundle")}</dt><dd className={styles.routeValue}>{pathName(paths.bundle)}</dd></div>
                  <div className={styles.routeItem}><dt>{t("Restore folder")}</dt><dd className={styles.routeValue + " mono"}>{restorePreview.destination}</dd></div>
                </dl>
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
                {restorePreview.dependencies && <DependencyPanel checklist={restorePreview.dependencies} disabled={disabled} />}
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
            <div className={stage.content}>
                <div className="stage-header-row">
                  <div className="stage-title-group">
                    <span className={surfaceIcon({ shape: "status", tone: "success" })}>
                      <IconCheck size={15} />
                    </span>
                    <h2 className={stage.heading} tabIndex={-1} ref={restoreHeading}>{t("Restore complete")}</h2>
                  </div>
                  <Button
                    size="xs"
                    variant="subtle"
                    color="gray"
                    disabled={disabled}
                    onClick={onBackToCombined ?? onRestoreAnother}
                  >{onBackToCombined ? t("Back to combined restore") : t("Restore another bundle")}</Button>
                </div>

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
                <details className={styles.restorePathDetails}>
                  <summary>{t("Restore folder")} · {pathName(restored.destination)}</summary>
                  <p className="mono item-preview-path">{restored.destination}</p>
                </details>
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
                      {restored.dependencies && <DependencyPanel checklist={restored.dependencies} check={reconnection} onCheck={onCheckReconnection} disabled={disabled} />}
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
          {!restorePreview && <div className={styles.secondaryActions}>
            <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={onOpenRestoreFolder}>
              {t("Open existing restore folder")}
            </Button>
            <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={onOpenSync}>
              {t("Sync sessions")}
            </Button>
          </div>}
        </div>
      </div>
      {(!restored || needsVerification) && (
        <footer className="stage-footer">
          <div className={stage.taskFooter}>
              {restorePreview
                ? <Button size="compact-sm" variant="subtle" disabled={disabled} onClick={onReset}>{t("Edit restore settings")}</Button>
                : <span className={stage.metadata}>{needsVerification
                  ? t("Verify the restored sessions to get resume commands.")
                  : !paths.bundle ? ""
                    : bundleEncrypted && !paths.identity ? t("Select the matching private key to preview.")
                      : !paths.destination ? t("Choose a restore folder to preview.")
                        : t("Restore writes to a separate folder and keeps the bundle intact.")}</span>}
              <div className={styles.verifyPanelActions}>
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
