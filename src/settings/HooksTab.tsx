import { Button, NativeSelect, Switch, TextInput } from "@mantine/core";
import { useEffect, useEffectEvent, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { HookEvent, HookRule, HookRunRecord } from "../tauri/protocol";
import * as styles from "./SettingsModal.css";

const HOOK_EVENTS: { value: HookEvent; label: string }[] = [
  { value: "pre_export", label: "pre_export" },
  { value: "post_export", label: "post_export" },
  { value: "pre_sync", label: "pre_sync" },
  { value: "post_sync", label: "post_sync" },
  { value: "pre_restore", label: "pre_restore" },
  { value: "post_restore", label: "post_restore" },
  { value: "on_conflict", label: "on_conflict" },
  { value: "on_error", label: "on_error" },
];

export function HooksTab({ disabled }: { disabled: boolean }) {
  const { t, errorText } = useLanguage();
  const [hooks, setHooks] = useState<HookRule[]>([]);
  const [logs, setLogs] = useState<HookRunRecord[]>([]);
  const [configPath, setConfigPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();

  const [newId, setNewId] = useState("");
  const [newEvent, setNewEvent] = useState<HookEvent>("post_sync");
  const [newCommand, setNewCommand] = useState("");
  const [newBlocking, setNewBlocking] = useState(false);

  async function refresh() {
    const [cfg, recent] = await Promise.all([
      desktop.getHooksConfig(),
      desktop.getHookLogs(8),
    ]);
    setHooks(cfg.hooks);
    setConfigPath(cfg.config_path);
    setLogs(recent.runs);
  }

  const loadInitial = useEffectEvent(() => {
    void refresh().catch(error => {
      setStatus({ text: errorText(String(error)), error: true });
    });
  });

  useEffect(() => {
    loadInitial();
  }, []);

  async function persist(next: HookRule[]) {
    setBusy(true);
    setStatus(undefined);
    try {
      const saved = await desktop.saveHooksConfig(next);
      setHooks(saved.hooks);
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  }

  async function addHook() {
    const id = newId.trim();
    const command = newCommand.trim();
    if (!id || !command) return;
    const rule: HookRule = {
      id,
      event: newEvent,
      command,
      args: [],
      enabled: true,
      blocking: newBlocking,
      timeout_secs: 30,
      agents: [],
    };
    await persist([...hooks.filter(item => item.id !== id), rule]);
    setNewId("");
    setNewCommand("");
  }

  async function runTest(id: string) {
    setBusy(true);
    setStatus(undefined);
    try {
      const record = await desktop.testHook(id);
      if (record.success) {
        setStatus({ text: t("Hook '{0}' succeeded ({1}ms).", record.hook_id, record.duration_ms) });
      } else {
        setStatus({ text: t("Hook '{0}' failed: {1}", record.hook_id, record.error ?? record.stderr), error: true });
      }
      const recent = await desktop.getHookLogs(8);
      setLogs(recent.runs);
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
        <div className={styles.groupHeadingRow}>
          <h2 className={styles.groupTitle}>{t("Configured hooks")}</h2>
          {configPath && (
            <span className={`${styles.desc} mono`} title={configPath}>{configPath}</span>
          )}
        </div>
        {hooks.length === 0 ? (
          <p className={styles.emptyCard}>{t("No lifecycle hooks configured yet.")}</p>
        ) : (
          <div className={styles.card}>
            {hooks.map(rule => (
              <div key={rule.id} className={styles.settingRow}>
                <div className={styles.settingCopy}>
                  <span className={styles.hookTitle}>
                    <span>{rule.id}</span>
                    <span className={`${styles.badge} mono`}>{rule.event}</span>
                    <span className={styles.badge}>
                      {rule.blocking ?? rule.event.startsWith("pre_") ? t("Blocking") : t("Advisory")}
                    </span>
                  </span>
                  <span className={`${styles.desc} mono`}>{rule.command}</span>
                </div>
                <div className={styles.controlRight}>
                  <Switch
                    size="xs"
                    aria-label={t("Enable hook {0}", rule.id)}
                    checked={rule.enabled}
                    disabled={controlsDisabled}
                    onChange={event => {
                      const enabled = event.currentTarget.checked;
                      void persist(hooks.map(item => item.id === rule.id ? { ...item, enabled } : item));
                    }}
                  />
                  <Button variant="subtle" color="gray" disabled={controlsDisabled} onClick={() => void runTest(rule.id)}>
                    {t("Test")}
                  </Button>
                  <Button variant="subtle" color="red" disabled={controlsDisabled} onClick={() => void persist(hooks.filter(item => item.id !== rule.id))}>
                    {t("Delete")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.groupSection}>
        <h2 className={styles.groupTitle}>{t("Add lifecycle hook")}</h2>
        <div className={styles.card}>
          <div className={styles.settingBlock}>
            <div className={styles.fieldGrid}>
              <TextInput
                size="xs"
                label={t("Hook ID")}
                placeholder="notify-sync"
                disabled={controlsDisabled}
                value={newId}
                onChange={event => setNewId(event.currentTarget.value)}
              />
              <NativeSelect
                size="xs"
                label={t("Event")}
                disabled={controlsDisabled}
                value={newEvent}
                data={HOOK_EVENTS}
                onChange={event => {
                  const next = event.currentTarget.value as HookEvent;
                  setNewEvent(next);
                  setNewBlocking(next.startsWith("pre_"));
                }}
              />
            </div>
            <TextInput
              size="xs"
              label={t("Command")}
              placeholder='echo "Synced $THREADTOTE_EVENT"'
              disabled={controlsDisabled}
              value={newCommand}
              onChange={event => setNewCommand(event.currentTarget.value)}
            />
          </div>
          <div className={styles.settingRow}>
            <Switch
              size="xs"
              label={t("Blocking (abort on failure)")}
              checked={newBlocking}
              disabled={controlsDisabled}
              onChange={event => setNewBlocking(event.currentTarget.checked)}
            />
            <Button disabled={controlsDisabled || !newId.trim() || !newCommand.trim()} onClick={() => void addHook()}>
              {t("Add hook")}
            </Button>
          </div>
        </div>
      </div>

      {status && (
        <p className={status.error ? styles.statusError : styles.statusOk} role="status">
          {status.text}
        </p>
      )}

      {logs.length > 0 && (
        <div className={styles.groupSection}>
          <h2 className={styles.groupTitle}>{t("Recent hook runs")}</h2>
          <div className={styles.card}>
            {logs.slice(0, 5).map((run, index) => (
              <div key={`${run.timestamp}-${run.hook_id}-${index}`} className={styles.settingRow}>
                <div className={styles.settingCopy}>
                  <span className={styles.hookTitle}>
                    <span className="mono">{run.hook_id}</span>
                    <span className={`${styles.badge} mono`}>{run.event}</span>
                    <span className={run.success ? styles.statusOk : styles.statusError}>
                      {run.success ? "OK" : (run.timed_out ? "TIMEOUT" : `ERR ${run.exit_code ?? ""}`)}
                    </span>
                    <span className={`${styles.desc} tabular`}>{run.duration_ms}ms</span>
                  </span>
                  {(run.error || run.stdout) && (
                    <span className={`${styles.desc} mono`}>{run.error || run.stdout}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
