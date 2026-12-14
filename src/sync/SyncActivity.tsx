import { fileId, type FileGroup } from "./projectGroups";
import { Button, CloseButton, Group, NativeSelect, Stack, Text, TextInput } from "@mantine/core";
import { ScanStatus } from "../shared/ScanStatus";
import { DesktopModal } from "../shared/DesktopModal";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentScopeSummary } from "../export/ExportView.types";
import { CATEGORIES } from "../export/selection";
import { ItemPreviewContent } from "../export/ItemPreviewModal";
import * as previewStyles from "../export/ItemPreviewModal.css";
import { formatSize, pathName } from "../shared/format";
import { agentName } from "../shared/agents";
import { useLanguage } from "../i18n/i18n";
import { IconArrowLeft, IconSearch } from "../shared/icons";
import { desktop } from "../tauri/native";
import type { Agent, AutoSyncHistoryEntry, AutoSyncStatusItem, Desktop, IncomingStatus } from "../tauri/protocol";
import * as styles from "./SyncActivity.css";
import { SyncHistoryList } from "./SyncHistoryList";
import { SyncPreviewFiles } from "./SyncPreviewFiles";
import { useSyncItemPreview } from "./useSyncItemPreview";

export function HistoryContent() {
  const { t, errorText } = useLanguage();
  const [history, setHistory] = useState<AutoSyncHistoryEntry[]>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncHistory(20).then(
      result => { if (active) setHistory(result.history); },
      cause => { if (active) setError(errorText(cause instanceof Error ? cause.message : String(cause))); },
    );
    return () => { active = false; };
  }, [retry, errorText]);

  if (error) return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" role="alert">{error}</Text>
      <Button variant="default" onClick={() => {
        setError(undefined);
        setRetry(value => value + 1);
      }}>{t("Retry")}</Button>
    </Stack>
  );

  if (!history) return <ScanStatus label={t("Loading sync history…")} />;
  if (!history.length) return <Text size="sm" c="dimmed">{t("No sync runs yet.")}</Text>;
  return <SyncHistoryList entries={history} />;
}

export type PendingView = {
  group?: FileGroup;
  agent: Agent | "all";
  direction: "all" | "incoming" | "local" | "removals";
  category?: string;
};

export function SyncActivity({ overview, hasConflicts, view, onViewChange, items, incoming = [], remoteUnknown, cached, excluded, scopes, disabled, readPreview }: {
  overview?: boolean;
  hasConflicts?: boolean;
  view?: PendingView;
  onViewChange: (view?: PendingView) => void;
  items?: AutoSyncStatusItem[];
  incoming?: IncomingStatus["items"];
  remoteUnknown?: boolean;
  cached?: boolean;
  excluded: number;
  scopes: AgentScopeSummary[];
  disabled: boolean;
  readPreview: Desktop["previewItem"];
}) {
  const { t } = useLanguage();
  const opened = Boolean(view);
  const category = view?.category ?? "all";
  const { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview } = useSyncItemPreview(readPreview);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<{ trigger: HTMLButtonElement; scrollTop: number }>(null);
  const showingPreview = Boolean(itemPreview);
  const count = (items?.length ?? 0) + incoming.length;
  const hasRemovals = items?.some(item => item.status === "pending_removal");
  const [limit, setLimit] = useState(50);
  const [query, setQuery] = useState("");
  const agent = view?.agent ?? "all";
  const direction = view?.direction ?? "all";
  const sessionDetails = useMemo(() => {
    const details = new Map<string, { title?: string; workspace?: string }>();
    for (const { agent, inventory } of scopes) {
      if (!inventory) continue;
      const projects = new Map<string, string>();
      for (const { project, sessions } of inventory.session_projects) {
        if (project) for (const path of sessions) projects.set(path, project);
      }
      for (const path of inventory.sessions) {
        details.set(`${agent}:${path}`, {
          title: inventory.session_titles?.[path],
          workspace: projects.get(path) ?? inventory.session_locations?.[path]?.git_root ?? undefined,
        });
      }
    }
    return details;
  }, [scopes]);

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesAgent = (item: { agent: Agent; relative_path: string; device_id?: string }) => {
    if (agent !== "all" && item.agent !== agent) return false;
    if (!terms.length) return true;
    const info = sessionDetails.get(`${item.agent}:${item.relative_path}`);
    const text = [item.relative_path, item.device_id, info?.title, info?.workspace].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  };
  const inGroup = (file: IncomingStatus["items"][number] | AutoSyncStatusItem) => !view?.group || view.group.keys.has(fileId(file));
  const remote = incoming.filter(item => inGroup(item) && matchesAgent(item));
  const outbound = (items ?? []).filter(item => inGroup(item) && matchesAgent(item));
  const removals = outbound.filter(item => item.status === "pending_removal");
  const local = direction === "removals" ? removals : direction === "local"
    ? outbound.filter(item => item.status !== "pending_removal") : outbound;
  const counts = new Map<string, number>();
  const sources = direction === "incoming" ? remote : direction !== "all" ? local : [...remote, ...local];
  for (const item of sources) counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
  const matchesCategory = (item: { category: string }) => category === "all" || category === item.category;
  const visibleIncoming = direction === "local" || direction === "removals" ? [] : remote.filter(matchesCategory);
  const visibleLocal = direction === "incoming" ? [] : local.filter(matchesCategory);
  const categoryName = (key: string) => t(CATEGORIES.find(([id]) => id === key)?.[1] ?? key);

  const filtered = Boolean(query || agent !== "all" || direction !== "all" || category !== "all");
  const shown = Math.min(limit, visibleIncoming.length) + Math.min(limit, visibleLocal.length);
  const total = visibleIncoming.length + visibleLocal.length;

  function clearQuery() {
    setQuery("");
    resetList();
    search.current?.focus();
  }

  function resetList() {
    setLimit(50);
    if (list.current) list.current.scrollTop = 0;
  }

  useLayoutEffect(() => {
    if (!opened) return;
    if (showingPreview) {
      backButton.current?.focus();
    } else if (returnTo.current && list.current) {
      const { trigger, scrollTop } = returnTo.current;
      list.current.scrollTop = scrollTop;
      const target = list.current.contains(trigger) && !trigger.disabled ? trigger : list.current;
      target.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [opened, showingPreview]);

  return (
    <>
      <Group gap={4}>
        {items && (count > 0 ? (
          <Button variant="light" className={styles.pending} onClick={() => onViewChange({ agent: "all", direction: "all" })}>
            {hasRemovals || (overview && !cached && !remoteUnknown) ? t("View full list") : t(cached ? "{0} pending · cached" : remoteUnknown ? "{0} local pending" : "{0} pending sync", count)}
          </Button>
        ) : overview || remoteUnknown || cached || hasConflicts ? null : <Text size="xs" c="dimmed">{t("No files pending sync.")}</Text>)}
        {excluded > 0 && <Text size="xs" c="dimmed">{t("{0} exceed the sync size limit", excluded)}</Text>}
      </Group>
      <DesktopModal opened={opened} closeOnEscape={!query && !showingPreview}
      onKeyDown={event => {
        if (!event.nativeEvent.isComposing && event.key === "Escape" && (query || showingPreview)) {
          event.stopPropagation();
          event.preventDefault();
          if (showingPreview) closeItemPreview();
          else clearQuery();
        }
      }} onClose={() => {
        returnTo.current = null;
        closeItemPreview();
        onViewChange(undefined);
        setQuery("");
        setLimit(50);
      }} size="xl"
        title={showingPreview ? t("Content preview") : view?.group?.title ?? t("All pending sync items")}
        closeButtonProps={{ "aria-label": t("Close") }}
        classNames={{
          content: `${previewStyles.modalContent} ${styles.pendingContent}`,
          header: previewStyles.modalHeader,
          body: previewStyles.modalShellBody,
        }}>
        {opened && <>
          {view && !showingPreview && <div className={styles.filterHeader}>
            {cached && <Text size="xs" c="dimmed">{t("Showing the previous device list.")}</Text>}
            <Group gap={8}>
              <TextInput ref={search} rightSectionPointerEvents="auto" data-autofocus size="xs" type="search" style={{ flex: "1 1 180px" }}
                leftSection={<IconSearch size={14} />} aria-label={t("Search files or devices")}
                rightSection={query && <CloseButton size="sm" aria-label={t("Clear search")} onClick={clearQuery} />}
                placeholder={t("Search files or devices")} value={query}
                onChange={event => { setQuery(event.currentTarget.value); resetList(); }}
                />
              <NativeSelect size="xs" aria-label={t("Filter by agent")} value={agent}
                data={[{ value: "all", label: t("All agents") }, ...(["codex", "claude-code"] as const).map(id => ({
                  value: id, label: agentName(id),
                }))]} onChange={event => {
                  onViewChange({ group: view.group, direction, agent: event.currentTarget.value as PendingView["agent"] });
                  resetList();
                }} />
              <Button variant="subtle" color="gray" disabled={!filtered} onClick={() => {
                onViewChange({ group: view.group, agent: "all", direction: "all" });
                clearQuery();
              }}>{t("Reset filters")}</Button>
            </Group>
            <div className={styles.filterBar}>
              <div className={styles.segmentGroup} role="group" aria-label={t("Sync status filter")}>
                {(["all", "incoming", "local"] as const).map(id =>
                  <button key={id} type="button" className={styles.segmentBtn} aria-pressed={direction === id}
                    onClick={() => { onViewChange({ group: view.group, agent, direction: id }); resetList(); }}>
                    {id === "incoming" ? t("{0} incoming", remoteUnknown ? "—" : remote.length) : id === "local" ? t("Local pending {0}", outbound.length - removals.length)
                      : t("All {0}", remote.length + outbound.length)}
                  </button>)}
                {(removals.length > 0 || direction === "removals") && <button type="button" className={styles.segmentBtn}
                  aria-pressed={direction === "removals"} onClick={() => {
                    onViewChange({ group: view.group, agent, direction: "removals" }); resetList();
                  }}>{t("Removals {0}", removals.length)}</button>}
              </div>
              <div className={styles.categoryGroup} aria-label={t("All categories")} role="group">
                {["all", ...new Set([...CATEGORIES.map(([id]) => id).filter(id => counts.has(id)), ...counts.keys(), ...(category === "all" ? [] : [category])])].map(key =>
                  <button key={key} type="button" className={styles.categoryBtn} aria-pressed={category === key}
                    onClick={() => { onViewChange({ ...view, category: key }); resetList(); }}>
                    {key === "all" ? t("All categories") : categoryName(key)} {key === "all" ? sources.length : counts.get(key) ?? 0}
                  </button>)}
              </div>
            </div>
          </div>}
          <div ref={list} className={styles.pendingList} hidden={showingPreview} tabIndex={-1}>
            {!total && <Text size="sm" ta="center" py="xl" c="dimmed" role="status">{t("No matching content")}</Text>}
            {visibleIncoming.length > 0 && <>
              <div className={styles.sectionHeader}>{t("{0} incoming from other devices", visibleIncoming.length)}</div>
              <div className={styles.listCard}>
                {visibleIncoming.slice(0, limit).map(item => (
                  <div key={JSON.stringify([item.device_id, item.agent, item.category, item.relative_path])} className={styles.incomingRow}>
                    <div className={styles.fileHeading}>
                      <strong className={styles.filename} title={item.relative_path}>{pathName(item.relative_path)}</strong>
                      <span>{formatSize(item.bytes)}</span>
                    </div>
                    <span className={item.review ? styles.review : undefined}>{item.device_id} · {agentName(item.agent)} · {item.review ? t("Review on sync") : t("Pending download")} · {categoryName(item.category)}</span>
                    {pathName(item.relative_path) !== item.relative_path && <code className={styles.filePath} title={item.relative_path}>{item.relative_path}</code>}
                  </div>
                ))}
              </div>
            </>}
            {visibleLocal.length > 0 && <div className={styles.sectionHeader}>{t("{0} local files pending", visibleLocal.length)}
              {direction !== "removals" && visibleLocal.some(item => item.status !== "pending_removal") &&
                ` · ${formatSize(visibleLocal.reduce((total, item) => total + (item.status === "pending_removal" ? 0 : item.bytes), 0))}`}</div>}
            {visibleLocal.length > 0 && <div className={styles.listCard}>
              <SyncPreviewFiles
                mode="pending"
                items={visibleLocal.slice(0, limit)}
                disabled={disabled}
                describeItem={item => item.category === "sessions"
                  ? sessionDetails.get(`${item.agent}:${item.relative_path}`) ?? {}
                  : {}}
                onPreview={(item, agent, trigger) => {
                  returnTo.current = { trigger, scrollTop: list.current?.scrollTop ?? 0 };
                  void openItemPreview(item, agent);
                }}
              />
            </div>}
          </div>
          {!showingPreview && total > 0 && <Group className={styles.page} justify="space-between">
            <span role="status">{t("Showing {0} of {1} files", shown, total)}</span>
            {shown < total && <Button variant="light" onClick={() => setLimit(n => n + 50)}>{t("Show more files")}</Button>}
          </Group>}
          {itemPreview && <>
            <Button ref={backButton} variant="subtle" className={styles.backButton}
              leftSection={<IconArrowLeft size={14} />} onClick={closeItemPreview}>
              {t("Back to pending sync items")}
            </Button>
            <ItemPreviewContent preview={itemPreview} onLoadMore={limit => void loadMoreItemPreview(limit)} />
          </>}
        </>}
      </DesktopModal>
    </>
  );
}
