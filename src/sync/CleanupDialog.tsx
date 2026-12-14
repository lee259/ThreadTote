import { Button, Checkbox, CloseButton, Group, Progress, Stack, Text, TextInput } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { DesktopModal } from "../shared/DesktopModal";
import { ScanStatus } from "../shared/ScanStatus";
import { formatSize } from "../shared/format";
import { IconSearch } from "../shared/icons";
import { desktop } from "../tauri/native";
import type { CleanupRequest, CleanupResult } from "../tauri/protocol";
import * as styles from "./CleanupDialog.css";

const reasons = {
  exact: "Identical content",
  paths: "Equivalent device paths",
  compression: "Same transcript after decompression",
  prefix: "Complete history in the longer session",
} as const;

export function CleanupDialog({ storage, destination, disabled, onClose }: {
  storage: boolean;
  destination: string;
  disabled: boolean;
  onClose: (changed: boolean) => void;
}) {
  const { t, errorText } = useLanguage();
  const [busy, setBusy] = useState<CleanupRequest["action"] | null>("preview");
  const [progress, setProgress] = useState<[number, number]>();
  const [result, setResult] = useState<CleanupResult>();
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(50);
  const [attempt, setAttempt] = useState(0);
  const [changed, setChanged] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    let active = true;
    setBusy("preview");
    setProgress(undefined);
    setError("");
    setResult(undefined);
    setUndoing(false);
    setConfirmed(false);
    setQuery("");
    setLimit(50);
    void desktop.syncCleanup({ action: storage ? "preview_storage" : "preview" }, update => { if (active) setProgress(update); }).then(
      data => { if (active) setResult(data); },
      cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); },
    ).finally(() => { if (active) setBusy(null); });
    return () => { active = false; };
  }, [attempt, storage]);

  async function confirm(request: CleanupRequest) {
    if (busy || disabled) return;
    setBusy(request.action);
    setProgress(undefined);
    try {
      setResult(await desktop.syncCleanup(request, setProgress));
      setChanged(true);
      setUndoing(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setResult(undefined);
    } finally {
      setBusy(null);
    }
  }

  const search = useRef<HTMLInputElement>(null);
  const clearSearch = () => { setQuery(""); setLimit(50); search.current?.focus(); };
  const rows = result?.rows ?? [];
  const skipped = result?.skipped ?? [];
  const filter = query.trim().toLowerCase();
  const visible = rows.filter(row => [row.device, row.key, row.keep_device, row.keep_key].join(" ").toLowerCase().includes(filter));
  const protectedRows = skipped.filter(path => path.toLowerCase().includes(filter));
  const more = Math.max(visible.length, protectedRows.length) > limit;
  const writing = busy === "apply" || busy === "undo" || busy === "migrate";
  const title = t(storage ? "Upgrade Git storage" : "Duplicate cleanup");
  const close = () => { if (!writing) onClose(changed || Boolean(error)); };
  const undo = result?.undo;
  return <DesktopModal opened size="lg" title={title} onClose={close}
    closeButtonProps={{ "aria-label": t("Close"), disabled: writing }}
    closeOnClickOutside={false} closeOnEscape={!writing && !undoing && !query}
    onKeyDown={event => {
      if (event.key !== "Escape" || event.nativeEvent.isComposing || busy) return;
      if (undoing) { event.preventDefault(); event.stopPropagation(); setUndoing(false); }
      else if (query) { event.preventDefault(); event.stopPropagation(); clearSearch(); }
    }}>
    <Stack gap="sm">
      {busy ? <><ScanStatus immediate label={t(busy === "preview" ? "Verifying Git copies…" : busy === "apply" ? "Rechecking and removing duplicates…" : busy === "migrate" ? "Writing shared objects…" : "Restoring copies…")} />
        {progress && progress[1] > 0 && <Stack gap={4}>
          <Text size="xs">{t(storage ? "Checked {0} of {1} files" : "Verified {0} of {1} groups", progress[0], progress[1])}</Text>
          <Progress size="xs" aria-label={title} value={Math.min(100, (100 * progress[0]) / progress[1])} />
        </Stack>}
      </> : error ? <Text size="sm" role="alert" className={styles.error}>{errorText(error)}</Text>
        : undoing && undo ? <Text size="sm">{t(storage ? "Restore the previous storage layout for {0} files in a new commit?" : "Restore {0} copies in a new Git commit? Local files will stay unchanged.", undo.count)}</Text>
        : storage ? <Stack gap={10}>
          <code className={styles.destination}>{destination}</code>
          {result?.migrated || result?.restored ? <Text size="sm" role="status">
            {result.migrated ? t("Upgraded {0} files to shared storage.", result.migrated) : t("Restored the previous layout for {0} files.", result.restored)}
          </Text> : result?.count ? <>
            <Text size="sm" fw={600}>{t("{0} files to convert · {1} of source data", result.count, formatSize(result.bytes ?? 0))}</Text>
            <Text size="xs">{t("Identical content will be stored once. Device paths, workspace links and local files stay unchanged. Git history is preserved.")}</Text>
            <div className={styles.list}>
              {Object.entries(result.devices ?? {}).map(([name, count]) => <Group key={name} className={styles.device} justify="space-between">
                <code>{name}</code><span>{t("{0} files", count)}</span>
              </Group>)}
            </div>
            <Text size="xs" c="dimmed">{t("Older versions cannot read shared objects. Upgrade every device before converting this branch.")}</Text>
            <Checkbox size="xs" label={t("All devices using this branch support shared storage")} checked={confirmed}
              onChange={event => setConfirmed(event.currentTarget.checked)} />
          </> : <Text size="sm">{t("No legacy files remain in the selected scope.")}</Text>}
        </Stack>
        : result?.removed || result?.restored ? <Text size="sm" role="status">
          {result.removed ? t("Removed {0} duplicate copies.", result.removed) : t("Restored {0} copies.", result.restored)}
        </Text> : <>
          <Text size="sm" fw={600}>{rows.length ? t("{0} verified duplicates · {1} in the current snapshot", rows.length, formatSize(result?.bytes ?? 0))
            : t("No safe duplicates to remove")}</Text>
          {rows.length > 0 && skipped.length > 0 && <Text size="xs">{t("{0} groups left untouched", skipped.length)}</Text>}
          {rows.length > 0 && <Text size="xs" c="dimmed">
            {t("Only the listed Git copies will be removed. Local files and Git history stay intact. Update all devices first.")}
          </Text>}
          {rows.length + skipped.length > 0 && <>
            <TextInput ref={search} size="xs" leftSection={<IconSearch size={14} />} type="search" value={query}
              rightSectionPointerEvents="auto" rightSection={query && <CloseButton size="sm" aria-label={t("Clear search")} onClick={clearSearch} />}
              placeholder={t("Search files or devices")} aria-label={t("Search files or devices")}
              onChange={event => { setQuery(event.currentTarget.value); setLimit(50); }} />
            <div className={styles.list} key={filter} tabIndex={0}>
              {visible.slice(0, limit).map(row => <div key={JSON.stringify([row.device, row.key])} className={styles.row}>
                <Group justify="space-between" gap={4}><strong>{t(reasons[row.reason])}</strong><span>{formatSize(row.bytes)}</span></Group>
                <div className={styles.path}><span className={styles.keep}>{t("Keep copy")}</span><code>{row.keep_device} / {row.keep_key}</code></div>
                <div className={styles.path}><span className={styles.remove}>{t("Remove")}</span><code>{row.device} / {row.key}</code></div>
              </div>)}
              {protectedRows.length > 0 && <div className={styles.row}>
                <strong>{t("{0} groups left untouched", protectedRows.length)}</strong>
                <span>{t("Different edits, workspace links and unverifiable copies are preserved.")}</span>
                {protectedRows.slice(0, limit).map(path => <code key={path}>{path}</code>)}
              </div>}
              {!visible.length && !protectedRows.length && <Text size="sm">{t("No matching content")}</Text>}
              {more && <Button variant="subtle" onClick={() => setLimit(value => value + 50)}>{t("Show more files")}</Button>}
            </div>
            {filter && <Text size="xs" c="dimmed">{t("Clear the search to confirm the full list.")}</Text>}
          </>}
        </>}
      {!busy && (undo || rows.length > 0 || Boolean(result?.count)) && <Text size="xs" c="dimmed">
        {t(storage ? "You can undo this upgrade here until the next commit on this branch." : "Undo is available on this device until the next commit on this branch.")}
      </Text>}
      {!busy && <Group justify="flex-end" gap={8}>
        {undoing && undo ? <>
          <Button variant="default" onClick={() => setUndoing(false)}>{t("Back")}</Button>
          <Button disabled={disabled} onClick={() => void confirm({ action: "undo", revision: undo.revision })}>{t(storage ? "Restore previous layout" : "Confirm restore copies")}</Button>
        </> : <>
          {undo && <Button variant="subtle" onClick={() => setUndoing(true)}>{t(storage ? "Undo upgrade" : "Undo cleanup")}</Button>}
          <Button variant="default" onClick={close}>{t(rows.length || result?.count ? "Cancel" : "Close")}</Button>
          {error && <Button onClick={() => setAttempt(value => value + 1)}>{t("Preview again")}</Button>}
          {storage && Boolean(result?.count) && result?.plan && <Button disabled={disabled || !confirmed}
            onClick={() => void confirm({ action: "migrate", plan: result.plan! })}>{t("Confirm storage upgrade")}</Button>}
          {rows.length > 0 && result?.plan && <Button color="red" disabled={disabled || Boolean(filter)}
            onClick={() => void confirm({ action: "apply", plan: result.plan! })}>{t("Remove {0} copies", rows.length)}</Button>}
        </>}
      </Group>}
    </Stack>
  </DesktopModal>;
}
