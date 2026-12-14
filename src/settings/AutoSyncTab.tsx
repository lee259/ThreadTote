import { transferSummary } from "../sync/transferSummary";
import { CompactHistoryDialog } from "../sync/CompactHistoryDialog";
import { CleanupDialog } from "../sync/CleanupDialog";
import { destinationLabel } from "../sync/destination";
import { ScanStatus } from "../shared/ScanStatus";
import { GitSyncHelp } from "../sync/GitSyncHelp";
import { RemoteSyncProgress } from "../sync/RemoteSyncProgress";
import { Button, Checkbox, SegmentedControl, Switch, TextInput } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import type { DraftHandle, DraftState } from "./SettingsView";
import { type Ref, useLayoutEffect, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type {
  AutoSyncConfig,
  AutoSyncConflict,
  AutoSyncProgress,
  AutoSyncSchedulerStatus,
  AutostartStatus,
  SyncSchedule,
} from "../tauri/protocol";
import { AutoSyncAdvanced } from "./AutoSyncAdvanced";
import { ConflictActions } from "../sync/ConflictActions";
import * as styles from "./SettingsModal.css";

function resolveSchedule(config: AutoSyncConfig): SyncSchedule {
  return config.schedule ?? { mode: "interval", minutes: Math.max(1, config.interval_minutes || 15) };
}

interface AutoSyncTabProps {
  ref?: Ref<DraftHandle>;
  onStateChange: (state: DraftState) => void;
  hookDraftOpen: boolean;
  disabled: boolean;
  onPushSelection?: () => void;
  onConfigSaved?: (config: AutoSyncConfig) => void;
}

export function AutoSyncTab({ ref, disabled, onStateChange, hookDraftOpen, onConfigSaved, onPushSelection }: AutoSyncTabProps) {
  const { t, errorText } = useLanguage();
  const [config, setConfig] = useState<AutoSyncConfig | null>(null);
  const [savedConfig, setSavedConfig] = useState<AutoSyncConfig>();
  const [storage, setStorage] = useState<"duplicates" | "storage" | "history">();
  const storageOpener = useRef<HTMLButtonElement | null>(null);
  const reducedMotion = useReducedMotion();
  const [enableBackground, setEnableBackground] = useState(false);
  const [testing, setTesting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const activeRunId = useRef<string | undefined>(undefined);
  const [syncProgress, setSyncProgress] = useState<AutoSyncProgress | null>(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean; raw?: string }>();
  const [pendingConflicts, setPendingConflicts] = useState<AutoSyncConflict[]>([]);
  const [scheduler, setScheduler] = useState<AutoSyncSchedulerStatus>();
  const [autostart, setAutostart] = useState<AutostartStatus>();
  const [icloudFolder, setIcloudFolder] = useState<string | null>(null);
  const [agentHookEvent, setAgentHookEvent] = useState("Stop");
  const [agentHookCommand, setAgentHookCommand] = useState("threadtote auto-sync run --push-only >/dev/null 2>&1 &");
  const [gitMemory, setGitMemory] = useState({ repo_url: "", branch: "main", local_clone: "" });
  const [folderMemory, setFolderMemory] = useState("");

  const [attempt, setAttempt] = useState(0);
  const reportLoadError = useEffectEvent((error: unknown) => {
    setStatus({ text: errorText(String(error)), error: true });
  });

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncConfig().then(res => {
      if (!active) return;
      setConfig(res.config);
      setSavedConfig(res.config);
      setIcloudFolder(res.icloud_folder ?? null);
      if (res.config.transport.kind === "git") {
        setGitMemory({
          repo_url: res.config.transport.repo_url,
          branch: res.config.transport.branch || "main",
          local_clone: res.config.transport.local_clone,
        });
      } else {
        setFolderMemory(res.config.transport.path);
      }
    }).catch(error => {
      if (active) reportLoadError(error);
    });
    void desktop.getAutoSyncHistory?.(1)?.then(res => {
      if (!active || !res) return;
      setPendingConflicts(res.pending_conflicts);
    }).catch(() => {});
    void desktop.getAutoSyncScheduler?.()?.then(res => {
      if (active && res) setScheduler(res);
    }).catch(() => {});
    void desktop.getAutostartStatus?.()?.then(res => {
      if (active && res) setAutostart(res);
    }).catch(() => {});
    let disposeAutoSync: (() => void) | undefined;
    let disposeProgress: (() => void) | undefined;
    void desktop.onAutoSyncCompleted?.(() => {
      void desktop.getAutoSyncHistory?.(1)?.then(res => {
        if (!active || !res) return;
        setPendingConflicts(res.pending_conflicts);
      }).catch(() => {});
    })?.then(unlisten => {
      if (active) {
        disposeAutoSync = unlisten;
      } else {
        unlisten();
      }
    }).catch(() => {});
    void desktop.onAutoSyncProgress?.(progress => {
      if (active && progress.run_id && progress.run_id === activeRunId.current
        && !["completed", "failed", "cancelled", "idle"].includes(progress.stage)) {
        setSyncProgress(progress);
      }
    })?.then(unlisten => {
      if (active) {
        disposeProgress = unlisten;
      } else {
        unlisten();
      }
    }).catch(() => {});
    return () => {
      active = false;
      disposeAutoSync?.();
      disposeProgress?.();
    };
  }, [attempt]);

  const dirty = !!config && !!savedConfig && (JSON.stringify(config) !== JSON.stringify(savedConfig) || enableBackground);
  useLayoutEffect(() => { onStateChange({ dirty, busy }); }, [busy, dirty, onStateChange]);
  useImperativeHandle(ref, () => ({ dirty, busy, save: () => save() }));

  if (!config) {
    return status ? <div className={styles.groupSection}>
      <p role="alert" className={styles.statusError}>{status.text}</p>
      <Button variant="default" onClick={() => { setStatus(undefined); setAttempt(value => value + 1); }}>{t("Retry")}</Button>
    </div> : <ScanStatus label={t("Reading sync settings…")} />;
  }

  const transportKind = config.transport.kind;
  const schedule = resolveSchedule(config);
  const hasDestination = config.transport.kind === "git"
    ? config.transport.repo_url.trim().length > 0
    : config.transport.path.trim().length > 0;

  function updateConfig(updater: (prev: AutoSyncConfig) => AutoSyncConfig) {
    setStatus(undefined);
    setConfig(prev => (prev ? updater(prev) : prev));
  }

  function updateSchedule(next: SyncSchedule) {
    updateConfig(prev => ({
      ...prev,
      schedule: next,
      interval_minutes: next.mode === "interval" ? next.minutes : prev.interval_minutes,
    }));
  }

  function setScheduleMode(mode: string) {
    if (mode === schedule.mode) return;
    if (mode === "interval") {
      updateSchedule({ mode: "interval", minutes: Math.max(1, config?.interval_minutes || 15) });
    } else if (mode === "hourly") {
      updateSchedule({ mode: "hourly", minute: 0 });
    } else if (mode === "daily") {
      updateSchedule({ mode: "daily", hour: 18, minute: 30 });
    } else if (mode === "weekly") {
      updateSchedule({ mode: "weekly", days: [1, 2, 3, 4, 5], hour: 18, minute: 30 });
    }
  }

  function setTransportKind(kind: string) {
    if (!config || config.transport.kind === kind) return;
    setStatus(undefined);
    if (config.transport.kind === "git") {
      setGitMemory({
        repo_url: config.transport.repo_url,
        branch: config.transport.branch || "main",
        local_clone: config.transport.local_clone,
      });
    } else {
      setFolderMemory(config.transport.path);
    }
    setConfig(prev => {
      if (!prev || prev.transport.kind === kind) return prev;
      if (kind === "folder") {
        return { ...prev, transport: { kind: "folder", path: folderMemory } };
      }
      return {
        ...prev,
        transport: { kind: "git", ...gitMemory },
      };
    });
  }

  async function refreshHistoryAndReport(report: Awaited<ReturnType<typeof desktop.runAutoSync>>, suffix?: string) {
    const nextHist = await desktop.getAutoSyncHistory?.(1)?.catch(() => undefined);
    if (nextHist) {
      setPendingConflicts(nextHist.pending_conflicts);
    } else {
      setPendingConflicts(report.conflicts);
    }
    const base = transferSummary(t, report);
    const pending = report.pending_removals
      ? t("{0} remote removals pending confirmation.", report.pending_removals)
      : undefined;
    const conflicts = report.conflicts.length
      ? t("Auto-sync finished with {0} conflicts (local files preserved).", report.conflicts.length)
      : undefined;
    const recovered = report.pulled_recovered ? t("{0} receives recovered after interruption", report.pulled_recovered) : undefined;
    const incoming = report.pull_issues?.length ? t("{0} incoming items need attention", report.pull_issues.length) : undefined;
    const recording = report.recording_error?.split("\n").map(errorText).join(" ");
    setStatus({
      text: [base, pending, conflicts, incoming, recovered, recording, suffix].filter(Boolean).join(" ") || t("No changes to send or receive"),
      error: Boolean(conflicts || incoming || recording),
    });
  }

  async function savePreference(change: Partial<AutoSyncConfig>) {
    if (!config || busy) return;
    if (dirty || !hasDestination || onPushSelection) {
      updateConfig(prev => ({ ...prev, ...change }));
      return;
    }
    setBusy(true);
    setStatus(undefined);
    setConfig({ ...config, ...change });
    try {
      const saved = await desktop.saveAutoSyncConfig({ ...config, ...change });
      setConfig(saved.config);
      setSavedConfig(saved.config);
      onConfigSaved?.(saved.config);
      setStatus({ text: t("Auto-sync settings saved.") });
    } catch (error) {
      setConfig(config);
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally { setBusy(false); }
  }

  async function save(push = false) {
    if (!config || busy) return false;
    setBusy(true);
    setStatus(undefined);
    try {
      const enable = Boolean(onPushSelection && enableBackground);
      const saved = await desktop.saveAutoSyncConfig(enable
        ? { ...config, enabled: true, keep_running_in_background: true }
        : config);
      setConfig(saved.config);
      setSavedConfig(saved.config);
      onConfigSaved?.(saved.config);
      if (enable) { await desktop.setAutostartEnabled(true); setEnableBackground(false); }
      if (push) onPushSelection?.();
      else setStatus({ text: t("Auto-sync settings saved.") });
      return true;
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function enableAndSync() {
    if (!config) return;
    setBusy(true);
    setCancelling(false);
    setStatus(undefined);
    setSyncProgress({ stage: "connecting", completed: null, total: null });
    try {
      const nextConfig: AutoSyncConfig = {
        ...config,
        enabled: true,
        keep_running_in_background: true,
      };
      const saved = await desktop.saveAutoSyncConfig(nextConfig);
      setConfig(saved.config);
      setSavedConfig(saved.config);
      onConfigSaved?.(saved.config);

      if (autostart?.supported && !autostart.enabled) {
        try {
          const nextAutostart = await desktop.setAutostartEnabled(true);
          setAutostart(nextAutostart);
        } catch {
          // Non-blocking: desktop background sync still runs while app stays in tray.
        }
      }
      await Promise.allSettled([
        desktop.installCodexSyncHook?.({ event: "Stop" }),
        desktop.installClaudeSyncHook?.({ event: "Stop" }),
      ]);

      const runId = crypto.randomUUID();
      activeRunId.current = runId;
      const report = await desktop.runAutoSync("both", undefined, runId);
      await refreshHistoryAndReport(report);
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      setStatus(raw === "Sync cancelled."
        ? { text: t("Sync cancelled. Already uploaded batches are preserved.") }
        : { text: errorText(raw), error: true, raw });
    } finally {
      activeRunId.current = undefined;
      setCancelling(false);
      setSyncProgress(null);
      setBusy(false);
    }
  }

  async function toggleAutostart(enabled: boolean) {
    setBusy(true);
    setStatus(undefined);
    try {
      const next = await desktop.setAutostartEnabled(enabled);
      setAutostart(next);
      setStatus({
        text: enabled
          ? t("Launch at login enabled (starts silently in background).")
          : t("Launch at login disabled."),
      });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function syncNow() {
    if (!config) return;
    setBusy(true);
    setCancelling(false);
    setStatus(undefined);
    setSyncProgress({ stage: "connecting", completed: null, total: null });
    try {
      const saved = await desktop.saveAutoSyncConfig(config);
      setConfig(saved.config);
      setSavedConfig(saved.config);
      onConfigSaved?.(saved.config);
      const runId = crypto.randomUUID();
      activeRunId.current = runId;
      const report = await desktop.runAutoSync("both", undefined, runId);
      await refreshHistoryAndReport(report);
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      setStatus(raw === "Sync cancelled."
        ? { text: t("Sync cancelled. Already uploaded batches are preserved.") }
        : { text: errorText(raw), error: true, raw });
    } finally {
      activeRunId.current = undefined;
      setCancelling(false);
      setSyncProgress(null);
      setBusy(false);
    }
  }

  function cancelSync() {
    if (!activeRunId.current) return;
    setCancelling(true);
    void desktop.cancelAutoSync?.(activeRunId.current).catch(() => setCancelling(false));
  }

  async function testConnection() {
    if (!config) return;
    setTesting(true);
    setBusy(true);
    setStatus(undefined);
    try {
      const res = await desktop.testAutoSyncConnection(config);
      setStatus({ text: res.transport === "git" && res.remote_devices.length
        ? [res.detail, t("Other devices: {0}", res.remote_devices.join(", "))].join(" ")
        : res.detail });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      setStatus({ text: errorText(raw), error: true, raw });
    } finally {
      setTesting(false);
      setBusy(false);
    }
  }

  async function installScheduler() {
    if (!config) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const saved = await desktop.saveAutoSyncConfig(config);
      setConfig(saved.config);
      setSavedConfig(saved.config);
      onConfigSaved?.(saved.config);
      const next = await desktop.installAutoSyncScheduler(saved.config);
      setScheduler(next);
      setStatus({ text: t("Background sync task installed ({0}).", next.backend) });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function uninstallScheduler() {
    setBusy(true);
    setStatus(undefined);
    try {
      const next = await desktop.uninstallAutoSyncScheduler();
      setScheduler(next);
      setStatus({ text: t("Background sync task removed.") });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function installClaudeHook() {
    setBusy(true);
    setStatus(undefined);
    try {
      const res = await desktop.installClaudeSyncHook({
        event: agentHookEvent.trim() || "Stop",
        command: agentHookCommand.trim() || undefined,
      });
      setStatus({ text: t("Claude Code Stop hook installed at {0}.", res.settings_path) });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function installCodexHook() {
    setBusy(true);
    setStatus(undefined);
    try {
      const res = await desktop.installCodexSyncHook({
        event: agentHookEvent.trim() || "Stop",
        command: agentHookCommand.trim() || undefined,
      });
      setStatus({ text: t("Codex Stop hook installed at {0}.", res.settings_path) });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  const controlsDisabled = disabled || busy;
  return (
    <>
      <div className={styles.groupSection}>
        <h2 className={styles.groupTitle}>{t("Connection")}</h2>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Sync location")}</span>
            </div>
            <SegmentedControl
              size="xs"
              aria-label={t("Sync location")}
              transitionDuration={reducedMotion ? 0 : undefined}
              disabled={controlsDisabled}
              value={transportKind}
              onChange={setTransportKind}
              data={[
                { value: "git", label: t("Private Git repo") },
                { value: "folder", label: t("Shared folder") },
              ]}
            />
          </div>

          <div className={styles.settingBlock}>
            {config.transport.kind === "git" ? (
              <div className={styles.inlineField}>
                <TextInput
                  size="xs"
                  style={{ flex: 1 }}
                  label={t("Repository URL")}
                  placeholder="git@github.com:user/threadtote-sync.git"
                  disabled={controlsDisabled}
                  value={config.transport.repo_url}
                  onChange={event => {
                    const repo_url = event.currentTarget.value;
                    updateConfig(prev => prev.transport.kind === "git"
                      ? { ...prev, transport: { ...prev.transport, repo_url } }
                      : prev);
                  }}
                />
                {!hasDestination && (
                  <Button
                    variant="default"
                    disabled={controlsDisabled}
                    onClick={() => void desktop.openExternalUrl("https://github.com/new?name=threadtote-sync&visibility=private").catch(() => {})}
                  >
                    {t("New repo ↗")}
                  </Button>
                )}
              </div>
            ) : (
              <div className={styles.inlineField}>
                <TextInput
                  size="xs"
                  style={{ flex: 1 }}
                  label={t("Sync folder")}
                  placeholder="/Users/.../Library/Mobile Documents/com~apple~CloudDocs/ThreadTote"
                  disabled={controlsDisabled}
                  value={config.transport.path}
                  onChange={event => {
                    const path = event.currentTarget.value;
                    updateConfig(prev => prev.transport.kind === "folder"
                      ? { ...prev, transport: { kind: "folder", path } }
                      : prev);
                  }}
                />
                {icloudFolder && config.transport.path !== icloudFolder && (
                  <Button
                    variant="default"
                    disabled={controlsDisabled}
                    onClick={() => updateConfig(prev => ({
                      ...prev,
                      transport: { kind: "folder", path: icloudFolder },
                    }))}
                  >
                    {t("iCloud Drive")}
                  </Button>
                )}
                <Button
                  variant="default"
                  disabled={controlsDisabled}
                  onClick={() => void desktop.pick("syncDestination").then(path => {
                    if (path) {
                      updateConfig(prev => prev.transport.kind === "folder"
                        ? { ...prev, transport: { kind: "folder", path } }
                        : prev);
                    }
                  })}
                >
                  {t("Choose folder")}
                </Button>
              </div>
            )}
          </div>

          <div className={styles.settingBlock}>
            <div className={styles.fieldGrid}>
              <TextInput
                size="xs"
                label={t("Device ID")}
                disabled={controlsDisabled}
                value={config.device_id}
                onChange={event => {
                  const device_id = event.currentTarget.value;
                  updateConfig(prev => ({ ...prev, device_id }));
                }}
              />
              {config.transport.kind === "git" && (
                <TextInput
                  size="xs"
                  label={t("Branch")}
                  placeholder="main"
                  disabled={controlsDisabled}
                  value={config.transport.branch}
                  onChange={event => {
                    const branch = event.currentTarget.value;
                    updateConfig(prev => prev.transport.kind === "git"
                      ? { ...prev, transport: { ...prev.transport, branch } }
                      : prev);
                  }}
                />
              )}
            </div>
            <span className={styles.desc}>{hasDestination
              ? t("Use the same destination on both devices and a different ID for each device.")
              : t("Enter a repository URL or choose a folder to test the connection.")}</span>
            <div className={styles.actionRow}>
              <Button variant="default" disabled={controlsDisabled || !hasDestination} onClick={() => void testConnection()}>
                  {testing ? <ScanStatus immediate label={t("Testing connection…")} /> : t("Test connection")}
                </Button>
            </div>
          </div>
        </div>
      </div>

      {onPushSelection ? <div className={styles.groupSection}>
        <span className={styles.desc}>{t("Push the selected agent files to this destination. Save a bundle to include the Git history and working changes.")}</span>
        <Checkbox size="xs" disabled={controlsDisabled} checked={enableBackground}
          onChange={event => setEnableBackground(event.currentTarget.checked)}
          label={t("Also enable background auto-sync & launch at login")} />
      </div> : <>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Project associations")}</span>
              <span className={styles.desc}>{t("Share Git remotes, branches, commits and workspace paths on the next sync")}</span>
            </div>
            <Switch size="xs" aria-label={t("Project associations")} disabled={controlsDisabled}
              checked={config.share_workspaces ?? transportKind === "git"}
              onChange={event => {
                const share = event.currentTarget.checked;
                void savePreference({ share_workspaces: share });
              }} />
          </div>
        </div>
        {savedConfig?.transport.kind === "git" && !!savedConfig.transport.repo_url.trim() && (
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <span className={styles.label}>{t("Git storage")}</span>
                {dirty && !busy && <span className={styles.desc}>{t("Save changes before managing storage.")}</span>}
              </div>
              <div className={styles.actionRow}>
                <Button variant="default" disabled={controlsDisabled || dirty} onClick={event => {
                  storageOpener.current = event.currentTarget;
                  setStorage("duplicates");
                }}>{t("Preview cleanup")}</Button>
                <Button variant="default" disabled={controlsDisabled || dirty} onClick={event => {
                  storageOpener.current = event.currentTarget;
                  setStorage("storage");
                }}>{t("Preview storage upgrade")}</Button>
                <Button variant="default" disabled={controlsDisabled || dirty} onClick={event => {
                  storageOpener.current = event.currentTarget;
                  setStorage("history");
                }}>{t("Compact history")}</Button>
              </div>
            </div>
            {storage === "history" ? <CompactHistoryDialog config={savedConfig} disabled={controlsDisabled}
              onClose={changed => {
                setStorage(undefined);
                storageOpener.current?.focus({ preventScroll: true });
                if (changed) onConfigSaved?.(savedConfig);
              }} /> : storage && <CleanupDialog storage={storage === "storage"} destination={destinationLabel(savedConfig)} disabled={controlsDisabled}
              onClose={changed => {
                setStorage(undefined);
                storageOpener.current?.focus({ preventScroll: true });
                if (changed) onConfigSaved?.(savedConfig);
              }} />}
          </div>
        )}
        {pendingConflicts.length > 0 && <div className={styles.card}>
          <div className={styles.settingRow}>
            <span className={styles.label}>{t("Resolve conflicts")}</span>
            <ConflictActions disabled={controlsDisabled} conflicts={pendingConflicts} onResolved={remaining => {
              setPendingConflicts(remaining);
              if (savedConfig) onConfigSaved?.(savedConfig);
              if (!remaining.length) setStatus({ text: t("All conflicts resolved.") });
            }} />
          </div>
        </div>}

        <div className={styles.groupSection}>
          <h2 className={styles.groupTitle}>{t("Background & schedule")}</h2>
          <div className={styles.card}>
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <span className={styles.label}>{t("Enable automatic file-level sync")}</span>
                <span className={styles.desc}>
                  {(config.keep_running_in_background ?? true)
                    ? t("Runs silently in the menu bar / system tray when you close the window — no CLI required.")
                    : t("Automatically syncs sessions, memories, skills, and portable settings between your devices.")}
                </span>
              </div>
              <Switch
                size="xs"
                aria-label={t("Enable automatic file-level sync")}
                checked={config.enabled}
                disabled={controlsDisabled}
                onChange={event => {
                  const enabled = event.currentTarget.checked;
                  void savePreference({ enabled });
                }}
              />
            </div>

          </div>
        </div>

        <AutoSyncAdvanced
            quickSetup={!config.enabled && <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <span className={styles.desc}>{t("Enable sync, start at login and install Stop hooks for Codex and Claude Code.")}</span>
              </div>
              <Button variant="default" disabled={controlsDisabled || !hasDestination} onClick={() => void enableAndSync()}>
                {busy && syncProgress ? t("Setting up…") : t("Enable & start syncing")}
              </Button>
            </div>}
            advanced={showAdvanced}
            onExpand={() => setShowAdvanced(prev => !prev)}
            disabled={controlsDisabled}
            dirty={dirty}
            config={config}
            schedule={schedule}
            scheduler={scheduler}
            autostart={autostart}
            agentHookEvent={agentHookEvent}
            agentHookCommand={agentHookCommand}
            onConfigChange={updateConfig}
            onBackgroundChange={keep_running_in_background => void savePreference({ keep_running_in_background })}
            onScheduleModeChange={setScheduleMode}
            onScheduleChange={updateSchedule}
            onToggleAutostart={enabled => void toggleAutostart(enabled)}
            onAgentHookEventChange={setAgentHookEvent}
            onAgentHookCommandChange={setAgentHookCommand}
            onInstallScheduler={() => void installScheduler()}
            onUninstallScheduler={() => void uninstallScheduler()}
            onInstallCodexHook={() => void installCodexHook()}
            onInstallClaudeHook={() => void installClaudeHook()}
          />
      </>}
      <div className={styles.syncActions} aria-busy={busy}>
        {busy && !syncProgress && !testing && <ScanStatus label={t("Applying settings…")} />}
        {onPushSelection && hookDraftOpen && !busy && (
          <span className={styles.desc}>{t("Finish editing the hook before pushing files.")}</span>
        )}
        {!hasDestination && (onPushSelection || config.enabled) && !busy && (
          <span className={styles.desc}>{t("Enter a repository URL or choose a folder to test the connection.")}</span>
        )}
        {dirty && !busy && <span className={styles.desc}>{t("Unsaved changes")}</span>}
        {busy && syncProgress && <RemoteSyncProgress progress={syncProgress} cancelling={cancelling} />}
        {status && (
          <p className={status.error ? styles.statusError : styles.statusOk} role={status.error ? "alert" : "status"}>
            {status.text}
            {status.raw && config?.transport.kind === "git" && <GitSyncHelp repo={config.transport.repo_url} raw={status.raw} />}
          </p>
        )}
        <div className={styles.actionRow}>
          {busy && syncProgress ? (
            <Button variant="subtle" color="red" disabled={cancelling} onClick={cancelSync}>
              {cancelling ? t("Cancelling…") : t("Cancel")}
            </Button>
          ) : onPushSelection ? <>
            <Button variant="default" disabled={controlsDisabled} onClick={() => void save()}>{t("Save settings")}</Button>
            <Button disabled={controlsDisabled || !hasDestination || hookDraftOpen} onClick={() => void save(true)}>{t("Save and push files")}</Button>
          </> : <>
            {config.enabled && <Button variant="default" disabled={controlsDisabled || !hasDestination} onClick={() => void syncNow()}>
              {t("Save and sync")}
            </Button>}
            <Button disabled={controlsDisabled} onClick={() => void save()}>
              {t("Save settings")}
            </Button>
          </>}
        </div>
      </div>
    </>
  );
}
