import { pill, surfaceIcon } from "../shared/appearance.css";
import * as workbenchStyles from "./ExportWorkbench.css";
import { Button, Textarea } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { pathName } from "../shared/format";
import { IconGitBranch } from "../shared/icons";
import type { ExportViewProps } from "./ExportView.types";

type ExportProjectPanelProps = Pick<ExportViewProps,
  "project" | "projects" | "knowledge" | "extras" | "disabled" | "onPickProject" |
  "onRemoveProject" | "onPickKnowledge" | "onRemoveKnowledge" | "onExtrasChange"
> & { extraPathCount: number };

export function ExportProjectPanel({
  project, projects, knowledge, extras, disabled, extraPathCount,
  onPickProject, onRemoveProject, onPickKnowledge, onRemoveKnowledge, onExtrasChange,
}: ExportProjectPanelProps) {
  const { t } = useLanguage();
  return (
    <div className={workbenchStyles.exportScroll}>
      <div className={workbenchStyles.projectSelectorCard}>
        <div className={workbenchStyles.projectSelectorInfo}>
          <span className={surfaceIcon({ shape: "route", tone: project ? "accent" : "neutral" })}>
            <IconGitBranch size={16} />
          </span>
          <div className={workbenchStyles.projectSelectorText}>
            <strong>{project ? pathName(project) : t("No Git project selected")}</strong>
            {project ? (
              <span className={["mono", workbenchStyles.itemSubpath].join(" ")} title={project}>
                {project}
              </span>
            ) : (
              <span className="view-subtitle">{t("Move a local Git repository with its history and working changes.")}</span>
            )}
          </div>
        </div>
        <div className={workbenchStyles.projectSelectorActions}>
          <Button size="xs" variant="default" disabled={disabled} onClick={onPickProject}>{project ? t("Add Git project") : t("Choose project")}</Button>
          {project && (
            <Button
              size="xs"
              variant="subtle"
              color="gray"
              disabled={disabled}
              onClick={() => project && onRemoveProject(project)}
            >{t("Remove")}</Button>
          )}
        </div>
      </div>

      {projects.slice(1).map(path => (
        <div key={path} className={workbenchStyles.projectSelectorCard}>
          <div className={workbenchStyles.projectSelectorText}>
            <strong>{pathName(path)}</strong>
            <span className={[workbenchStyles.itemSubpath, "mono"].join(" ")} title={path}>{path}</span>
          </div>
          <Button size="xs" variant="subtle" disabled={disabled} onClick={() => onRemoveProject(path)}>
            {t("Remove")}
          </Button>
        </div>
      ))}
      <div className={workbenchStyles.projectScopeNotes}>
        <h3>{t("Knowledge files")}</h3>
        <ul>{knowledge.map(path => (
          <li key={path}>
            <span className="item-preview-path">{path}</span>{" "}
            <Button size="compact-xs" variant="subtle" disabled={disabled}
              aria-label={t("Remove {0}", path)} onClick={() => onRemoveKnowledge(path)}>{t("Remove")}</Button>
          </li>
        ))}</ul>
        <Button size="xs" variant="default" disabled={disabled} onClick={onPickKnowledge}>{t("Add knowledge file")}</Button>
      </div>

      <div className={workbenchStyles.projectScopeNotes}>
        <h3>{t("What goes in the bundle")}</h3>
        <ul>
          <li>{t("Current commit (HEAD), its reachable history, and the current branch name")}</li>
          <li>{t("Staged and unstaged changes to tracked files")}</li>
          <li>{t("Git submodules, other branches, and extra worktrees are excluded")}</li>
        </ul>
      </div>

      {project && (
        <div className={workbenchStyles.projectExtrasBox}>
          <div className={workbenchStyles.projectExtrasHead}>
            <span className={pill()}>{t("Paths entered: {0}", extraPathCount)}</span>
          </div>
          <Textarea
            label={t("Untracked files in the first project")}
            placeholder={t("Enter one path relative to the project per line, such as .env.local")}
            autosize
            minRows={3}
            maxRows={7}
            classNames={{ input: "mono" }}
            value={extras}
            onChange={event => onExtrasChange(event.currentTarget.value)}
          />
        </div>
      )}
    </div>
  );
}
