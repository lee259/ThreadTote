import { ScanStatus } from "../shared/ScanStatus";
import { DesktopModal } from "../shared/DesktopModal";
import type { DraftHandle, DraftState } from "./SettingsView";
import { Button, Group, NativeSelect, Stack, Switch, Text, TextInput } from "@mantine/core";
import { type Ref, useLayoutEffect, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from "react";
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

export function HooksTab({ ref, disabled, onStateChange }: { ref?: Ref<DraftHandle>; disabled: boolean; onStateChange: (state: DraftState) => void }) {
  const { t, errorText } = useLanguage();
  const [hooks, setHooks] = useState<HookRule[]>([]);
  const [logs, setLogs] = useState<HookRunRecord[]>([]);
  const [configPath, setConfigPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<{ text: string; error?: boolean }>();

  const [newId, setNewId] = useState("");
  const [newEvent, setNewEvent] = useState<HookEvent>("post_sync");
  const [newCommand, setNewCommand] = useState("");
  const [newBlocking, setNewBlocking] = useState(false);

  const [removing, setRemoving] = useState<HookRule>();
  const [loaded, setLoaded] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const commandInput = useRef<HTMLInputElement>(null);
  const duplicate = hooks.some(rule => rule.id === newId.trim());
  const dirty = Boolean(newId.trim() || newCommand.trim() || newEvent !== "post_sync" || newBlocking);
  useLayoutEffect(() => { onStateChange({ dirty, busy }); }, [busy, dirty, onStateChange]);
  useImperativeHandle(ref, () => ({ dirty, busy, save: addHook }));

  async function refresh() {
    const cfg = await desktop.getHooksConfig();
    setHooks(cfg.hooks);
    setLoaded(true);
    setConfigPath(cfg.config_path);
    const recent = await desktop.getHookLogs(8);
    setLogs(recent.runs);
  }

  function load() {
    setStatus(undefined);
    setLoading(true);
    void refresh().catch(error => {
      setStatus({ text: errorText(String(error)), error: true });
    }).finally(() => setLoading(false));
  }
  const loadInitial = useEffectEvent(load);

  useEffect(() => {
    loadInitial();
  }, []);

  async function persist(next: HookRule[]) {
    setBusy(true);
    setStatus(undefined);
    try {
      const saved = await desktop.saveHooksConfig(next);
      setHooks(saved.hooks);
      return true;
    } catch (error) {
      setStatus({ text: errorText(error instanceof Error ? error.message : String(error)), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addHook() {
    const id = newId.trim();
    const command = newCommand.trim();
    if (!id || !command || duplicate || !loaded || busy) {
      if (!id || !command) setStatus({ text: t("Enter both a hook name and a command."), error: true });
      requestAnimationFrame(() => (!id || duplicate ? nameInput : commandInput).current?.focus());
      return false;
    }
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
    if (!await persist([...hooks, rule])) return false;
    setNewId("");
    setNewCommand("");
    setNewEvent("post_sync");
    setNewBlocking(false);
    setStatus({ text: t("Hook added.") });
    return true;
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

  const controlsDisabled = disabled || busy || !loaded;
  if (!loaded) return loading ? <ScanStatus label={t("Reading hooks…")} /> : <Stack gap={8}>
    <Text role="alert" size="sm" c="red">{status?.text}</Text>
    <Button variant="default" onClick={load}>{t("Retry")}</Button>
  </Stack>;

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
                  <Button variant="subtle" color="red" disabled={controlsDisabled} onClick={() => { setStatus(undefined); setRemoving(rule); }}>
                    {t("Delete")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.groupSection}>
        <div className={styles.groupHeadingRow}>
          <h2 className={styles.groupTitle}>{t("Add lifecycle hook")}</h2>
          {dirty && <span className={styles.desc}>{t("Unsaved changes")}</span>}
        </div>
        <div className={styles.card}>
          <div className={styles.settingBlock}>
            <div className={styles.fieldGrid}>
              <TextInput
                size="xs"
                ref={nameInput}
                error={duplicate ? t("This hook name is already in use. Choose another name.") : undefined}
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
              ref={commandInput}
              label={t("Command")}
              placeholder='echo "Synced $THREADTOTE_EVENT"'
              disabled={controlsDisabled}
              value={newCommand}
              onChange={event => setNewCommand(event.currentTarget.value)}
            />
            {!newId.trim() || !newCommand.trim() ? <span className={styles.desc}>{t("Enter both a hook name and a command.")}</span> : null}
          </div>
          <div className={styles.settingRow}>
            <Switch
              size="xs"
              label={t("Blocking (abort on failure)")}
              checked={newBlocking}
              disabled={controlsDisabled}
              onChange={event => setNewBlocking(event.currentTarget.checked)}
            />
            <Button disabled={controlsDisabled || duplicate || !newId.trim() || !newCommand.trim()} onClick={() => void addHook()}>
              {t("Add hook")}
            </Button>
          </div>
        </div>
      </div>

      <DesktopModal opened={!!removing} title={t("Delete hook?")} size="sm"
        closeButtonProps={{ "aria-label": t("Close"), disabled: busy }}
        closeOnClickOutside={false} closeOnEscape={!busy} onClose={() => { if (!busy) { setRemoving(undefined); setStatus(undefined); } }}>
        <Stack gap="sm">
          <Text size="sm">{t("Remove {0} from this device?", removing?.id ?? "")}</Text>
          {status?.error && <Text role="alert" size="sm" c="red">{status.text}</Text>}
          <Group justify="flex-end" gap={8}>
            <Button data-autofocus variant="default" disabled={busy} onClick={() => { setRemoving(undefined); setStatus(undefined); }}>{t("Cancel")}</Button>
            <Button color="red" loading={busy} onClick={async () => {
              if (removing && await persist(hooks.filter(item => item.id !== removing.id))) setRemoving(undefined);
            }}>{t("Confirm deletion")}</Button>
          </Group>
        </Stack>
      </DesktopModal>
      {!removing && busy && <ScanStatus label={t("Updating hooks…")} />}
      {!removing && status && (
        <p className={status.error ? styles.statusError : styles.statusOk} role={status.error ? "alert" : "status"}>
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
                      {run.success ? t("Succeeded") : run.timed_out ? t("Timed out") : t("Exit code {0}", run.exit_code ?? "—")}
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
