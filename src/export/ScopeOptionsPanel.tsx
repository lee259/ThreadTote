import { Button, Checkbox, Textarea } from "@mantine/core";
import type { ReactNode } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { pathName } from "../shared/format";
import { IconChevronRight } from "../shared/icons";
import type { Agent } from "../tauri/protocol";
import type { AgentScopeSummary } from "./ExportView.types";
import { parseExtraProjectFiles } from "./selection";
import * as stage from "../shared/MigrationStage.css";
import * as styles from "./WorkspaceScope.css";

interface ScopeOptionsPanelProps {
  scopes: AgentScopeSummary[];
  encryption: ReactNode;
  disabled: boolean;
  onWorkspacesChange: (checked: boolean, agent: Agent) => void;
  onDependenciesChange: (checked: boolean, agent: Agent) => void;
  onPickProject: (agent: Agent) => void;
  onRemoveProject: (path: string, agent: Agent) => void;
  onPickKnowledge: (agent: Agent) => void;
  onRemoveKnowledge: (path: string, agent: Agent) => void;
  onExtrasChange: (value: string, agent: Agent) => void;
}

export function ScopeOptionsPanel({
  scopes,
  encryption,
  disabled,
  onWorkspacesChange,
  onDependenciesChange,
  onPickProject,
  onRemoveProject,
  onPickKnowledge,
  onRemoveKnowledge,
  onExtrasChange,
}: ScopeOptionsPanelProps) {
  const { t } = useLanguage();
  return (
    <div className={styles.optionsStack}>
      <section className={styles.optionsCard} aria-label={t("Bundle options")}>
        <div className={styles.optionsCardHead}>
          <h3 className={styles.optionsTitle}>{t("Bundle options")}</h3>
        </div>
        {encryption}
      </section>
      {scopes.map(scope => {
        const name = agentName(scope.agent);
        const primaryProject = scope.projects[0];
        const extraCount = parseExtraProjectFiles(scope.extras).length;
        return (
          <section key={scope.agent} className={styles.optionsCard} aria-label={t("{0} options", name)}>
            <div className={styles.optionsCardHead}>
              <h3 className={styles.optionsTitle}>{name}</h3>
              <Button size="compact-xs" variant="default" disabled={disabled} onClick={() => onPickProject(scope.agent)}>
                {primaryProject ? t("Add Git project") : t("Choose project")}
              </Button>
            </div>
            <div className={styles.optionsGroup}>
              <Checkbox
                size="xs"
                label={t("Include associated workspaces")}
                checked={scope.includeWorkspaces}
                disabled={disabled}
                onChange={event => onWorkspacesChange(event.currentTarget.checked, scope.agent)}
              />
              <p className={stage.metadata}>
                {t("Git workspaces include repository history and tracked changes. Review your selected content for sensitive information before sharing the bundle.")}
              </p>
              {scope.agent === "codex" && (
                <Checkbox
                  size="xs"
                  label={t("Include Codex reconnect checklist")}
                  checked={scope.includeDependencies}
                  disabled={disabled}
                  onChange={event => onDependenciesChange(event.currentTarget.checked, scope.agent)}
                />
              )}
            </div>

            {scope.projects.length > 0 && (
              <div className={styles.optionsDivider}>
                <details className={styles.optionsProjectsDisclosure} open={scope.projects.length <= 3}>
                  <summary className={styles.optionsProjectsSummary}>
                    <span className={styles.optionsProjectsSummaryLabel}>
                      <IconChevronRight size={13} className={styles.optionsProjectsChevron} />
                      <span>{t("Git project")}</span>
                    </span>
                    <span className={stage.metadata}>{scope.projects.length}</span>
                  </summary>
                  <ul className={styles.optionsList}>
                    {scope.projects.map(path => (
                      <li key={path} className={styles.optionsListItem}>
                        <div className={styles.optionsPathCopy}>
                          <strong>{pathName(path)}</strong>
                          <span className={`${styles.itemSubpath} mono`} title={path}>{path}</span>
                        </div>
                        <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled}
                          aria-label={t("Remove {0}", path)} onClick={() => onRemoveProject(path, scope.agent)}>
                          {t("Remove")}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </details>
              </div>
            )}

            <div className={styles.optionsDivider}>
              <div className={styles.optionsSubhead}>
                <span>{t("Knowledge files")}</span>
                <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={() => onPickKnowledge(scope.agent)}>
                  {t("Add knowledge file")}
                </Button>
              </div>
              {scope.knowledge.length > 0 && (
                <ul className={styles.optionsList}>
                  {scope.knowledge.map(path => (
                    <li key={path} className={styles.optionsListItem}>
                      <span className={`${styles.itemSubpath} mono`} title={path}>{path}</span>
                      <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled}
                        aria-label={t("Remove {0}", path)} onClick={() => onRemoveKnowledge(path, scope.agent)}>
                        {t("Remove")}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {primaryProject && (
              <div className={styles.optionsDivider}>
                <div className={styles.optionsSubhead}>
                  <label htmlFor={`scope-extras-${scope.agent}`}>{t("Untracked files in the first project")}</label>
                  <span className={stage.metadata}>{t("Paths entered: {0}", extraCount)}</span>
                </div>
                <Textarea
                  id={`scope-extras-${scope.agent}`}
                  placeholder={t("Enter one path relative to the project per line, such as .env.local")}
                  rows={3}
                  disabled={disabled}
                  classNames={{ input: "mono" }}
                  value={scope.extras}
                  onChange={event => onExtrasChange(event.currentTarget.value, scope.agent)}
                />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
