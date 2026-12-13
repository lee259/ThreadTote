import { Button, Group, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { DesktopModal } from "../shared/DesktopModal";
import { desktop } from "../tauri/native";
import type { AutoSyncConflict, AutoSyncConflictResolution } from "../tauri/protocol";
import * as styles from "./ConflictActions.css";

export function ConflictActions({ conflicts, disabled, onResolved }: {
  conflicts: AutoSyncConflict[];
  disabled: boolean;
  onResolved: (remaining: AutoSyncConflict[], wroteFiles: boolean) => void;
}) {
  const { t, errorText } = useLanguage();
  const [items, setItems] = useState<AutoSyncConflict[]>();
  const [remote, setRemote] = useState<AutoSyncConflict>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [backups, setBackups] = useState<string[]>([]);
  const changed = useRef(false);
  const wrote = useRef(false);
  const local = items?.filter(item => !item.local_missing) ?? [];
  const blocked = disabled || busy;

  function close() {
    if (busy) return;
    if (remote) {
      setRemote(undefined);
      setError("");
      return;
    }
    setItems(undefined);
    if (changed.current && items) onResolved(items, wrote.current);
  }

  async function apply(selection: AutoSyncConflict[], resolution: AutoSyncConflictResolution) {
    if (blocked || !selection.length) return;
    setBusy(true);
    setError("");
    try {
      const result = await desktop.resolveAutoSyncConflict({ conflicts: selection, resolution });
      changed.current = true;
      if (resolution === "use_remote") wrote.current = true;
      setRemote(undefined);
      const backup = result.backup_path;
      if (backup) setBackups(previous => [...previous, backup]);
      if (!result.remaining_conflicts.length && !wrote.current) {
        setItems(undefined);
        onResolved([], false);
      } else {
        setItems(result.remaining_conflicts);
      }
    } catch (cause) {
      setError(errorText(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Button variant="light" color="orange" disabled={disabled} onClick={() => {
      changed.current = false;
      wrote.current = false;
      setBackups([]);
      setError("");
      setItems(conflicts);
    }}>{t("Resolve conflicts ({0})", conflicts.length)}</Button>
    <DesktopModal opened={!!items} size="lg" title={t("Resolve conflicts")} onClose={close}
      closeButtonProps={{ "aria-label": t("Close conflict dialog"), disabled: busy }}
      closeOnClickOutside={!busy && !remote} closeOnEscape={!busy}>
      <Stack gap="sm">
        {error && <Text role="alert" size="sm" c="red">{error}</Text>}
        {remote ? <>
          <Text size="sm">{t(remote.local_missing
            ? "Restore this file from {0}?" : "Replace this file with the copy from {0}? The local version will be backed up first.", remote.device_id)}</Text>
          <code className={styles.path}>{agentName(remote.agent)} · {remote.relative_path}</code>
          <Group justify="flex-end" gap={8}>
            <Button variant="default" disabled={busy} onClick={close}>{t("Back")}</Button>
            <Button color="orange" disabled={blocked} onClick={() => void apply([remote], "use_remote")}>
              {t(remote.local_missing ? "Confirm restore" : "Back up and replace")}
            </Button>
          </Group>
        </> : items && <>
          {items.length ? <>
            <Text size="sm">{t("Keeping local skips this version from the other device. It does not change any files.")}</Text>
            {local.length > 1 && <Group gap={8}>
              <Button disabled={blocked} onClick={() => void apply(local, "keep_local")}>
                {t("Keep all local copies ({0})", local.length)}
              </Button>
              {local.length < items.length && <Text size="xs" c="dimmed">{t("Missing files must be handled separately.")}</Text>}
            </Group>}
            <div className={styles.list}>
              {items.map(item => <div key={JSON.stringify([item.device_id, item.agent, item.category, item.relative_path])} className={styles.row}>
                <div className={styles.copy}>
                  <code className={styles.path}>{item.relative_path}</code>
                  <span>{agentName(item.agent)} · {item.device_id}</span>
                  <span>{errorText(item.reason)}</span>
                </div>
                <Group gap={6}>
                  <Button variant="default" disabled={blocked} onClick={() => void apply([item], "keep_local")}>
                    {t(item.local_missing ? "Keep deleted" : "Keep local")}
                  </Button>
                  <Button variant="subtle" disabled={blocked} onClick={() => { setError(""); setRemote(item); }}>
                    {t(item.local_missing ? "Restore remote copy" : "Use remote")}
                  </Button>
                </Group>
              </div>)}
            </div>
          </> : <Text role="status" size="sm">{t("All conflicts resolved.")}</Text>}
          {backups.length > 0 && <div className={styles.backups}>
            <Text size="xs">{t("Local backups")}</Text>
            {backups.map(path => <code key={path} className={styles.path}>{path}</code>)}
          </div>}
          <Group justify="flex-end"><Button variant="default" disabled={busy} onClick={close}>{t("Close")}</Button></Group>
        </>}
        {busy && <Text role="status" size="sm">{t("Resolving conflicts…")}</Text>}
      </Stack>
    </DesktopModal>
  </>;
}
