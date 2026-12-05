import { pill } from "../shared/appearance.css";
import * as workbenchStyles from "./ExportWorkbench.css";
import { Accordion, Button, Checkbox } from "@mantine/core";
import type { ReactNode } from "react";
import { useLanguage } from "../i18n/i18n";
import type { Inventory } from "../tauri/protocol";
import { pathName } from "../shared/format";
import { IconChevronRight, IconFolder } from "../shared/icons";
import type { PreviewItem } from "./ItemPreviewModal";

interface SessionGroup {
  project: string | null;
  sessions: string[];
  key: string;
  expanded: boolean;
}

interface DisplaySession {
  title: string;
  shortId?: string;
  activityLabel?: string;
  accessibleName: string;
}

interface ExportSessionGroupsProps {
  sessionGroups: SessionGroup[];
  isClaude: boolean;
  search: string;
  activeSelectedSet: ReadonlySet<string>;
  inventory: Pick<Inventory, "session_locations" | "session_root">;
  projects: readonly string[];
  changeExpandedGroups: (keys: string[]) => void;
  toggleGroupFiles: (files: string[], allSelected: boolean) => void;
  onToggleSession: (file: string, checked: boolean) => void;
  displaySession: (file: string) => DisplaySession;
  previewButton: (item: PreviewItem) => ReactNode;
}

export function ExportSessionGroups({
  sessionGroups, isClaude, search, activeSelectedSet, inventory, projects,
  changeExpandedGroups, toggleGroupFiles, onToggleSession, displaySession, previewButton,
}: ExportSessionGroupsProps) {
  const { t } = useLanguage();
  return (
    <Accordion
      unstyled
      multiple
      order={2}
      transitionDuration={0}
      keepMounted
      keepMountedMode="display-none"
      chevron={<IconChevronRight size={15} />}
      value={sessionGroups.flatMap(group => group.expanded ? [group.key] : [])}
      onChange={changeExpandedGroups}
      classNames={{
        root: workbenchStyles.sessionGroups,
        item: workbenchStyles.sessionGroup,
        itemTitle: workbenchStyles.sessionGroupHeading,
        control: workbenchStyles.sessionGroupToggle,
        chevron: workbenchStyles.sessionGroupChevron,
        label: workbenchStyles.sessionGroupLabel,
        panel: workbenchStyles.sessionGroupItems,
      }}
    >
      {sessionGroups.map(group => {
        const allGroupSelected = group.sessions.every(s =>
          activeSelectedSet.has(s),
        );
        const groupSelectedCount = group.sessions.filter(s =>
          activeSelectedSet.has(s),
        ).length;

        return (
          <Accordion.Item key={group.key} value={group.key}>
            <div className={workbenchStyles.sessionGroupHead}>
              <Accordion.Control aria-disabled={Boolean(search) || undefined}>
                <IconFolder size={15} className={workbenchStyles.groupFolderIcon} />
                <span className={workbenchStyles.sessionGroupMeta}>
                  <strong className={workbenchStyles.sessionGroupName}>
                    {group.project ? pathName(group.project) : t("Unknown project")}
                  </strong>
                  {group.project && (
                    <span className={[workbenchStyles.sessionGroupPath, "mono"].join(" ")} title={group.project}>
                      {isClaude && <>{t("Working directory")} · </>}{group.project}
                    </span>
                  )}
                </span>
                <span className={pill()}>
                  {groupSelectedCount > 0
                    ? `${groupSelectedCount}/${group.sessions.length}`
                    : group.sessions.length}
                </span>
              </Accordion.Control>
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
                onClick={() => toggleGroupFiles(group.sessions, allGroupSelected)}
              >
                {search
                  ? (allGroupSelected ? t("Clear group matches") : t("Select group matches"))
                  : (allGroupSelected ? t("Clear group") : t("Select group"))}
              </Button>
            </div>

            <Accordion.Panel>
              {group.expanded && group.sessions.map(file => {
                const parsed = displaySession(file);
                const checked = activeSelectedSet.has(file);
                const location = inventory.session_locations?.[file];
                return (
                  <div
                    key={file}
                    className={workbenchStyles.itemRow}
                    data-checked={checked || undefined}
                  >
                    <Checkbox
                      classNames={workbenchStyles.itemCheckbox}
                      aria-label={parsed.accessibleName}
                      checked={checked}
                      onChange={event =>
                        onToggleSession(file, event.currentTarget.checked)
                      }
                      label={
                        <span className={workbenchStyles.itemLabelStack}>
                          <span className={workbenchStyles.itemLabelMain}>
                            <span className={[workbenchStyles.itemTitle, "tabular"].join(" ")} title={parsed.title}>
                              {parsed.title}
                            </span>
                            {parsed.shortId && (
                              <span className={[workbenchStyles.itemId, "mono"].join(" ")}>{parsed.shortId}</span>
                            )}
                          </span>
                          {parsed.activityLabel && (
                            <span className={[workbenchStyles.itemSubpath, "tabular"].join(" ")}>{parsed.activityLabel}</span>
                          )}
                          {!isClaude && <span className={[workbenchStyles.itemSubpath, "mono"].join(" ")} title={file}>{file}</span>}
                          {checked && location && !location.within_codex_home && location.git_root && !projects.includes(location.git_root) && (
                            <span className={workbenchStyles.itemWarning}>
                              {t("Project association needed")}
                            </span>
                          )}
                          {checked && location && !location.within_codex_home && !location.git_root && (
                            <span className={workbenchStyles.itemWarning}>{t("No Git workspace discovered")}</span>
                          )}
                        </span>
                      }
                    />
                    {previewButton({
                      category: "sessions",
                      path: file,
                      displayPath: isClaude && inventory.session_root
                        ? `${inventory.session_root}/${file.replace(/^projects\//, "")}`
                        : undefined,
                      name: parsed.title,
                      project: group.project,
                    })}
                  </div>
                );
              })}
            </Accordion.Panel>
          </Accordion.Item>
        );
      })}
    </Accordion>
  );
}
