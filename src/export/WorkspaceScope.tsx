import { ActionIcon, Button, Checkbox, CloseButton, TextInput, VisuallyHidden } from "@mantine/core";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentLogos, agentName } from "../shared/agents";
import { formatSize, pathName } from "../shared/format";
import {
  IconArrowRight, IconBot, IconBrain, IconCommand, IconFileText, IconFolder, IconLock, IconMessage,
  IconPaperclip, IconPlug, IconPuzzle, IconRefresh, IconSearch, IconSettings, IconShieldCheck, IconSliders, IconSparkles, IconWebhook,
} from "../shared/icons";
import type { Agent, Dependency } from "../tauri/protocol";
import type { ExportViewProps } from "./ExportView.types";
import type { PreviewItem } from "./ItemPreviewModal";
import { CATEGORIES, type CategoryKey } from "./selection";
import { buildItemSections, buildScopeGroups, type ScopeItem, type WorkspaceGroup } from "./scopeGroups";
import { BundleTotals, type BundleTotalsProps } from "./BundleTotals";
import { buildPluginRows, PluginsScopePanel } from "./PluginsScopePanel";
import { ScopeOptionsPanel } from "./ScopeOptionsPanel";
import * as stage from "../shared/MigrationStage.css";
import * as styles from "./WorkspaceScope.css";

type SidebarGroup = {
  key: string;
  tab: "workspaces" | "global";
  category?: CategoryKey;
  icon?: typeof IconFolder;
  label: string;
  sublabel?: string;
  items: ScopeItem[];
  workspace?: WorkspaceGroup;
  agents: Agent[];
};

const CONFIG_SUBGROUPS: readonly { key: string; label: string; description: string; icon: typeof IconFolder; match: (path: string) => boolean }[] = [
  { key: "global:configuration:agents", label: "Subagents", description: "Custom subagent definitions (agents/).", icon: IconBot, match: path => path.startsWith("agents/") },
  { key: "global:configuration:commands", label: "Slash commands", description: "Custom slash commands and prompt templates (commands/ and prompts/).", icon: IconCommand, match: path => path.startsWith("commands/") || path.startsWith("prompts/") },
  { key: "global:configuration:rules", label: "Rules", description: "Global rule files (rules/).", icon: IconShieldCheck, match: path => path.startsWith("rules/") },
];

const OPTIONS_KEY = "global:options";
const DEP_GROUPS: readonly { key: string; kind: Dependency["kind"]; label: string; description: string; icon: typeof IconPlug }[] = [
  { key: "global:dep:plugin", kind: "plugin", label: "Plugins", description: "Sanitized plugin list without secrets for reinstalling on the new computer.", icon: IconPuzzle },
  { key: "global:dep:mcp", kind: "mcp", label: "MCP servers", description: "Sanitized MCP server list without tokens for reconnecting on the new computer.", icon: IconPlug },
  { key: "global:dep:hook", kind: "hook", label: "Hooks", description: "Sanitized hook list without executable scripts or secrets.", icon: IconWebhook },
];
const CATEGORY_DESCRIPTIONS: Record<Exclude<CategoryKey, "sessions">, string> = {
  skills: "Reusable custom skills shared across workspaces.",
  artifacts: "Global plans, paste cache, and generated files not tied to one workspace.",
  guidance: "Global user-level instructions (AGENTS.md and CLAUDE.md).",
  memories: "Global cross-workspace memory stores and summaries.",
  configuration: "Sanitized portable configuration files without local secrets.",
};
const CATEGORY_ICONS: Record<Exclude<CategoryKey, "sessions">, typeof IconFolder> = {
  skills: IconSparkles,
  artifacts: IconPaperclip,
  guidance: IconFileText,
  memories: IconBrain,
  configuration: IconSliders,
};

export function WorkspaceScope(props: Pick<ExportViewProps,
  "agentScopes" | "includedAgents" | "disabled" | "scanning" | "canExport" |
  "onToggleAgent" | "onToggleFile" | "onBatchToggleFiles" | "onToggleWorkspace" | "missingBundleWorkspaces" | "exportHeading" |
  "scopeEditor" | "scopeScroll" | "onScopeEditorChange" | "onClearAgents" | "onSelectAllAgents" |
  "onWorkspacesChange" | "onDependenciesChange" | "onToggleDependency" | "onBatchToggleDependencies" | "onPickProject" | "onRemoveProject" |
  "onPickKnowledge" | "onRemoveKnowledge" | "onExtrasChange" | "onScan" | "onPreview"
> & BundleTotalsProps & {
  encrypted: boolean;
  needsKey: boolean;
  encryption: ReactNode;
  modeNav?: ReactNode;
  onPreviewItem: (item: PreviewItem, agent: Agent) => void;
}) {
  const { t, language } = useLanguage();
  const {
    agentScopes, includedAgents, disabled, scanning, canExport, sourceBytes, bundleCount, bundleWorkspaceCount,
    incompleteSourceSize, missingBundleWorkspaces, scopeEditor, scopeScroll, onScopeEditorChange,
    exportHeading, onToggleAgent, onToggleWorkspace, onToggleFile, onBatchToggleFiles,
    onClearAgents, onSelectAllAgents, onWorkspacesChange, onDependenciesChange, onToggleDependency, onBatchToggleDependencies, onPickProject,
    onRemoveProject, onPickKnowledge, onRemoveKnowledge, onExtrasChange, onScan, onPreview,
    encrypted, needsKey, encryption, modeNav, onPreviewItem,
  } = props;
  const { filter, query, section, activeGroup } = scopeEditor;
  const [sectionFilters, setSectionFilters] = useState<Record<string, string>>({});
  const searchInput = useRef<HTMLInputElement>(null);
  const restoreScroll = useCallback((element: HTMLDivElement | null) => {
    if (element) element.scrollTop = scopeScroll.current;
  }, [scopeScroll]);

  const { workspaces, unlinked, globalByCategory } = useMemo(() => buildScopeGroups(agentScopes), [agentScopes]);
  const term = query.trim().toLowerCase();
  const terms = term ? term.split(/\s+/) : [];
  const active = (agent: Agent) => includedAgents.includes(agent);
  const matchesTerms = (haystack: string) => terms.every(part => haystack.includes(part));
  const visible = (items: ScopeItem[], groupContext = "") => items.filter(item => {
    if (filter !== "all" && item.agent !== filter) return false;
    if (!terms.length) return true;
    const haystack = `${groupContext} ${item.title} ${item.path}`.toLowerCase();
    return matchesTerms(haystack);
  });

  const workspaceGroups: SidebarGroup[] = [];
  for (const group of workspaces) {
    const items = visible(group.items, group.path);
    const agents = [...group.agents].filter(agent => filter === "all" || agent === filter);
    if (items.length || (agents.length && terms.length > 0 && matchesTerms(group.path.toLowerCase()))) {
      workspaceGroups.push({
        key: `ws:${group.path}`,
        tab: "workspaces",
        label: pathName(group.path),
        sublabel: group.path,
        items,
        workspace: group,
        agents,
      });
    }
  }
  const filteredUnlinked = visible(unlinked);
  if (filteredUnlinked.length) {
    workspaceGroups.push({
      key: "unlinked",
      tab: "workspaces",
      label: t("Sessions outside Git workspaces"),
      sublabel: t("Sessions not linked to a local Git repository."),
      items: filteredUnlinked,
      agents: [],
    });
  }

  const globalGroups: SidebarGroup[] = [];
  for (const [category, label] of CATEGORIES) {
    if (category === "sessions") continue;
    const files = visible(globalByCategory.get(category) ?? []);
    if (!files.length) continue;
    if (category === "configuration") {
      const remaining: ScopeItem[] = [];
      const buckets = new Map<string, ScopeItem[]>();
      for (const item of files) {
        const subgroup = CONFIG_SUBGROUPS.find(entry => entry.match(item.path));
        if (subgroup) {
          const list = buckets.get(subgroup.key) ?? [];
          list.push(item);
          buckets.set(subgroup.key, list);
        } else {
          remaining.push(item);
        }
      }
      if (remaining.length) {
        globalGroups.push({
          key: "global:configuration",
          tab: "global",
          category,
          label: t(label),
          sublabel: t(CATEGORY_DESCRIPTIONS[category]),
          items: remaining,
          agents: [],
        });
      }
      for (const subgroup of CONFIG_SUBGROUPS) {
        const items = buckets.get(subgroup.key);
        if (items?.length) {
          globalGroups.push({
            key: subgroup.key,
            tab: "global",
            category,
            icon: subgroup.icon,
            label: t(subgroup.label),
            sublabel: t(subgroup.description),
            items,
            agents: [],
          });
        }
      }
      continue;
    }
    globalGroups.push({
      key: `global:${category}`,
      tab: "global",
      category,
      label: t(label),
      sublabel: t(CATEGORY_DESCRIPTIONS[category]),
      items: files,
      agents: [],
    });
  }

  const activeTab = section;
  const showSkeleton = scanning;
  const visibleTabGroups = activeTab === "workspaces" ? workspaceGroups : globalGroups;
  const filteredAgentScopes = agentScopes.filter(scope => scope.inventory && (filter === "all" || scope.agent === filter));
  const depGroupSummaries = DEP_GROUPS.map(group => {
    const { rows, unreadable } = buildPluginRows(filteredAgentScopes, includedAgents, query, group.kind);
    const total = buildPluginRows(filteredAgentScopes, includedAgents, "", group.kind).rows.length;
    const selectedTotal = buildPluginRows(filteredAgentScopes, includedAgents, "", group.kind).rows.filter(row => row.included).length;
    return { ...group, rows, unreadable, total, selectedTotal };
  }).filter(group => group.total > 0);

  const showingOptions = activeTab === "global" && activeGroup === OPTIONS_KEY;
  const activeDepGroup = activeTab === "global" ? depGroupSummaries.find(group => group.key === activeGroup) : undefined;
  const showingCustomPanel = showingOptions || Boolean(activeDepGroup);
  const currentGroup = showingCustomPanel ? undefined : (visibleTabGroups.find(group => group.key === activeGroup) ?? visibleTabGroups[0]);

  const selectablePluginRows = (activeDepGroup?.rows ?? []).filter(row => row.agentActive);
  const visibleSelectedPluginCount = selectablePluginRows.filter(row => row.included).length;
  const allVisiblePluginsSelected = selectablePluginRows.length > 0 && visibleSelectedPluginCount === selectablePluginRows.length;
  const filteredActiveAgents = filteredAgentScopes.map(scope => scope.agent).filter(active);
  const filteredSelectedTotal = filteredAgentScopes.filter(scope => active(scope.agent)).reduce((sum, scope) => sum + scope.count, 0);
  const excludedVisibleAgents = filteredAgentScopes.filter(scope => !active(scope.agent)).map(scope => scope.agent);

  function selectTab(next: "workspaces" | "global") {
    scopeScroll.current = 0;
    const nextFirst = next === "workspaces" ? workspaceGroups[0]?.key : (globalGroups[0]?.key ?? OPTIONS_KEY);
    onScopeEditorChange(previous => ({ ...previous, section: next, activeGroup: nextFirst }));
  }

  function selectGroup(key: string) {
    scopeScroll.current = 0;
    onScopeEditorChange(previous => ({ ...previous, activeGroup: key }));
  }

  function openOptions() {
    scopeScroll.current = 0;
    onScopeEditorChange(previous => ({ ...previous, section: "global", activeGroup: OPTIONS_KEY }));
  }

  function renderNavGroup(group: SidebarGroup) {
    const selectedCount = group.items.filter(item => item.selected && active(item.agent)).length;
    const isCurrent = currentGroup?.key === group.key;
    const partial = selectedCount > 0 && selectedCount < group.items.length;
    const NavIcon = group.icon
      ?? (group.workspace ? IconFolder
        : group.category && group.category !== "sessions" ? CATEGORY_ICONS[group.category]
          : IconMessage);
    return (
      <button
        key={group.key}
        type="button"
        className={styles.navButton}
        data-active={isCurrent || undefined}
        aria-current={isCurrent ? "page" : undefined}
        title={group.sublabel ?? group.label}
        onClick={() => selectGroup(group.key)}
      >
        <NavIcon size={14} className={styles.navIcon} />
        <span className={styles.navLabel}>{group.label}</span>
        <span className={styles.navCount} data-partial={partial || undefined}>
          {partial ? `${selectedCount}/${group.items.length}` : selectedCount}
        </span>
      </button>
    );
  }

  const currentSections = currentGroup ? buildItemSections(currentGroup, t) : [];
  const hasSectionPills = currentSections.length > 1;
  const rawSectionFilter = currentGroup ? sectionFilters[currentGroup.key] : undefined;
  const activeSectionKey = hasSectionPills && currentSections.some(item => item.key === rawSectionFilter)
    ? rawSectionFilter!
    : "all";
  const displayedItems = currentGroup
    ? (activeSectionKey === "all"
      ? currentGroup.items
      : currentSections.find(item => item.key === activeSectionKey)?.items ?? currentGroup.items)
    : [];
  const currentSelectable = displayedItems.filter(item => active(item.agent));
  const currentSelectedCount = currentSelectable.filter(item => item.selected).length;
  const allCurrentSelected = currentSelectable.length > 0 && currentSelectedCount === currentSelectable.length;
  const currentEnabledAgents = currentGroup ? currentGroup.agents.filter(active) : [];
  const currentCheckedWorkspaces = currentEnabledAgents.filter(agent => currentGroup?.workspace?.included.has(agent)).length;

  const searchControl = (
    <TextInput id="bundle-scope-search" ref={searchInput} size="xs" className={styles.mainSearch}
      aria-label={t("Search workspaces and content")} placeholder={t("Search workspaces and content")}
      leftSection={<IconSearch size={13} />} value={query} rightSectionPointerEvents="auto"
      rightSection={query ? (
        <CloseButton size={20} iconSize={12} radius="var(--radius-sm)" aria-label={t("Clear filter")}
          onClick={() => {
            onScopeEditorChange(previous => ({ ...previous, query: "" }));
            searchInput.current?.focus();
          }} />
      ) : null}
      onKeyDown={event => {
        if (event.key === "Escape" && query) {
          event.stopPropagation();
          onScopeEditorChange(previous => ({ ...previous, query: "" }));
        }
      }}
      onChange={event => {
        const value = event.currentTarget.value;
        onScopeEditorChange(previous => ({ ...previous, query: value }));
      }} />
  );

  return (
    <section className="view-shell" aria-label={t("Bundle export")}>
      <VisuallyHidden>
        <h1 tabIndex={-1} ref={exportHeading}>{t("Move out")}</h1>
      </VisuallyHidden>

      <div className={styles.workbench}>
        <aside className={styles.sidebar} aria-label={t("Scope groups")}>
          {modeNav}
          <div className={styles.agentPanel} role="group" aria-label={t("Bundle scope")}>
            <div className={styles.agentPanelHead}>
              <span>{t("Bundle scope")}</span>
              <div className={styles.agentPanelActions}>
                {filteredActiveAgents.length > 0 && (
                  <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled}
                    onClick={() => filteredSelectedTotal > 0 ? onClearAgents(filteredActiveAgents) : onSelectAllAgents(filteredActiveAgents)}>
                    {filteredSelectedTotal > 0 ? t("Clear all") : t("Select all")}
                  </Button>
                )}
                <ActionIcon size="xs" variant="subtle" color="gray" disabled={disabled}
                  aria-label={t("Rescan")} title={t("Rescan")} onClick={onScan}>
                  <IconRefresh size={13} />
                </ActionIcon>
              </div>
            </div>
            {agentScopes.map(scope => {
              const name = agentName(scope.agent);
              const included = includedAgents.includes(scope.agent);
              const focused = filter === scope.agent;
              return (
                <div key={scope.agent} className={styles.agentRow} data-active={focused || undefined}>
                  <Checkbox
                    size="xs"
                    checked={included}
                    disabled={disabled}
                    aria-label={t("Include {0} in the bundle", name)}
                    onChange={() => onToggleAgent(scope.agent)}
                  />
                  <button
                    type="button"
                    className={styles.agentFilterBtn}
                    aria-pressed={focused}
                    title={focused ? t("All agents") : t("Filter by agent")}
                    onClick={() => onScopeEditorChange(previous => ({
                      ...previous,
                      filter: previous.filter === scope.agent ? "all" : scope.agent,
                    }))}
                  >
                    <img className={styles.agentLogo} width={16} height={16} src={agentLogos[scope.agent]} alt="" />
                    <span>{name}</span>
                    <span
                      className={styles.agentCount}
                      title={!showSkeleton && scope.inventory
                        ? t(
                          "{0} sessions · {1} workspaces · {2} other items",
                          scope.selected.sessions.length,
                          scope.projects.length,
                          Math.max(0, scope.count - scope.selected.sessions.length - scope.projects.length),
                        )
                        : undefined}
                    >
                      {showSkeleton ? <span className={styles.skeletonCount} aria-hidden="true" /> : (scope.inventory ? scope.count : 0)}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          <div className={styles.sidebarTabs} role="tablist" aria-label={t("Scope groups")}>
            <span className={styles.sidebarTabIndicator} data-tab={activeTab} aria-hidden="true" />
            <button type="button" role="tab" aria-selected={activeTab === "workspaces"}
              className={styles.sidebarTab} data-active={activeTab === "workspaces" || undefined}
              onClick={() => selectTab("workspaces")}>
              {t("Workspaces")}
            </button>
            <button type="button" role="tab" aria-selected={activeTab === "global"}
              className={styles.sidebarTab} data-active={activeTab === "global" || undefined}
              onClick={() => selectTab("global")}>
              {t("Global")}
            </button>
          </div>
          <div className={styles.sidebarScroll}>
            {showSkeleton ? (
              <div className={styles.sidebarSection} aria-hidden="true">
                {["62%", "48%", "74%", "56%", "68%", "44%"].map((width, index) => (
                  <div key={index} className={styles.skeletonNavRow}>
                    <span className={styles.skeletonIcon} />
                    <span className={styles.skeletonBar} style={{ width }} />
                    <span className={styles.skeletonCount} />
                  </div>
                ))}
              </div>
            ) : activeTab === "workspaces" ? (
              <div className={styles.sidebarSection}>
                {workspaceGroups.map(renderNavGroup)}
              </div>
            ) : (
              <div className={styles.sidebarSection}>
                {globalGroups.map(renderNavGroup)}
                {depGroupSummaries.map(group => {
                  const isCurrent = activeDepGroup?.key === group.key;
                  const partial = group.selectedTotal > 0 && group.selectedTotal < group.total;
                  const DepIcon = group.icon;
                  return (
                    <button
                      key={group.key}
                      type="button"
                      className={styles.navButton}
                      data-active={isCurrent || undefined}
                      aria-current={isCurrent ? "page" : undefined}
                      onClick={() => selectGroup(group.key)}
                    >
                      <DepIcon size={14} className={styles.navIcon} />
                      <span className={styles.navLabel}>{t(group.label)}</span>
                      <span className={styles.navCount} data-partial={partial || undefined}>
                        {partial ? `${group.selectedTotal}/${group.total}` : group.selectedTotal}
                      </span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  className={styles.navButton}
                  data-active={showingOptions || undefined}
                  aria-current={showingOptions ? "page" : undefined}
                  onClick={() => selectGroup(OPTIONS_KEY)}
                >
                  <IconSettings size={14} className={styles.navIcon} />
                  <span className={styles.navLabel}>{t("Options & extra files")}</span>
                </button>
              </div>
            )}
          </div>
        </aside>

        <div className={styles.scopeMain}>
          <div className={styles.mainHeader} data-tauri-drag-region>
            <div className={styles.mainHeaderTop} data-tauri-drag-region>
              <div className={styles.mainTitleGroup}>
                {showSkeleton ? (
                  <>
                    <div className={styles.skeletonTitle} aria-hidden="true" />
                    <div className={styles.skeletonSubtitle} aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <h2 className={styles.mainTitle}>
                      {showingOptions ? t("Options & extra files")
                        : activeDepGroup ? t(activeDepGroup.label)
                          : currentGroup?.label ?? t("No matching content")}
                    </h2>
                    {showingOptions && (
                      <p className={styles.mainPath}>
                        {t("Configure workspace inclusion, extra files, and bundle encryption.")}
                      </p>
                    )}
                    {activeDepGroup && (
                      <p className={styles.mainPath}>
                        {t(activeDepGroup.description)}
                      </p>
                    )}
                    {!showingCustomPanel && currentGroup?.sublabel && (
                      <p className={currentGroup.workspace ? `${styles.mainPath} mono` : styles.mainPath} title={currentGroup.sublabel}>{currentGroup.sublabel}</p>
                    )}
                  </>
                )}
              </div>
              <div className={styles.mainHeaderActions}>
                {!showSkeleton && (activeDepGroup ? (
                  <>
                    <span className={`${stage.metadata} tabular`}>{t("{0} selected", visibleSelectedPluginCount)}</span>
                    {selectablePluginRows.length > 0 && (
                      <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled}
                        onClick={() => {
                          const byAgent = new Map<Agent, string[]>();
                          for (const row of selectablePluginRows) {
                            const list = byAgent.get(row.agent) ?? [];
                            list.push(row.key);
                            byAgent.set(row.agent, list);
                          }
                          for (const [sourceAgent, keys] of byAgent) {
                            onBatchToggleDependencies(keys, !allVisiblePluginsSelected, sourceAgent);
                          }
                        }}>
                        {term
                          ? (allVisiblePluginsSelected ? t("Clear group matches") : t("Select group matches"))
                          : (allVisiblePluginsSelected ? t("Clear group") : t("Select group"))}
                      </Button>
                    )}
                  </>
                ) : !showingCustomPanel && currentGroup && (
                  <>
                    <span className={`${stage.metadata} tabular`}>{t("{0} selected", currentSelectedCount)}</span>
                    {currentSelectable.length > 0 && (
                      <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled}
                        onClick={() => onBatchToggleFiles(currentSelectable, !allCurrentSelected)}>
                        {term
                          ? (allCurrentSelected ? t("Clear group matches") : t("Select group matches"))
                          : (allCurrentSelected ? t("Clear group") : t("Select group"))}
                      </Button>
                    )}
                  </>
                ))}
                {!showingOptions && searchControl}
              </div>
            </div>
            {!showSkeleton && !showingCustomPanel && currentGroup?.workspace && (
              <div className={styles.workspaceBar}>
                <Checkbox
                  size="xs"
                  checked={currentEnabledAgents.length > 0 && currentCheckedWorkspaces === currentEnabledAgents.length}
                  indeterminate={currentCheckedWorkspaces > 0 && currentCheckedWorkspaces < currentEnabledAgents.length}
                  disabled={disabled || currentEnabledAgents.length === 0}
                  label={t("Include Git workspace")}
                  aria-label={t("Include Git workspace {0}", currentGroup.workspace.path)}
                  onChange={event => onToggleWorkspace(currentGroup.workspace!.path, currentEnabledAgents, event.currentTarget.checked)}
                />
                <span className={stage.metadata}>{t("Includes the current commit and its reachable history.")}</span>
              </div>
            )}
            {!showSkeleton && !showingCustomPanel && currentGroup && hasSectionPills && (
              <div className={styles.sectionPills} role="group" aria-label={t("Scope groups")}>
                <button
                  type="button"
                  className={styles.sectionPill}
                  data-active={activeSectionKey === "all" || undefined}
                  aria-pressed={activeSectionKey === "all"}
                  onClick={() => setSectionFilters(prev => ({ ...prev, [currentGroup.key]: "all" }))}
                >
                  <span>{t("All")}</span>
                  <span className={styles.sectionPillCount}>{currentGroup.items.length}</span>
                </button>
                {currentSections.map(itemSection => (
                  <button
                    key={itemSection.key}
                    type="button"
                    className={styles.sectionPill}
                    data-active={activeSectionKey === itemSection.key || undefined}
                    aria-pressed={activeSectionKey === itemSection.key}
                    onClick={() => setSectionFilters(prev => ({ ...prev, [currentGroup.key]: itemSection.key }))}
                  >
                    <span>{itemSection.label}</span>
                    <span className={styles.sectionPillCount}>{itemSection.items.length}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {showSkeleton ? (
            <div className={styles.mainScroll} role="status" aria-live="polite">
              <VisuallyHidden>{t("Scanning local data…")}</VisuallyHidden>
              <div className={styles.listCard} aria-hidden="true">
                {["46%", "62%", "38%", "54%", "70%", "44%", "58%"].map((width, index) => (
                  <div key={index} className={styles.skeletonRow}>
                    <span className={styles.skeletonCheck} />
                    <div className={styles.skeletonRowBody}>
                      <span className={styles.skeletonBar} style={{ width }} />
                      <span className={styles.skeletonBar} style={{ width: "26%", height: 10 }} />
                    </div>
                    <span className={styles.skeletonAction} />
                  </div>
                ))}
              </div>
            </div>
          ) : showingOptions ? (
            <div className={styles.optionsScroll}>
              <ScopeOptionsPanel
                scopes={filteredAgentScopes}
                encryption={encryption}
                disabled={disabled}
                onWorkspacesChange={onWorkspacesChange}
                onDependenciesChange={onDependenciesChange}
                onPickProject={onPickProject}
                onRemoveProject={onRemoveProject}
                onPickKnowledge={onPickKnowledge}
                onRemoveKnowledge={onRemoveKnowledge}
                onExtrasChange={onExtrasChange}
              />
            </div>
          ) : activeDepGroup ? (
            <div className={styles.mainScroll}>
              <PluginsScopePanel
                rows={activeDepGroup.rows}
                unreadable={activeDepGroup.unreadable}
                filter={filter}
                disabled={disabled}
                onToggleDependency={onToggleDependency}
              />
            </div>
          ) : currentGroup ? (
            <div className={styles.mainScroll} ref={restoreScroll}
              onScroll={event => { scopeScroll.current = event.currentTarget.scrollTop; }}>
              {excludedVisibleAgents.length > 0 && (
                <div className={styles.notice} role="status">
                  <span>{t("{0} is excluded from the bundle. Include it to select its items.", excludedVisibleAgents.map(agentName).join(" · "))}</span>
                  <div>
                    {excludedVisibleAgents.map(agent => (
                      <Button key={agent} size="compact-xs" variant="subtle" disabled={disabled} onClick={() => onToggleAgent(agent)}>
                        {t("Include {0}", agentName(agent))}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {missingBundleWorkspaces > 0 && currentGroup.items.some(item => item.needsWorkspace && item.selected && active(item.agent)) && (
                <p className={styles.notice} role="status">
                  {t("{0} selected sessions may need a workspace. Check the export preview for sessions that can only be archived.", missingBundleWorkspaces)}
                </p>
              )}

              {displayedItems.length > 0 ? (
                <div className={styles.listCard}>
                  <ul className={styles.items}>
                    {displayedItems.map(item => {
                      const isChecked = item.selected && active(item.agent);
                      const activityLabel = item.activityMs !== undefined
                        ? new Date(item.activityMs).toLocaleString(language, { dateStyle: "short", timeStyle: "short" })
                        : undefined;
                      return (
                        <li key={`${item.agent}:${item.category}:${item.path}`} className={styles.itemRow}>
                          <Checkbox
                            size="xs"
                            classNames={styles.itemCheckbox}
                            checked={isChecked}
                            disabled={disabled || !active(item.agent)}
                            aria-label={item.title}
                            onChange={event => onToggleFile(item.category, item.path, event.currentTarget.checked, item.agent)}
                            label={
                              <>
                                <span className={styles.itemTitle} title={item.path}>{item.title}</span>
                                <span className={styles.itemMeta}>
                                  {filter === "all" && <span>{agentName(item.agent)}</span>}
                                  {activityLabel && <span className="tabular">{activityLabel}</span>}
                                  {item.linkedSessionTitle && (
                                    <span className={styles.linkedSession} title={item.linkedSessionTitle}>
                                      {t("Linked to: {0}", item.linkedSessionTitle)}
                                    </span>
                                  )}
                                  {!activityLabel && item.path !== item.title && (
                                    <span className={`${styles.itemSubpath} mono`}>{item.path}</span>
                                  )}
                                  {item.sizeBytes !== undefined && <span className="tabular">{formatSize(item.sizeBytes)}</span>}
                                  {item.needsWorkspace && isChecked && (
                                    <span className={styles.warning}>{t("Workspace needed to resume")}</span>
                                  )}
                                </span>
                              </>
                            }
                          />
                          <Button className={styles.previewBtn} size="compact-xs" variant="subtle" color="gray"
                            disabled={disabled} aria-label={t("Preview {0}", item.path)}
                            onClick={() => onPreviewItem({
                              category: item.category,
                              path: item.path,
                              displayPath: item.displayPath,
                              name: item.title,
                              project: item.project,
                            }, item.agent)}>
                            {t("Preview")}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className={styles.emptyState}>
                  <span>{t("No matching content")}</span>
                </div>
              )}
            </div>
          ) : (
            <div className={styles.emptyState}>
              <IconSearch size={22} />
              <span>{t("No matching content")}</span>
            </div>
          )}
        </div>
      </div>

      <footer className="stage-footer">
        <div className={styles.footerContent}>
          <BundleTotals bundleCount={bundleCount} bundleWorkspaceCount={bundleWorkspaceCount}
            sourceBytes={sourceBytes} incompleteSourceSize={incompleteSourceSize} />
          <div className={styles.footerActions}>
            <Button size="xs" variant="subtle" color={needsKey ? "orange" : "gray"} disabled={disabled}
              leftSection={encrypted ? <IconLock size={13} /> : undefined} onClick={openOptions}>
              {t(needsKey ? "Recipient public key required" : encrypted ? "Encrypted · .age" : "ZIP, unencrypted")}
            </Button>
            <Button rightSection={<IconArrowRight size={15} />} disabled={disabled || !canExport} onClick={onPreview}>
              {t("Preview export")}
            </Button>
          </div>
        </div>
      </footer>
    </section>
  );
}
