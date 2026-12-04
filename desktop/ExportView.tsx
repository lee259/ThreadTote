import { Button, Checkbox, Textarea, TextInput } from "@mantine/core";
import { type RefObject, useMemo, useState } from "react";
import { ItemPreviewModal, type PreviewItem } from "./ItemPreviewModal";
import {
  CATEGORIES,
  type CategoryKey,
  isValidRecipient,
  parentPath,
  parseExtraProjectFiles,
  parseSessionPath,
  pathName,
} from "./format";
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconChevronDown,
  IconChevronRight,
  IconClose,
  IconFileText,
  IconFolder,
  IconGitBranch,
  IconImage,
  IconLock,
  IconMessageSquare,
  IconPackage,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSparkles,
  IconTrash,
} from "./icons";
import type { Desktop, ExportPreview, Inventory, ItemPreview, Selection } from "./protocol";

export type ExportSelectionState = Pick<Inventory, CategoryKey>;

export interface ExportViewProps {
  inventory: Inventory;
  selected: ExportSelectionState;
  query: string;
  project?: string;
  extras: string;
  encrypt: boolean;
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
  onRemoveProject: () => void;
  onExtrasChange: (value: string) => void;
  onEncryptChange: (checked: boolean) => void;
  onRecipientChange: (value: string) => void;
  onScan: () => void;
  onPreviewItem: Desktop["previewItem"];
  onPreview: () => void;
  onBackToSelect: () => void;
  onSave: () => void;
}

type ExportTab = CategoryKey | "project";

const categoryIcons: Record<CategoryKey, typeof IconSparkles> = {
  skills: IconSparkles,
  sessions: IconMessageSquare,
  artifacts: IconImage,
  guidance: IconFileText,
};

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
  inventory,
  selected,
  query,
  project,
  extras,
  encrypt,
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
  onExtrasChange,
  onEncryptChange,
  onRecipientChange,
  onScan,
  onPreviewItem,
  onPreview,
  onBackToSelect,
  onSave,
}: ExportViewProps) {
  const [activeTab, setActiveTab] = useState<ExportTab>("skills");
  const [toggledGroups, setToggledGroups] = useState<Record<string, boolean>>({});
  const [itemPreview, setItemPreview] = useState<{
    item: PreviewItem;
    result?: ItemPreview;
    error?: string;
  }>();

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
        aria-label={`预览 ${item.path}`}
        onClick={() => void openItemPreview(item)}
      >
        预览
      </Button>
    );
  }

  const search = query.trim().toLowerCase();
  const extraPaths = useMemo(() => parseExtraProjectFiles(extras), [extras]);

  const sessionProjects = useMemo(
    () =>
      inventory.session_projects
        .map(group => ({
          ...group,
          sessions:
            !search || group.project?.toLowerCase().includes(search)
              ? group.sessions
              : group.sessions.filter(file => file.toLowerCase().includes(search)),
        }))
        .filter(group => group.sessions.length > 0),
    [inventory.session_projects, search],
  );

  const filteredByCategory = useMemo<Record<CategoryKey, string[]>>(
    () => ({
      skills: inventory.skills.filter(file => file.toLowerCase().includes(search)),
      sessions: sessionProjects.flatMap(group => group.sessions),
      artifacts: inventory.artifacts.filter(file => file.toLowerCase().includes(search)),
      guidance: inventory.guidance.filter(file => file.toLowerCase().includes(search)),
    }),
    [inventory.skills, inventory.artifacts, inventory.guidance, sessionProjects, search],
  );

  const count = CATEGORIES.reduce(
    (sum, [key]) => sum + selected[key].length,
    Number(Boolean(project)),
  );

  const trimmedRecipient = recipient.trim();
  const recipientError =
    encrypt && trimmedRecipient.length > 0 && !isValidRecipient(trimmedRecipient)
      ? "公钥格式无效，需以 age1 开头且仅含小写字母和数字"
      : undefined;

  const encryptionControls = (
    <div className="encrypt-block">
      <Checkbox
        label="使用接收设备公钥加密"
        checked={encrypt}
        disabled={disabled}
        onChange={event => onEncryptChange(event.currentTarget.checked)}
      />
      {encrypt && (
        <TextInput
          label="接收设备公钥"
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
      <section className="view-shell" aria-label="导出工作环境">
        <header className="view-head">
          <div className="view-head-copy">
            <h1>导出工作环境</h1>
            <p className="view-subtitle">核对本次打包包含的文件、Git 提交范围与加密设置。</p>
          </div>
          <div className="view-head-actions">
            <span className="pill" data-tone="accent" aria-live="polite">
              已选 {count} 项
            </span>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconArrowLeft size={14} />}
              disabled={disabled}
              onClick={onBackToSelect}
            >
              返回选择
            </Button>
          </div>
        </header>

        <div className="export-review">
          <div className="review-banner">
            <span className="route-slot-icon" data-tone={encrypt ? "warning" : "accent"}>
              {encrypt ? <IconLock size={17} /> : <IconPackage size={17} />}
            </span>
            <div className="review-banner-text">
              <h2 tabIndex={-1} ref={exportHeading}>
                导出预览
              </h2>
              <span className="view-subtitle">
                {encrypt ? "加密迁移包 · .age" : "普通迁移包 · .zip"}
              </span>
            </div>
            <span className="pill" data-tone="neutral">
              {exportPreview.plan.files.length} 个显式文件
            </span>
          </div>

          <div className="review-body">
            {archiveOnly.length > 0 && (
              <section className="review-group">
                <div className="inline-note" data-tone="warning">
                  <IconAlertTriangle size={15} />
                  <span>{archiveOnly.length} 个会话的工作目录无法映射，恢复后只保留原档。</span>
                </div>
                <PreviewFileGroup label="仅保留原档的会话" paths={archiveOnly.map(item => item.path)} collapsible />
                {suggestedProjects.map(path => (
                  <Button
                    key={path}
                    variant="default"
                    size="xs"
                    title={path}
                    disabled={disabled}
                    onClick={() => onIncludeProject(path)}
                  >
                    {project ? "改选项目" : "一并迁移项目"} {pathName(path)}
                  </Button>
                ))}
              </section>
            )}
            <PreviewFileGroup label="明确选中的文件" paths={exportPreview.plan.files} />

            {exportPreview.plan.project && (
              <section className="review-project-card">
                <div className="review-project-head">
                  <IconGitBranch size={15} />
                  <strong>Git 项目范围</strong>
                </div>
                <div className="mono review-project-path">{exportPreview.plan.project}</div>
                <p className="view-subtitle">包含当前提交及其可达历史。</p>
              </section>
            )}

            <PreviewFileGroup
              label="项目已跟踪文件"
              paths={exportPreview.plan.project_tracked_files.filter(Boolean)}
              collapsible
            />
            <PreviewFileGroup
              label="未提交的已跟踪改动"
              paths={exportPreview.plan.project_tracked_changes}
              tone="warning"
            />
          </div>

          <footer className="review-footer">
            <div className="review-footer-encrypt">{encryptionControls}</div>
            <div className="review-footer-actions">
              <Button variant="default" disabled={disabled} onClick={onBackToSelect}>
                返回选择
              </Button>
              <Button
                disabled={disabled || (encrypt && !isValidRecipient(recipient))}
                onClick={onSave}
              >
                {encrypt ? "保存加密迁移包" : "保存迁移包"}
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
    <section className="view-shell" aria-label="导出工作环境">
      <header className="view-head">
        <div className="view-head-copy">
          <h1>导出工作环境</h1>
          <p className="view-subtitle">
            默认全部不选，按分类勾选后预览清单并保存为 .zip 或 .age 迁移包。
          </p>
        </div>
        <div className="view-head-actions">
          <Button
            size="xs"
            variant="default"
            leftSection={<IconRefresh size={14} />}
            disabled={disabled}
            onClick={onScan}
          >
            重新盘点
          </Button>
        </div>
      </header>

      <div className="export-workbench">
        <div className="export-selector">
          <div className="export-search-row">
            <TextInput
              aria-label="筛选候选项"
              placeholder="按路径、项目或名称筛选"
              value={query}
              leftSection={<IconSearch size={15} />}
              rightSection={
                query ? (
                  <button
                    type="button"
                    className="icon-clear-btn"
                    aria-label="清空筛选"
                    onClick={() => onQueryChange("")}
                  >
                    <IconClose size={13} />
                  </button>
                ) : null
              }
              onChange={event => onQueryChange(event.currentTarget.value)}
            />
          </div>

          <div className="category-tabs" role="tablist" aria-label="导出分类">
            {CATEGORIES.map(([key, title]) => {
              const TabIcon = categoryIcons[key];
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
                  <TabIcon size={14} />
                  <span>{title}</span>
                  <span className="tab-count">{visibleCount}</span>
                  {selectedCount > 0 && (
                    <span className="tab-selected-badge">{selectedCount}</span>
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
              <IconGitBranch size={14} />
              <span>Git 项目</span>
              <span className={project ? "tab-selected-badge" : "tab-count"}>
                {project ? "已选" : "可选"}
              </span>
            </button>
          </div>

          {activeCategory ? (
            <div className="export-list-area" role="tabpanel">
              <div className="export-subbar">
                <span className="export-subbar-stats">
                  显示 {activeFiles.length} 项 · 已选 {selected[activeCategory].length} 项
                </span>
                <div className="export-subbar-actions">
                  {selected[activeCategory].length > 0 && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="gray"
                      onClick={clearActiveCategory}
                    >
                      取消本类
                    </Button>
                  )}
                  {activeFiles.length > 0 && !allVisibleSelected && (
                    <Button size="compact-xs" variant="light" onClick={selectVisibleInCategory}>
                      全选当前
                    </Button>
                  )}
                </div>
              </div>

              <div className="export-scroll">
                {activeFiles.length === 0 ? (
                  <div className="empty-state">
                    <IconSearch size={24} />
                    <strong>{search ? "当前分类没有匹配的内容" : "本机未发现该分类内容"}</strong>
                    {otherMatches.length > 0 && (
                      <div className="other-matches">
                        <span>其他分类有匹配：</span>
                        <div className="other-match-chips">
                          {otherMatches.map(([key, label]) => (
                            <button
                              key={key}
                              type="button"
                              className="jump-chip"
                              onClick={() => setActiveTab(key)}
                            >
                              {label} ({filteredByCategory[key].length})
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
                        <section key={groupKey} className="session-group-card">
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
                                  {group.project ? pathName(group.project) : "无法识别项目"}
                                </strong>
                                {group.project && (
                                  <span className="session-group-path mono" title={group.project}>
                                    {group.project}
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
                              onClick={() => toggleGroupFiles(group.sessions, allGroupSelected)}
                            >
                              {allGroupSelected ? "取消本组" : "全选本组"}
                            </Button>
                          </div>

                          {isExpanded && (
                            <div className="session-group-items">
                              {group.sessions.map(file => {
                                const parsed = parseSessionPath(file);
                                const checked = activeSelectedSet.has(file);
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
                                          "sessions",
                                          file,
                                          event.currentTarget.checked,
                                        )
                                      }
                                      label={
                                        <span className="item-label-stack">
                                          <span className="item-label-main">
                                            <span className="item-title tabular">
                                              {parsed.title}
                                            </span>
                                            {parsed.shortId && (
                                              <span className="item-id mono">{parsed.shortId}</span>
                                            )}
                                          </span>
                                          <span className="item-subpath mono" title={file}>
                                            {file}
                                          </span>
                                        </span>
                                      }
                                    />
                                    {previewButton({
                                      category: "sessions",
                                      path: file,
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
                    {activeFiles.map(file => {
                      const checked = activeSelectedSet.has(file);
                      const dir = parentPath(file);
                      const name = pathName(file);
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
                                    {file}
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
                      <strong>{project ? pathName(project) : "未选择 Git 项目"}</strong>
                      {project ? (
                        <span className="mono item-subpath" title={project}>
                          {project}
                        </span>
                      ) : (
                        <span className="view-subtitle">
                          可选择一个本地 Git 仓库连同提交历史和本地改动一起迁移。
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="project-selector-actions">
                    <Button size="xs" variant="default" disabled={disabled} onClick={onPickProject}>
                      选择项目
                    </Button>
                    {project && (
                      <Button
                        size="xs"
                        variant="subtle"
                        color="gray"
                        disabled={disabled}
                        onClick={onRemoveProject}
                      >
                        移除
                      </Button>
                    )}
                  </div>
                </div>

                <div className="project-scope-notes">
                  <h3>打包范围说明</h3>
                  <ul>
                    <li>包含当前提交（HEAD）及其所有可达提交历史与当前分支名</li>
                    <li>保留暂存区和工作区中的已跟踪文件改动</li>
                    <li>不包含 Git 子模块、其他本地分支或额外 worktree</li>
                  </ul>
                </div>

                {project && (
                  <div className="project-extras-box">
                    <div className="project-extras-head">
                      <span className="pill" data-tone="neutral">
                        已解析 {extraPaths.length} 个路径
                      </span>
                    </div>
                    <Textarea
                      label="额外带走的未跟踪文件"
                      placeholder="每行填写一个相对项目路径，例如 .env.local"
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

        <aside className="export-inspector" aria-label="已选内容摘要">
          <div className="inspector-head">
            <div className="inspector-head-title">
              <h2>已选清单</h2>
              <span className="pill" data-tone={count > 0 ? "accent" : "neutral"} aria-live="polite">
                已选 {count} 项
              </span>
            </div>
            {count > 0 && (
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
                leftSection={<IconTrash size={12} />}
                onClick={onClearAll}
              >
                清空
              </Button>
            )}
          </div>

          <div className="inspector-list">
            {count === 0 ? (
              <div className="inspector-empty">
                <IconPackage size={24} />
                <strong>尚未选择任何内容</strong>
                <p>默认全部不选，从左侧勾选要迁移的项目或文件。</p>
                <Button
                  size="xs"
                  variant="subtle"
                  leftSection={<IconPlus size={13} />}
                  onClick={() => setActiveTab("project")}
                >
                  选择 Git 项目
                </Button>
              </div>
            ) : (
              <div className="inspector-groups">
                {CATEGORIES.map(([key, title]) => {
                  const items = selected[key];
                  if (!items.length) return null;
                  return (
                    <div key={key} className="inspector-group">
                      <div className="inspector-group-title">
                        <span>{title}</span>
                        <span>{items.length}</span>
                      </div>
                      <ul className="inspector-items">
                        {items.map(item => (
                          <li key={item} className="inspector-chip">
                            <span className="inspector-chip-text" title={item}>
                              {key === "sessions" ? parseSessionPath(item).title : pathName(item)}
                            </span>
                            <button
                              type="button"
                              className="inspector-remove-btn"
                              aria-label={`移除 ${item}`}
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
                      <span>Git 项目</span>
                      <span>1</span>
                    </div>
                    <div className="inspector-chip">
                      <span className="inspector-chip-text" title={project}>
                        {pathName(project)}
                        {extraPaths.length > 0 && ` (+${extraPaths.length} 未跟踪)`}
                      </span>
                      <button
                        type="button"
                        className="inspector-remove-btn"
                        aria-label={`移除 ${project}`}
                        onClick={onRemoveProject}
                      >
                        <IconClose size={12} />
                      </button>
                    </div>
                  </div>
                ) : (
                  <Button
                    size="xs"
                    variant="subtle"
                    justify="flex-start"
                    leftSection={<IconPlus size={13} />}
                    onClick={() => setActiveTab("project")}
                  >
                    添加 Git 项目
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="inspector-footer">
            {encryptionControls}
            <Button fullWidth disabled={!count || disabled} onClick={onPreview}>
              预览导出内容
            </Button>
          </div>
        </aside>
      </div>
      <ItemPreviewModal preview={itemPreview} onClose={() => setItemPreview(undefined)} />
    </section>
  );
}
