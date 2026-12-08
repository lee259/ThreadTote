import { inlineNote, pill, surfaceIcon } from "../shared/appearance.css";
import * as previewStyles from "./ExportPreviewPanel.css";
import { Button } from "@mantine/core";
import { type ReactNode, type RefObject, useState } from "react";
import * as workbench from "../shared/Workbench.css";
import { agentName } from "../shared/agents";
import { useLanguage } from "../i18n/i18n";
import { DependencyPanel } from "../restore/DependencyPanel";
import { pathName } from "../shared/format";
import { IconAlertTriangle, IconChevronDown, IconChevronRight, IconGitBranch, IconLock, IconPackage } from "../shared/icons";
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
    <section className={previewStyles.reviewGroup}>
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
            <span className={pill()}>
              {paths.length}
            </span>
          </button>
        ) : (
          <div className={previewStyles.reviewGroupTitle}>
            <h3>{label}</h3>
            <span className={pill({ tone: tone ?? "neutral" })}>
              {paths.length}
            </span>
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
  return (
    <section className="view-shell" aria-label={t("Export preview")}>
      <div className={workbench.workbench}>
        <div className={workbench.sidebar}>{modeNav}</div>
        <div className={workbench.main}>
          <div className={previewStyles.exportReview}>
        <div className={previewStyles.reviewBanner}>
          <span className={surfaceIcon({ shape: "route", tone: "neutral" })}>
            {encrypt ? <IconLock size={17} /> : <IconPackage size={17} />}
          </span>
          <div className={previewStyles.reviewBannerText}>
            <h1 tabIndex={-1} ref={heading}>{t("Export preview")}</h1>
            <span className="view-subtitle">
              {plan.providers?.map(item => agentName(item.agent)).join(" · ") ?? agentName(source)} · {encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}
            </span>
          </div>
          <span className={pill()}>{t("{0} selected", count)}</span>
        </div>

        <div className={previewStyles.reviewBody}>
          {includesMemories && !encrypt && (
            <div className={inlineNote({ tone: "warning" })}>
              <IconAlertTriangle size={15} />
              <span>{t("Memory files can contain private information. An encrypted bundle is recommended.")}</span>
            </div>
          )}
          {plan.providers ? plan.providers.map(provider => (
            <section className={previewStyles.reviewProjectCard} key={provider.agent} aria-label={agentName(provider.agent)}>
              <h3>{agentName(provider.agent)}</h3>
              <ProviderExportDetails plan={provider} disabled={disabled} onIncludeProject={path => onIncludeProject(path, provider.agent)} />
            </section>
          )) : (
            <ProviderExportDetails plan={plan} disabled={disabled} onIncludeProject={path => onIncludeProject(path, source)} />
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
        <section className={previewStyles.reviewProjectCard}>
          <div className={previewStyles.reviewProjectHead}>
            <IconGitBranch size={15} />
            <strong>{t("Git project scope")}</strong>
          </div>
          <div className={["mono", previewStyles.reviewProjectPath].join(" ")}>{plan.project}</div>
          {plan.project_head && (
            <div className={["mono", previewStyles.reviewProjectPath].join(" ")}>
              {plan.project_branch} · {plan.project_head.slice(0, 12)}
            </div>
          )}
          <p className="view-subtitle">{t("Includes the current commit and its reachable history.")}</p>
        </section>
      )}

      {plan.workspaces && plan.workspaces.length > 1 && (
        <section className={previewStyles.reviewGroup}>
          <details className={previewStyles.workspaceDisclosure}>
            <summary className={previewStyles.workspaceSummary}>
              <IconChevronRight size={14} className={previewStyles.workspaceChevron} />
              <span>{t("Additional Git workspaces")}</span>
              <span className={pill()}>{plan.workspaces.length - 1}</span>
            </summary>
            <div className={previewStyles.workspaceList}>
              {plan.workspaces.slice(1).map(workspace => (
                <section key={workspace.source} className={previewStyles.reviewProjectCard}>
                  <strong>{pathName(workspace.source)} · {workspace.branch} · {workspace.head.slice(0, 12)}</strong>
                  <p className="view-subtitle item-preview-path">{workspace.source}</p>
                  <PreviewFileGroup label={t("Tracked project files")} paths={workspace.tracked_files} collapsible />
                  <PreviewFileGroup label={t("Uncommitted tracked changes")} paths={workspace.changes} tone="warning" />
                </section>
              ))}
            </div>
          </details>
        </section>
      )}

      <PreviewFileGroup label={t("Explicitly selected files")} paths={plan.files}
        collapsible={plan.files.length > 4} />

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
