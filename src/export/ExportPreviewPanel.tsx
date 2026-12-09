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

function PreviewFileGroup({
  label,
  paths,
  collapsible,
  tone,
}: {
  label: string;
  paths: string[];
  collapsible?: boolean;
  tone?: "warning";
}) {
  const [open, setOpen] = useState(!collapsible);
  if (!paths.length) return null;

  return (
    <section className={previewStyles.card}>
      <div className={previewStyles.reviewGroupHead}>
        {collapsible ? (
          <button
            type="button"
            className="disclosure-btn"
            aria-expanded={open}
            onClick={() => setOpen(prev => !prev)}
          >
            {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
            <span>{label}</span>
            <span className={pill()}>{paths.length}</span>
          </button>
        ) : (
          <div className={previewStyles.reviewGroupTitle}>
            <h3>{label}</h3>
            <span className={pill({ tone: tone ?? "neutral" })}>{paths.length}</span>
          </div>
        )}
      </div>

      {open && (
        <ul className="mono-file-list" aria-label={label}>
          {paths.map((path, index) => (
            <li key={`${index}:${path}`} className="mono">
              {path}
            </li>
          ))}
        </ul>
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
  const providerList = plan.providers ?? [{ ...plan, agent: plan.agent ?? source }];

  function scrollToProvider(agent: Agent) {
    document.getElementById(`export-preview-${agent}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <section className="view-shell" aria-label={t("Export preview")}>
      <div className={workbench.workbench}>
        <aside className={workbench.sidebar} aria-label={t("Export preview")}>
          {modeNav}
          <div className={previewStyles.sidebarSummary}>
            <span className={previewStyles.sidebarSummaryTitle}>{t("Export preview")}</span>
            <div className={previewStyles.sidebarMetaRow}>
              {encrypt ? <IconLock size={13} /> : <IconPackage size={13} />}
              <span>{encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}</span>
            </div>
            <div className={previewStyles.sidebarMetaRow}>
              <span>{t("{0} selected", count)}</span>
            </div>
          </div>
          <nav className={previewStyles.sidebarNav} aria-label={t("Bundle scope")}>
            {providerList.map(provider => {
              const agent = provider.agent ?? source;
              const itemCount = provider.files.length + (provider.workspaces?.length ?? (provider.project ? 1 : 0));
              return (
                <button
                  key={agent}
                  type="button"
                  className={previewStyles.sidebarNavBtn}
                  onClick={() => scrollToProvider(agent)}
                >
                  <img width={15} height={15} src={agentLogos[agent]} alt="" />
                  <span>{agentName(agent)}</span>
                  <span className={`${previewStyles.sidebarNavCount} tabular`}>{itemCount}</span>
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
            <span className={pill()}>{t("{0} selected", count)}</span>
          </header>

          <div className={previewStyles.reviewBody}>
            <div className={previewStyles.reviewInner}>
              {includesMemories && !encrypt && (
                <div className={inlineNote({ tone: "warning" })}>
                  <IconAlertTriangle size={15} />
                  <span>{t("Memory files can contain private information. An encrypted bundle is recommended.")}</span>
                </div>
              )}

              {plan.providers ? plan.providers.map(provider => {
                const agent = provider.agent;
                const workspaceCount = provider.workspaces?.length ?? (provider.project ? 1 : 0);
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
                        {provider.files.length > 0 && `${provider.files.length}`}
                        {workspaceCount > 0 && ` · ${workspaceCount} Git`}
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
      </div>

      <footer className="stage-footer">
        <div className="stage-footer-content">
          <div className="stage-footer-actions">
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
  const archiveOnly = plan.session_plan?.filter(item => item.status === "archive_only") ?? [];
  const mismatchedSessions = archiveOnly.filter(item => item.reason === "session_id_mismatch");
  const unmatchedDirectories = archiveOnly.length - mismatchedSessions.length;
  const suggestedProjects = Array.from(new Set(archiveOnly.flatMap(
    item => item.suggested_project ? [item.suggested_project] : [],
  )));

  return (
    <>
      {plan.dependencies && <DependencyPanel agent={plan.agent} checklist={plan.dependencies} disabled={disabled} />}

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

      {plan.project && (
        <section className={previewStyles.card}>
          <div className={previewStyles.projectBlock}>
            <div className={previewStyles.reviewProjectHead}>
              <IconGitBranch size={15} />
              <strong>{t("Git project scope")}</strong>
            </div>
            <div className={`mono ${previewStyles.reviewProjectPath}`}>{plan.project}</div>
            {plan.project_head && (
              <div className={`mono ${previewStyles.reviewProjectPath}`}>
                {plan.project_branch} · {plan.project_head.slice(0, 12)}
              </div>
            )}
            <p className="view-subtitle">{t("Includes the current commit and its reachable history.")}</p>
          </div>

          {plan.workspaces && plan.workspaces.length > 1 && (
            <details className={previewStyles.workspaceDisclosure}>
              <summary className={previewStyles.workspaceSummary}>
                <IconChevronRight size={14} className={previewStyles.workspaceChevron} />
                <span>{t("Additional Git workspaces")}</span>
                <span className={pill()}>{plan.workspaces.length - 1}</span>
              </summary>
              <div className={previewStyles.workspaceList}>
                {plan.workspaces.slice(1).map(workspace => (
                  <div key={workspace.source} className={previewStyles.workspaceItem}>
                    <div className={previewStyles.workspaceItemTitle}>
                      {pathName(workspace.source)} · {workspace.branch} · {workspace.head.slice(0, 12)}
                    </div>
                    <p className="view-subtitle item-preview-path">{workspace.source}</p>
                    <PreviewFileGroup label={t("Tracked project files")} paths={workspace.tracked_files} collapsible />
                    <PreviewFileGroup label={t("Uncommitted tracked changes")} paths={workspace.changes} tone="warning" />
                  </div>
                ))}
              </div>
            </details>
          )}
        </section>
      )}

      <PreviewFileGroup
        label={t("Explicitly selected files")}
        paths={plan.files}
        collapsible={plan.files.length > 4}
      />

      <PreviewFileGroup
        label={t("Tracked project files")}
        paths={plan.project_tracked_files.filter(Boolean)}
        collapsible
      />
      <PreviewFileGroup
        label={t("Uncommitted tracked changes")}
        paths={plan.project_tracked_changes}
        tone="warning"
      />
    </>
  );
}
