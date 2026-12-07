import * as workbenchStyles from "./ExportWorkbench.css";
import { exportWorkbench } from "./ExportLayout.css";
import type { ExportViewProps } from "./ExportView.types";
import { ExportOverview } from "./ExportOverview";
import { ExportCategoryPanel } from "./ExportCategoryPanel";
import { ExportPreviewPanel } from "./ExportPreviewPanel";
import { ExportProjectPanel } from "./ExportProjectPanel";
import { ExportSelectionSummary } from "./ExportSelectionSummary";
import { ExportSessionGroups } from "./ExportSessionGroups";
import { useLanguage } from "../i18n/i18n";
import { Button, Checkbox, Tabs, TextInput } from "@mantine/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { ItemPreviewModal, type PreviewItem } from "./ItemPreviewModal";
import {
  CATEGORIES,
  associatedWorkspaces,
  type CategoryKey,
  isValidRecipient,
  parseExtraProjectFiles,
} from "./selection";
import { parseSessionPath } from "../shared/format";
import type { ItemPreview } from "../tauri/protocol";

type ExportTab = CategoryKey | "project";

export function ExportView({
  agent,
  canExport,
  bundleCount,
  bundleAgents,
  inventory,
  summary,
  selected,
  query,
  project,
  projects,
  knowledge,
  extras,
  encrypt,
  includeDependencies,
  includeWorkspaces,
  recipient,
  exportPreview,
  savedPath,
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
  onWorkspacesChange,
  onCreate,
  onRestore,
  onPreviewItem,
  onPreview,
  onBackToSelect,
  onSave,
}: ExportViewProps & { onRestore: () => void }) {
  const { t, language } = useLanguage();
  const [details, setDetails] = useState(false);
  const previousDetails = useRef(details);
  const [activeTab, setActiveTab] = useState<ExportTab>(agent === "claude-code" ? "sessions" : "skills");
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
    if (previousDetails.current !== details) exportHeading.current?.focus({ preventScroll: true });
    previousDetails.current = details;
  }, [details, exportHeading]);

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

  const sessionProjects = useMemo(() => {
    const terms = search ? search.split(/\s+/) : [];
    return inventory.session_projects
      .map(group => {
        const project = group.project?.toLowerCase();
        const remainingTerms = terms.filter(term => !project?.includes(term));
        const sessions = remainingTerms.length === 0 ? [...group.sessions] : group.sessions.filter(file => {
          const path = file.toLowerCase();
          const title = inventory.session_titles?.[file]?.toLowerCase();
          return remainingTerms.every(term => path.includes(term) || title?.includes(term));
        });
        sessions.sort((a, b) =>
          (inventory.session_activity_ms?.[b] ?? 0) - (inventory.session_activity_ms?.[a] ?? 0));
        return {
          ...group,
          key: group.project === null ? "unknown" : `project-${encodeURIComponent(group.project)}`,
          sessions,
        };
      })
      .filter(group => group.sessions.length > 0);
  }, [inventory.session_projects, inventory.session_titles, inventory.session_activity_ms, search]);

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
  const suggestedRoots = associatedWorkspaces(inventory, selected.sessions);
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
          disabled={disabled}
          value={recipient}
          error={recipientError}
          classNames={{ input: "mono" }}
          onChange={event => onRecipientChange(event.currentTarget.value)}
        />
      )}
    </div>
  );

  if ((!details && !exportPreview) || savedPath) {
    const missingWorkspaces = selected.sessions.filter(path => {
      const location = inventory.session_locations?.[path];
      return !location?.within_codex_home && (!location?.git_root || !projects.includes(location.git_root));
    }).length;
    return <ExportOverview
      summary={summary} agent={agent} disabled={disabled} canExport={canExport}
      bundleCount={bundleCount} bundleAgents={bundleAgents}
      needsKey={encrypt && !isValidRecipient(recipient)} includeWorkspaces={includeWorkspaces}
      includeDependencies={includeDependencies} missingWorkspaces={missingWorkspaces}
      encryption={encryptionControls} savedPath={savedPath} heading={exportHeading}
      onDetails={() => setDetails(true)}
      onWorkspacesChange={onWorkspacesChange} onDependenciesChange={onDependenciesChange}
      onScan={onScan} onCreate={onCreate} onRestore={onRestore} onBack={() => {
        setDetails(false);
        onBackToSelect();
      }}
    />;
  }

  if (exportPreview) {
    return <ExportPreviewPanel
      plan={exportPreview.plan}
      heading={exportHeading}
      count={bundleCount}
      source={exportPreview.selections[0]?.agent ?? "codex"}
      encrypt={encrypt}
      recipient={recipient}
      includesMemories={exportPreview.selections.some(selection => selection.memories.length > 0)}
      disabled={disabled}
      onIncludeProject={(path, source) => { setDetails(true); onIncludeProject(path, source); }}
      onBackToSelect={() => { setDetails(true); onBackToSelect(); }}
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
          <h1 tabIndex={-1} ref={exportHeading}>{t("Export workspace")}</h1>
        </div>
        <div className="view-head-actions">
          <Button size="xs" variant="default" disabled={disabled} onClick={() => setDetails(false)}>{t("Back to local inventory")}</Button>
        </div>
      </header>

      <div className={exportWorkbench} inert={disabled}>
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
            <Button disabled={!canExport || disabled} onClick={onPreview}>{t("Preview export")}</Button>
          </div>
        </div>
      </footer>
      <ItemPreviewModal preview={itemPreview} onClose={() => setItemPreview(undefined)} />
    </section>
  );
}
