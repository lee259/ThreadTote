import { Button, NativeSelect, NumberInput, SegmentedControl, Switch, TextInput } from "@mantine/core";
import { useEffect, useEffectEvent, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type {
  AutoSyncConfig,
  AutoSyncConflict,
  AutoSyncConflictResolution,
  AutoSyncHistoryEntry,
  AutoSyncSchedulerStatus,
  SyncSchedule,
} from "../tauri/protocol";
import { AutoSyncExtras } from "./AutoSyncExtras";
import * as styles from "./SettingsModal.css";

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 7, label: "Sun" },
] as const;

const HOURS = Array.from({ length: 24 }, (_, index) => ({
  value: String(index),
  label: `${String(index).padStart(2, "0")}`,
}));

const MINUTES = Array.from({ length: 60 }, (_, index) => ({
  value: String(index),
  label: `${String(index).padStart(2, "0")}`,
}));

function resolveSchedule(config: AutoSyncConfig): SyncSchedule {
  return config.schedule ?? { mode: "interval", minutes: Math.max(1, config.interval_minutes || 15) };
}

interface AutoSyncTabProps {
  disabled: boolean;
  onConfigSaved?: (config: AutoSyncConfig) => void;
}

export function AutoSyncTab({ disabled, onConfigSaved }: AutoSyncTabProps) {
  const { t, errorText } = useLanguage();
  const [config, setConfig] = useState<AutoSyncConfig | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();
  const [history, setHistory] = useState<AutoSyncHistoryEntry[]>([]);
  const [pendingConflicts, setPendingConflicts] = useState<AutoSyncConflict[]>([]);
  const [scheduler, setScheduler] = useState<AutoSyncSchedulerStatus>();
  const [agentHookEvent, setAgentHookEvent] = useState("Stop");
  const [agentHookCommand, setAgentHookCommand] = useState("threadtote auto-sync run --push-only >/dev/null 2>&1 &");
  const [gitMemory, setGitMemory] = useState({ repo_url: "", branch: "main", local_clone: "" });
  const [folderMemory, setFolderMemory] = useState("");

  const reportLoadError = useEffectEvent((error: unknown) => {
    setStatus({ text: errorText(String(error)), error: true });
  });

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncConfig().then(res => {
      if (!active) return;
      setConfig(res.config);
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
    void desktop.getAutoSyncHistory?.(10)?.then(res => {
      if (!active || !res) return;
      setHistory(res.history);
      setPendingConflicts(res.pending_conflicts);
    }).catch(() => {});
    void desktop.getAutoSyncScheduler?.()?.then(res => {
      if (active && res) setScheduler(res);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  if (!config) {
    return <p className={styles.desc}>{status?.text ?? t("Loading workspace…")}</p>;
  }

  const transportKind = config.transport.kind;
  const schedule = resolveSchedule(config);

  function updateSchedule(next: SyncSchedule) {
    setConfig(prev => prev ? {
      ...prev,
      schedule: next,
      interval_minutes: next.mode === "interval" ? next.minutes : prev.interval_minutes,
    } : prev);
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

  async function save() {
    if (!config) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const saved = await desktop.saveAutoSyncConfig(config);
      setConfig(saved.config);
      onConfigSaved?.(saved.config);
      setStatus({ text: t("Auto-sync settings saved.") });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function syncNow() {
    if (!config) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const saved = await desktop.saveAutoSyncConfig(config);
      setConfig(saved.config);
      onConfigSaved?.(saved.config);
      const report = await desktop.runAutoSync("both");
      const nextHist = await desktop.getAutoSyncHistory?.(10)?.catch(() => undefined);
      if (nextHist) {
        setHistory(nextHist.history);
        setPendingConflicts(nextHist.pending_conflicts);
      } else {
        setPendingConflicts(report.conflicts);
      }
      if (report.conflicts.length > 0) {
        setStatus({ text: t("Auto-sync finished with {0} conflicts (local files preserved).", report.conflicts.length), error: true });
      } else {
        setStatus({
          text: t(
            "Pushed +{0} ~{1} -{2}, pulled +{3} ~{4}.",
            report.pushed_added,
            report.pushed_updated,
            report.pushed_removed,
            report.pulled_new,
            report.pulled_updated,
          ),
        });
      }
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function testConnection() {
    if (!config) return;
    setBusy(true);
    setStatus(undefined);
    try {
      const res = await desktop.testAutoSyncConnection(config);
      setStatus({ text: res.detail });
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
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

  async function resolveConflict(conflict: AutoSyncConflict, resolution: AutoSyncConflictResolution) {
    setBusy(true);
    setStatus(undefined);
    try {
      const res = await desktop.resolveAutoSyncConflict({
        device_id: conflict.device_id,
        agent: conflict.agent,
        category: conflict.category,
        relative_path: conflict.relative_path,
        resolution,
      });
      setPendingConflicts(res.remaining_conflicts);
      setStatus({
        text: resolution === "use_remote"
          ? t("Applied remote copy for {0} (local copy backed up).", conflict.relative_path)
          : t("Kept local copy for {0}.", conflict.relative_path),
      });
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
        <h2 className={styles.groupTitle}>{t("Sync target & schedule")}</h2>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Enable automatic file-level sync")}</span>
              <span className={styles.desc}>
                {t("Syncs sessions, memories, skills, and portable settings file-by-file without bundling large Git workspaces.")}
              </span>
            </div>
            <Switch
              size="xs"
              checked={config.enabled}
              disabled={controlsDisabled}
              onChange={event => {
                const enabled = event.currentTarget.checked;
                setConfig(prev => prev ? { ...prev, enabled } : prev);
              }}
            />
          </div>

          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Sync transport")}</span>
            </div>
            <SegmentedControl
              size="xs"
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
              <div className={styles.fieldGrid}>
                <TextInput
                  size="xs"
                  label={t("Repository URL")}
                  placeholder="git@github.com:user/agent-sync.git"
                  disabled={controlsDisabled}
                  value={config.transport.repo_url}
                  onChange={event => {
                    const repo_url = event.currentTarget.value;
                    setConfig(prev => prev && prev.transport.kind === "git"
                      ? { ...prev, transport: { ...prev.transport, repo_url } }
                      : prev);
                  }}
                />
                <TextInput
                  size="xs"
                  label={t("Branch")}
                  placeholder="main"
                  disabled={controlsDisabled}
                  value={config.transport.branch}
                  onChange={event => {
                    const branch = event.currentTarget.value;
                    setConfig(prev => prev && prev.transport.kind === "git"
                      ? { ...prev, transport: { ...prev.transport, branch } }
                      : prev);
                  }}
                />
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
                    setConfig(prev => prev && prev.transport.kind === "folder"
                      ? { ...prev, transport: { kind: "folder", path } }
                      : prev);
                  }}
                />
                <Button
                  size="xs"
                  variant="default"
                  disabled={controlsDisabled}
                  onClick={() => void desktop.pick("syncDestination").then(path => {
                    if (path) {
                      setConfig(prev => prev && prev.transport.kind === "folder"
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

          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Sync schedule")}</span>
            </div>
            <SegmentedControl
              size="xs"
              disabled={controlsDisabled}
              value={schedule.mode}
              onChange={setScheduleMode}
              data={[
                { value: "interval", label: t("Interval") },
                { value: "hourly", label: t("Hourly") },
                { value: "daily", label: t("Daily") },
                { value: "weekly", label: t("Weekly") },
              ]}
            />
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
                  setConfig(prev => prev ? { ...prev, device_id } : prev);
                }}
              />
              {schedule.mode === "interval" && (
                <NumberInput
                  size="xs"
                  label={t("Sync interval (min)")}
                  min={1}
                  max={1440}
                  disabled={controlsDisabled}
                  value={schedule.minutes}
                  onChange={value => {
                    const num = typeof value === "number" ? value : Number(value) || 15;
                    updateSchedule({ mode: "interval", minutes: Math.max(1, Math.min(1440, num)) });
                  }}
                />
              )}
              {schedule.mode === "hourly" && (
                <NumberInput
                  size="xs"
                  label={t("At minute")}
                  min={0}
                  max={59}
                  disabled={controlsDisabled}
                  value={schedule.minute}
                  onChange={value => {
                    const num = typeof value === "number" ? value : Number(value) || 0;
                    updateSchedule({ mode: "hourly", minute: Math.max(0, Math.min(59, num)) });
                  }}
                />
              )}
              {(schedule.mode === "daily" || schedule.mode === "weekly") && (
                <div>
                  <span className={styles.fieldLabel}>{t("Sync time")}</span>
                  <div className={styles.timePickerRow}>
                    <NativeSelect
                      size="xs"
                      aria-label={t("Hour")}
                      disabled={controlsDisabled}
                      value={String(schedule.hour)}
                      data={HOURS}
                      onChange={event => {
                        const hour = Number(event.currentTarget.value);
                        if (Number.isFinite(hour)) {
                          updateSchedule(schedule.mode === "daily"
                            ? { mode: "daily", hour, minute: schedule.minute }
                            : { ...schedule, hour });
                        }
                      }}
                    />
                    <span className={styles.timeSep} aria-hidden="true">:</span>
                    <NativeSelect
                      size="xs"
                      aria-label={t("Minute")}
                      disabled={controlsDisabled}
                      value={String(schedule.minute)}
                      data={MINUTES}
                      onChange={event => {
                        const minute = Number(event.currentTarget.value);
                        if (Number.isFinite(minute)) {
                          updateSchedule(schedule.mode === "daily"
                            ? { mode: "daily", hour: schedule.hour, minute }
                            : { ...schedule, minute });
                        }
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
            {schedule.mode === "weekly" && (
              <div className={styles.weekdayRow} role="group" aria-label={t("Weekdays")}>
                {WEEKDAYS.map(({ day, label }) => {
                  const activeDay = schedule.days.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      className={styles.weekdayBtn}
                      data-active={activeDay || undefined}
                      aria-pressed={activeDay}
                      disabled={controlsDisabled}
                      onClick={() => {
                        const nextDays = activeDay
                          ? schedule.days.filter(d => d !== day)
                          : [...schedule.days, day].sort((a, b) => a - b);
                        if (nextDays.length > 0) updateSchedule({ ...schedule, days: nextDays });
                      }}
                    >
                      {t(label)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className={styles.settingBlock}>
            <div className={styles.actionRow}>
              <Button size="xs" variant="default" disabled={controlsDisabled} onClick={() => void save()}>
                {t("Save settings")}
              </Button>
              <Button size="xs" variant="default" disabled={controlsDisabled} onClick={() => void testConnection()}>
                {t("Test connection")}
              </Button>
              <Button size="xs" disabled={controlsDisabled} onClick={() => void syncNow()}>
                {busy ? t("Syncing…") : t("Sync now")}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.groupSection}>
        <h2 className={styles.groupTitle}>{t("Per-file encryption (optional)")}</h2>
        <div className={styles.card}>
          <div className={styles.settingBlock}>
            <TextInput
              size="xs"
              label={t("Per-file age public key (optional)")}
              placeholder="age1..."
              disabled={controlsDisabled}
              value={config.recipient ?? ""}
              onChange={event => {
                const recipient = event.currentTarget.value.trim() || null;
                setConfig(prev => prev ? { ...prev, recipient } : prev);
              }}
            />
            <div className={styles.inlineField}>
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                label={t("Private key file (for encrypted pull)")}
                placeholder="/path/to/threadtote.key"
                disabled={controlsDisabled}
                value={config.identity ?? ""}
                onChange={event => {
                  const identity = event.currentTarget.value.trim() || null;
                  setConfig(prev => prev ? { ...prev, identity } : prev);
                }}
              />
              <Button
                size="xs"
                variant="default"
                disabled={controlsDisabled}
                onClick={() => void desktop.pick("identity").then(path => {
                  if (path) setConfig(prev => prev ? { ...prev, identity: path } : prev);
                })}
              >
                {t("Choose key")}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div className={styles.groupSection}>
        <h2 className={styles.groupTitle}>{t("Agent hook trigger")}</h2>
        <div className={styles.card}>
          <div className={styles.settingBlock}>
            <div className={styles.fieldGrid}>
              <TextInput
                size="xs"
                label={t("Hook event")}
                placeholder="Stop"
                disabled={controlsDisabled}
                value={agentHookEvent}
                onChange={event => setAgentHookEvent(event.currentTarget.value)}
              />
              <TextInput
                size="xs"
                label={t("Hook command")}
                disabled={controlsDisabled}
                value={agentHookCommand}
                onChange={event => setAgentHookCommand(event.currentTarget.value)}
              />
            </div>
            <div className={styles.actionRow}>
              <Button size="xs" variant="default" disabled={controlsDisabled} onClick={() => void installCodexHook()}>
                {t("Install Codex auto-push hook")}
              </Button>
              <Button size="xs" variant="default" disabled={controlsDisabled} onClick={() => void installClaudeHook()}>
                {t("Install Claude Code auto-push hook")}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {status && (
        <p className={status.error ? styles.statusError : styles.statusOk} role="status">
          {status.text}
        </p>
      )}
      <AutoSyncExtras
        disabled={controlsDisabled}
        scheduler={scheduler}
        history={history}
        pendingConflicts={pendingConflicts}
        onInstallScheduler={() => void installScheduler()}
        onUninstallScheduler={() => void uninstallScheduler()}
        onResolveConflict={(conflict, resolution) => void resolveConflict(conflict, resolution)}
      />
    </>
  );
}
