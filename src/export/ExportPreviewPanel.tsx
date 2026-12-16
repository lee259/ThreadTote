import { WorkbenchTask } from "../shared/WorkbenchTask";
import { WorkbenchFooter, WorkbenchLayout, WorkbenchRoute } from "../shared/Workbench";
import { inlineNote, pill } from "../shared/appearance.css";
import * as previewStyles from "./ExportPreviewPanel.css";
import { Button } from "@mantine/core";
import { type ReactNode, type RefObject, useState } from "react";
import * as workbench from "../shared/Workbench.css";
import { agentLogos, agentName } from "../shared/agents";
import { useLanguage } from "../i18n/i18n";
import { DependencyPanel } from "../restore/DependencyPanel";
import { pathName } from "../shared/format";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconGitBranch,
  IconLock,
  IconPackage,
  IconSync,
} from "../shared/icons";
import type { Agent, AutoSyncConfig, AutoSyncProgress, AutoSyncReport, ExportPreview } from "../tauri/protocol";
import { checkoutKey } from "../sync/projectGroups";
import { RemoteSyncCard } from "./RemoteSyncCard";
import { isValidRecipient } from "./selection";
import {
  CategorizedFilesCard,
  getWorkspaces,
  PreviewFileGroup,
  WorkspaceRow,
} from "./ExportPreviewSections";

function CollapsibleDependencies({ plan, disabled }: { plan: ExportPreview; disabled: boolean }) {
  const { t } = useLanguage();
  const checklist = plan.dependencies;
  const entryCount = checklist?.entries.length ?? 0;
  const [open, setOpen] = useState(entryCount <= 3);
  if (!checklist || entryCount === 0) return null;
  const label = t("{0} reconnection checklist", agentName(plan.agent ?? "codex"));

  return (
    <section className={previewStyles.card}>
      <div className={previewStyles.reviewGroupHead} data-open={open || undefined}>
        <button
          type="button"
          className="disclosure-btn"
          aria-expanded={open}
          onClick={() => setOpen(prev => !prev)}
        >
          {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
          <span>{label}</span>
          <span className={pill()}>{entryCount}</span>
        </button>
      </div>
      {open && (
        <div className={previewStyles.dependencyBody}>
          <DependencyPanel agent={plan.agent} checklist={checklist} disabled={disabled} />
        </div>
      )}
    </section>
  );
}

interface ExportPreviewPanelProps {
  task?: ReactNode;
  onCancelTask?: () => void;
  plan: ExportPreview;
  heading: RefObject<HTMLHeadingElement | null>;
  count: number;
  providerCounts?: Partial<Record<Agent, number>>;
  source: Agent;
  encrypt: boolean;
  recipient: string;
  includesMemories: boolean;
  disabled: boolean;
  onIncludeProject: (path: string, source: Agent) => void;
  onBackToSelect: () => void;
  onSave: () => void;
  onRefreshPreview: () => void;
  staleReason?: string;
  changedPaths?: string[];
  remoteConfig?: AutoSyncConfig | null;
  lastRemoteSyncReport?: AutoSyncReport;
  syncingRemote?: boolean;
  remoteSyncCancelling?: boolean;
  remoteSyncProgress?: AutoSyncProgress;
  onSyncToRemote?: () => void;
  onOpenRemoteSetup?: () => void;
  onCancelRemoteSync?: () => void;
}

export function ExportPreviewPanel({
  task,
  onCancelTask, plan, heading, count, providerCounts, source, encrypt, recipient, includesMemories,
  disabled, onIncludeProject, onBackToSelect, onSave, onRefreshPreview, staleReason, changedPaths,
  remoteConfig, lastRemoteSyncReport, syncingRemote, remoteSyncCancelling, remoteSyncProgress,
  onSyncToRemote, onOpenRemoteSetup, onCancelRemoteSync,
}: ExportPreviewPanelProps) {
  const { t, errorText } = useLanguage();
  const [activeAgent, setActiveAgent] = useState<Agent | "all">("all");
  const providerList = plan.providers ?? [{ ...plan, agent: plan.agent ?? source }];
  const visibleProviders = activeAgent === "all"
    ? providerList
    : providerList.filter(item => (item.agent ?? source) === activeAgent);

  const visibleCount = activeAgent === "all"
    ? count
    : (providerCounts?.[activeAgent] ?? visibleProviders.reduce((sum, p) => sum + p.files.length + getWorkspaces(p).length, 0));
  const remoteSyncDone = Boolean(lastRemoteSyncReport && !syncingRemote);
  const agentProgressMap = remoteSyncProgress?.agent_progress;

  const totalWorkspaces = new Set(
    visibleProviders.flatMap(provider => getWorkspaces(provider).map(ws => checkoutKey(ws.source))),
  ).size;
  const totalAttention = visibleProviders.reduce((sum, provider) => {
    const archiveOnly = provider.session_plan?.filter(item => item.status === "archive_only").length ?? 0;
    const uncommitted = getWorkspaces(provider).reduce((wsSum, ws) => wsSum + ws.changes.length, 0);
    return sum + archiveOnly + uncommitted;
  }, 0);

  return (
    <section className="view-shell" aria-label={t("Export preview")}>
      <WorkbenchLayout>
        <aside className={workbench.sidebar} aria-label={t("Export preview")}>
          <nav className={previewStyles.sidebarNav} aria-label={t("Bundle scope")}>
            <span className={workbench.sectionLabel}>{t("Bundle scope")}</span>
            {providerList.length > 1 && (
              <button
                type="button"
                className={workbench.navButton}
                data-active={activeAgent === "all" || undefined}
                aria-pressed={activeAgent === "all"}
                onClick={() => setActiveAgent("all")}
              >
                <IconPackage size={14} />
                <span>{t("All")}</span>
                <span className={`${previewStyles.sidebarNavCount} tabular`}>{count}</span>
              </button>
            )}
            {providerList.map(provider => {
              const agent = provider.agent ?? source;
              const workspaceCount = getWorkspaces(provider).length;
              const agentProg = agentProgressMap?.[agent];
              const isAgentDone = Boolean(
                remoteSyncDone
                || (syncingRemote && agentProg && agentProg.total > 0 && agentProg.done >= agentProg.total),
              );
              const isAgentActive = Boolean(
                syncingRemote && (remoteSyncProgress?.current_agent === agent || (agentProg && agentProg.done > 0)),
              );
              return (
                <button
                  key={agent}
                  type="button"
                  className={workbench.navButton}
                  data-active={activeAgent === agent || providerList.length === 1 || undefined}
                  aria-pressed={activeAgent === agent || providerList.length === 1}
                  onClick={() => setActiveAgent(providerList.length > 1 ? agent : "all")}
                >
                  <img width={15} height={15} src={agentLogos[agent]} alt="" />
                  <span>{agentName(agent)}</span>
                  {isAgentDone ? (
                    <span className={previewStyles.sidebarSyncDone} aria-label={t("Synced")}>
                      <IconCheck size={13} />
                    </span>
                  ) : isAgentActive && agentProg ? (
                    <span className={`${previewStyles.sidebarSyncActive} tabular`}>
                      {agentProg.done}/{agentProg.total}
                    </span>
                  ) : workspaceCount > 0 ? (
                    <span className={`${previewStyles.sidebarNavCount} tabular`}>{workspaceCount} Git</span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </aside>

        <div className={workbench.main}>
          <header className={workbench.mainHeader} data-tauri-drag-region>
            <div className={previewStyles.headerTitleGroup}>
              <h1 className={workbench.mainTitle} tabIndex={-1} ref={heading}>{t("Export preview")}</h1>
              <span className="view-subtitle">
                {providerList.map(item => agentName(item.agent ?? source)).join(" · ")} · {encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}
              </span>
            </div>
          </header>

          {task}
          <div className={previewStyles.reviewBody}>
            <WorkbenchRoute
              source={{ label: t("Source"), value: t("Local agent files") }}
              destination={{ label: t("Destination"), value: t("Choose when saving") }}
            />
            {!task && (staleReason
              ? <WorkbenchTask label={t("Export preview needs refresh")} tone="warning" meta={errorText(staleReason)} />
              : changedPaths?.length
                ? <WorkbenchTask label={t("Export preview refreshed")}
                  meta={t("{0} files or workspaces changed", changedPaths.length)}
                  detail={<ul>{changedPaths.map(path => <li key={path}><code>{path}</code></li>)}</ul>} />
                : !syncingRemote && !lastRemoteSyncReport && <WorkbenchTask label={t("Review the export plan")}
                  meta={t("{0} selected", count)}
                  detail={t("Choose where to save the bundle after reviewing the plan.")} />)}
            <div className={previewStyles.summaryGrid}>
              <div className={previewStyles.summaryTile}>
                <span className={previewStyles.summaryLabel}>{t("Selected items")}</span>
                <span className={`${previewStyles.summaryValue} tabular`}>{visibleCount}</span>
              </div>
              <div className={previewStyles.summaryTile}>
                <span className={previewStyles.summaryLabel}>{t("Git workspaces")}</span>
                <span className={`${previewStyles.summaryValue} tabular`}>{totalWorkspaces}</span>
              </div>
              <div className={previewStyles.summaryTile}>
                <span className={previewStyles.summaryLabel}>{t("Bundle format")}</span>
                <span className={previewStyles.summaryValue}>{encrypt ? ".age" : ".zip"}</span>
              </div>
              <div
                className={previewStyles.summaryTile}
                data-tone={totalAttention > 0 ? "warning" : undefined}
              >
                <span className={previewStyles.summaryLabel}>{t("Needs attention")}</span>
                <span
                  className={`${previewStyles.summaryValue} tabular`}
                  data-tone={totalAttention > 0 ? "warning" : undefined}
                >
                  {totalAttention > 0 ? totalAttention : t("All clear")}
                </span>
              </div>
            </div>

            {onOpenRemoteSetup && (
              <RemoteSyncCard
                config={remoteConfig}
                syncing={Boolean(syncingRemote)}
                cancelling={Boolean(remoteSyncCancelling)}
                progress={remoteSyncProgress}
                lastReport={lastRemoteSyncReport}
                disabled={disabled}
                onConfigure={onOpenRemoteSetup}
              />
            )}

            {includesMemories && !encrypt && (
              <div className={inlineNote({ tone: "warning" })}>
                <IconAlertTriangle size={15} />
                <span>{t("Memory files can contain private information. An encrypted bundle is recommended.")}</span>
              </div>
            )}

            {plan.providers ? visibleProviders.map(provider => {
              const agent = provider.agent ?? source;
              const workspaceCount = getWorkspaces(provider).length;
              return (
                <section
                  id={`export-preview-${agent}`}
                  className={previewStyles.providerSection}
                  key={agent}
                  aria-label={agentName(agent)}
                >
                  <div className={previewStyles.providerHeader}>
                    <img width={16} height={16} src={agentLogos[agent]} alt="" />
                    <h2 className={previewStyles.providerTitle}>{agentName(agent)}</h2>
                    <span className={`${previewStyles.providerMeta} tabular`}>
                      {workspaceCount > 0 ? `${workspaceCount} Git` : ""}
                    </span>
                  </div>
                  <ProviderExportDetails
                    plan={provider}
                    agent={agent}
                    disabled={disabled}
                    syncingRemote={syncingRemote}
                    remoteSyncProgress={remoteSyncProgress}
                    remoteSyncDone={remoteSyncDone}
                    onIncludeProject={path => onIncludeProject(path, agent)}
                  />
                </section>
              );
            }) : (
              <div id={`export-preview-${source}`} className={previewStyles.providerSection}>
                <ProviderExportDetails
                  plan={plan}
                  agent={source}
                  disabled={disabled}
                  syncingRemote={syncingRemote}
                  remoteSyncProgress={remoteSyncProgress}
                  remoteSyncDone={remoteSyncDone}
                  onIncludeProject={path => onIncludeProject(path, source)}
                />
              </div>
            )}
          </div>
        </div>
      </WorkbenchLayout>

      <WorkbenchFooter>
            <span className={previewStyles.footerMeta}>
              {encrypt ? <IconLock size={13} /> : <IconPackage size={13} />}
              <span>{encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}</span>
              <span>·</span>
              <span className="tabular">{t("{0} selected", count)}</span>
            </span>
          <div className={workbench.footerActions}>
            {syncingRemote ? (
              <Button
                variant="subtle"
                color="red"
                disabled={remoteSyncCancelling}
                onClick={onCancelRemoteSync}
              >
                {remoteSyncCancelling ? t("Cancelling…") : t("Cancel")}
              </Button>
            ) : onCancelTask ? (
              <Button variant="subtle" onClick={onCancelTask}>{t("Cancel")}</Button>
            ) : (
              <>
                <Button variant="default" disabled={disabled} onClick={onBackToSelect}>{t("Back to selection")}</Button>
                {!staleReason && onSyncToRemote && (
                  <Button
                    variant="default"
                    leftSection={<IconSync size={14} />}
                    disabled={disabled}
                    onClick={onSyncToRemote}
                  >
                    {t("Push selected files")}
                  </Button>
                )}
                <Button
                  disabled={disabled || (encrypt && !isValidRecipient(recipient))}
                  onClick={staleReason ? onRefreshPreview : onSave}
                >
                  {staleReason ? t("Refresh preview") : encrypt ? t("Save encrypted bundle") : t("Save bundle")}
                </Button>
              </>
            )}
          </div>
      </WorkbenchFooter>
    </section>
  );
}

function ProviderExportDetails({
  plan, agent, disabled, syncingRemote, remoteSyncProgress, remoteSyncDone, onIncludeProject,
}: {
  plan: ExportPreview;
  agent: Agent;
  disabled: boolean;
  syncingRemote?: boolean;
  remoteSyncProgress?: AutoSyncProgress;
  remoteSyncDone?: boolean;
  onIncludeProject: (path: string) => void;
}) {
  const { t } = useLanguage();
  const workspaces = getWorkspaces(plan);
  const archiveOnly = plan.session_plan?.filter(item => item.status === "archive_only") ?? [];
  const mismatchedSessions = archiveOnly.filter(item => item.reason === "session_id_mismatch");
  const unmatchedDirectories = archiveOnly.length - mismatchedSessions.length;
  const suggestedProjects = Array.from(new Set(archiveOnly.flatMap(
    item => item.suggested_project ? [item.suggested_project] : [],
  )));

  return (
    <>
      <CollapsibleDependencies plan={plan} disabled={disabled} />

      {archiveOnly.length > 0 && (
        <div className={previewStyles.reviewAttention}>
          <div className={inlineNote({ tone: "warning" })}>
            <IconAlertTriangle size={15} />
            <span>
              {unmatchedDirectories > 0 && <>{t("Sessions without a matching work directory: {0}. Their originals will be archived.", unmatchedDirectories)}{" "}</>}
              {mismatchedSessions.length > 0 && t("Sessions with mismatched IDs: {0}. Their originals will be archived.", mismatchedSessions.length)}
            </span>
          </div>
          <PreviewFileGroup label={t("Archive-only sessions")} paths={archiveOnly.map(item => item.path)} collapsible />
          {suggestedProjects.length > 0 && (
            <div className={previewStyles.suggestedActions}>
              {suggestedProjects.map(path => (
                <Button
                  key={path}
                  variant="default"
                  title={path}
                  disabled={disabled}
                  onClick={() => onIncludeProject(path)}
                >
                  <span className={previewStyles.projectActionLabel}>
                    {plan.project ? t("Add Git project") : t("Include project")} {pathName(path)}
                  </span>
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {workspaces.length > 0 && (
        <section className={previewStyles.card}>
          <div className={previewStyles.reviewGroupHead} data-open="true">
            <div className={previewStyles.reviewGroupTitle}>
              <IconGitBranch size={15} />
              <h3>{t("Git project scope")}</h3>
              <span className={`${pill()} tabular`}>{workspaces.length}</span>
            </div>
          </div>
          <div className={previewStyles.workspaceList}>
            {workspaces.map(workspace => (
              <WorkspaceRow key={workspace.source} workspace={workspace} />
            ))}
          </div>
        </section>
      )}

      <CategorizedFilesCard
        paths={plan.files}
        agent={agent}
        syncingRemote={syncingRemote}
        remoteSyncProgress={remoteSyncProgress}
        remoteSyncDone={remoteSyncDone}
      />
    </>
  );
}
