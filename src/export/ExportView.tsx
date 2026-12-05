import workbenchStyles from "./ExportWorkbench.module.css";
import { exportWorkbench } from "./ExportLayout.css";
import { ExportCategoryPanel } from "./ExportCategoryPanel";
import { ExportPreviewPanel } from "./ExportPreviewPanel";
import { ExportProjectPanel } from "./ExportProjectPanel";
import { ExportSelectionSummary } from "./ExportSelectionSummary";
import { ExportSessionGroups } from "./ExportSessionGroups";
import { useLanguage } from "../i18n/i18n";
import { Button, Checkbox, NativeSelect, Tabs, TextInput } from "@mantine/core";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { ItemPreviewModal, type PreviewItem } from "./ItemPreviewModal";
import {
  CATEGORIES,
  type CategoryKey,
  type ExportSelectionState,
  isValidRecipient,
  parseExtraProjectFiles,
} from "./selection";
import { parseSessionPath } from "../shared/format";
import { IconRefresh } from "../shared/icons";
import type { Agent, Desktop, ExportPreview, Inventory, ItemPreview, Selection } from "../tauri/protocol";

export interface ExportViewProps {
  agent: Agent;
  onAgentChange: (agent: Agent) => void;
  inventory: Inventory;
  selected: ExportSelectionState;
  query: string;
  project?: string;
  projects: string[];
  knowledge: string[];
  extras: string;
  encrypt: boolean;
  includeDependencies: boolean;
  recipient: string;
  exportPreview?: { selection: Selection; plan: ExportPreview };
  exportHeading: RefObject<HTMLHeadingElement | null>;
  disabled: boolean;
  onQueryChange: (value: string) => void;
  onToggleFile: (key: CategoryKey, file: string, checked: boolean) => void;
  onBatchSetFiles: (key: CategoryKey, files: string[]) => void;
  onClearAll: () => void;
  onPickProject: () => void;
  onIncludeProject: (path: string) => void;
  onRemoveProject: (path: string) => void;
  onPickKnowledge: () => void;
  onRemoveKnowledge: (path: string) => void;
  onExtrasChange: (value: string) => void;
  onEncryptChange: (checked: boolean) => void;
  onDependenciesChange: (checked: boolean) => void;
  onRecipientChange: (value: string) => void;
  onScan: () => void;
  onPreviewItem: Desktop["previewItem"];
  onPreview: () => void;
  onBackToSelect: () => void;
  onSave: () => void;
}

type ExportTab = CategoryKey | "project";

export function ExportView({
  agent,
  onAgentChange,
  inventory,
  selected,
  query,
  project,
  projects,
  knowledge,
  extras,
  encrypt,
  includeDependencies,
  recipient,
  exportPreview,
  exportHeading,
  disabled,
  onQueryChange,
  onToggleFile,
  onBatchSetFiles,
  onClearAll,
  onPickProject,
  onIncludeProject,
  onRemoveProject,
  onPickKnowledge,
  onRemoveKnowledge,
  onExtrasChange,
  onEncryptChange,
  onDependenciesChange,
  onRecipientChange,
  onScan,
  onPreviewItem,
  onPreview,
  onBackToSelect,
  onSave,
}: ExportViewProps) {
  const { t, language } = useLanguage();
  const [activeTab, setActiveTab] = useState<ExportTab>("skills");
  const [toggledGroups, setToggledGroups] = useState<Record<string, boolean>>({});
  const [itemPreview, setItemPreview] = useState<{
    item: PreviewItem;
    result?: ItemPreview;
    error?: string;
  }>();
  const isClaude = agent === "claude-code";
  const categories = isClaude
    ? CATEGORIES.filter(([key]) => key !== "artifacts")
    : CATEGORIES;
  function categoryLabel(key: CategoryKey, title: string) {
    if (isClaude && key === "sessions") return t("Claude Code sessions");
    if (isClaude && key === "skills") return t("Claude Code skills");
    if (isClaude && key === "guidance") return "CLAUDE.md";
    if (isClaude && key === "memories") return t("Auto memory");
    return t(title);
  }
  function displaySession(file: string, id?: string) {
    const parsed = parseSessionPath(file, id);
    const timestamp = inventory.session_dates?.[file];
    const date = timestamp ? new Date(timestamp) : undefined;
    const fallback = isClaude
      ? date && !Number.isNaN(date.getTime()) ? date.toLocaleString(language) : t("Claude Code session")
      : parsed.title;
    const title = inventory.session_titles?.[file];
    const activity = inventory.session_activity_ms?.[file];
    return {
      ...parsed,
      title: title || fallback,
      activityLabel: activity === undefined ? undefined : t("Last activity: {0}", new Date(activity).toLocaleString(language)),
      accessibleName: title ? `${title} · ${file}` : file,
      shortId: isClaude ? parsed.filename.replace(/\.jsonl$/, "").slice(0, 8) : parsed.shortId,
    };
  }

  useEffect(() => {
    setActiveTab(agent === "claude-code" ? "sessions" : "skills");
    setToggledGroups({});
    setItemPreview(undefined);
  }, [agent]);

  async function openItemPreview(item: PreviewItem) {
    setItemPreview({ item });
    try {
      const result = await onPreviewItem(item.category, item.path);
      setItemPreview(current => current?.item === item ? { item, result } : current);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setItemPreview(current => current?.item === item ? { item, error: message } : current);
    }
  }

  function previewButton(item: PreviewItem) {
    return (
      <Button
        className={workbenchStyles.itemPreviewButton}
        size="compact-xs"
        variant="subtle"
        color="gray"
        disabled={disabled}
        aria-label={t("Preview {0}", item.path)}
        onClick={() => void openItemPreview(item)}
      >{t("Preview")}</Button>
    );
  }

  const search = query.trim().toLowerCase();
  const extraPaths = useMemo(() => parseExtraProjectFiles(extras), [extras]);

  const sessionProjects = useMemo(
    () =>
      inventory.session_projects
        .map(group => ({
          ...group,
          key: group.project === null ? "unknown" : `project-${encodeURIComponent(group.project)}`,
          sessions: [...(
            !search || group.project?.toLowerCase().includes(search)
              ? group.sessions
              : group.sessions.filter(file => file.toLowerCase().includes(search)
                || inventory.session_titles?.[file]?.toLowerCase().includes(search))
          )].sort((a, b) =>
            (inventory.session_activity_ms?.[b] ?? 0) - (inventory.session_activity_ms?.[a] ?? 0)),
        }))
        .filter(group => group.sessions.length > 0),
    [inventory.session_projects, inventory.session_titles, inventory.session_activity_ms, search],
  );

  const filteredByCategory = useMemo<Record<CategoryKey, string[]>>(
    () => ({
      skills: inventory.skills.filter(file => file.toLowerCase().includes(search)),
      sessions: sessionProjects.flatMap(group => group.sessions),
      artifacts: inventory.artifacts.filter(file => file.toLowerCase().includes(search)),
      guidance: inventory.guidance.filter(file => file.toLowerCase().includes(search)),
      memories: inventory.memories.filter(file => file.toLowerCase().includes(search)),
      configuration: (inventory.configuration ?? []).filter(file => file.toLowerCase().includes(search)),
    }),
    [inventory.skills, inventory.artifacts, inventory.guidance, inventory.memories, inventory.configuration, sessionProjects, search],
  );

  const count = CATEGORIES.reduce(
    (sum, [key]) => sum + selected[key].length,
    projects.length + knowledge.length + Number(includeDependencies),
  );
  const suggestedRoots = Array.from(new Set(selected.sessions.flatMap(path => {
    const location = inventory.session_locations?.[path];
    return location?.git_root && !location.within_codex_home ? [location.git_root] : [];
  })));
  const projectSuggestions = suggestedRoots.filter(path => !projects.includes(path));

  const trimmedRecipient = recipient.trim();
  const recipientError =
    encrypt && trimmedRecipient.length > 0 && !isValidRecipient(trimmedRecipient)
      ? t("Enter a public key starting with age1, using lowercase letters and digits.")
      : undefined;

  const encryptionControls = (
    <div className={workbenchStyles.encryptBlock}>
      <Checkbox
        label={t("Encrypt with the recipient’s public key")}
        checked={encrypt}
        disabled={disabled}
        onChange={event => onEncryptChange(event.currentTarget.checked)}
      />
      {encrypt && (
        <TextInput
          label={t("Recipient’s public key")}
          placeholder="age1…"
          spellCheck={false}
          value={recipient}
          error={recipientError}
          classNames={{ input: "mono" }}
          onChange={event => onRecipientChange(event.currentTarget.value)}
        />
      )}
    </div>
  );

  if (exportPreview) {
    return <ExportPreviewPanel
      plan={exportPreview.plan}
      heading={exportHeading}
      count={count}
      project={project}
      isClaude={isClaude}
      encrypt={encrypt}
      recipient={recipient}
      includesMemories={selected.memories.length > 0}
      disabled={disabled}
      onIncludeProject={onIncludeProject}
      onBackToSelect={onBackToSelect}
      onSave={onSave}
    />;
  }

  const activeCategory = activeTab === "project" ? null : activeTab;
  const activeFiles = activeCategory ? filteredByCategory[activeCategory] : [];
  const activeSelectedSet = activeCategory ? new Set(selected[activeCategory]) : new Set<string>();
  const sessionGroups = (activeCategory === "sessions" ? sessionProjects : []).map((group, index) => ({
    ...group,
    expanded: Boolean(search) || (toggledGroups[group.key] ?? (sessionProjects.length <= 5 || index < 2)),
  }));

  function changeExpandedGroups(keys: string[]) {
    if (search) return;
    const expanded = new Set(keys);
    const changed = sessionGroups.find(group => group.expanded !== expanded.has(group.key));
    if (changed) setToggledGroups(previous => ({ ...previous, [changed.key]: expanded.has(changed.key) }));
  }

  const otherMatches = search
    ? CATEGORIES.flatMap(([key, label]) => {
        const count = filteredByCategory[key].length;
        return key !== activeTab && count > 0 ? [{ key, label, count }] : [];
      })
    : [];

  function toggleGroupFiles(groupFiles: string[], allSelectedInGroup: boolean) {
    const current = selected.sessions;
    if (allSelectedInGroup) {
      const drop = new Set(groupFiles);
      onBatchSetFiles(
        "sessions",
        current.filter(item => !drop.has(item)),
      );
    } else {
      onBatchSetFiles("sessions", Array.from(new Set([...current, ...groupFiles])));
    }
  }

  return (
    <section className="view-shell" aria-label={t("Export workspace")}>
      <header className="view-head">
        <div className="view-head-copy">
          <h1>{t("Export workspace")}</h1>
        </div>
        <div className="view-head-actions">
          <NativeSelect size="xs" aria-label={t("Source agent")} value={agent} disabled={disabled}
            data={[{ value: "codex", label: "Codex" }, { value: "claude-code", label: "Claude Code" }]}
            onChange={event => onAgentChange(event.currentTarget.value as Agent)} />
          <Button
            size="xs"
            variant="default"
            leftSection={<IconRefresh size={14} />}
            disabled={disabled}
            onClick={onScan}
          >{t("Rescan")}</Button>
        </div>
      </header>

      <div className={exportWorkbench}>
        <Tabs
          unstyled
          keepMounted={false}
          value={activeTab}
          onChange={value => {
            const category = categories.find(([key]) => key === value);
            if (category) setActiveTab(category[0]);
            else if (value === "project") setActiveTab(value);
          }}
          classNames={{
            root: workbenchStyles.exportSelector,
            list: workbenchStyles.categoryTabs,
            tab: workbenchStyles.categoryTab,
            tabLabel: workbenchStyles.categoryTabLabel,
            panel: workbenchStyles.exportListArea,
          }}
        >
          <Tabs.List aria-label={t("Export categories")}>
            {categories.map(([key, title]) => {
              const visibleCount = filteredByCategory[key].length;
              const selectedCount = selected[key].length;
              return (
                <Tabs.Tab key={key} value={key}>
                  <span>{categoryLabel(key, title)}</span>
                  <span className={[workbenchStyles.tabCount, "tabular"].join(" ")}>{visibleCount}</span>
                  {selectedCount > 0 && (
                    <span className={[workbenchStyles.tabSelectedBadge, "tabular"].join(" ")}>{selectedCount}</span>
                  )}
                </Tabs.Tab>
              );
            })}

            <Tabs.Tab value="project">
              <span>{t("Git project")}</span>
              {project && (
                <span className={workbenchStyles.tabSelectedBadge}>{projects.length}</span>
              )}
            </Tabs.Tab>
          </Tabs.List>

          {categories.map(([key]) => activeCategory !== key ? (
            <Tabs.Panel key={key} value={key}>{null}</Tabs.Panel>
          ) : (
            <Tabs.Panel key={key} value={key}>
              <ExportCategoryPanel
                activeCategory={activeCategory}
                activeFiles={activeFiles}
                selectedFiles={selected[activeCategory]}
                query={query}
                isClaude={isClaude}
                sessionRoot={inventory.session_root}
                memorySizes={inventory.memory_sizes}
                otherMatches={otherMatches}
                sessionContent={activeCategory === "sessions" ? (
                  <ExportSessionGroups
                    sessionGroups={sessionGroups}
                    isClaude={isClaude}
                    search={search}
                    activeSelectedSet={activeSelectedSet}
                    inventory={inventory}
                    projects={projects}
                    changeExpandedGroups={changeExpandedGroups}
                    toggleGroupFiles={toggleGroupFiles}
                    onToggleSession={(file, checked) => onToggleFile("sessions", file, checked)}
                    displaySession={displaySession}
                    previewButton={previewButton}
                  />
                ) : null}
                onJumpToCategory={setActiveTab}
                onQueryChange={onQueryChange}
                onToggleFile={onToggleFile}
                onBatchSetFiles={onBatchSetFiles}
                previewButton={previewButton}
              />
            </Tabs.Panel>
          ))}
          <Tabs.Panel value="project">
            <ExportProjectPanel
              project={project}
              projects={projects}
              knowledge={knowledge}
              extras={extras}
              disabled={disabled}
              extraPathCount={extraPaths.length}
              onPickProject={onPickProject}
              onRemoveProject={onRemoveProject}
              onPickKnowledge={onPickKnowledge}
              onRemoveKnowledge={onRemoveKnowledge}
              onExtrasChange={onExtrasChange}
            />
          </Tabs.Panel>
        </Tabs>

        <ExportSelectionSummary
          selected={selected}
          project={project}
          projects={projects}
          knowledge={knowledge}
          encrypt={encrypt}
          recipient={recipient}
          disabled={disabled}
          includeDependencies={includeDependencies}
          onClearAll={onClearAll}
          onIncludeProject={onIncludeProject}
          onToggleFile={onToggleFile}
          onRemoveProject={onRemoveProject}
          onRemoveKnowledge={onRemoveKnowledge}
          onDependenciesChange={onDependenciesChange}
          count={count}
          categories={categories}
          categoryLabel={categoryLabel}
          projectSuggestions={projectSuggestions}
          extraPathCount={extraPaths.length}
          sessionTitle={file => displaySession(file).title}
          isClaude={isClaude}
          encryptionControls={encryptionControls}
        />
      </div>
      <footer className="stage-footer">
        <div className="stage-footer-content">
          <span className="stage-footer-note" aria-live="polite">{t("{0} selected", count)}</span>
          <div className="stage-footer-actions">
            <Button disabled={!count || disabled || (encrypt && !isValidRecipient(recipient))} onClick={onPreview}>{t("Preview export")}</Button>
          </div>
        </div>
      </footer>
      <ItemPreviewModal preview={itemPreview} onClose={() => setItemPreview(undefined)} />
    </section>
  );
}
