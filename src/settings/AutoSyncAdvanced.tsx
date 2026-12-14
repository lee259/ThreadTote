import { type ReactNode, useEffect, useRef } from "react";
import { Button, NativeSelect, NumberInput, SegmentedControl, Switch, TextInput } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type {
  AutoSyncConfig,
  AutoSyncSchedulerStatus,
  AutostartStatus,
  SyncSchedule,
} from "../tauri/protocol";
import { AutoSyncPathMappings } from "./AutoSyncPathMappings";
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

interface AutoSyncAdvancedProps {
  advanced: boolean;
  quickSetup: ReactNode;
  onExpand: () => void;
  dirty: boolean;
  disabled: boolean;
  config: AutoSyncConfig;
  schedule: SyncSchedule;
  scheduler?: AutoSyncSchedulerStatus;
  autostart?: AutostartStatus;
  agentHookEvent: string;
  agentHookCommand: string;
  onBackgroundChange: (value: boolean) => void;
  onConfigChange: (updater: (prev: AutoSyncConfig) => AutoSyncConfig) => void;
  onScheduleModeChange: (mode: string) => void;
  onScheduleChange: (next: SyncSchedule) => void;
  onToggleAutostart: (enabled: boolean) => void;
  onAgentHookEventChange: (value: string) => void;
  onAgentHookCommandChange: (value: string) => void;
  onInstallScheduler: () => void;
  onUninstallScheduler: () => void;
  onInstallCodexHook: () => void;
  onInstallClaudeHook: () => void;
}

export function AutoSyncAdvanced({
  advanced, onExpand, quickSetup,
  disabled,
  config,
  schedule,
  scheduler,
  autostart,
  agentHookEvent,
  agentHookCommand,
  onConfigChange, onBackgroundChange, dirty,
  onScheduleModeChange,
  onScheduleChange,
  onToggleAutostart,
  onAgentHookEventChange,
  onAgentHookCommandChange,
  onInstallScheduler,
  onUninstallScheduler,
  onInstallCodexHook,
  onInstallClaudeHook,
}: AutoSyncAdvancedProps) {
  const { t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (advanced) more.current?.scrollIntoView?.({ block: "start" });
  }, [advanced]);

  return (
    <>
      <div className={styles.groupSection}>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Sync schedule")}</span>
            </div>
            <SegmentedControl
              size="xs"
              aria-label={t("Sync schedule")}
              transitionDuration={reducedMotion ? 0 : undefined}
              disabled={disabled}
              value={schedule.mode}
              onChange={onScheduleModeChange}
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
              {schedule.mode === "interval" && (
                <NumberInput
                  size="xs"
                  label={t("Sync interval (min)")}
                  min={1}
                  max={1440}
                  disabled={disabled}
                  value={schedule.minutes}
                  onChange={value => {
                    const num = typeof value === "number" ? value : Number(value) || 15;
                    onScheduleChange({ mode: "interval", minutes: Math.max(1, Math.min(1440, num)) });
                  }}
                />
              )}
              {schedule.mode === "hourly" && (
                <NumberInput
                  size="xs"
                  label={t("At minute")}
                  min={0}
                  max={59}
                  disabled={disabled}
                  value={schedule.minute}
                  onChange={value => {
                    const num = typeof value === "number" ? value : Number(value) || 0;
                    onScheduleChange({ mode: "hourly", minute: Math.max(0, Math.min(59, num)) });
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
                      disabled={disabled}
                      value={String(schedule.hour)}
                      data={HOURS}
                      onChange={event => {
                        const hour = Number(event.currentTarget.value);
                        if (Number.isFinite(hour)) {
                          onScheduleChange(schedule.mode === "daily"
                            ? { mode: "daily", hour, minute: schedule.minute }
                            : { ...schedule, hour });
                        }
                      }}
                    />
                    <span className={styles.timeSep} aria-hidden="true">:</span>
                    <NativeSelect
                      size="xs"
                      aria-label={t("Minute")}
                      disabled={disabled}
                      value={String(schedule.minute)}
                      data={MINUTES}
                      onChange={event => {
                        const minute = Number(event.currentTarget.value);
                        if (Number.isFinite(minute)) {
                          onScheduleChange(schedule.mode === "daily"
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
                      disabled={disabled}
                      onClick={() => {
                        const nextDays = activeDay
                          ? schedule.days.filter(d => d !== day)
                          : [...schedule.days, day].sort((a, b) => a - b);
                        if (nextDays.length > 0) onScheduleChange({ ...schedule, days: nextDays });
                      }}
                    >
                      {t(label)}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {autostart?.supported && (
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <span className={styles.label}>{t("Launch at login in background")}</span>
                <span className={styles.desc}>
                  {t("Starts ThreadTote silently in the menu bar or system tray when you sign in.")}
                </span>
              </div>
              <Switch
                size="xs"
                aria-label={t("Launch at login in background")}
                checked={autostart.enabled}
                disabled={disabled}
                onChange={event => onToggleAutostart(event.currentTarget.checked)}
              />
            </div>
          )}

        </div>
      </div>
      <div className={styles.actionRow}>
        <Button ref={more} variant="subtle" aria-expanded={advanced} onClick={onExpand}>
          {advanced ? t("Hide advanced settings") : t("Advanced settings")}
        </Button>
      </div>
      {advanced && <>
      <div className={styles.groupSection}>
        <h2 className={styles.groupTitle}>{t("Background behavior")}</h2>
        <div className={styles.card}>
          <div className={styles.settingRow}>
            <div className={styles.settingCopy}>
              <span className={styles.label}>{t("Keep running in background when closed")}</span>
              <span className={styles.desc}>
                {t("Hides the window to the menu bar or system tray so ThreadTote keeps syncing without needing the CLI.")}
              </span>
            </div>
            <Switch
              size="xs"
              aria-label={t("Keep running in background when closed")}
              checked={config.keep_running_in_background ?? true}
              disabled={disabled}
              onChange={event => {
                const keep_running_in_background = event.currentTarget.checked;
                onBackgroundChange(keep_running_in_background);
              }}
            />
          </div>

          {quickSetup}
          {scheduler?.supported && (
            <div className={styles.settingRow}>
              <div className={styles.settingCopy}>
                <span className={styles.label}>
                  {scheduler.installed
                    ? t("OS background scheduler active ({0})", scheduler.backend)
                    : t("CLI background task (optional)")}
                </span>
                <span className={styles.desc}>
                  {scheduler.installed
                    ? t("Scheduled via {0}. Re-install after changing the schedule.", scheduler.backend)
                    : t("Optional standalone {0} task using the threadtote CLI if you quit the desktop app completely.", scheduler.backend)}
                </span>
              </div>
              <div className={styles.actionRow}>
                {dirty && <span className={styles.desc}>{t("Save changes before updating the schedule.")}</span>}
                <Button variant="default" disabled={disabled || dirty} onClick={onInstallScheduler}>
                  {scheduler.installed ? t("Update task") : t("Install task")}
                </Button>
                {scheduler.installed && (
                  <Button variant="subtle" color="red" disabled={disabled} onClick={onUninstallScheduler}>
                    {t("Remove")}
                  </Button>
                )}
              </div>
            </div>
          )}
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
              disabled={disabled}
              value={config.recipient ?? ""}
              onChange={event => {
                const recipient = event.currentTarget.value.trim() || null;
                onConfigChange(prev => ({ ...prev, recipient }));
              }}
            />
            <div className={styles.inlineField}>
              <TextInput
                size="xs"
                style={{ flex: 1 }}
                label={t("Private key file (for encrypted pull)")}
                placeholder="/path/to/threadtote.key"
                disabled={disabled}
                value={config.identity ?? ""}
                onChange={event => {
                  const identity = event.currentTarget.value.trim() || null;
                  onConfigChange(prev => ({ ...prev, identity }));
                }}
              />
              <Button
                variant="default"
                disabled={disabled}
                onClick={() => void desktop.pick("identity").then(path => {
                  if (path) onConfigChange(prev => ({ ...prev, identity: path }));
                })}
              >
                {t("Choose key")}
              </Button>
            </div>
          </div>
        </div>
      </div>

      <AutoSyncPathMappings
        disabled={disabled}
        mappings={config.path_mappings ?? []}
        onChange={path_mappings => onConfigChange(prev => ({ ...prev, path_mappings }))}
      />

      <div className={styles.groupSection}>
        <h2 className={styles.groupTitle}>{t("Agent hook trigger")}</h2>
        <div className={styles.card}>
          <div className={styles.settingBlock}>
            <div className={styles.fieldGrid}>
              <TextInput
                size="xs"
                label={t("Hook event")}
                placeholder="Stop"
                disabled={disabled}
                value={agentHookEvent}
                onChange={event => onAgentHookEventChange(event.currentTarget.value)}
              />
              <TextInput
                size="xs"
                label={t("Hook command")}
                disabled={disabled}
                value={agentHookCommand}
                onChange={event => onAgentHookCommandChange(event.currentTarget.value)}
              />
            </div>
            <div className={styles.actionRow}>
              <Button variant="default" disabled={disabled} onClick={onInstallCodexHook}>
                {t("Install Codex auto-push hook")}
              </Button>
              <Button variant="default" disabled={disabled} onClick={onInstallClaudeHook}>
                {t("Install Claude Code auto-push hook")}
              </Button>
            </div>
          </div>
        </div>
      </div>
      </>}
    </>
  );
}
