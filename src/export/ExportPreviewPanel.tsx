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
  IconChevronDown,
  IconChevronRight,
  IconGitBranch,
  IconLock,
  IconPackage,
} from "../shared/icons";
import type { Agent, ExportPreview } from "../tauri/protocol";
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
  modeNav?: ReactNode;
  plan: ExportPreview;
  heading: RefObject<HTMLHeadingElement | null>;
  count: number;
  source: Agent;
  encrypt: boolean;
  recipient: string;
  includesMemories: boolean;
  disabled: boolean;
  onIncludeProject: (path: string, source: Agent) => void;
  onBackToSelect: () => void;
  onSave: () => void;
}

export function ExportPreviewPanel({
  modeNav, plan, heading, count, source, encrypt, recipient, includesMemories,
  disabled, onIncludeProject, onBackToSelect, onSave,
}: ExportPreviewPanelProps) {
  const { t } = useLanguage();
  const [activeAgent, setActiveAgent] = useState<Agent | "all">("all");
  const providerList = plan.providers ?? [{ ...plan, agent: plan.agent ?? source }];
  const visibleProviders = activeAgent === "all"
    ? providerList
    : providerList.filter(item => (item.agent ?? source) === activeAgent);

  const totalWorkspaces = visibleProviders.reduce(
    (sum, provider) => sum + getWorkspaces(provider).length,
    0,
  );
  const totalAttention = visibleProviders.reduce((sum, provider) => {
    const archiveOnly = provider.session_plan?.filter(item => item.status === "archive_only").length ?? 0;
    const uncommitted = getWorkspaces(provider).reduce((wsSum, ws) => wsSum + ws.changes.length, 0);
    return sum + archiveOnly + uncommitted;
  }, 0);

  return (
    <section className="view-shell" aria-label={t("Export preview")}>
      <div className={workbench.workbench}>
        <aside className={workbench.sidebar} aria-label={t("Export preview")}>
          {modeNav}
          <nav className={previewStyles.sidebarNav} aria-label={t("Bundle scope")}>
            <span className={previewStyles.sidebarSectionLabel}>{t("Bundle scope")}</span>
            {providerList.length > 1 && (
              <button
                type="button"
                className={previewStyles.sidebarNavBtn}
                data-active={activeAgent === "all" || undefined}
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
              return (
                <button
                  key={agent}
                  type="button"
                  className={previewStyles.sidebarNavBtn}
                  data-active={activeAgent === agent || undefined}
                  onClick={() => setActiveAgent(providerList.length > 1 ? agent : "all")}
                >
                  <img width={15} height={15} src={agentLogos[agent]} alt="" />
                  <span>{agentName(agent)}</span>
                  {workspaceCount > 0 && (
                    <span className={`${previewStyles.sidebarNavCount} tabular`}>{workspaceCount} Git</span>
                  )}
                </button>
              );
            })}
          </nav>
        </aside>

        <div className={previewStyles.mainPane}>
          <header className={previewStyles.mainHeader} data-tauri-drag-region>
            <div className={previewStyles.headerTitleGroup}>
              <h1 tabIndex={-1} ref={heading}>{t("Export preview")}</h1>
              <span className="view-subtitle">
                {providerList.map(item => agentName(item.agent ?? source)).join(" · ")} · {encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}
              </span>
            </div>
            <span className={`${pill()} tabular`}>{t("{0} selected", count)}</span>
          </header>

          <div className={previewStyles.reviewBody}>
            <div className={previewStyles.summaryGrid}>
              <div className={previewStyles.summaryTile}>
                <span className={previewStyles.summaryLabel}>{t("Selected items")}</span>
                <span className={`${previewStyles.summaryValue} tabular`}>{count}</span>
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
                    disabled={disabled}
                    onIncludeProject={path => onIncludeProject(path, agent)}
                  />
                </section>
              );
            }) : (
              <div id={`export-preview-${source}`} className={previewStyles.providerSection}>
                <ProviderExportDetails
                  plan={plan}
                  disabled={disabled}
                  onIncludeProject={path => onIncludeProject(path, source)}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <footer className="stage-footer">
        <div className={previewStyles.footerContent}>
          <span className={previewStyles.footerMeta}>
            {encrypt ? <IconLock size={13} /> : <IconPackage size={13} />}
            <span>{encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}</span>
            <span>·</span>
            <span className="tabular">{t("{0} selected", count)}</span>
          </span>
          <div className={previewStyles.footerActions}>
            <Button variant="default" disabled={disabled} onClick={onBackToSelect}>{t("Back to selection")}</Button>
            <Button
              disabled={disabled || (encrypt && !isValidRecipient(recipient))}
              onClick={onSave}
            >
              {encrypt ? t("Save encrypted bundle") : t("Save bundle")}
            </Button>
          </div>
        </div>
      </footer>
    </section>
  );
}

function ProviderExportDetails({ plan, disabled, onIncludeProject }: {
  plan: ExportPreview;
  disabled: boolean;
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
                  size="xs"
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

      <CategorizedFilesCard paths={plan.files} />
    </>
  );
}
