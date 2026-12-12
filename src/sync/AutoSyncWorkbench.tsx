import { WorkspaceSyncModal } from "./WorkspaceSyncModal";
import { SyncPullIssues } from "./SyncPullIssues";
import { GitSyncHelp } from "./GitSyncHelp";
import { SyncActivity, type PendingView } from "./SyncActivity";
import { WorkbenchLayout } from "../shared/Workbench";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import { Button, Checkbox, SegmentedControl, TextInput } from "@mantine/core";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { AgentScopeSummary, ScopeEditorState } from "../export/ExportView.types";
import { ItemPreviewModal } from "../export/ItemPreviewModal";
import { RemoteSyncModal } from "../export/RemoteSyncModal";
import type { CategoryKey } from "../export/selection";
import { WorkspaceScope, type WorkspaceSyncMode } from "../export/WorkspaceScope";
import { useLanguage } from "../i18n/i18n";
import { pathName } from "../shared/format";
import * as workbench from "../shared/Workbench.css";
import * as settingsStyles from "../settings/SettingsModal.css";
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
  modeNav?: ReactNode;
  disabled: boolean;
  agentScopes: AgentScopeSummary[];
  includedAgents: Agent[];
  scanning: boolean;
  onScan: () => void;
  onPreviewItem: Desktop["previewItem"];
  onOpenSyncSettings: () => void;
  onNotify?: (text: string, error?: boolean) => void;
}

const cachedSyncState: {
  config: AutoSyncConfig | null;
  icloudFolder: string | null;
  snapshot: AutoSyncStatusSnapshot | null;
} = {
  config: null,
  icloudFolder: null,
  snapshot: null,
};

function gitWebUrl(repoUrl: string): string | null {
  const trimmed = repoUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed.replace(/\.git$/, "");
  }
  const sshMatch = trimmed.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  return sshMatch ? `https://${sshMatch[1]}/${sshMatch[2]}` : null;
}

function destShortName(config: AutoSyncConfig): string {
  if (config.transport.kind === "git") {
    const parts = config.transport.repo_url.trim().replace(/\.git$/, "").split(/[/:]/).filter(Boolean);
    return parts.length >= 2 ? `${parts[parts.length - 2]}/${parts[parts.length - 1]}` : config.transport.repo_url;
  }
  const p = config.transport.path.trim();
  return p.includes("com~apple~CloudDocs") ? `iCloud Drive / ${pathName(p)}` : (pathName(p) || p);
}

const fileStatusPriority: Record<AutoSyncItemStatus, number> = {
  synced: 0,
  pending_new: 1,
  pending_update: 2,
  pending_removal: 3,
  pending_chunked: 4,
  excluded_size: 5,
};

const noop = () => {};

export function AutoSyncWorkbench({
  active,
  configVersion = 0,
  modeNav,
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
  const [config, setConfig] = useState<AutoSyncConfig | null>(cachedSyncState.config);
  const [icloudFolder, setIcloudFolder] = useState<string | null>(cachedSyncState.icloudFolder);
  const [snapshot, setSnapshot] = useState<AutoSyncStatusSnapshot | null>(cachedSyncState.snapshot);
  const [loadingConfig, setLoadingConfig] = useState(!cachedSyncState.config);
  const [syncing, setSyncing] = useState(false);
  const manualRun = useRef(false);
  const observedRun = useRef(false);
  const activeRunId = useRef<string | undefined>(undefined);
  const snapshotRequest = useRef(0);
  const [showProjects, setShowProjects] = useState(false);
  const [pendingView, setPendingView] = useState<PendingView>();
  const [incoming, setIncoming] = useState<IncomingStatus>();
  const [remoteError, setRemoteError] = useState<string>();
  const [repair, setRepair] = useState<RepairProgress>();
  const repairing = Boolean(repair);
  const [backup, setBackup] = useState<string>();
  const [previewing, setPreviewing] = useState(false);
  const [previewSnapshot, setPreviewSnapshot] = useState<AutoSyncStatusSnapshot>();
  const [outcome, setOutcome] = useState<{ kind: "complete"; report: AutoSyncReport } | { kind: "cancelled" | "failed"; message: string }>();
  const [cancelling, setCancelling] = useState(false);
  const [progress, setProgress] = useState<AutoSyncProgress | null>(null);
  const [liveSyncedKeys, setLiveSyncedKeys] = useState<Set<string>>(() => new Set());
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "synced">("all");
  const [scopeEditor, setScopeEditor] = useState<ScopeEditorState>({
    filter: "all",
    query: "",
    section: "workspaces",
  });
  const scopeScroll = useRef(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Inline first-time setup state
  const [setupAutoBg, setSetupAutoBg] = useState(false);
  const [setupSaving, setSetupSaving] = useState(false);
  const [gitMemory, setGitMemory] = useState({ repo_url: "", branch: "main", local_clone: "" });
  const [folderMemory, setFolderMemory] = useState("");

  const { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview } = useSyncItemPreview(onPreviewItem);

  async function refreshSyncStatus() {
    const request = ++snapshotRequest.current;
    setIncoming(undefined);
    setRemoteError(undefined);
    try {
      const [cfgRes, statusRes] = await Promise.all([
        desktop.getAutoSyncConfig(),
        desktop.getAutoSyncStatus?.(),
      ]);
      if (request !== snapshotRequest.current) return;
      cachedSyncState.config = cfgRes.config;
      cachedSyncState.icloudFolder = cfgRes.icloud_folder ?? null;
      setConfig(cfgRes.config);
      setIcloudFolder(cfgRes.icloud_folder ?? null);
      if (cfgRes.config.transport.kind === "git") {
        setGitMemory({
          repo_url: cfgRes.config.transport.repo_url,
          branch: cfgRes.config.transport.branch || "main",
          local_clone: cfgRes.config.transport.local_clone,
        });
      } else {
        setFolderMemory(cfgRes.config.transport.path);
      }
      if (statusRes) {
        cachedSyncState.snapshot = statusRes;
        setSnapshot(statusRes);
      }
      if (!active) return;
      const target = cfgRes.config.transport;
      if (target.kind === "git" ? target.repo_url.trim() : target.path.trim()) {
        void desktop.getIncomingSync().then(data => {
          if (request === snapshotRequest.current) setIncoming(data);
        }).catch(error => {
          if (request === snapshotRequest.current) setRemoteError(error instanceof Error ? error.message : String(error));
        });
      }
    } catch (err) {
      if (request === snapshotRequest.current) {
        setSnapshot(null);
        setRemoteError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setLoadingConfig(false);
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
        void refreshAfterEvent();
        return;
      }

      if (!observedRun.current) {
        observedRun.current = true;
        activeRunId.current = p.run_id ?? activeRunId.current;
        snapshotRequest.current += 1;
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

  useEffect(() => {
    if (active && !manualRun.current && !observedRun.current && !previewing && !previewSnapshot) void refreshSyncStatus();
  }, [active, configVersion]);

  useEffect(() => {
    setBackup(undefined);
    setOutcome(undefined);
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
    setPreviewing(true);
    try {
      const fresh = await desktop.getAutoSyncStatus(false, true);
      if (request !== snapshotRequest.current || observedRun.current || manualRun.current) return;
      if (!fresh.plan_id) throw new Error("Could not build a sync preview.");
      if (!fresh.pending_removal) {
        void refreshSyncStatus();
        return;
      }
      if (fresh.preview_config) {
        cachedSyncState.config = fresh.preview_config;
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
    setPreviewSnapshot(undefined);
    setOutcome(undefined);
    setLiveSyncedKeys(new Set());
    setSyncing(true);
    setCancelling(false);
    setProgress({ stage: "connecting" });
    let reviewRemovals = false;
    try {
      const report = pullOnly ? await desktop.runAutoSync("pull", undefined, runId)
        : await desktop.runWorkbenchSync(previewSnapshot?.plan_id, runId);
      setOutcome({ kind: "complete", report });
      if (report.pulled_new || report.pulled_updated || report.pulled_recovered) onScan();
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      reviewRemovals = raw === "Review remote removals before syncing.";
      if (!reviewRemovals) {
        setOutcome({ kind: raw === "Sync cancelled." ? "cancelled" : "failed", message: raw });
      }
    } finally {
      manualRun.current = false;
      observedRun.current = false;
      activeRunId.current = undefined;
      setSyncing(false);
      setCancelling(false);
      setProgress(null);
      if (reviewRemovals) await prepareSyncPreview();
      else await refreshSyncStatus();
    }
  }

  async function toggleBackgroundAutoSync(enabled: boolean) {
    if (!config) return;
    try {
      const saved = await desktop.saveAutoSyncConfig({
        ...config,
        enabled,
        keep_running_in_background: enabled ? true : config.keep_running_in_background,
      });
      cachedSyncState.config = saved.config;
      setConfig(saved.config);
      if (enabled) {
        await desktop.setAutostartEnabled?.(true)?.catch(() => {});
      }
    } catch (err) {
      onNotify?.(errorText(err instanceof Error ? err.message : String(err)), true);
    }
  }

  async function saveInlineSetupAndSync() {
    if (!config || !configured) return;
    setSetupSaving(true);
    try {
      const saved = await desktop.saveAutoSyncConfig({
        ...config,
        enabled: setupAutoBg,
        keep_running_in_background: setupAutoBg ? true : config.keep_running_in_background,
      });
      cachedSyncState.config = saved.config;
      setConfig(saved.config);
      if (setupAutoBg) {
        await desktop.setAutostartEnabled?.(true)?.catch(() => {});
      }
      const fresh = await desktop.getAutoSyncStatus?.();
      if (fresh) {
        cachedSyncState.snapshot = fresh;
        setSnapshot(fresh);
      }
      setSetupSaving(false);
      void runSyncNow();
    } catch (err) {
      setSetupSaving(false);
      onNotify?.(errorText(err instanceof Error ? err.message : String(err)), true);
    }
  }

  if (!active) return null;

  // First-time unconfigured setup card
  if (!loadingConfig && config && !configured) {
    return (
      <section className="view-shell" aria-label={t("Auto-sync")}>
        <WorkbenchLayout>
          <aside className={workbench.sidebar} aria-label={t("Auto-sync")}>
            {modeNav}
          </aside>
          <div className={styles.setupShell}>
            <div className={styles.setupCard}>
              <h1 className={styles.setupTitle}>{t("Configure sync destination")}</h1>
              <p className={styles.setupDesc}>
                {t("Configure once to keep your coding agents continuously synced across devices.")}
              </p>

              <SegmentedControl
                size="xs"
                fullWidth
                disabled={setupSaving}
                value={config.transport.kind}
                onChange={kind => {
                  if (config.transport.kind === kind) return;
                  if (config.transport.kind === "git") {
                    setGitMemory({
                      repo_url: config.transport.repo_url,
                      branch: config.transport.branch || "main",
                      local_clone: config.transport.local_clone,
                    });
                  } else {
                    setFolderMemory(config.transport.path);
                  }
                  setConfig(prev => !prev ? prev : kind === "folder"
                    ? { ...prev, transport: { kind: "folder", path: folderMemory } }
                    : { ...prev, transport: { kind: "git", ...gitMemory } });
                }}
                data={[
                  { value: "git", label: t("Private Git repo") },
                  { value: "folder", label: t("Shared folder") },
                ]}
              />

              {config.transport.kind === "git" ? (
                <div className={settingsStyles.inlineField}>
                  <TextInput
                    size="xs"
                    style={{ flex: 1 }}
                    label={t("Repository URL")}
                    placeholder="git@github.com:user/threadtote-sync.git"
                    disabled={setupSaving}
                    value={config.transport.repo_url}
                    onChange={e => {
                      const repo_url = e.currentTarget.value;
                      setConfig(prev => prev && prev.transport.kind === "git"
                        ? { ...prev, transport: { ...prev.transport, repo_url } }
                        : prev);
                    }}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    disabled={setupSaving}
                    onClick={() => void desktop.openExternalUrl("https://github.com/new?name=threadtote-sync&visibility=private").catch(() => {})}
                  >
                    {t("New repo ↗")}
                  </Button>
                </div>
              ) : (
                <div className={settingsStyles.inlineField}>
                  <TextInput
                    size="xs"
                    style={{ flex: 1 }}
                    label={t("Sync folder")}
                    placeholder="/Users/.../Library/Mobile Documents/com~apple~CloudDocs/ThreadTote"
                    disabled={setupSaving}
                    value={config.transport.path}
                    onChange={e => {
                      const path = e.currentTarget.value;
                      setConfig(prev => prev && prev.transport.kind === "folder"
                        ? { ...prev, transport: { kind: "folder", path } }
                        : prev);
                    }}
                  />
                  {icloudFolder && config.transport.path !== icloudFolder && (
                    <Button
                      size="xs"
                      variant="default"
                      disabled={setupSaving}
                      onClick={() => setConfig(prev => prev ? { ...prev, transport: { kind: "folder", path: icloudFolder } } : prev)}
                    >
                      {t("iCloud Drive")}
                    </Button>
                  )}
                  <Button
                    size="xs"
                    variant="default"
                    disabled={setupSaving}
                    onClick={() => void desktop.pick("syncDestination").then(path => {
                      if (path) setConfig(prev => prev ? { ...prev, transport: { kind: "folder", path } } : prev);
                    })}
                  >
                    {t("Choose folder")}
                  </Button>
                </div>
              )}

              <Checkbox
                size="xs"
                disabled={setupSaving}
                checked={setupAutoBg}
                onChange={e => setSetupAutoBg(e.currentTarget.checked)}
                label={t("Also enable background auto-sync & launch at login")}
              />

              <div className={settingsStyles.actionRow} style={{ justifyContent: "flex-end" }}>
                <Button size="xs" disabled={setupSaving || !configured} onClick={() => void saveInlineSetupAndSync()}>
                  {setupSaving ? t("Saving…") : t("Save & sync now")}
                </Button>
              </div>
            </div>
          </div>
        </WorkbenchLayout>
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
  const conflicts = report?.conflicts ?? [];
  const pullIssues = report?.pull_issues ?? [];
  const needsAttention = Boolean(report?.recording_error || pullIssues.length);
  const isFolder = config?.transport.kind === "folder";
  const confirmedPushes = isFolder ? undefined : liveSyncedKeys.size;
  const repo = config?.transport.kind === "git" ? config.transport.repo_url : "";
  const repairable = Boolean(snapshot?.can_repair_cache && repo);
  const failure = outcome?.kind === "failed" ? outcome.message : undefined;
  const result = report ? <WorkbenchTask
    label={needsAttention ? t("Sync needs attention") : conflicts.length ? t("Sync completed with conflicts") : t("Sync complete")}
    tone={needsAttention || conflicts.length ? "warning" : "success"}
    meta={[
      t(config?.transport.kind === "folder" ? "Written to sync folder: {0}" : "Pushed: {0}", report.pushed_added + report.pushed_updated),
      t(config?.transport.kind === "folder" ? "Removed from sync folder: {0}" : "Removed: {0}", report.pushed_removed),
      t("Pulled: {0}", report.pulled_new + report.pulled_updated),
      report.pulled_recovered ? t("{0} receives recovered after interruption", report.pulled_recovered) : undefined,
      t("Conflicts: {0}", conflicts.length),
      pullIssues.length ? t("{0} incoming items need attention", pullIssues.length) : undefined,
      report.recording_error ? t("Sync records could not be saved") : undefined,
    ].filter(Boolean).join(" · ")}
    detail={(needsAttention || conflicts.length > 0 || report.backup_directory) ? <>
      {report.recording_error?.split("\n").map(error => <div key={error}>{errorText(error)}</div>)}
      {pullIssues.length > 0 && <SyncPullIssues issues={pullIssues} />}
      {pullIssues.length > 0 && <div>{t("Check the sync destination, then run Sync now again.")}</div>}
      {conflicts.map(item => <div key={JSON.stringify([item.device_id, item.agent, item.category, item.relative_path])}><code>{item.relative_path}</code> · {errorText(item.reason)}</div>)}
      {conflicts.length > 0 && <Button size="compact-xs" variant="subtle" onClick={onOpenSyncSettings}>
        {t("Review conflicts in Settings")}
      </Button>}
      {report.backup_directory && <code>{report.backup_directory}</code>}
    </> : undefined}
  /> : outcome && outcome.kind !== "complete" ? <WorkbenchTask
    label={outcome.kind === "cancelled" ? t("Sync cancelled") : t("Sync needs attention")}
    tone="warning"
    meta={<>{[
      failure ? errorText(failure) : undefined,
      liveSyncedKeys.size ? t(isFolder ? "Written to sync folder: {0}" : "{0} files confirmed pushed this run", liveSyncedKeys.size) : undefined,
      t("{0} local files pending", pending),
    ].filter(Boolean).join(" · ")}
      {repo && failure && !remoteError && <GitSyncHelp repo={repo} raw={failure} repairable={repairable} />}
    </>}
  /> : undefined;
  const noPeers = incoming?.devices.length === 0 && !isFolder;
  const repairLabels: Record<RepairProgress["stage"], string> = {
    checking: t("Checking the sync branch…"),
    downloading: t("Downloading the latest sync snapshot…"),
    receiving: t("Receiving Git objects…"),
    resolving: t("Resolving Git deltas…"),
    checking_out: t("Writing sync files…"),
    verifying: t("Verifying the new cache…"),
    replacing: t("Backing up and replacing the cache…"),
  };
  const repairPercent = repair && "percent" in repair ? repair.percent : undefined;
  const remoteTask = repair ? <WorkbenchTask regionLabel={t("Remote sync status")} running
    label={repairLabels[repair.stage]} percent={repairPercent}
    meta={repairPercent === undefined ? undefined : `${repairPercent}%`} />
    : repairable || remoteError || !incoming || incoming.items.length || backup || noPeers ? <WorkbenchTask
      regionLabel={t("Remote sync status")}
      label={repairable ? t("Git sync cache needs repair") : remoteError ? t("Could not check other devices")
        : !incoming ? t("Checking other devices…") : noPeers ? t("No other devices found on this branch") : t("{0} incoming from other devices", incoming.items.length)}
      tone={repairable || remoteError ? "warning" : undefined}
      meta={<>
        {repairable && <>{t("The old cache will be kept as a backup.")}{" "}</>}
        {remoteError ? <>
          {remoteError.includes("publickey") ? t("SSH authentication failed. Check your key or use HTTPS in sync settings.") : errorText(remoteError)}{" "}
          <Button size="compact-xs" variant="subtle" onClick={() => void refreshSyncStatus()}>{t("Retry")}</Button>
          <Button size="compact-xs" variant="subtle" onClick={onOpenSyncSettings}>{t("Sync settings")}</Button>
        </> : noPeers ? t("Sync the source device first and check that both devices use the same branch and different device IDs.") : incoming && incoming.items.length > 0 ? (repairable
          ? t("{0} incoming from other devices", incoming.items.length) : t("Open pending sync to see devices and files.")) : null}
        {repo && (remoteError || !failure) && <GitSyncHelp repo={repo} raw={remoteError} repairable={repairable} />}
        {backup && <span> {t("Cache backup: {0}", backup)}</span>}
      </>}
    /> : null;
  const localByAgent = { codex: 0, "claude-code": 0 };
  for (const item of snapshot?.items ?? []) {
    if (item.status !== "pending_removal") localByAgent[item.agent]++;
  }
  const incomingByAgent: Partial<Record<Agent, number>> = {};
  for (const item of incoming?.items ?? []) {
    incomingByAgent[item.agent] = (incomingByAgent[item.agent] ?? 0) + 1;
  }
  const syncMode: WorkspaceSyncMode = {
    localByAgent: snapshot ? localByAgent : undefined,
    incomingByAgent,
    onWorkspaces: () => setShowProjects(true),
    onShowIncoming: agent => setPendingView({ agent, direction: "incoming" }),
    repairable,
    destinationLabel: config ? destShortName(config) : "",
    destinationKind: config?.transport.kind ?? "git",
    destinationWebUrl: webUrl,
    backgroundEnabled: Boolean(config?.enabled),
    activity: <SyncActivity view={pendingView} onViewChange={setPendingView} incoming={incoming?.items} remoteUnknown={!incoming} items={snapshot ? pendingItems : undefined} excluded={snapshot?.excluded_size ?? 0}
      scopes={agentScopes} disabled={disabled} readPreview={onPreviewItem} />,
    statusFilter,
    onStatusFilterChange: setStatusFilter,
    itemStatus: lookupItemStatus,
    syncing,
    cancelling,
    progress,
    previewing,
    previewPending: previewSnapshot ? previewSnapshot.pending_new + previewSnapshot.pending_update + (previewSnapshot.pending_removal ?? 0) : undefined,
    previewItems: previewSnapshot?.items.filter(item => item.status !== "synced"),
    confirmedPushes,
    result: <>{remoteTask}{result}</>,
    onBackToSync: () => setPreviewSnapshot(undefined),
    onSyncNow: () => repairable && !previewSnapshot ? void repairAndSync() : void runSyncNow(),
    onCancelSync: () => {
      setCancelling(true);
      void desktop.cancelAutoSync?.(activeRunId.current).catch(err => {
        setCancelling(false);
        onNotify?.(errorText(err instanceof Error ? err.message : String(err)), true);
      });
    },
    onConfigure: () => { setPreviewSnapshot(undefined); setSetupModalOpen(true); },
    onToggleBackground: enabled => void toggleBackgroundAutoSync(enabled),
    onOpenRepo: webUrl ? () => void desktop.openExternalUrl(webUrl).catch(() => {}) : undefined,
  };

  return (
    <>
      <WorkspaceScope
        modeNav={modeNav}
        syncMode={syncMode}
        agentScopes={agentScopes}
        includedAgents={includedAgents}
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
        onScan={() => { setPreviewSnapshot(undefined); onScan(); void refreshSyncStatus(); }}
        onPreview={noop}
        onPreviewItem={(item, source) => void openItemPreview(item, source)}
      />

      {showProjects && <WorkspaceSyncModal onClose={() => { setShowProjects(false); void refreshSyncStatus(); }}
        onPull={() => { setShowProjects(false); void runSyncNow(true); }} disabled={disabled || syncing} />}
      <RemoteSyncModal
        opened={setupModalOpen}
        preserveBackgroundSetting
        onClose={() => setSetupModalOpen(false)}
        onSavedAndStart={saved => {
          cachedSyncState.config = saved;
          setConfig(saved);
          setSetupModalOpen(false);
          void runSyncNow();
        }}
      />

      <ItemPreviewModal
        preview={itemPreview}
        onLoadMore={nextLimit => void loadMoreItemPreview(nextLimit)}
        onClose={closeItemPreview}
      />
    </>
  );
}
