import "./export.css";
import { DependencyPanel } from "../restore/DependencyPanel";
import { useLanguage } from "../i18n/i18n";
import { Button, Checkbox, NativeSelect, Textarea, TextInput } from "@mantine/core";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { ItemPreviewModal, type PreviewItem } from "./ItemPreviewModal";
import {
  CATEGORIES,
  type CategoryKey,
  type ExportSelectionState,
  isValidRecipient,
  parseExtraProjectFiles,
} from "./selection";
import { formatSize, parentPath, parseSessionPath, pathName } from "../shared/format";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconFolder,
  IconGitBranch,
  IconLock,
  IconPackage,
  IconRefresh,
  IconSearch,
  IconTrash,
} from "../shared/icons";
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
    <section className="review-group">
      <div className="review-group-head">
        {collapsible ? (
          <button
            type="button"
            className="disclosure-btn"
            aria-expanded={open}
            onClick={() => setOpen(prev => !prev)}
          >
            {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
            <span>{label}</span>
            <span className="pill" data-tone="neutral">
              {paths.length}
            </span>
          </button>
        ) : (
          <div className="review-group-title">
            <h3>{label}</h3>
            <span className="pill" data-tone={tone ?? "neutral"}>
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
        className="item-preview-button"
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
    <div className="encrypt-block">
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
    const archiveOnly = exportPreview.plan.session_plan?.filter(item => item.status === "archive_only") ?? [];
    const suggestedProjects = Array.from(new Set(archiveOnly.flatMap(
      item => item.suggested_project ? [item.suggested_project] : [],
    )));
    return (
      <section className="view-shell" aria-label={t("Export workspace")}>
        <header className="view-head">
          <div className="view-head-copy">
            <h1>{t("Export workspace")}</h1>
          </div>
        </header>

        <div className="export-review">
          <div className="review-banner">
            <span className="route-slot-icon" data-tone="neutral">
              {encrypt ? <IconLock size={17} /> : <IconPackage size={17} />}
            </span>
            <div className="review-banner-text">
              <h2 tabIndex={-1} ref={exportHeading}>{t("Export preview")}</h2>
              <span className="view-subtitle">
                {isClaude ? "Claude Code" : "Codex"} · {encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}
              </span>
            </div>
            <span className="pill" data-tone="neutral">{t("{0} selected", count)}</span>
          </div>

          <div className="review-body">
            {exportPreview.plan.dependencies && <DependencyPanel checklist={exportPreview.plan.dependencies} disabled={disabled} />}
            {selected.memories.length > 0 && !encrypt && (
              <div className="inline-note" data-tone="warning">
                <IconAlertTriangle size={15} />
                <span>{t("Memory files can contain private information. An encrypted bundle is recommended.")}</span>
              </div>
            )}
            {archiveOnly.length > 0 && (
              <div className="review-attention">
                <div className="inline-note" data-tone="warning">
                  <IconAlertTriangle size={15} />
                  <span>{t("Sessions without a matching work directory: {0}. Their originals will be archived.", archiveOnly.length)}</span>
                </div>
                <PreviewFileGroup label={t("Archive-only sessions")} paths={archiveOnly.map(item => item.path)} collapsible />
                {suggestedProjects.map(path => (
                  <Button
                    key={path}
                    variant="default"
                    size="xs"
                    title={path}
                    disabled={disabled}
                    onClick={() => onIncludeProject(path)}
                  >
                    <span className="project-action-label">
                      {project ? t("Add Git project") : t("Include project")} {pathName(path)}
                    </span>
                  </Button>
                ))}
              </div>
            )}

            {exportPreview.plan.project && (
              <section className="review-project-card">
                <div className="review-project-head">
                  <IconGitBranch size={15} />
                  <strong>{t("Git project scope")}</strong>
                </div>
                <div className="mono review-project-path">{exportPreview.plan.project}</div>
                {exportPreview.plan.project_head && (
                  <div className="mono review-project-path">
                    {exportPreview.plan.project_branch} · {exportPreview.plan.project_head.slice(0, 12)}
                  </div>
                )}
                <p className="view-subtitle">{t("Includes the current commit and its reachable history.")}</p>
              </section>
            )}

            {exportPreview.plan.workspaces?.slice(1).map(workspace => (
              <section key={workspace.source} className="review-project-card">
                <strong>{pathName(workspace.source)} · {workspace.branch} · {workspace.head.slice(0, 12)}</strong>
                <p className="view-subtitle item-preview-path">{workspace.source}</p>
                <PreviewFileGroup label={t("Tracked project files")} paths={workspace.tracked_files} collapsible />
                <PreviewFileGroup label={t("Uncommitted tracked changes")} paths={workspace.changes} tone="warning" />
              </section>
            ))}

            <PreviewFileGroup label={t("Explicitly selected files")} paths={exportPreview.plan.files}
              collapsible={exportPreview.plan.files.length > 4} />

            <PreviewFileGroup
              label={t("Tracked project files")}
              paths={exportPreview.plan.project_tracked_files.filter(Boolean)}
              collapsible
            />
            <PreviewFileGroup
              label={t("Uncommitted tracked changes")}
              paths={exportPreview.plan.project_tracked_changes}
              tone="warning"
            />
          </div>

          <footer className="review-footer">
            <div className="review-footer-actions">
              <Button variant="default" disabled={disabled} onClick={onBackToSelect}>{t("Back to selection")}</Button>
              <Button
                disabled={disabled || (encrypt && !isValidRecipient(recipient))}
                onClick={onSave}
              >
                {encrypt ? t("Save encrypted bundle") : t("Save bundle")}
              </Button>
            </div>
          </footer>
        </div>
      </section>
    );
  }

  const activeCategory = activeTab === "project" ? null : activeTab;
  const activeFiles = activeCategory ? filteredByCategory[activeCategory] : [];
  const activeSelectedSet = activeCategory ? new Set(selected[activeCategory]) : new Set<string>();
  const allVisibleSelected =
    activeFiles.length > 0 && activeFiles.every(file => activeSelectedSet.has(file));

  const otherMatches = search
    ? CATEGORIES.filter(
        ([key]) => key !== activeTab && filteredByCategory[key].length > 0,
      )
    : [];

  function selectVisibleInCategory() {
    if (!activeCategory) return;
    const merged = Array.from(new Set([...selected[activeCategory], ...activeFiles]));
    onBatchSetFiles(activeCategory, merged);
  }

  function clearActiveCategory() {
    if (!activeCategory) return;
    onBatchSetFiles(activeCategory, []);
  }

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

      <div className="export-workbench">
        <div className="export-selector">
          <div className="category-tabs" role="tablist" aria-label={t("Export categories")}>
            {categories.map(([key, title]) => {
              const visibleCount = filteredByCategory[key].length;
              const selectedCount = selected[key].length;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === key}
                  className="category-tab"
                  data-active={activeTab === key || undefined}
                  onClick={() => setActiveTab(key)}
                >
                  <span>{categoryLabel(key, title)}</span>
                  <span className="tab-count tabular">{visibleCount}</span>
                  {selectedCount > 0 && (
                    <span className="tab-selected-badge tabular">{selectedCount}</span>
                  )}
                </button>
              );
            })}

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "project"}
              className="category-tab"
              data-active={activeTab === "project" || undefined}
              onClick={() => setActiveTab("project")}
            >
              <span>{t("Git project")}</span>
              {project && (
                <span className="tab-selected-badge">{projects.length}</span>
              )}
            </button>
          </div>

          {activeCategory ? (
            <div className="export-list-area" role="tabpanel">
              <div className="export-subbar">
                <div className="export-subbar-left">
                  <span className="export-subbar-stats">{t("Showing {0} · Selected {1}", activeFiles.length, selected[activeCategory].length)}</span>
                  <div className="export-subbar-actions">
                    {selected[activeCategory].length > 0 && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        color="gray"
                        onClick={clearActiveCategory}
                      >{t("Clear category")}</Button>
                    )}
                    {activeFiles.length > 0 && !allVisibleSelected && (
                      <Button size="compact-xs" variant="subtle" color="gray" onClick={selectVisibleInCategory}>{t("Select visible")}</Button>
                    )}
                  </div>
                </div>
                <TextInput
                  className="export-search-input"
                  size="xs"
                  aria-label={t("Filter items")}
                  placeholder={t("Search by path, project, or name")}
                  value={query}
                  leftSection={<IconSearch size={13} />}
                  rightSection={
                    query ? (
                      <button
                        type="button"
                        className="icon-clear-btn"
                        aria-label={t("Clear filter")}
                        onClick={() => onQueryChange("")}
                      >
                        <IconClose size={12} />
                      </button>
                    ) : null
                  }
                  onKeyDown={event => {
                    if (event.key === "Escape" && query) {
                      event.stopPropagation();
                      onQueryChange("");
                    }
                  }}
                  onChange={event => onQueryChange(event.currentTarget.value)}
                />
              </div>

              {isClaude && activeCategory === "sessions" && (
                <p className="session-group-origin view-subtitle">
                  {t("Grouped by working directory")}
                  {inventory.session_root && (
                    <> · {t("Session source folder")} <code className="mono">{inventory.session_root}</code></>
                  )}
                </p>
              )}
              <div className="export-scroll">
                {activeFiles.length === 0 ? (
                  <div className="empty-state">
                    <IconSearch size={24} />
                    <strong>{search ? t("No matching items in this category") : t("No local items in this category")}</strong>
                    {otherMatches.length > 0 && (
                      <div className="other-matches">
                        <span>{t("Matches in other categories:")}</span>
                        <div className="other-match-chips">
                          {otherMatches.map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              className="jump-chip"
                              onClick={() => setActiveTab(key)}
                            >
                              {t(label)} ({filteredByCategory[key].length})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : activeCategory === "sessions" ? (
                  <div className="session-groups">
                    {sessionProjects.map((group, index) => {
                      const groupKey = group.project ?? "__unknown__";
                      const isExpanded = search
                        ? true
                        : (toggledGroups[groupKey] ??
                          (sessionProjects.length <= 5 || index < 2));
                      const allGroupSelected = group.sessions.every(s =>
                        activeSelectedSet.has(s),
                      );
                      const groupSelectedCount = group.sessions.filter(s =>
                        activeSelectedSet.has(s),
                      ).length;

                      return (
                        <section key={groupKey} className="session-group">
                          <div className="session-group-head">
                            <button
                              type="button"
                              className="session-group-toggle"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setToggledGroups(prev => ({
                                  ...prev,
                                  [groupKey]: !isExpanded,
                                }))
                              }
                            >
                              {isExpanded ? (
                                <IconChevronDown size={15} />
                              ) : (
                                <IconChevronRight size={15} />
                              )}
                              <IconFolder size={15} className="group-folder-icon" />
                              <span className="session-group-meta">
                                <strong className="session-group-name">
                                  {group.project ? pathName(group.project) : t("Unknown project")}
                                </strong>
                                {group.project && (
                                  <span className="session-group-path mono" title={group.project}>
                                    {isClaude && <>{t("Working directory")} · </>}{group.project}
                                  </span>
                                )}
                              </span>
                              <span className="pill" data-tone="neutral">
                                {groupSelectedCount > 0
                                  ? `${groupSelectedCount}/${group.sessions.length}`
                                  : group.sessions.length}
                              </span>
                            </button>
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

                          {isExpanded && (
                            <div className="session-group-items">
                              {group.sessions.map(file => {
                                const parsed = displaySession(file);
                                const checked = activeSelectedSet.has(file);
                                const location = inventory.session_locations?.[file];
                                return (
                                  <div
                                    key={file}
                                    className="item-row"
                                    data-checked={checked || undefined}
                                  >
                                    <Checkbox
                                      aria-label={parsed.accessibleName}
                                      checked={checked}
                                      onChange={event =>
                                        onToggleFile(
                                          "sessions",
                                          file,
                                          event.currentTarget.checked,
                                        )
                                      }
                                      label={
                                        <span className="item-label-stack">
                                          <span className="item-label-main">
                                            <span className="item-title tabular" title={parsed.title}>
                                              {parsed.title}
                                            </span>
                                            {parsed.shortId && (
                                              <span className="item-id mono">{parsed.shortId}</span>
                                            )}
                                          </span>
                                          {parsed.activityLabel && (
                                            <span className="item-subpath tabular">{parsed.activityLabel}</span>
                                          )}
                                          {!isClaude && <span className="item-subpath mono" title={file}>{file}</span>}
                                          {checked && location && !location.within_codex_home && location.git_root && !projects.includes(location.git_root) && (
                                            <span className="item-warning">
                                              {t("Project association needed")}
                                            </span>
                                          )}
                                          {checked && location && !location.within_codex_home && !location.git_root && (
                                            <span className="item-warning">{t("No Git workspace discovered")}</span>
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
                            </div>
                          )}
                        </section>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flat-items-list">
                    {isClaude && activeCategory === "memories" && (
                      <p className="view-subtitle">{t("Include the matching Git workspace and MEMORY.md to restore auto memory.")}</p>
                    )}
                    {activeFiles.map(file => {
                      const checked = activeSelectedSet.has(file);
                      const dir = parentPath(file);
                      const name = pathName(file);
                      const memoryBytes = activeCategory === "memories" ? inventory.memory_sizes?.[file] : undefined;
                      return (
                        <div
                          key={file}
                          className="item-row"
                          data-checked={checked || undefined}
                        >
                          <Checkbox
                            aria-label={file}
                            checked={checked}
                            onChange={event =>
                              onToggleFile(
                                activeCategory,
                                file,
                                event.currentTarget.checked,
                              )
                            }
                            label={
                              dir ? (
                                <span className="item-label-stack">
                                  <span className="item-title">{name}</span>
                                  <span className="item-subpath mono" title={file}>
                                    {file}{memoryBytes !== undefined && ` · ${formatSize(memoryBytes)}`}
                                  </span>
                                </span>
                              ) : (
                                <span className="item-title">{file}</span>
                              )
                            }
                          />
                          {previewButton({ category: activeCategory, path: file, name })}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="export-list-area project-tab-pane" role="tabpanel">
              <div className="export-scroll">
                <div className="project-selector-card">
                  <div className="project-selector-info">
                    <span className="route-slot-icon" data-tone={project ? "accent" : "neutral"}>
                      <IconGitBranch size={16} />
                    </span>
                    <div className="project-selector-text">
                      <strong>{project ? pathName(project) : t("No Git project selected")}</strong>
                      {project ? (
                        <span className="mono item-subpath" title={project}>
                          {project}
                        </span>
                      ) : (
                        <span className="view-subtitle">{t("Move a local Git repository with its history and working changes.")}</span>
                      )}
                    </div>
                  </div>
                  <div className="project-selector-actions">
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
                  <div key={path} className="project-selector-card">
                    <div className="project-selector-text">
                      <strong>{pathName(path)}</strong>
                      <span className="item-subpath mono" title={path}>{path}</span>
                    </div>
                    <Button size="xs" variant="subtle" disabled={disabled} onClick={() => onRemoveProject(path)}>
                      {t("Remove")}
                    </Button>
                  </div>
                ))}
                <div className="project-scope-notes">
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

                <div className="project-scope-notes">
                  <h3>{t("What goes in the bundle")}</h3>
                  <ul>
                    <li>{t("Current commit (HEAD), its reachable history, and the current branch name")}</li>
                    <li>{t("Staged and unstaged changes to tracked files")}</li>
                    <li>{t("Git submodules, other branches, and extra worktrees are excluded")}</li>
                  </ul>
                </div>

                {project && (
                  <div className="project-extras-box">
                    <div className="project-extras-head">
                      <span className="pill" data-tone="neutral">{t("Paths entered: {0}", extraPaths.length)}</span>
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
            </div>
          )}
        </div>

        <aside className="export-inspector" aria-label={t("Selection summary")}>
          <div className="inspector-head">
            <div className="inspector-head-title">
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

          <div className="inspector-list">
            {count === 0 ? (
              <div className="inspector-empty">
                <span className="view-subtitle">{t("Nothing selected")}</span>
              </div>
            ) : (
              <div className="inspector-groups">
                {selected.memories.length > 0 && !encrypt && (
                  <div className="inline-note" data-tone="warning">
                    <IconAlertTriangle size={15} />
                    <span>{t("Memory files can contain private information. An encrypted bundle is recommended.")}</span>
                  </div>
                )}
                {projectSuggestions.length > 0 && (
                  <div className="inline-note" data-tone="warning">
                    <div className="inspector-suggestions">
                      <span>{t("Add the suggested projects to resume the selected sessions.")}</span>
                      {projectSuggestions.map(path => (
                        <Button key={path} size="compact-xs" variant="subtle" title={path} disabled={disabled}
                          onClick={() => onIncludeProject(path)}>
                          <span className="project-action-label">{t("Use {0}", pathName(path))}</span>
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
                      <div className="inspector-group-title">
                        <span>{categoryLabel(key, title)}</span>
                        <span>{items.length}</span>
                      </div>
                      <ul className="inspector-items">
                        {items.map(item => (
                          <li key={item} className="inspector-chip">
                            <span className="inspector-chip-text" title={item}>
                              {key === "sessions" ? displaySession(item).title : pathName(item)}
                            </span>
                            <button
                              type="button"
                              className="inspector-remove-btn"
                              aria-label={t("Remove {0}", item)}
                              onClick={() => onToggleFile(key, item, false)}
                            >
                              <IconClose size={12} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}

                {project ? (
                  <div className="inspector-group">
                    <div className="inspector-group-title">
                      <span>{t("Git project")}</span>
                      <span>{projects.length}</span>
                    </div>
                    {projects.map(path => (
                      <div key={path} className="inspector-chip">
                        <span className="inspector-chip-text" title={path}>
                          {pathName(path)}
                          {path === project && extraPaths.length > 0 && t(" (+{0} untracked)", extraPaths.length)}
                        </span>
                        <button type="button" className="inspector-remove-btn"
                          aria-label={t("Remove {0}", path)} onClick={() => onRemoveProject(path)}>
                          <IconClose size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
                {knowledge.length > 0 && (
                  <div className="inspector-group">
                    <div className="inspector-group-title">
                      <span>{t("Knowledge files")}</span><span>{knowledge.length}</span>
                    </div>
                    {knowledge.map(path => (
                      <div key={path} className="inspector-chip">
                        <span className="inspector-chip-text" title={path}>{pathName(path)}</span>
                        <button type="button" className="inspector-remove-btn"
                          aria-label={t("Remove {0}", path)} onClick={() => onRemoveKnowledge(path)}>
                          <IconClose size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <details className="export-options">
            <summary>
              <span className="export-options-heading">
                <IconChevronRight size={13} className="export-options-chevron" />
                <span>{t("Bundle options")}</span>
              </span>
              <span className="export-options-status">{encrypt && !isValidRecipient(recipient)
                ? t("Recipient key needed")
                : encrypt ? t("Encrypted bundle · .age") : t("Plain bundle · .zip")}</span>
            </summary>
            <div className="export-options-body">
              {encryptionControls}
              {!isClaude && <Checkbox label={t("Include Codex reconnect checklist")} checked={includeDependencies}
                disabled={disabled} onChange={event => onDependenciesChange(event.currentTarget.checked)} />}
            </div>
          </details>
        </aside>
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
