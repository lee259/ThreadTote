import { Button, CopyButton, Group, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { formatSize } from "../shared/format";
import { agentName } from "../shared/agents";
import { DesktopModal } from "../shared/DesktopModal";
import { desktop } from "../tauri/native";
import type { AutoSyncConflict, AutoSyncConflictResolution, ConflictPreview } from "../tauri/protocol";
import * as styles from "./ConflictActions.css";

// Highlight only a paired edit on the same line. Insertions and deletions
// without a clear counterpart keep their full-line emphasis.
function changedText(lines: ConflictPreview["lines"], index: number) {
  const line = lines[index]!;
  const other = lines[index + (line.local != null ? 1 : -1)];
  if (!other || (line.local != null ? line.local !== other.remote : line.remote !== other.local)) return line.text;
  const a = Array.from(line.text);
  const b = Array.from(other.text);
  const limit = Math.min(a.length, b.length);
  let left = 0;
  let right = 0;
  while (left < limit && a[left] === b[left]) left++;
  while (right < limit - left && a[a.length - right - 1] === b[b.length - right - 1]) right++;
  const end = a.length - right;
  if (left === end || end - left === a.length) return line.text;
  return <>{a.slice(0, left).join("")}<strong className={styles.changed}>{a.slice(left, end).join("")}</strong>{a.slice(end).join("")}</>;
}

export function ConflictActions({ conflicts, disabled, onResolved }: {
  conflicts: AutoSyncConflict[];
  disabled: boolean;
  onResolved: (remaining: AutoSyncConflict[], wroteFiles: boolean) => void;
}) {
  const { t, errorText } = useLanguage();
  const [items, setItems] = useState<AutoSyncConflict[]>();
  const [remote, setRemote] = useState<AutoSyncConflict[]>();
  const [expanded, setExpanded] = useState<AutoSyncConflict>();
  const [preview, setPreview] = useState<ConflictPreview>();
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [backups, setBackups] = useState<string[]>([]);
  const changed = useRef(false);
  const wrote = useRef(false);
  const local = items?.filter(item => !item.local_missing) ?? [];
  const blocked = disabled || busy || reading;
  const missing = remote?.filter(item => item.local_missing).length ?? 0;
  const duplicate = items && new Set(items.map(i => JSON.stringify([i.agent, i.category, i.relative_path]))).size < items.length;
  const request = useRef(0);

  async function compare(item: AutoSyncConflict) {
    setError("");
    setPreview(undefined);
    if (expanded === item) { setExpanded(undefined); return; }
    setExpanded(item);
    setReading(true);
    const id = ++request.current;
    try {
      const result = await desktop.previewAutoSyncConflict(item);
      if (request.current === id) setPreview(result);
    } catch (cause) {
      if (request.current === id) setError(errorText(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      if (request.current === id) setReading(false);
    }
  }

  function close() {
    if (busy) return;
    if (remote) {
      setRemote(undefined);
      setError("");
      return;
    }
    request.current++;
    setExpanded(undefined);
    setReading(false);
    setPreview(undefined);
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
      setExpanded(undefined);
      setPreview(undefined);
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
    <DesktopModal opened={!!items} size="xl" title={t("Resolve conflicts")} onClose={close}
      closeButtonProps={{ "aria-label": t("Close conflict dialog"), disabled: busy }}
      closeOnClickOutside={!busy && !remote} closeOnEscape={!busy}>
      <Stack gap="sm">
        {error && <Text role="alert" size="sm" c="red">{error}</Text>}
        {remote ? <>
          {remote.length > 1 ? <>
            <Text size="sm" fw={600}>{t("Use remote copies for all {0} conflicts?", remote.length)}</Text>
            <Text size="sm">{!missing
              ? t("Back up and replace {0} local files. Remote files stay unchanged.", remote.length)
              : missing === remote.length
                ? t("Restore {0} missing files. Remote files stay unchanged.", missing)
                : t("Back up and replace {0} local files. Restore {1} missing files. Remote files stay unchanged.", remote.length - missing, missing)}</Text>
          </> : <Text size="sm">{t(remote[0]!.local_missing
            ? "Restore this file from {0}?" : "Replace this file with the copy from {0}? The local version will be backed up first.", remote[0]!.device_id)}</Text>}
          <div className={styles.list}>
            {remote.map((item, i) => <div key={i} className={styles.row}>
              <div className={styles.copy}>
                <code className={styles.path}>{item.relative_path}</code>
                <span>{agentName(item.agent)} · {item.device_id}</span>
              </div>
              <Text size="xs" c="orange">{t(item.local_missing ? "Restore remote copy" : "Back up and replace")}</Text>
            </div>)}
          </div>
          <Group justify="flex-end" gap={8}>
            <Button variant="default" disabled={busy} onClick={close}>{t("Back")}</Button>
            <Button color="orange" disabled={blocked} onClick={() => void apply(remote, "use_remote")}>
              {t(remote.length > 1 ? "Confirm use of all remote copies" : missing ? "Confirm restore" : "Back up and replace")}
            </Button>
          </Group>
        </> : items && <>
          {items.length ? <>
            {items.length > 1 && <Group gap={8}>
              <Button variant="default" disabled={blocked || !local.length} onClick={() => void apply(local, "keep_local")}>
                {t("Keep all local copies ({0})", local.length)}
              </Button>
              <Button variant="default" disabled={blocked || duplicate} onClick={() => { setError(""); setRemote(items); }}>
                {t("Use all remote copies ({0})", items.length)}
              </Button>
            </Group>}
            {duplicate && <Text size="xs" c="orange">{t("Multiple devices target the same local file. Choose one version individually.")}</Text>}
            <Text size="xs" c="dimmed">{t("Keep local skips this remote version. Use remote backs up existing files before replacing them.")}</Text>
            <div className={styles.list}>
              {items.map(item => <div key={JSON.stringify([item.device_id, item.agent, item.category, item.relative_path])} className={styles.row}>
                <div className={styles.copy}>
                  <code className={styles.path}>{item.relative_path}</code>
                  <span>{agentName(item.agent)} · {item.device_id}</span>
                  <span>{errorText(item.reason)}</span>
                </div>
                <Group gap={8}>
                  <Button variant="subtle" disabled={blocked} aria-expanded={expanded === item} onClick={() => void compare(item)}>
                    {t(expanded === item ? "Hide differences" : "View differences")}
                  </Button>
                  <Button variant="default" disabled={blocked} onClick={() => void apply([item], "keep_local")}>
                    {t(item.local_missing ? "Keep deleted" : "Keep local")}
                  </Button>
                  <Button variant="light" disabled={blocked} onClick={() => { setError(""); setRemote([item]); }}>
                    {t(item.local_missing ? "Restore remote copy" : "Use remote")}
                  </Button>
                </Group>
                {expanded === item && reading && <Text className={styles.full} role="status" size="xs">{t("Comparing versions…")}</Text>}
                {expanded === item && preview && <div className={styles.full}>
                  <code className={styles.path}>{preview.local_path}</code>
                  <Text size="xs" c="dimmed">{t("Local {0} · {1} {2}", item.local_missing ? t("Deleted locally") : formatSize(preview.local_bytes), item.device_id, formatSize(preview.remote_bytes))}</Text>
                  {preview.binary ? <Text size="xs">{t("This file cannot be compared as text.")}</Text>
                    : <div className={styles.diff}>
                      {preview.lines.map((line, i) => <div className={line.local != null ? styles.removed : styles.added} key={i}>
                        <span>{line.local != null ? t("Local L{0}", line.local) : t("Remote L{0}", line.remote ?? 0)}</span>
                        <code>{line.local != null ? "− " : "+ "}{changedText(preview.lines, i)}</code>
                      </div>)}
                    </div>}
                  {!preview.lines.length && !preview.binary && !preview.truncated && <Text size="xs">{t("No text differences.")}</Text>}
                  {preview.truncated && <Text size="xs" c="orange">{t("Partial preview. Using remote replaces the entire file.")}</Text>}
                </div>}
              </div>)}
            </div>
          </> : <Text role="status" size="sm">{t("All conflicts resolved.")}</Text>}
          {backups.length > 0 && <div className={styles.backups}>
            <Text size="xs">{t("Local backups")}</Text>
            {backups.map(path => <Group key={path} gap={8}>
              <code className={styles.path}>{path}</code>
              <CopyButton value={path}>{({ copy, copied }) => <Button variant="subtle" onClick={copy}>{t(copied ? "Copied" : "Copy path")}</Button>}</CopyButton>
            </Group>)}
          </div>}
          <Group justify="flex-end"><Button variant="default" disabled={busy} onClick={close}>{t("Close")}</Button></Group>
        </>}
        {busy && <Text role="status" size="sm">{t("Resolving conflicts…")}</Text>}
      </Stack>
    </DesktopModal>
  </>;
}
