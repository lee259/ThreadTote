import "./restore.css";
import { DependencyPanel } from "./DependencyPanel";
import { useLanguage } from "../i18n/i18n";
import { Button, CopyButton } from "@mantine/core";
import { type RefObject, useEffect, useRef } from "react";
import { RouteCard } from "../shared/RouteCard";
import { formatSize, pathName } from "../shared/format";
import {
  IconAlertTriangle,
  IconCheck,
  IconInfo,
  IconRefresh,
  IconTerminal,
} from "../shared/icons";
import type { ReconnectionCheck, ConfigurationAction, ConfigurationPlan, FileReference, MemoryStore, MemoryVerification, RestoreReport, SessionVerification } from "../tauri/protocol";

export interface RestoreViewProps {
  paths: { bundle: string; identity: string; destination: string; project: string };
  bundleEncrypted: boolean;
  restorePreview?: RestoreReport;
  restoreError?: string;
  restoreHeading: RefObject<HTMLHeadingElement | null>;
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
  onPreview: () => void;
  onConfirm: () => void;
  onOpenProject: (index?: number) => void;
  onRelink: (source: string) => void;
  onConfiguration: (action: ConfigurationAction, plan?: string) => void;
  onVerify: () => void;
  onVerifyMemories: () => void;
  onReset: () => void;
}

function MemoryPanel({ stores, check, onVerify, onPickCodex, codexBin, disabled }: {
  stores: MemoryStore[];
  check?: MemoryVerification;
  onVerify?: () => void;
  onPickCodex?: () => void;
  codexBin?: string;
  disabled: boolean;
}) {
  const { t, errorText } = useLanguage();
  if (!stores.length) return null;
  const canVerify = onVerify && stores.some(store => store.launch_command);

  return (
    <section className="verify-panel" aria-label={t("Codex memories")}>
      <div className="verify-panel-head">
        <div>
          <h3>{t("Codex memories")}</h3>
          <p className="view-subtitle">{onVerify
            ? t("Verification checks the summary in an isolated Codex session without a model request.")
            : t("Memory files will be kept in a separate Codex home. Existing memory stays in place.")}</p>
        </div>
        {canVerify && (
          <div className="verify-panel-actions">
            <Button size="xs" variant="default" disabled={disabled} onClick={onPickCodex}>{t("Choose Codex CLI")}</Button>
            <Button size="xs" disabled={disabled} onClick={onVerify}>{t("Verify memories")}</Button>
          </div>
        )}
      </div>
      {canVerify && codexBin && <div className="cli-path-chip mono" title={codexBin}>Codex CLI: {codexBin}</div>}
      <ul className="mono-file-list" aria-label={t("Memory stores")}>
        {stores.map(store => {
          const verified = check?.verified.find(item => item.version === store.version);
          const failure = check?.failed.find(item => item.version === store.version);
          const command = verified?.launch_command ?? store.launch_command;
          const status = verified ? t("Summary verified by Codex")
            : failure ? errorText(failure.reason)
              : t({
                will_restore: "Will restore to the isolated Codex home",
                restored_unverified: "Files restored. Summary verification pending.",
                summary_missing: "Archive only. The memory summary was not included.",
                summary_unsupported: "Archive only. The memory summary format is unsupported.",
              }[store.status]);
          return (
            <li key={store.version} className="restore-resume-item">
              <div>
                <strong>{store.version} · {t("Files: {0}", store.files)} · {formatSize(store.bytes)}</strong>
                <div className="view-subtitle item-preview-path mono">{store.path}</div>
                <div className="view-subtitle" aria-live="polite">{status}</div>
              </div>
              {command && (
                <CopyCommand command={command} label={t("Copy memory launch command")} ariaLabel={t("Copy {0} memory launch command", store.version)} />
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CopyCommand({ command, label, ariaLabel, primary = false }: {
  command: string;
  label: string;
  ariaLabel?: string;
  primary?: boolean;
}) {
  const { t } = useLanguage();
  return (
    <CopyButton value={command}>
      {({ copied, copy }) => (
        <Button size="xs" variant={primary ? "light" : "default"} onClick={copy} aria-label={copied ? undefined : ariaLabel}>
          {copied ? t("Copied") : label}
        </Button>
      )}
    </CopyButton>
  );
}

function VerificationList({
  label,
  values,
  tone,
}: {
  label: string;
  values: string[];
  tone?: "success" | "warning" | "neutral";
}) {
  if (!values.length) return null;
  return (
    <div className="verify-group">
      <div className="verify-group-head">
        <span>{label}</span>
        <span className="pill" data-tone={tone ?? "neutral"}>
          {values.length}
        </span>
      </div>
      <ul className="mono-file-list" aria-label={label}>
        {values.map(value => (
          <li key={value} className="mono">
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReferenceList({ references, onRelink, disabled }: {
  references: FileReference[];
  onRelink?: (source: string) => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  const bySource = new Map<string, FileReference>();
  for (const item of references) {
    if (!bySource.has(item.source) || item.status !== "archive_only") bySource.set(item.source, item);
  }
  const sources = [...bySource.values()];
  if (!sources.length) return null;
  return (
    <section className="verify-panel">
      <h3>{t("Knowledge and attachment links")}</h3>
      <ul className="mono-file-list restore-file-scroll" aria-label={t("Knowledge and attachment links")}>
        {sources.map(item => (
          <li key={item.source} className="restore-resume-item">
            <div>
              <div className="item-preview-path mono">{item.source}</div>
              <p className="view-subtitle item-preview-path">{item.target || (item.status === "archive_only" ? t("Archive-only session") : t("Source file needs a link"))}</p>
            </div>
            {onRelink && item.status !== "archive_only" ? (
              <Button size="xs" variant="default" disabled={disabled} onClick={() => onRelink(item.source)}>{t("Relink file")}</Button>
            ) : item.target ? (
              <CopyCommand command={item.target} label={t("Copy file path")} />
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function ClaudeProfile({ profile, restored }: {
  profile?: RestoreReport["claude_profile"];
  restored: boolean;
}) {
  const { t } = useLanguage();
  if (!profile || (!profile.settings && !profile.memories.length)) return null;
  return (
    <section className="verify-panel" aria-label={t("Claude Code profile")}>
      <div className="verify-panel-head"><h3>{t("Claude Code profile")}</h3></div>
      {profile.settings && (
        <p className="view-subtitle">{t(restored
          ? "Portable preferences restored to the isolated profile."
          : "Restore portable preferences to the isolated profile.")}</p>
      )}
      {profile.memories.map(memory => (
        <div key={memory.source} className="view-subtitle">
          <strong>{t("Auto memory · {0} files", memory.files.length)}</strong>
          {memory.destination ? (
            <p>{t(memory.index_included
              ? "Includes MEMORY.md."
              : "MEMORY.md was not selected. Claude Code may need the index to load these notes.")}</p>
          ) : <p>{t("Archive only. Include the matching Git workspace to restore auto memory.")}</p>}
          <details className="restore-path-details">
            <summary>{t("Show path")}</summary>
            <p className="mono item-preview-path">{memory.destination ?? memory.source}</p>
          </details>
        </div>
      ))}
    </section>
  );
}

function ConfigurationPanel({ files, plan, onPlan, disabled }: {
  files: string[];
  plan?: ConfigurationPlan;
  onPlan: (action: ConfigurationAction, plan?: string) => void;
  disabled: boolean;
}) {
  const { t } = useLanguage();
  if (!files.length) return null;
  const changeable = plan?.items.some(item => ["create", "remove", "already_missing"].includes(item.status));
  return (
    <section className="verify-panel" aria-label={t("Restored configuration")}>
      <div className="verify-panel-head">
        <div>
          <h3>{t("Restored configuration")}</h3>
          <p className="view-subtitle">{t("Review configuration before activating it in the isolated Codex home. Existing files are kept.")}</p>
        </div>
        <div className="verify-panel-actions">
          <Button size="xs" variant="default" disabled={disabled} onClick={() => onPlan("activate")}>{t("Preview activation")}</Button>
          <Button size="xs" variant="default" disabled={disabled} onClick={() => onPlan("rollback")}>{t("Preview rollback")}</Button>
        </div>
      </div>
      {plan && (
        <>
          {plan.items.length === 0 && <p className="view-subtitle" role="status">{t("No configuration files to change.")}</p>}
          <ul className="mono-file-list restore-file-scroll">
            {plan.items.map(item => (
              <li key={item.path}>
                <span className="mono item-preview-path">{item.path}</span>
                <p className="view-subtitle">{t({
                  create: "Will activate",
                  unchanged: "Already present",
                  conflict_skipped: "Conflict. Existing file kept.",
                  remove: "Will remove the activated copy",
                  already_missing: "Activated copy already missing",
                  edited_skipped: "File edited since activation. Kept.",
                }[item.status])}</p>
                {item.preview && <details><summary>{t("View configuration")}</summary><pre className="item-preview-text">{item.preview}</pre></details>}
              </li>
            ))}
          </ul>
          {changeable && <Button size="xs" disabled={disabled} onClick={() => onPlan(plan.action, plan.plan_id)}>
            {plan.action === "activate" ? t("Confirm activation") : t("Confirm rollback")}
          </Button>}
        </>
      )}
    </section>
  );
}

function LinkedCheckout({ checkout }: { checkout: NonNullable<RestoreReport["linked_checkout"]> }) {
  const { t } = useLanguage();
  return (
    <section className="verify-panel linked-checkout" aria-label={t("Linked Git checkout")}>
      <div className="verify-panel-head">
        <div>
          <h3>{t("Linked Git checkout")}</h3>
          <p className="view-subtitle item-preview-path">{checkout.path}</p>
          <p className="view-subtitle">{t("Matching commit {0} on {1}", checkout.head, checkout.branch)}</p>
        </div>
      </div>
      <p className="view-subtitle item-preview-path">{t("Incoming project files and changes are saved in {0}.", checkout.snapshot_directory)}</p>
      <VerificationList label={t("Local changes kept in the checkout")} values={checkout.changes} />
    </section>
  );
}

export function RestoreView({
  paths,
  bundleEncrypted,
  restorePreview,
  restoreError,
  restoreHeading,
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
  onPreview,
  onConfirm,
  onOpenProject,
  onRelink,
  onConfiguration,
  onVerify,
  onVerifyMemories,
  onReset,
}: RestoreViewProps) {
  const { t, errorText } = useLanguage();
  const verificationSummary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sessionCheck || sessionCheckError) verificationSummary.current?.focus();
  }, [sessionCheck, sessionCheckError]);
  const canPreview =
    Boolean(paths.bundle) &&
    Boolean(paths.destination) &&
    (!bundleEncrypted || Boolean(paths.identity));
  const isClaude = (restored ?? restorePreview)?.agent === "claude-code";
  const needsVerification = Boolean(!isClaude && restored?.native_candidates?.length && !sessionCheck);
  const claudeResume = restored?.claude_sessions?.filter(item => item.resume_command) ?? [];

  return (
    <section className="view-shell" aria-label={t("Restore bundle")}>
      <header className="view-head">
        <div className="view-head-copy">
          <h1>{t("Restore bundle")}</h1>
        </div>
        <Button className="restore-open-folder" size="xs" variant="subtle" disabled={disabled} onClick={onOpenRestoreFolder}>
          {t("Open existing restore folder")}
        </Button>
      </header>

      <div className="flow-scroll">
        <div className="flow-container">
          {!restored && <RouteCard
            bundlePath={paths.bundle}
            bundleEncrypted={bundleEncrypted}
            destinationLabel={t("New restore folder")}
            destinationPlaceholder={t("Choose a folder for the restored files")}
            destinationPath={paths.destination}
            destinationKind="restore"
            identityPath={paths.identity}
            disabled={disabled}
            onPickBundle={onPickBundle}
            onPickDestination={onPickDestination}
            onPickIdentity={onPickIdentity}
            onOpenKeyModal={onOpenKeyModal}
          />}
          {!restored && paths.bundle && (paths.project ? (
            <div className="key-bar" data-ready>
              <div className="key-bar-text">
                <strong>{t("Linked Git checkout")}</strong>
                <span className="key-bar-path mono" title={paths.project}>{paths.project}</span>
              </div>
              <div className="key-bar-actions">
                <Button size="xs" variant="subtle" disabled={disabled} onClick={onClearProject}>{t("Remove link")}</Button>
                <Button size="xs" variant="default" disabled={disabled} onClick={onPickProject}>{t("Change checkout")}</Button>
              </div>
            </div>
          ) : (
            <div className="restore-secondary">
              <Button size="xs" variant="subtle" disabled={disabled} onClick={onPickProject}>{t("Link existing checkout")}</Button>
            </div>
          ))}

          {(restoreError || restorePreview || restored) && <div className="stage-card">
            {restoreError ? (
              <div className="stage-body" role="alert">
                <div className="inline-note" data-tone="warning">
                  <IconAlertTriangle size={17} />
                  <div className="restore-error-copy">
                    <h2 tabIndex={-1} ref={restoreHeading}>{t("Restore needs attention")}</h2>
                    <p>{restoreError}</p>
                  </div>
                </div>
              </div>
            ) : restorePreview ? (
              <>
                <div className="stage-body">
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <h2 tabIndex={-1} ref={restoreHeading}>{t("Restore preview")}</h2>
                      <span className="pill" data-tone="neutral">{isClaude ? "Claude Code" : "Codex"}</span>
                      <span className="pill" data-tone="neutral">{t("Files: {0}", restorePreview.selected_files.length)}</span>
                    </div>
                  </div>
                  <div className="mono stage-dest-banner">{restorePreview.destination}</div>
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
                    <div className="restore-file-box">
                      <div className="restore-file-head">
                        <span>{t("Files in the bundle ({0})", restorePreview.selected_files.length)}</span>
                      </div>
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
                    </div>
                  ) : (
                    <div className="inline-note">
                      <IconInfo size={15} />
                      <span>{t("Bundle checked. Ready to restore to the selected folder.")}</span>
                    </div>
                  )}
                </div>

              </>
            ) : restored ? (
              <>
                <div className="stage-body">
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <span className="status-badge-icon" data-tone="success">
                        <IconCheck size={15} />
                      </span>
                      <h2 tabIndex={-1} ref={restoreHeading}>{t("Restore complete")}</h2>
                    </div>
                    <Button
                      size="xs"
                      variant="subtle"
                      color="gray"
                      disabled={disabled}
                      onClick={onReset}
                    >{t("Restore another bundle")}</Button>
                  </div>

                  <div className="metric-pills">
                    <span className="pill" data-tone="neutral">{isClaude ? "Claude Code" : "Codex"}</span>
                    <span className="pill" data-tone="success">{t("Files restored: {0}", restored.selected_files.length)}</span>
                    {!isClaude && !sessionCheck && restored.native_candidates?.length ? (
                      <span className="pill" data-tone="neutral">{t("Awaiting verification: {0}", restored.native_candidates.length)}</span>
                    ) : null}
                    {restored.archive_only?.length ? (
                      <span className="pill" data-tone="neutral">{t("Archived originals: {0}", restored.archive_only.length)}</span>
                    ) : null}
                    {restored.skills_need_link?.length ? (
                      <span className="pill" data-tone="warning">{t("Skill links needed: {0}", restored.skills_need_link.length)}</span>
                    ) : null}
                  </div>

                  {restored.skills_need_link?.length ? (
                    <div className="inline-note" data-tone="warning">
                      <IconAlertTriangle size={15} />
                      <span>{t("Skills that need links: {0}", restored.skills_need_link.join("、"))}</span>
                    </div>
                  ) : null}

                  {isClaude && claudeResume.length > 0 && (
                    <section className="verify-panel" aria-label={t("Resume in Claude Code")}>
                      <div className="verify-panel-head">
                        <div>
                          <h3>{t("Resume in Claude Code")}</h3>
                          <p className="view-subtitle">{t("Run a resume command in your terminal and sign in to Claude Code if prompted.")}</p>
                        </div>
                      </div>
                      <ul className="mono-file-list restore-file-scroll">
                        {claudeResume.map(item => (
                          <li key={item.id} className="restore-resume-item">
                            <div className="restore-session-meta">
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
                  <details className="restore-path-details">
                    <summary>{t("Restore folder")} · {pathName(restored.destination)}</summary>
                    <p className="mono item-preview-path">{restored.destination}</p>
                  </details>
                  {restored.linked_checkout && <LinkedCheckout checkout={restored.linked_checkout} />}
                  <ClaudeProfile profile={restored.claude_profile} restored />
                  {!sessionCheck && (
                    <VerificationList label={t("Archived only")} tone="neutral" values={restored.archive_only ?? []} />
                  )}
                  {!isClaude && restored.native_candidates?.length ? (
                    <section className="verify-panel" aria-label={t("Verify restored sessions")}>
                      <div className="verify-panel-head">
                        <div>
                          <h3>{t("Verify restored sessions")}</h3>
                          <p className="view-subtitle">{t("Read session history in an isolated Codex environment without sending a model request.")}</p>
                        </div>
                        <div className="verify-panel-actions">
                          <Button
                            size="xs"
                            variant="default"
                            leftSection={<IconTerminal size={14} />}
                            disabled={disabled}
                            onClick={onPickCodex}
                          >{t("Choose Codex CLI")}</Button>
                          {sessionCheck && <Button size="xs" variant="default" disabled={disabled} onClick={onVerify}>{t("Verify with Codex")}</Button>}
                        </div>
                      </div>

                      {codexBin && (
                        <div className="cli-path-chip mono" title={codexBin}>
                          Codex CLI: {codexBin}
                        </div>
                      )}

                      {sessionCheckError && (
                        <div className="inline-note" data-tone="warning" role="alert" tabIndex={-1} ref={verificationSummary}>
                          <IconAlertTriangle size={15} />
                          <span className="item-preview-path">{sessionCheckError}</span>
                        </div>
                      )}

                      {sessionCheck && (
                        <div className="verify-results">
                          <div className="verify-summary" role="status" tabIndex={-1} ref={verificationSummary}>{t("Codex readable: {0} · Verification failed: {1}", sessionCheck.verified.length, sessionCheck.failed.length)}</div>
                          {sessionCheck.codex_client && (
                            <div className="cli-path-chip mono">{sessionCheck.codex_client}</div>
                          )}
                          {sessionCheck.verified.length > 0 && (
                            <div className="verify-group">
                              <div className="verify-group-head">{t("Verified sessions")}</div>
                              <p className="view-subtitle verify-group-note">{t("History is readable. Run a resume command to continue, and sign in or configure your provider if prompted.")}</p>
                              <ul className="mono-file-list" aria-label={t("Verified sessions")}>
                                {sessionCheck.verified.map(item => (
                                  <li key={item.id} className="restore-resume-item">
                                    <div className="restore-session-meta">
                                      {item.name && <strong>{item.name}</strong>}
                                      <span className="mono">{t("{0} · Turns: {1}", item.id, item.turns_truncated ? `${item.turns}+` : item.turns)}</span>
                                    </div>
                                    {item.resume_command && (
                                      <CopyCommand primary command={item.resume_command} label={t("Copy resume command")} ariaLabel={t("Copy resume command for {0}", item.id)} />
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <VerificationList
                            label={t("Verification failed")}
                            tone="warning"
                            values={sessionCheck.failed.map(
                              item => `${item.id} · ${errorText(item.reason)}`,
                            )}
                          />
                          <VerificationList
                            label={t("Archived only")}
                            tone="neutral"
                            values={sessionCheck.archive_only}
                          />
                        </div>
                      )}
                    </section>
                  ) : null}

                  <MemoryPanel stores={restored.memory_stores ?? []} check={memoryCheck}
                    onVerify={onVerifyMemories} onPickCodex={onPickCodex} codexBin={codexBin} disabled={disabled} />

                  {restored.dependencies && <DependencyPanel checklist={restored.dependencies} check={reconnection} onCheck={onCheckReconnection} disabled={disabled} />}
                  <ReferenceList references={restored.references ?? []} disabled={disabled} />
                  <ConfigurationPanel files={restored.configuration ?? []} plan={configuration}
                    onPlan={onConfiguration} disabled={disabled} />
                  {restored.workspaces?.slice(1).map((workspace, index) => (
                    <section key={workspace.destination} className="verify-panel">
                      <div className="verify-panel-head">
                        <div><h3>{pathName(workspace.source)}</h3><p className="view-subtitle item-preview-path">{workspace.destination}</p></div>
                        <Button size="xs" variant="default" disabled={disabled} onClick={() => onOpenProject(index + 1)}>{t("Open project")}</Button>
                      </div>
                    </section>
                  ))}

                  {(restored.project_directory || restored.continue_command) && (
                    <section className="verify-panel" aria-label={t("Open restored workspace")}>
                      <div className="verify-panel-head">
                        <div>
                          <h3>{t("Open restored workspace")}</h3>
                          {restored.project_directory && (
                            <p className="view-subtitle item-preview-path">{restored.project_directory}</p>
                          )}
                          {restored.continue_command && (
                            <p className="view-subtitle">{t("Run the copied command in {0}.", restored.command_shell === "powershell" ? " PowerShell " : t("Terminal"))}</p>
                          )}
                        </div>
                        <div className="verify-panel-actions">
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
                </div>
              </>
            ) : null}
          </div>}
        </div>
      </div>
      {(!restored || needsVerification) && (
        <footer className="stage-footer">
          <div className="stage-footer-content">
            {restorePreview && <span className="stage-footer-note">{t("Restore writes to a separate folder and keeps the bundle intact.")}</span>}
            <div className="stage-footer-actions">
              {restorePreview ? (
                <>
                  <Button variant="subtle" leftSection={<IconRefresh size={14} />} disabled={disabled} onClick={onPreview}>{t("Refresh preview")}</Button>
                  <Button disabled={disabled} onClick={onConfirm}>{t("Confirm restore")}</Button>
                </>
              ) : needsVerification ? (
                <Button disabled={disabled} onClick={onVerify}>{t("Verify with Codex")}</Button>
              ) : (
                <Button disabled={!canPreview || disabled} onClick={onPreview}>{restoreError && canPreview ? t("Refresh preview") : t("Preview restore")}</Button>
              )}
            </div>
          </div>
        </footer>
      )}
    </section>
  );
}
