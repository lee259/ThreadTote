import { ConflictActions } from "./ConflictActions";
import { agentName } from "../shared/agents";
import { SyncOverview } from "./SyncOverview";
import { checkoutKey } from "./projectGroups";
import { WorkspaceBrowser } from "./workspaceBrowser";
import { SyncProjects } from "./SyncProjects";
import { SyncPullIssues } from "./SyncPullIssues";
import { GitSyncHelp } from "./GitSyncHelp";
import { HistoryContent, SyncActivity, type PendingView } from "./SyncActivity";
import { ScanStatus } from "../shared/ScanStatus";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import { Button } from "@mantine/core";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { AgentScopeSummary, ScopeEditorState } from "../export/ExportView.types";
import { ItemPreviewModal } from "../export/ItemPreviewModal";
import type { CategoryKey } from "../export/selection";
import { WorkspaceScope, type SyncPage, type WorkspaceSyncMode } from "../export/WorkspaceScope";
import { useLanguage } from "../i18n/i18n";
import { destinationLabel, gitWebUrl } from "./destination";
import { desktop } from "../tauri/native";
import type {
  Agent,
  AutoSyncConfig,
  AutoSyncItemStatus,
  AutoSyncProgress,
  AutoSyncReport,
  AutoSyncStatusSnapshot,
  IncomingStatus,
  RepairProgress,
  Desktop,
} from "../tauri/protocol";
import * as styles from "./AutoSyncWorkbench.css";
import { useSyncItemPreview } from "./useSyncItemPreview";

interface AutoSyncWorkbenchProps {
  active: boolean;
  configVersion?: number;
  disabled: boolean;
  agentScopes: AgentScopeSummary[];
  includedAgents: Agent[];
  scanning: boolean;
  onScan: () => void;
  onPreviewItem: Desktop["previewItem"];
  onOpenSyncSettings: () => void;
  onNotify?: (text: string, error?: boolean) => void;
}

const fileStatusPriority: Record<AutoSyncItemStatus, number> = {
  synced: 0,
  pending_new: 1,
  pending_update: 2,
  pending_removal: 3,
  pending_chunked: 4,
  excluded_size: 5,
};

const isCacheLocked = (message?: string) => message?.startsWith("The Git sync cache is locked.");
const noop = () => {};

export function AutoSyncWorkbench({
  active,
  configVersion = 0,
  disabled,
  agentScopes,
  includedAgents,
  scanning,
  onScan,
  onPreviewItem,
  onNotify,
  onOpenSyncSettings,
}: AutoSyncWorkbenchProps) {
  const { t, errorText } = useLanguage();
  const [config, setConfig] = useState<AutoSyncConfig | null>(null);
  const [snapshot, setSnapshot] = useState<AutoSyncStatusSnapshot | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const manualRun = useRef(false);
  const observedRun = useRef(false);
  const activeRunId = useRef<string | undefined>(undefined);
  const snapshotRequest = useRef(0);
  const [pendingView, setPendingView] = useState<PendingView>();
  const [incoming, setIncoming] = useState<IncomingStatus>();
  const lastCheck = useRef<{ key: string; at: number } | undefined>(undefined);
  const pendingLocal = useRef<{ key: string; promise: Promise<AutoSyncStatusSnapshot> } | undefined>(undefined);
  const pendingCheck = useRef<{ key: string; promise: Promise<IncomingStatus> } | undefined>(undefined);
  const [checkingLocal, setCheckingLocal] = useState(false);
  const [checkingRemote, setCheckingRemote] = useState(false);
  const [localError, setLocalError] = useState<string>();
  const [remoteError, setRemoteError] = useState<string>();
  const [repair, setRepair] = useState<RepairProgress>();
  const repairing = Boolean(repair);
  const [backup, setBackup] = useState<string>();
  const [previewing, setPreviewing] = useState(false);
  const [previewSnapshot, setPreviewSnapshot] = useState<AutoSyncStatusSnapshot>();
  const [outcome, setOutcome] = useState<{ kind: "complete"; report: AutoSyncReport } | { kind: "cancelled" | "failed"; message: string }>();
  useEffect(() => {
    if (outcome?.kind !== "complete") return;
    const r = outcome.report;
    if (r.recording_error || r.conflicts.length || r.pull_issues?.length || r.backup_directory) return;
    const timeout = window.setTimeout(() => setOutcome(current => current === outcome ? undefined : current), 4000);
    return () => window.clearTimeout(timeout);
  }, [outcome]);
  useEffect(() => {
    if (!active || !previewSnapshot) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.key !== "Escape") return;
      if (document.querySelector(".mantine-Modal-content[role=dialog], .mantine-Popover-dropdown")) return;
      event.preventDefault();
      setPreviewSnapshot(undefined);
      void refreshSyncStatus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, previewSnapshot]);
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<AutoSyncProgress | null>(null);
  const [liveSyncedKeys, setLiveSyncedKeys] = useState<Set<string>>(() => new Set());
  const [savingBackground, setSavingBackground] = useState(false);
  const [page, setPage] = useState<SyncPage>("overview");
  const workspaceKey = JSON.stringify([configVersion, config?.transport, config?.device_id, config?.agents, config?.path_mappings]);
  const workspaceBrowser = useMemo(() => new WorkspaceBrowser(), [workspaceKey]);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [historyOpened, setHistoryOpened] = useState(false);
  function navigateSync(next: SyncPage) {
    if (next === "history") setHistoryOpened(true);
    setPage(next);
  }
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "synced">("all");
  const [scopeEditor, setScopeEditor] = useState<ScopeEditorState>({
    filter: "all",
    query: "",
    section: "workspaces",
  });
  const scopeScroll = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview } = useSyncItemPreview(onPreviewItem);

  async function refreshSyncStatus(mode: "refresh" | "resume" | "retry" | "completed" = "refresh") {
    if (mode === "completed") {
      workspaceBrowser.linked = false;
      setWorkspaceRevision(value => value + 1);
    }
    const request = ++snapshotRequest.current;
    try {
      const { config: next } = await desktop.getAutoSyncConfig();
      if (request !== snapshotRequest.current) return;
      const key = JSON.stringify(next);
      const previous = lastCheck.current;
      const same = previous?.key === key;
      if (!same) {
        if (previous) setOutcome(undefined);
        setIncoming(undefined);
        setRemoteError(undefined);
      }
      if (key !== JSON.stringify(config)) setSnapshot(null);
      setConfig(next);
      setLoadingConfig(false);

      // Switching tabs should not re-hash a recently checked inventory.
      if (mode === "resume" && same && previous.at && !pendingCheck.current && !pendingLocal.current
        && snapshot && !localError && Date.now() - previous.at < 30_000) return;

      // Start both scans independently. A slow inventory must not delay the
      // network request, and a failed preview must not hide local changes.
      if (mode !== "retry" || checkingLocal || !snapshot || key !== JSON.stringify(config)) {
        setCheckingLocal(true);
        setLocalError(undefined);
        const local = pendingLocal.current;
        const promise = (mode === "resume" || mode === "retry") && local?.key === key ? local.promise : desktop.getAutoSyncStatus();
        pendingLocal.current = { key, promise };
        void promise.then(data => {
          if (request !== snapshotRequest.current) return;
          setSnapshot(data);
        }).catch(error => {
          if (request !== snapshotRequest.current) return;
          setSnapshot(null);
          setLocalError(error instanceof Error ? error.message : String(error));
        }).finally(() => {
          if (pendingLocal.current?.promise === promise) pendingLocal.current = undefined;
          if (request === snapshotRequest.current) setCheckingLocal(false);
        });
      }

      const target = next.transport;
      const configured = target.kind === "git" ? target.repo_url.trim() : target.path.trim();
      // A background transfer can finish on another tab. Consume its
      // confirmed snapshot now so returning to Sync reuses the new counts.
      if ((!active && mode !== "completed") || !configured) {
        lastCheck.current = undefined;
        setCheckingRemote(false);
        return;
      }
      if (mode === "resume" && same && previous.at && !pendingCheck.current && Date.now() - previous.at < 30_000) return;
      setCheckingRemote(true);
      setRemoteError(undefined);
      const pending = pendingCheck.current;
      const promise = mode === "resume" && pending?.key === key ? pending.promise : desktop.getIncomingSync(mode === "completed" && same);
      pendingCheck.current = { key, promise };
      try {
        const data = await promise;
        if (request !== snapshotRequest.current) return;
        setIncoming(data);
        setRemoteError(data.stale_error);
        lastCheck.current = { key, at: data.stale_error ? 0 : Date.now() };
      } catch (error) {
        if (request === snapshotRequest.current) {
          lastCheck.current = { key, at: 0 };
          setRemoteError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (pendingCheck.current?.promise === promise) pendingCheck.current = undefined;
      }
    } catch (err) {
      if (request === snapshotRequest.current) {
        lastCheck.current = undefined;
        setCheckingLocal(false);
        setIncoming(undefined);
        setRemoteError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (request === snapshotRequest.current) {
        setLoadingConfig(false);
        setCheckingRemote(false);
      }
    }
  }

  const rescanAfterPull = useEffectEvent(() => { if (active) onScan(); });
  const refreshAfterEvent = useEffectEvent(refreshSyncStatus);

  useEffect(() => {
    let active = true;
    let disposeProgress: (() => void) | undefined;
    void desktop.onAutoSyncProgress?.(p => {
      if (!active || (p.run_id && activeRunId.current && p.run_id !== activeRunId.current)) return;
      if (p.stage === "idle") {
        if (manualRun.current) return;
        observedRun.current = false;
        activeRunId.current = undefined;
        setSyncing(false);
        setCancelling(false);
        setProgress(null);
        return;
      }

      if (p.stage === "completed" || p.stage === "cancelled" || p.stage === "failed") {
        if (manualRun.current) return;
        if (p.stage === "completed" && p.report) {
          setOutcome({ kind: "complete", report: p.report });
          if (p.report.pulled_new || p.report.pulled_updated || p.report.pulled_recovered) rescanAfterPull();
        } else if (p.stage !== "completed") {
          setOutcome({ kind: p.stage, message: p.error ?? "" });
        }
        if (!isCacheLocked(p.error)) void refreshAfterEvent(p.stage === "completed" ? "completed" : "refresh");
        return;
      }

      if (!observedRun.current) {
        observedRun.current = true;
        activeRunId.current = p.run_id ?? activeRunId.current;
        snapshotRequest.current += 1;
        setCheckingLocal(false);
        setCheckingRemote(false);
        if (!manualRun.current) {
          setLiveSyncedKeys(new Set());
          setOutcome(undefined);
          setPreviewSnapshot(undefined);
        }
      }
      setSyncing(true);
      setProgress(p);
      if (p.synced_keys?.length) {
        const added = p.synced_keys;
        setLiveSyncedKeys(prev => new Set([...prev, ...added]));
      }
    })?.then(u => { if (active) disposeProgress = u; else u(); }).catch(() => {});
    return () => {
      active = false;
      disposeProgress?.();
    };
  }, []);

  useEffect(() => { lastCheck.current = undefined; }, [configVersion]);

  useEffect(() => {
    if (active && !manualRun.current && !observedRun.current && !previewing) void refreshSyncStatus("resume");
  }, [active, configVersion]);

  useEffect(() => {
    setBackup(undefined);
    setOutcome(undefined);
    setPreviewSnapshot(undefined);
    setScopeEditor({ filter: "all", query: "", section: "workspaces" });
    setStatusFilter("all");
    setPage("overview");
    setHistoryOpened(false);
  }, [configVersion]);

  const configured = Boolean(
    config && (config.transport.kind === "git"
      ? config.transport.repo_url.trim().length > 0
      : config.transport.path.trim().length > 0),
  );

  // Build fast lookup maps from snapshot items (including skill-folder aggregation)
  const { exactStatusMap, skillStatusMap } = useMemo(() => {
    const exact = new Map<string, AutoSyncItemStatus>();
    const skills = new Map<string, AutoSyncItemStatus>();
    for (const item of snapshot?.items ?? []) {
      exact.set(item.key, item.status);
      if (item.category === "skills") {
        const prefix = item.agent === "codex" ? "codex" : "claude";
        const skillName = item.relative_path.split("/")[0];
        if (skillName) {
          const sKey = `${prefix}/skills/${skillName}`;
          const prev = skills.get(sKey);
          if (!prev || fileStatusPriority[item.status] > fileStatusPriority[prev]) {
            skills.set(sKey, item.status);
          }
        }
      }
    }
    return { exactStatusMap: exact, skillStatusMap: skills };
  }, [snapshot]);

  function lookupItemStatus(agent: Agent, category: CategoryKey, path: string): AutoSyncItemStatus | "syncing" | undefined {
    const prefix = agent === "codex" ? "codex" : "claude";
    if (
      syncing
      && progress?.current_agent === agent
      && progress?.current_category === category
      && progress?.current_file
      && (category === "skills" ? progress.current_file.startsWith(`${path}/`) : progress.current_file === path)
    ) {
      return "syncing";
    }
    if (category === "skills") {
      const skillPrefix = `${prefix}/skills/${path}/`;
      if (syncing && liveSyncedKeys.size > 0) {
        for (const key of liveSyncedKeys) {
          if (key.startsWith(skillPrefix)) return "synced";
        }
      }
      return skillStatusMap.get(`${prefix}/skills/${path}`);
    }
    const fullKey = `${prefix}/${category}/${path}`;
    if (syncing && liveSyncedKeys.has(fullKey)) return "synced";
    return exactStatusMap.get(fullKey);
  }

  async function prepareSyncPreview() {
    if (manualRun.current || observedRun.current || disabled || previewing) return;
    const request = ++snapshotRequest.current;
    setCheckingLocal(false);
    setCheckingRemote(false);
    setPreviewing(true);
    try {
      const fresh = await desktop.getAutoSyncStatus(false, true);
      if (request !== snapshotRequest.current || observedRun.current || manualRun.current) return;
      if (!fresh.plan_id) throw new Error("Could not build a sync preview.");
      if (!fresh.pending_removal) {
        onNotify?.(t("No remote copies need removal. The list has been refreshed."));
        void refreshSyncStatus();
        return;
      }
      if (fresh.preview_config) {
        setConfig(fresh.preview_config);
      }
      setPreviewSnapshot(fresh);
    } catch (err) {
      if (request === snapshotRequest.current) onNotify?.(errorText(err instanceof Error ? err.message : String(err)), true);
    } finally {
      setPreviewing(false);
    }
  }

  async function repairAndSync() {
    if (repairing || disabled || manualRun.current || observedRun.current) return;
    snapshotRequest.current += 1;
    setCheckingLocal(false);
    setCheckingRemote(false);
    setRepair({ stage: "checking" });
    setOutcome(undefined);
    setBackup(undefined);
    setPreviewSnapshot(undefined);
    try {
      const path = await desktop.repairGitCache(update => setRepair(current => current && update));
      setBackup(path);
      setSnapshot(prev => prev && { ...prev, can_repair_cache: false });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      if (raw.startsWith("Could not reach Git repository:") || /Failed to connect to /i.test(raw)) {
        // A second remote scan would repeat the same connection timeout.
        setIncoming(undefined);
        setRemoteError(raw);
      } else {
        setOutcome({ kind: "failed", message: raw });
        await refreshSyncStatus();
      }
      return;
    } finally {
      setRepair(undefined);
    }
    await runSyncNow();
  }

  async function runSyncNow(pullOnly = false) {
    if (syncing || disabled || manualRun.current || observedRun.current) return;
    const runId = crypto.randomUUID();
    manualRun.current = true;
    activeRunId.current = runId;
    snapshotRequest.current += 1;
    setCheckingLocal(false);
    setCheckingRemote(false);
    setPreviewSnapshot(undefined);
    setOutcome(undefined);
    setLiveSyncedKeys(new Set());
    setSyncing(true);
    setCancelling(false);
    setProgress({ stage: "connecting" });
    let cacheLocked = false;
    let completed = false;
    try {
      const report = pullOnly ? await desktop.runAutoSync("pull", undefined, runId)
        : await desktop.runWorkbenchSync(previewSnapshot?.plan_id, runId);
      completed = true;
      setOutcome({ kind: "complete", report });
      if (report.pulled_new || report.pulled_updated || report.pulled_recovered) onScan();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      cacheLocked = !!isCacheLocked(raw);
      setOutcome({ kind: raw === "Sync cancelled." ? "cancelled" : "failed", message: raw });
    } finally {
      manualRun.current = false;
      observedRun.current = false;
      activeRunId.current = undefined;
      setSyncing(false);
      setCancelling(false);
      setProgress(null);
      if (!cacheLocked) await refreshSyncStatus(completed ? "completed" : "refresh");
    }
  }

  async function toggleBackgroundAutoSync(enabled: boolean) {
    if (!config || savingBackground) return;
    setSavingBackground(true);
    snapshotRequest.current += 1;
    try {
      const saved = await desktop.saveAutoSyncConfig({
        ...config,
        enabled,
        keep_running_in_background: enabled ? true : config.keep_running_in_background,
      });
      snapshotRequest.current += 1;
      setConfig(saved.config);
    } catch (err) {
      onNotify?.(errorText(err instanceof Error ? err.message : String(err)), true);
    } finally {
      setSavingBackground(false);
    }
  }

  if (!active) return null;

  if (!config && loadingConfig) {
    return <section className="view-shell" aria-label={t("Auto-sync")}>
      <div className={styles.setupShell}><ScanStatus label={t("Reading sync settings…")} /></div>
    </section>;
  }

  if (!configured) {
    return (
      <section className="view-shell" aria-label={t("Auto-sync")}>
        <div className={styles.setupShell}>
          <div className={styles.setupCard}>
            <h1 className={styles.setupTitle}>{t("Connect your devices")}</h1>
            <p className={styles.setupDesc}>{t("Choose the same private Git repository or shared folder on both devices. Test the connection and save before your first sync.")}</p>
            {remoteError && <p role="alert">{errorText(remoteError)}</p>}
            <div><Button onClick={onOpenSyncSettings} disabled={disabled}>{t("Set up sync")}</Button></div>
          </div>
        </div>
      </section>
    );
  }

  const pendingItems = (snapshot?.items ?? []).filter(item =>
    item.status !== "synced" && item.status !== "excluded_size" && !(syncing && liveSyncedKeys.has(item.key)),
  );
  const snapshotPending = (snapshot?.pending_new ?? 0) + (snapshot?.pending_update ?? 0) + (snapshot?.pending_removal ?? 0);
  const pending = syncing ? pendingItems.length : snapshotPending;
  const webUrl = config?.transport.kind === "git" ? gitWebUrl(config.transport.repo_url) : null;
  const report = outcome?.kind === "complete" ? outcome.report : undefined;
  const conflicts = report?.conflicts.length ? report.conflicts : snapshot?.pending_conflicts ?? [];
  const pullIssues = report?.pull_issues ?? [];
  const needsAttention = Boolean(report?.recording_error || pullIssues.length);
  const isFolder = config?.transport.kind === "folder";
  const confirmedPushes = isFolder ? undefined : liveSyncedKeys.size;
  const repo = config?.transport.kind === "git" ? config.transport.repo_url : "";
  const repairable = Boolean(snapshot?.can_repair_cache && repo);
  const failure = outcome?.kind === "failed" ? outcome.message : undefined;
  const cached = Boolean(incoming && (checkingRemote || remoteError));
  const indexFailure = /promisor remote|could not download device indexes|could not read remote sync index/i.test(remoteError ?? "");
  const timeout = /remote sync index check timed out/i.test(remoteError ?? "");
  const remoteMessage = timeout ? t("The remote check timed out. Local files are available.")
    : remoteError?.toLowerCase().includes("publickey")
    ? t("SSH authentication failed. Check your key or use HTTPS in sync settings.")
    : indexFailure ? t("Could not download the device list. Check the connection and retry.")
    : remoteError && errorText(remoteError);
  const failureMessage = failure && errorText(failure);
  const summarize = (message?: string) => message && message.length > 96
    ? `${message.slice(0, 63)}…${message.slice(-30)}` : message;
  const conflictAction = conflicts.length > 0 && <ConflictActions conflicts={conflicts}
    disabled={disabled || syncing || repairing || previewing}
    onResolved={(remaining, wroteFiles) => {
      setOutcome(current => current?.kind === "complete"
        ? { ...current, report: { ...current.report, conflicts: remaining } } : current);
      setSnapshot(previous => previous && { ...previous, pending_conflicts: remaining });
      if (!remaining.length) onNotify?.(t("All conflicts resolved."));
      if (wroteFiles) onScan();
      void refreshSyncStatus("completed");
    }} />;
  const receivedProjects = new Set(incoming?.projects?.filter(p => p.matched).map(p => checkoutKey(p.matched!)));
  const unlinkedProjects = incoming?.projects?.filter(p => !p.matched).length ?? 0;
  const transient = report && !needsAttention && !conflicts.length;
  const result = transient && (page === "history" || localError || remoteError) ? undefined : report ? <WorkbenchTask
    label={needsAttention ? t("Sync needs attention") : conflicts.length ? t("Sync completed with conflicts") : t("Sync complete")}
    tone={needsAttention || conflicts.length ? "warning" : "success"}
    meta={<>{[
      report.pushed_added + report.pushed_updated > 0 && t(isFolder ? "Written to sync folder: {0}" : "Pushed: {0}", report.pushed_added + report.pushed_updated),
      page !== "overview" && report.pending_removals ? t("{0} remote removals pending confirmation.", report.pending_removals) : undefined,
      report.pushed_removed > 0 && t(isFolder ? "Removed from sync folder: {0}" : "Removed: {0}", report.pushed_removed),
      report.pulled_new + report.pulled_updated > 0 && t("Pulled: {0}", report.pulled_new + report.pulled_updated),
      !cached && (receivedProjects.size + unlinkedProjects > 0) && t("Projects from other devices matched: {0} · Awaiting links: {1}", receivedProjects.size, unlinkedProjects),
      report.pulled_recovered ? t("{0} receives recovered after interruption", report.pulled_recovered) : undefined,
      pullIssues.length ? t("{0} incoming items need attention", pullIssues.length) : undefined,
      report.recording_error ? t("Sync records could not be saved") : undefined,
    ].filter(Boolean).join(" · ")} {conflictAction}</>}
    detail={(needsAttention || report.backup_directory) ? <>
      {report.recording_error?.split("\n").map(error => <div key={error}>{errorText(error)}</div>)}
      {pullIssues.length > 0 && <SyncPullIssues issues={pullIssues} />}
      {pullIssues.length > 0 && <div>{t("Check the sync destination, then run Sync now again.")}</div>}
      {report.backup_directory && <code>{report.backup_directory}</code>}
    </> : undefined}
  /> : outcome && outcome.kind !== "complete" ? <WorkbenchTask
    label={outcome.kind === "cancelled" ? t("Sync cancelled") : t("Sync needs attention")}
    tone="warning"
    detail={failureMessage && failureMessage.length > 96 ? <code>{failureMessage}</code> : undefined}
    meta={<>{[
      summarize(failureMessage),
      liveSyncedKeys.size ? t(isFolder ? "Written to sync folder: {0}" : "{0} files confirmed pushed this run", liveSyncedKeys.size) : undefined,
      t("{0} local files pending", pending),
    ].filter(Boolean).join(" · ")}
      {repo && failure && !remoteError && <GitSyncHelp repo={repo} raw={failure} repairable={repairable} />}
    </>}
  /> : undefined;
  const noPeers = !cached && incoming?.devices.length === 0 && !isFolder && !pending && !snapshot?.last_sync_at;
  const repairLabels: Record<RepairProgress["stage"], string> = {
    checking: t("Checking the sync branch…"),
    downloading: t("Downloading the latest sync snapshot…"),
    receiving: t("Receiving Git objects…"),
    resolving: t("Resolving Git deltas…"),
    checking_out: t("Writing sync files…"),
    verifying: t("Verifying the new cache…"),
    replacing: t("Backing up and replacing the cache…"),
  };
  const simpleFailure = !repairable && remoteError && (indexFailure || timeout) && !remoteError.toLowerCase().includes("publickey");
  const repairPercent = repair && "percent" in repair ? repair.percent : undefined;
  const remoteTask = repair ? <WorkbenchTask regionLabel={t("Remote sync status")} running
    label={repairLabels[repair.stage]} percent={repairPercent}
    meta={repairPercent === undefined ? undefined : `${repairPercent}%`} />
    : repairable || remoteError || backup || (noPeers && !outcome) ? <WorkbenchTask
      regionLabel={t("Remote sync status")}
      label={repairable ? t("Git sync cache needs repair") : simpleFailure && timeout ? t("Remote check timed out") : remoteError ? t("Could not check other devices")
        : backup ? t("Cache repaired") : t("No other devices found on this branch")}
      tone={repairable || remoteError ? "warning" : undefined}
      detail={remoteError && (indexFailure || timeout || (remoteMessage?.length ?? 0) > 96) ? <code>{remoteError}</code> : undefined}
      meta={<>
        {repairable && <>{t("The old cache will be kept as a backup.")}{" "}</>}
        {remoteError ? <>
          {!simpleFailure && summarize(remoteMessage)}{" "}
          <Button variant="subtle" onClick={() => void refreshSyncStatus("retry")}>{t("Retry")}</Button>
        </> : noPeers && !backup ? t("Sync the source device first and check that both devices use the same branch and different device IDs.") : null}
        {repo && (remoteError || !failure) && <GitSyncHelp repo={repo} raw={remoteError} repairable={repairable} />}
        {backup && <span> {t("Cache backup: {0}", backup)}</span>}
      </>}
    /> : null;
  const localByAgent = { codex: 0, "claude-code": 0 };
  for (const item of snapshot?.items ?? []) {
    if (item.status !== "pending_removal") localByAgent[item.agent]++;
  }
  const localBusy = checkingLocal || scanning;
  const remaining = agentScopes.filter(scope => scope.scanning);
  const checkLabel = repair || page === "history" ? undefined
    : loadingConfig ? t("Reading sync settings…")
    : localBusy && checkingRemote ? t("Checking local and remote files…")
    : checkingLocal ? t("Scanning local files…")
    : checkingRemote ? t("Checking other devices…")
    : scanning ? remaining.length === 1 ? t("Scanning {0} files…", agentName(remaining[0]!.agent)) : t("Scanning local files…") : undefined;
  const syncMode: WorkspaceSyncMode = {
    checkLabel,
    localByAgent: snapshot ? localByAgent : undefined,
    deviceLabel: config?.device_id ?? "…",
    page,
    overviewScroll: workspaceBrowser.restoreScroll,
    history: historyOpened && <HistoryContent key={snapshot?.last_sync_at} />,
    overview: <>
      <SyncOverview showEmpty={!localBusy && !checkingRemote && !syncing && !repairable && !failure && !needsAttention && !conflicts.length && !snapshot?.excluded_size}
      onReview={() => void prepareSyncPreview()} reviewDisabled={disabled || syncing || repairing || previewing || repairable}
      lastSync={snapshot?.last_sync_at} onHistory={() => navigateSync("history")} agents={config?.agents ?? []}
      incoming={incoming} cached={cached} failed={Boolean(remoteError)} localFailed={Boolean(localError)}
      local={snapshot ? pendingItems : undefined} onOpen={setPendingView} />
      <SyncProjects sharedOrigins={snapshot?.shared_origins} key={workspaceKey} browser={workspaceBrowser} revision={workspaceRevision}
        scopes={agentScopes} agents={config?.agents ?? []} items={snapshot?.items ?? []} incoming={incoming}
        ready={!!snapshot && !!incoming && !cached && !remoteError && !localError && !syncing}
        stale={cached || !!remoteError}
        enabled={config?.share_workspaces ?? config?.transport.kind === "git"}
        onConfigure={onOpenSyncSettings} onOpen={setPendingView}
        onBrowse={group => {
          scopeScroll.current = 0;
          setStatusFilter("all");
          setScopeEditor({ filter: config?.agents.length === 1 ? config.agents[0]! : "all", query: "", section: group.id === "global" ? "global" : "workspaces",
            activeGroup: group.root ? `ws:${group.root}` : group.id === "other" ? "unlinked" : undefined });
          setPage("files");
        }}
        disabled={disabled || syncing || repairing || previewing}
        onPull={() => void runSyncNow(true)}
        onChanged={() => {
          setWorkspaceRevision(value => value + 1);
          void refreshSyncStatus();
        }} />
    </>,
    onNavigate: navigateSync,
    repairable,
    destinationLabel: config ? destinationLabel(config) : "…",
    destinationWebUrl: webUrl,
    backgroundEnabled: Boolean(config?.enabled),
    backgroundSaving: savingBackground,
    activity: <SyncActivity overview={page === "overview"} hasConflicts={conflicts.length > 0} view={pendingView} onViewChange={setPendingView} incoming={incoming?.items} cached={cached} remoteUnknown={!incoming} items={snapshot ? pendingItems : undefined} excluded={snapshot?.excluded_size ?? 0}
      scopes={agentScopes} disabled={disabled} readPreview={onPreviewItem} />,
    statusFilter,
    onStatusFilterChange: setStatusFilter,
    itemStatus: lookupItemStatus,
    syncing,
    cancelling,
    progress,
    previewing,
    previewPending: previewSnapshot?.pending_removal,
    previewItems: previewSnapshot?.items.filter(item => item.status === "pending_removal"),
    confirmedPushes,
    result: <>{!report && conflictAction && <WorkbenchTask label={t("Sync needs attention")} tone="warning" meta={conflictAction} />}
      {remoteTask}{localError && <WorkbenchTask label={t("Could not check local files")} tone="warning"
      meta={<>{errorText(localError)} <Button variant="subtle" onClick={() => void refreshSyncStatus()}>{t("Retry")}</Button></>} />}{result}</>,
    onBackToSync: () => { setPreviewSnapshot(undefined); void refreshSyncStatus(); },
    onSyncNow: () => {
      if (repairable && !previewSnapshot) void repairAndSync();
      else void runSyncNow();
    },
    onCancelSync: () => {
      setCancelling(true);
      void desktop.cancelAutoSync?.(activeRunId.current).catch(err => {
        setCancelling(false);
        onNotify?.(errorText(err instanceof Error ? err.message : String(err)), true);
      });
    },
    onConfigure: onOpenSyncSettings,
    onToggleBackground: enabled => void toggleBackgroundAutoSync(enabled),
    onOpenRepo: webUrl ? () => void desktop.openExternalUrl(webUrl).catch(() => {}) : undefined,
  };

  const refresh = () => {
    workspaceBrowser.order = [];
    setWorkspaceRevision(value => value + 1);
    setPreviewSnapshot(undefined);
    onScan();
    void refreshSyncStatus();
  };
  return (
    <>
      <WorkspaceScope
        syncMode={syncMode}
        agentScopes={agentScopes}
        includedAgents={config?.agents ?? includedAgents}
        scopeEditor={scopeEditor}
        scopeScroll={scopeScroll}
        onScopeEditorChange={setScopeEditor}
        disabled={disabled || repairing}
        scanning={scanning}
        canExport={false}
        bundleCount={0}
        bundleWorkspaceCount={0}
        incompleteSourceSize={false}
        missingBundleWorkspaces={0}
        exportHeading={headingRef}
        encrypted={false}
        needsKey={false}
        encryption={null}
        onToggleAgent={noop}
        onToggleWorkspace={noop}
        onToggleFile={noop}
        onBatchToggleFiles={noop}
        onClearAgents={noop}
        onSelectAllAgents={noop}
        onWorkspacesChange={noop}
        onDependenciesChange={noop}
        onToggleDependency={noop}
        onBatchToggleDependencies={noop}
        onPickProject={noop}
        onRemoveProject={noop}
        onPickKnowledge={noop}
        onRemoveKnowledge={noop}
        onExtrasChange={noop}
        onScan={refresh}
        onPreview={noop}
        onPreviewItem={(item, source) => void openItemPreview(item, source)}
      />

      <ItemPreviewModal
        preview={itemPreview}
        onLoadMore={nextLimit => void loadMoreItemPreview(nextLimit)}
        onClose={closeItemPreview}
      />
    </>
  );
}
