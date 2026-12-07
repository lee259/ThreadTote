import { inlineNote } from "../shared/appearance.css";
import * as summaryStyles from "./ExportSelectionSummary.css";
import * as workbenchStyles from "./ExportWorkbench.css";
import { ActionIcon, Button, Checkbox } from "@mantine/core";
import type { ReactNode } from "react";
import { useLanguage } from "../i18n/i18n";
import { pathName } from "../shared/format";
import { IconAlertTriangle, IconChevronRight, IconClose, IconTrash } from "../shared/icons";
import type { ExportViewProps } from "./ExportView.types";
import { type CATEGORIES, isValidRecipient, type CategoryKey } from "./selection";

function SelectionRemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <ActionIcon
      variant="subtle"
      size={20}
      radius="var(--radius-sm)"
      className={summaryStyles.inspectorRemoveBtn}
      aria-label={label}
      onClick={onClick}
    >
      <IconClose size={12} />
    </ActionIcon>
  );
}

type ExportSelectionSummaryProps = Pick<ExportViewProps,
  "selected" | "project" | "projects" | "knowledge" | "encrypt" | "recipient" | "disabled" |
  "includeDependencies" | "onClearAll" | "onIncludeProject" | "onToggleFile" |
  "onRemoveProject" | "onRemoveKnowledge" | "onDependenciesChange"
> & {
  count: number;
  categories: ReadonlyArray<(typeof CATEGORIES)[number]>;
  categoryLabel: (key: CategoryKey, title: string) => string;
  projectSuggestions: string[];
  extraPathCount: number;
  sessionTitle: (file: string) => string;
  isClaude: boolean;
  encryptionControls: ReactNode;
};

export function ExportSelectionSummary({
  selected, project, projects, knowledge, encrypt, recipient, disabled, includeDependencies,
  onClearAll, onIncludeProject, onToggleFile, onRemoveProject, onRemoveKnowledge,
  onDependenciesChange, count, categories, categoryLabel, projectSuggestions,
  extraPathCount, sessionTitle, isClaude, encryptionControls,
}: ExportSelectionSummaryProps) {
  const { t } = useLanguage();
  return (
    <aside className={summaryStyles.exportInspector} aria-label={t("Selection summary")}>
      <div className={summaryStyles.inspectorHead}>
        <div className={summaryStyles.inspectorHeadTitle}>
          <h2>{t("Selected items")}</h2>
        </div>
        {count > 0 && (
          <Button
            size="compact-xs"
            variant="subtle"
            color="gray"
            leftSection={<IconTrash size={12} />}
            onClick={onClearAll}
          >{t("Clear all")}</Button>
        )}
      </div>

      <div className={summaryStyles.inspectorList}>
        {count === 0 ? (
          <div className={summaryStyles.inspectorEmpty}>
            <span className="view-subtitle">{t("Nothing selected")}</span>
          </div>
        ) : (
          <div className={summaryStyles.inspectorGroups}>
            {selected.memories.length > 0 && !encrypt && (
              <div className={inlineNote({ tone: "warning" })}>
                <IconAlertTriangle size={15} />
                <span>{t("Memory files can contain private information. An encrypted bundle is recommended.")}</span>
              </div>
            )}
            {projectSuggestions.length > 0 && (
              <div className={inlineNote({ tone: "warning" })}>
                <div className={summaryStyles.inspectorSuggestions}>
                  <span>{t("Add the suggested projects to resume the selected sessions.")}</span>
                  {projectSuggestions.map(path => (
                    <Button key={path} size="compact-xs" variant="subtle" title={path} disabled={disabled}
                      onClick={() => onIncludeProject(path)}>
                      <span className={workbenchStyles.projectActionLabel}>{t("Use {0}", pathName(path))}</span>
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {categories.map(([key, title]) => {
              const items = selected[key];
              if (!items.length) return null;
              return (
                <div key={key} className="inspector-group">
                  <div className={summaryStyles.inspectorGroupTitle}>
                    <span>{categoryLabel(key, title)}</span>
                    <span>{items.length}</span>
                  </div>
                  <ul className={summaryStyles.inspectorItems}>
                    {items.map(item => (
                      <li key={item} className={summaryStyles.inspectorChip}>
                        <span className={summaryStyles.inspectorChipText} title={item}>
                          {key === "sessions" ? sessionTitle(item) : pathName(item)}
                        </span>
                        <SelectionRemoveButton
                          label={t("Remove {0}", item)}
                          onClick={() => onToggleFile(key, item, false)}
                        />
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}

            {project ? (
              <div className="inspector-group">
                <div className={summaryStyles.inspectorGroupTitle}>
                  <span>{t("Git project")}</span>
                  <span>{projects.length}</span>
                </div>
                {projects.map(path => (
                  <div key={path} className={summaryStyles.inspectorChip}>
                    <span className={summaryStyles.inspectorChipText} title={path}>
                      {pathName(path)}
                      {path === project && extraPathCount > 0 && t(" (+{0} untracked)", extraPathCount)}
                    </span>
                    <SelectionRemoveButton
                      label={t("Remove {0}", path)}
                      onClick={() => onRemoveProject(path)}
                    />
                  </div>
                ))}
              </div>
            ) : null}
            {knowledge.length > 0 && (
              <div className="inspector-group">
                <div className={summaryStyles.inspectorGroupTitle}>
                  <span>{t("Knowledge files")}</span><span>{knowledge.length}</span>
                </div>
                {knowledge.map(path => (
                  <div key={path} className={summaryStyles.inspectorChip}>
                    <span className={summaryStyles.inspectorChipText} title={path}>{pathName(path)}</span>
                    <SelectionRemoveButton
                      label={t("Remove {0}", path)}
                      onClick={() => onRemoveKnowledge(path)}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <details className={summaryStyles.exportOptions}>
        <summary>
          <span className={summaryStyles.exportOptionsHeading}>
            <IconChevronRight size={13} className={summaryStyles.exportOptionsChevron} />
            <span>{t("Bundle options")}</span>
          </span>
          <span className={summaryStyles.exportOptionsStatus}>{encrypt && !isValidRecipient(recipient)
            ? t("Recipient key needed")
            : encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}</span>
        </summary>
        <div className={summaryStyles.exportOptionsBody}>
          {encryptionControls}
          {!isClaude && <Checkbox label={t("Include Codex reconnect checklist")} checked={includeDependencies}
            disabled={disabled} onChange={event => onDependenciesChange(event.currentTarget.checked)} />}
        </div>
      </details>
    </aside>
  );
}
