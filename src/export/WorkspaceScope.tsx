import { checkoutKey } from "../sync/projectGroups";
import { parentPaths, usePins, workspaceTree } from "../shared/workspaceTree";
import { SyncActions } from "../sync/SyncActions";
import { ScanStatus } from "../shared/ScanStatus";
import { WorkspaceFileRow } from "./WorkspaceFileRow";
import { SyncPreviewFiles } from "../sync/SyncPreviewFiles";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import { RemoteSyncProgress } from "../sync/RemoteSyncProgress";
import { WorkbenchFooter, WorkbenchLayout, WorkbenchRoute } from "../shared/Workbench";
import { ActionIcon, Button, Checkbox, CloseButton, Switch, TextInput, VisuallyHidden } from "@mantine/core";
import { type ReactNode, type RefCallback, useCallback, useMemo, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentLogos, agentName } from "../shared/agents";
import { pill } from "../shared/appearance.css";
import { formatSize, pathName } from "../shared/format";
import {
  IconHistory, IconArrowRight, IconBot, IconBrain, IconCheck, IconCommand, IconFileText, IconFolder, IconLock, IconMessage,
  IconPaperclip, IconPlug, IconPuzzle, IconRefresh, IconSearch, IconSettings, IconShieldCheck, IconSliders, IconSparkles, IconSync, IconWebhook,
} from "../shared/icons";
import type { Agent, AutoSyncItemStatus, AutoSyncStatusItem, AutoSyncProgress, AutoSyncReport, Dependency } from "../tauri/protocol";
import * as previewStyles from "./ExportPreviewPanel.css";
import type { ExportViewProps } from "./ExportView.types";
import type { PreviewItem } from "./ItemPreviewModal";
import { CONFIG_SUBGROUPS, CATEGORIES, type CategoryKey } from "./selection";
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

const configIcons: Record<string, typeof IconFolder> = {
  "global:configuration:agents": IconBot,
  "global:configuration:commands": IconCommand,
  "global:configuration:rules": IconShieldCheck,
};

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

const syncPages = [
  { id: "overview", label: "Sync overview", Icon: IconSync },
  { id: "files", label: "Local files", Icon: IconFolder },
  { id: "history", label: "Sync history", Icon: IconHistory },
] as const;
export type SyncPage = typeof syncPages[number]["id"];

export interface WorkspaceSyncMode {
  repairable?: boolean;
  checkLabel?: string;
  localByAgent?: Partial<Record<Agent, number>>;
  page: SyncPage;
  overview: ReactNode;
  history: ReactNode;
  overviewScroll: RefCallback<HTMLElement>;
  onNavigate: (page: SyncPage) => void;
  deviceLabel: string;
  destinationLabel: string;
  destinationWebUrl?: string | null;
  backgroundEnabled: boolean;
  backgroundSaving?: boolean;
  activity: ReactNode;
  statusFilter: "all" | "pending" | "synced";
  onStatusFilterChange: (next: "all" | "pending" | "synced") => void;
  itemStatus: (agent: Agent, category: CategoryKey, path: string) => AutoSyncItemStatus | "syncing" | undefined;
  syncing: boolean;
  cancelling: boolean;
  progress?: AutoSyncProgress | null;
  confirmedPushes?: number;
  previewing: boolean;
  previewPending?: number;
  previewItems?: AutoSyncStatusItem[];
  result?: ReactNode;
  onSyncNow: () => void;
  onBackToSync: () => void;
  onCancelSync: () => void;
  onConfigure: () => void;
  onToggleBackground: (enabled: boolean) => void;
  onOpenRepo?: () => void;
}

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
  task?: ReactNode;
  onCancelTask?: () => void;
  syncMode?: WorkspaceSyncMode;
  lastRemoteSyncReport?: AutoSyncReport;
  syncingRemote?: boolean;
  remoteSyncCancelling?: boolean;
  remoteSyncProgress?: AutoSyncProgress;
  onCancelRemoteSync?: () => void;
  onPreviewItem: (item: PreviewItem, agent: Agent) => void;
}) {
  const { t, language } = useLanguage();
  const {
    agentScopes, includedAgents, disabled, scanning, canExport, sourceBytes, bundleCount, bundleWorkspaceCount,
    incompleteSourceSize, missingBundleWorkspaces, scopeEditor, scopeScroll, onScopeEditorChange,
    exportHeading, onToggleAgent, onToggleWorkspace, onToggleFile, onBatchToggleFiles,
    onClearAgents, onSelectAllAgents, onWorkspacesChange, onDependenciesChange, onToggleDependency, onBatchToggleDependencies, onPickProject,
    onRemoveProject, onPickKnowledge, onRemoveKnowledge, onExtrasChange, onScan, onPreview,
    encrypted, needsKey, encryption, syncMode, lastRemoteSyncReport, task, onCancelTask,
    syncingRemote, remoteSyncCancelling, remoteSyncProgress,
    onCancelRemoteSync, onPreviewItem,
  } = props;
  const isSyncPreview = syncMode?.previewPending !== undefined;
  const effectiveSyncing = syncMode ? syncMode.syncing : Boolean(syncingRemote);
  const effectiveCancelling = syncMode ? syncMode.cancelling : Boolean(remoteSyncCancelling);
  const effectiveProgress = syncMode ? syncMode.progress ?? undefined : remoteSyncProgress;
  const remoteSyncDone = Boolean(lastRemoteSyncReport && !effectiveSyncing);
  const agentProgressMap = effectiveProgress?.agent_progress;
  const { filter, query, section, activeGroup } = scopeEditor;
  const [sectionFilters, setSectionFilters] = useState<Record<string, string>>({});
  const searchInput = useRef<HTMLInputElement>(null);
  const restoreScroll = useCallback((element: HTMLDivElement | null) => {
    if (element) element.scrollTop = scopeScroll.current;
  }, [scopeScroll]);

  // Only the file browser needs to group the full inventory.
  const browsing = !syncMode || (syncMode.page === "files" && !isSyncPreview);
  const { workspaces, unlinked, globalByCategory } = useMemo(
    () => buildScopeGroups(browsing ? agentScopes : []), [browsing, agentScopes],
  );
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
            icon: configIcons[subgroup.key],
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
  const panel = browsing || isSyncPreview ? undefined : syncPages.find(item => item.id === syncMode?.page);
  const firstScan = scanning && !agentScopes.some(scope => scope.inventory && scope.count > 0);
  const scanningScopes = agentScopes.filter(scope => scope.scanning);
  const checkingAgent = scanningScopes.length === 1 ? scanningScopes[0]?.agent : undefined;
  const showSkeleton = firstScan && !panel && !isSyncPreview;
  const checkLabel = effectiveSyncing || isSyncPreview || syncMode?.previewing ? undefined
    : syncMode?.checkLabel ?? (scanning && (!panel || panel.id === "overview")
      ? checkingAgent ? t("Scanning {0} files…", agentName(checkingAgent)) : t("Scanning local files…")
      : undefined);
  const { pins } = usePins();
  const [openTrees, setOpenTrees] = useState<Set<string>>(new Set());
  const tree = workspaceTree(workspaceGroups.filter(g => g.workspace), g => checkoutKey(g.workspace!.path),
    parentPaths(agentScopes), pins,
    g => !!syncMode && g.items.some(i => {
      const status = syncMode.itemStatus(i.agent, i.category, i.path);
      return status && status !== "synced" && status !== "excluded_size";
    }),
    g => g.items.reduce((latest, i) => Math.max(latest, i.activityMs ?? 0), 0));
  const roots = [...tree.main, ...workspaceGroups.filter(g => !g.workspace)];
  const visibleTabGroups = activeTab === "workspaces" ? (term ? workspaceGroups : [...roots, ...tree.temporary, ...[...tree.children.values()].flat()]) : globalGroups;
  const filteredAgentScopes = agentScopes.filter(scope => scope.inventory && (filter === "all" || scope.agent === filter));
  const depGroupSummaries = syncMode ? [] : DEP_GROUPS.map(group => {
    const { rows, unreadable } = buildPluginRows(filteredAgentScopes, includedAgents, query, group.kind);
    const total = buildPluginRows(filteredAgentScopes, includedAgents, "", group.kind).rows.length;
    const selectedTotal = buildPluginRows(filteredAgentScopes, includedAgents, "", group.kind).rows.filter(row => row.included).length;
    return { ...group, rows, unreadable, total, selectedTotal };
  }).filter(group => group.total > 0);

  const showingOptions = !syncMode && activeTab === "global" && activeGroup === OPTIONS_KEY;
  const activeDepGroup = !syncMode && activeTab === "global" ? depGroupSummaries.find(group => group.key === activeGroup) : undefined;
  const showingCustomPanel = showingOptions || Boolean(activeDepGroup);
  const currentGroup = showingCustomPanel || panel || isSyncPreview ? undefined : (visibleTabGroups.find(group => group.key === activeGroup) ?? visibleTabGroups[0]);

  const selectablePluginRows = (activeDepGroup?.rows ?? []).filter(row => row.agentActive);
  const visibleSelectedPluginCount = selectablePluginRows.filter(row => row.included).length;
  const allVisiblePluginsSelected = selectablePluginRows.length > 0 && visibleSelectedPluginCount === selectablePluginRows.length;
  const filteredActiveAgents = filteredAgentScopes.map(scope => scope.agent).filter(active);
  const filteredSelectedTotal = filteredAgentScopes.filter(scope => active(scope.agent)).reduce((sum, scope) => sum + scope.count, 0);
  const excludedVisibleAgents = filteredAgentScopes.filter(scope => !active(scope.agent)).map(scope => scope.agent);

  function selectTab(next: "workspaces" | "global") {
    syncMode?.onNavigate("files");
    scopeScroll.current = 0;
    const nextFirst = next === "workspaces" ? (roots[0] ?? workspaceGroups[0])?.key : (globalGroups[0]?.key ?? (syncMode ? undefined : OPTIONS_KEY));
    onScopeEditorChange(previous => ({ ...previous, section: next, activeGroup: nextFirst }));
  }

  function selectGroup(key: string) {
    syncMode?.onNavigate("files");
    scopeScroll.current = 0;
    onScopeEditorChange(previous => ({ ...previous, activeGroup: key }));
  }

  function openOptions() {
    scopeScroll.current = 0;
    onScopeEditorChange(previous => ({ ...previous, section: "global", activeGroup: OPTIONS_KEY }));
  }

  function clearFilters() {
    onScopeEditorChange(previous => ({ ...previous, query: "", filter: "all" }));
    syncMode?.onStatusFilterChange("all");
    if (currentGroup) {
      setSectionFilters(prev => ({ ...prev, [currentGroup.key]: "all" }));
    }
  }

  function renderNavGroup(group: SidebarGroup) {
    const selectedCount = syncMode ? group.items.length : group.items.filter(item => item.selected && active(item.agent)).length;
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

  function renderChildren(key: string, groups: SidebarGroup[], title: string) {
    if (!groups.length) return null;
    const activeChild = groups.some(group => group === currentGroup);
    const show = !!term || activeChild || openTrees.has(key);
    return <div className={styles.childGroup}>
      <button type="button" className={styles.navButton} aria-expanded={show}
        onClick={() => {
          const next = new Set(openTrees);
          if (show) {
            next.delete(key);
            if (activeChild && roots.length) selectGroup(roots.find(g => g.workspace && checkoutKey(g.workspace.path) === key)?.key ?? roots[0]!.key);
          } else next.add(key);
          setOpenTrees(next);
        }}>
        <span aria-hidden="true">{show ? "⌄" : "›"}</span><span className={styles.navLabel}>{title}</span>
      </button>
      {show && groups.map(renderNavGroup)}
    </div>;
  }

  const currentSections = currentGroup ? buildItemSections(currentGroup, t) : [];
  const hasSectionPills = currentSections.length > 1;
  const rawSectionFilter = currentGroup ? sectionFilters[currentGroup.key] : undefined;
  const activeSectionKey = hasSectionPills && currentSections.some(item => item.key === rawSectionFilter)
    ? rawSectionFilter!
    : "all";
  const sectionItems = currentGroup
    ? (activeSectionKey === "all"
      ? currentGroup.items
      : currentSections.find(item => item.key === activeSectionKey)?.items ?? currentGroup.items)
    : [];
  const isPending = (item: ScopeItem) => {
    const status = syncMode?.itemStatus(item.agent, item.category, item.path);
    return Boolean(status && status !== "synced" && status !== "excluded_size");
  };
  const displayedItems = syncMode
    ? sectionItems.filter(item => {
      if (syncMode.statusFilter === "all") return true;
      if (syncMode.statusFilter === "synced") return syncMode.itemStatus(item.agent, item.category, item.path) === "synced";
      return isPending(item);
    })
    : sectionItems;
  const currentSelectable = displayedItems.filter(item => active(item.agent));
  const missingHere = currentSelectable.filter(item => item.needsWorkspace && item.selected).length;
  const currentSelectedCount = currentSelectable.filter(item => item.selected).length;
  const allCurrentSelected = currentSelectable.length > 0 && currentSelectedCount === currentSelectable.length;
  const currentEnabledAgents = currentGroup ? currentGroup.agents.filter(active) : [];
  const currentCheckedWorkspaces = currentEnabledAgents.filter(agent => currentGroup?.workspace?.included.has(agent)).length;

  const searchControl = (
    <TextInput data-list-search id="bundle-scope-search" ref={searchInput} size="xs" className={styles.mainSearch}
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
        if (!event.nativeEvent.isComposing && event.key === "Escape" && query) {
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
    <section className={`view-shell ${styles.scopeShell}`} aria-label={syncMode ? t("Auto-sync") : t("Bundle export")}>
      <VisuallyHidden>
        <h1 tabIndex={-1} ref={exportHeading}>{syncMode ? t("Sync") : t("Move out")}</h1>
      </VisuallyHidden>

      {syncMode && !isSyncPreview && <nav className={styles.syncNav} aria-label={t("Device sync")} data-tauri-drag-region>
        {syncPages.map(({ id, label, Icon }) => <button key={id} type="button" className={styles.navButton}
          aria-current={syncMode.page === id ? "page" : undefined} data-active={syncMode.page === id || undefined}
          onClick={() => syncMode.onNavigate(id)}>
          <Icon size={15} className={styles.navIcon} />{t(label)}
        </button>)}
      </nav>}
      <WorkbenchLayout single={Boolean(panel || isSyncPreview)}>
        {!panel && !isSyncPreview && <aside className={styles.sidebar} aria-label={t("Scope groups")}>
          <div className={styles.agentPanel} role="group" aria-label={syncMode ? t("Local files") : t("Bundle scope")}>
            <div className={styles.agentPanelHead}>
              <span>{syncMode ? t("Local files") : t("Bundle scope")}</span>
              <div className={styles.agentPanelActions}>
                {!syncMode && !term && filteredActiveAgents.length > 0 && (
                  <Button variant="subtle" color="gray" disabled={disabled}
                    onClick={() => filteredSelectedTotal > 0 ? onClearAgents(filteredActiveAgents) : onSelectAllAgents(filteredActiveAgents)}>
                    {filteredSelectedTotal > 0 ? t("Clear all") : t("Select all")}
                  </Button>
                )}
                <ActionIcon variant="subtle" color="gray" disabled={disabled || effectiveSyncing || Boolean(checkLabel) || syncMode?.previewing}
                  data-refresh-list aria-label={syncMode ? t("Refresh sync status") : t("Rescan")} title={syncMode ? t("Refresh sync status") : t("Rescan")} onClick={onScan}>
                  <IconRefresh size={13} />
                </ActionIcon>
              </div>
            </div>
            {agentScopes.map(scope => {
              const name = agentName(scope.agent);
              const included = includedAgents.includes(scope.agent);
              const focused = !panel && filter === scope.agent;
              return (
                <div key={scope.agent} className={styles.agentRow} data-active={focused || undefined}>
                  {!syncMode && (
                    <Checkbox
                      size="xs"
                      checked={included}
                      disabled={disabled}
                      aria-label={t("Include {0} in the bundle", name)}
                      onChange={() => onToggleAgent(scope.agent)}
                    />
                  )}
                  <button
                    type="button"
                    className={styles.agentFilterBtn}
                    aria-pressed={focused}
                    title={focused ? t("All agents") : t("Filter by agent")}
                    onClick={() => {
                      syncMode?.onNavigate("files");
                      onScopeEditorChange(previous => ({
                        ...previous, filter: previous.filter === scope.agent ? "all" : scope.agent,
                      }));
                    }}
                  >
                    <img className={styles.agentLogo} width={16} height={16} src={agentLogos[scope.agent]} alt="" />
                    <span>{name}</span>
                    {(() => {
                      const agentProg = agentProgressMap?.[scope.agent];
                      const isDone = Boolean(
                        remoteSyncDone && included
                        || (effectiveSyncing && agentProg && agentProg.total > 0 && agentProg.done >= agentProg.total),
                      );
                      const isActive = Boolean(
                        effectiveSyncing && (effectiveProgress?.current_agent === scope.agent || (agentProg && agentProg.done > 0)),
                      );
                      if (isDone) {
                        return (
                          <span className={previewStyles.sidebarSyncDone} aria-label={t("Synced")}>
                            <IconCheck size={13} />
                          </span>
                        );
                      }
                      if (isActive && agentProg) {
                        return (
                          <span className={`${previewStyles.sidebarSyncActive} tabular`}>
                            {agentProg.done}/{agentProg.total}
                          </span>
                        );
                      }
                      const sessions = syncMode ? scope.inventory?.sessions.length : scope.selected.sessions.length;
                      const files = syncMode?.localByAgent?.[scope.agent];
                      const detail = syncMode && files != null ? t("{0} local files in sync scope", files)
                        : t("{0} sessions · {1} workspaces · {2} other items", sessions ?? 0, scope.projects.length,
                          Math.max(0, scope.count - (sessions ?? 0) - scope.projects.length));
                      const fullCount = scope.inventory && sessions != null
                        ? (sessions === 1 ? t("1 session") : t("{0} sessions", sessions))
                        : "—";
                      return <span className={styles.agentCount} title={detail} aria-label={fullCount}>
                        <span className={styles.agentCountFull}>{fullCount}</span>
                        <span className={styles.agentCountCompact} aria-hidden="true">
                          {scope.inventory && sessions != null ? sessions : "—"}
                        </span>
                      </span>;
                    })()}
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
              {syncMode ? t("Global files") : t("Global")}
            </button>
          </div>
          <div className={styles.sidebarScroll}>
            {firstScan ? (
              <div className={styles.sidebarSection} aria-hidden="true">
                {["62%", "48%", "74%"].map((width, index) => (
                  <div key={index} className={styles.skeletonNavRow}>
                    <span className={styles.skeletonIcon} />
                    <span className={styles.skeletonBar} style={{ width }} />
                    <span className={styles.skeletonCount} />
                  </div>
                ))}
              </div>
            ) : activeTab === "workspaces" ? (
              <div className={styles.sidebarSection}>
                {!scanning && syncMode && !workspaceGroups.length && <div className={styles.sectionLabel}>{t("No local sessions")}</div>}
                {term ? workspaceGroups.map(renderNavGroup) : <>
                  {roots.map(group => {
                    const root = group.workspace && checkoutKey(group.workspace.path);
                    const children = root ? tree.children.get(root) : undefined;
                    return <div key={group.key}>
                      {renderNavGroup(group)}
                      {root && children && renderChildren(root, children, t("Worktrees ({0})", children.length))}
                    </div>;
                  })}
                  {renderChildren("temporary", tree.temporary, t("Temporary workspaces ({0})", tree.temporary.length))}
                </>}
              </div>
            ) : (
              <div className={styles.sidebarSection}>
                {!scanning && syncMode && !globalGroups.length && <div className={styles.sectionLabel}>{t("No global files")}</div>}
                {globalGroups.map(renderNavGroup)}
                {!syncMode && depGroupSummaries.map(group => {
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
                {!syncMode && (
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
                )}
              </div>
            )}
          </div>
        </aside>}

        <div className={styles.scopeMain}>
          <div className={styles.mainHeader} data-tauri-drag-region>
            <div className={styles.mainHeaderTop} data-tauri-drag-region>
              <div className={styles.mainTitleGroup}>
                <div className={styles.titleLine}>
                  <h2 className={styles.mainTitle}>
                    {showSkeleton ? t(syncMode ? "Local files" : "Export") : panel ? t(panel.label)
                      : isSyncPreview ? t("Pending remote removals") : showingOptions ? t("Options & extra files")
                      : activeDepGroup ? t(activeDepGroup.label) : currentGroup?.label ?? t("No matching content")}
                  </h2>
                  {checkLabel && <ScanStatus label={checkLabel} immediate={firstScan} />}
                </div>
                {!showSkeleton && (
                  <>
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
                    {!isSyncPreview && !showingCustomPanel && currentGroup?.sublabel && (
                      <p className={currentGroup.workspace ? `${styles.mainPath} mono` : styles.mainPath} title={currentGroup.sublabel}>{currentGroup.sublabel}</p>
                    )}
                  </>
                )}
              </div>
              <div className={styles.mainHeaderActions}>
                {!showSkeleton && (activeDepGroup ? (
                  <>
                    <span className={`${stage.metadata} tabular`}>{term ? t("Showing {0} · Selected {1}", activeDepGroup.rows.length, visibleSelectedPluginCount) : t("{0} selected", visibleSelectedPluginCount)}</span>
                    {selectablePluginRows.length > 0 && (
                      <Button variant="subtle" color="gray" disabled={disabled}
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
                ) : !syncMode && !showingCustomPanel && currentGroup && (
                  <>
                    <span className={`${stage.metadata} tabular`}>{term ? t("Showing {0} · Selected {1}", displayedItems.length, currentSelectedCount) : t("{0} selected", currentSelectedCount)}</span>
                    {currentSelectable.length > 0 && (
                      <Button variant="subtle" color="gray" disabled={disabled}
                        onClick={() => onBatchToggleFiles(currentSelectable, !allCurrentSelected)}>
                        {term
                          ? (allCurrentSelected ? t("Clear group matches") : t("Select group matches"))
                          : (allCurrentSelected ? t("Clear group") : t("Select group"))}
                      </Button>
                    )}
                  </>
                ))}
                {panel?.id === "overview" && <ActionIcon variant="subtle" color="gray" data-refresh-list
                  aria-label={t("Refresh sync status")} title={t("Refresh sync status")}
                  disabled={disabled || effectiveSyncing || Boolean(checkLabel) || syncMode?.previewing}
                  onClick={onScan}><IconRefresh size={15} /></ActionIcon>}
                {syncMode && !isSyncPreview && syncMode.destinationWebUrl && syncMode.onOpenRepo && (
                  <Button variant="subtle" onClick={syncMode.onOpenRepo}>
                    {t("Open sync repository ↗")}
                  </Button>
                )}
                {!showingOptions && !panel && !isSyncPreview && searchControl}
              </div>
            </div>
            {!syncMode && !showSkeleton && !showingCustomPanel && currentGroup?.workspace && (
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
            {!showSkeleton && !isSyncPreview && !showingCustomPanel && currentGroup && (hasSectionPills || syncMode) && (
              <div className={styles.sectionPills} role={syncMode ? "tablist" : "group"} aria-label={syncMode ? t("Sync status filter") : t("Scope groups")}>
                {syncMode ? (
                  <>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={syncMode.statusFilter === "all"}
                      className={styles.sectionPill}
                      data-active={syncMode.statusFilter === "all" || undefined}
                      onClick={() => syncMode.onStatusFilterChange("all")}
                    >
                      <span>{t("All")}</span>
                      <span className={styles.sectionPillCount}>{sectionItems.length}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={syncMode.statusFilter === "pending"}
                      className={styles.sectionPill}
                      data-active={syncMode.statusFilter === "pending" || undefined}
                      onClick={() => syncMode.onStatusFilterChange("pending")}
                    >
                      <span>{t("Pending sync")}</span>
                      <span className={styles.sectionPillCount}>
                        {sectionItems.filter(isPending).length}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={syncMode.statusFilter === "synced"}
                      className={styles.sectionPill}
                      data-active={syncMode.statusFilter === "synced" || undefined}
                      onClick={() => syncMode.onStatusFilterChange("synced")}
                    >
                      <span>{t("Synced")}</span>
                      <span className={styles.sectionPillCount}>
                        {sectionItems.filter(item => syncMode.itemStatus(item.agent, item.category, item.path) === "synced").length}
                      </span>
                    </button>
                  </>
                ) : (
                  <>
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
                  </>
                )}
              </div>
            )}
            {isSyncPreview && <p className={styles.reviewNote}>{t("These files are absent locally. Confirm to remove their copies at the sync destination.")}</p>}
            {!showSkeleton && syncMode && <WorkbenchRoute
              source={{ label: t("This device"), value: syncMode.deviceLabel }}
              destination={{ label: t("Sync location"), value: syncMode.destinationLabel, path: true }}
            />}
          </div>

          {effectiveSyncing ? <RemoteSyncProgress progress={effectiveProgress} cancelling={effectiveCancelling} confirmed={syncMode?.confirmedPushes} />
            : syncMode?.previewing ? <WorkbenchTask label={t("Checking remote removals…")} running />
              : syncMode?.previewPending !== undefined ? <WorkbenchTask label={t("Review remote removals")}
                meta={t("{0} files to remove from {1}", syncMode.previewPending, syncMode.destinationLabel)}
                tone="warning" />
                : syncMode?.result ?? task}

          {/* Preserve the overview and history scroll positions and expanded rows.
              The workspace browser owns its cache and restores its own scroll position. */}
          {panel && syncMode ? syncPages.map(({ id, label }) => {
            if (id === "files" || !syncMode[id]) return null;
            return <section key={id} data-panel={id} ref={id === "overview" ? syncMode.overviewScroll : undefined}
              hidden={panel.id !== id} aria-label={t(label)} className={styles.syncPanel}>
              {syncMode[id]}
            </section>;
          }) : isSyncPreview ? (
            <div className={styles.mainScroll}>
              <SyncPreviewFiles items={syncMode?.previewItems ?? []} disabled={disabled} onPreview={onPreviewItem} />
            </div>
          ) : showSkeleton ? (
            <div className={styles.mainScroll} aria-hidden="true">
              <div className={styles.listCard}>
                {["46%", "62%", "38%"].map((width, index) => (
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
              {!syncMode && excludedVisibleAgents.length > 0 && (
                <div className={styles.notice} role="status">
                  <span>{t("{0} is excluded from the bundle. Include it to select its items.", excludedVisibleAgents.map(agentName).join(" · "))}</span>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {excludedVisibleAgents.map(agent => (
                      <Button key={agent} variant="subtle" disabled={disabled} onClick={() => onToggleAgent(agent)}>
                        {t("Include {0}", agentName(agent))}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {!syncMode && missingBundleWorkspaces > 0 && missingHere > 0 && (
                <p className={styles.notice} role="status">
                  <span><strong>{t("Workspace needed to resume")}</strong>{" · "}{t("{0} selected sessions here may be archive-only. Check the preview.", missingHere)}</span>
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
                      const syncStatus = syncMode?.itemStatus(item.agent, item.category, item.path);
                      return (
                        <WorkspaceFileRow key={`${item.agent}:${item.category}:${item.path}`}
                          title={item.title}
                          path={item.path}
                          disabled={disabled}
                          metadata={<>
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
                          </>}
                          status={syncStatus}
                          selection={syncMode ? undefined : {
                            checked: isChecked,
                            disabled: disabled || !active(item.agent),
                            onChange: checked => onToggleFile(item.category, item.path, checked, item.agent),
                          }}
                          onPreview={() => onPreviewItem({
                            category: item.category,
                            path: item.path,
                            displayPath: item.displayPath,
                            name: item.title,
                            project: item.project,
                          }, item.agent)}
                        />
                      );
                    })}
                  </ul>
                </div>
              ) : (
                <div className={styles.emptyState}>
                  <span>{t("No matching content")}</span>
                  {(term || filter !== "all" || activeSectionKey !== "all" || (syncMode && syncMode.statusFilter !== "all")) && (
                    <Button variant="subtle" onClick={clearFilters}>
                      {t("Clear filter")}
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className={styles.emptyState}>
              <IconSearch size={22} />
              <span>{t("No matching content")}</span>
              {(term || filter !== "all") && (
                <Button variant="subtle" onClick={clearFilters}>
                  {t("Clear filter")}
                </Button>
              )}
            </div>
          )}
        </div>
      </WorkbenchLayout>

      <WorkbenchFooter>
          {syncMode ? syncMode.activity : firstScan ? <span /> : (
            <BundleTotals shared={agentScopes.filter(s => active(s.agent)).reduce((n, s) => n + s.projects.length, 0) - bundleWorkspaceCount} filtered={Boolean(term || filter !== "all")} bundleCount={bundleCount} bundleWorkspaceCount={bundleWorkspaceCount}
              sourceBytes={sourceBytes} incompleteSourceSize={incompleteSourceSize} />
          )}
          <div className={styles.footerActions}>
            {syncMode ? (
              <>
                {!syncMode.syncing && !isSyncPreview && <Switch
                  size="xs"
                  label={t("Background sync")}
                  checked={syncMode.backgroundEnabled}
                  disabled={disabled || syncMode.backgroundSaving}
                  onChange={e => syncMode.onToggleBackground(e.currentTarget.checked)}
                />}
                <SyncActions mode={syncMode} disabled={disabled} />
              </>
            ) : effectiveSyncing ? (
              <Button variant="subtle" color="red" disabled={effectiveCancelling} onClick={onCancelRemoteSync}>
                {effectiveCancelling ? t("Cancelling…") : t("Cancel")}
              </Button>
            ) : onCancelTask ? (
              <Button variant="subtle" onClick={onCancelTask}>{t("Cancel")}</Button>
            ) : (
              <>
                {!canExport && !needsKey && !scanning && (
                  <span className={stage.metadata} role="status">
                    {bundleCount === 0
                      ? t("Select at least one item to create a bundle.")
                      : t("Rescan or exclude agents with scan errors before previewing.")}
                  </span>
                )}
                <Button variant="subtle" color={needsKey ? "orange" : "gray"} disabled={disabled}
                  leftSection={encrypted ? <IconLock size={13} /> : undefined} onClick={openOptions}>
                  {t(needsKey ? "Recipient public key required" : encrypted ? "Encrypted · .age" : "ZIP, unencrypted")}
                </Button>
                <Button rightSection={<IconArrowRight size={15} />} disabled={disabled || !canExport} onClick={onPreview}>
                  {t("Preview export")}
                </Button>
              </>
            )}
          </div>
      </WorkbenchFooter>
    </section>
  );
}
