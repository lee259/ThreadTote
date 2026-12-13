import { Button, Checkbox, CopyButton, Group, Progress, Stack, Text } from "@mantine/core";
import { useRef, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { DesktopModal } from "../shared/DesktopModal";
import { ScanStatus } from "../shared/ScanStatus";
import { formatSize } from "../shared/format";
import { desktop } from "../tauri/native";
import { destinationLabel } from "./destination";
import type { AutoSyncConfig, AutoSyncProgress, CompactReport, CompactRequest } from "../tauri/protocol";
import * as styles from "./CleanupDialog.css";

export function CompactHistoryDialog({ config, disabled, onClose }: {
  config: AutoSyncConfig;
  disabled: boolean;
  onClose: (changed: boolean) => void;
}) {
  const { t, errorText } = useLanguage();
  const [report, setReport] = useState<CompactReport>();
  const [busy, setBusy] = useState<CompactRequest["action"]>();
  const [progress, setProgress] = useState<AutoSyncProgress>();
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [restored, setRestored] = useState(false);
  const active = useRef<string | null>(null);
  const changed = useRef(false);
  const close = () => { if (!active.current) onClose(changed.current); };

  async function run(request: CompactRequest) {
    if (active.current || disabled || (request.action !== "prepare" && !confirmed)) return;
    const id = crypto.randomUUID();
    active.current = id;
    setConfirmed(false);
    setError("");
    setBusy(request.action);
    setProgress({ stage: "checking" });
    try {
      const result = await desktop.compactSyncHistory(request, id, event => {
        if (active.current === id) setProgress(event);
      }, config.transport);
      setReport(result);
      setRestored(request.action === "restore");
      if (request.action !== "prepare") changed.current = true;
    } catch (cause) {
      setError(errorText(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      active.current = null;
      setBusy(undefined);
      setCancelling(false);
    }
  }

  function cancel() {
    if (!active.current || cancelling) return;
    setCancelling(true);
    void desktop.cancelAutoSync(active.current).catch(() => setCancelling(false));
  }

  const labels: Record<string, string> = {
    checking: t("Checking the sync branch…"),
    downloading: t("Downloading full branch history…"),
    git_receiving: t("Receiving Git objects…"),
    git_resolving: t("Resolving Git deltas…"),
    packing: t("Saving a local Git backup…"),
    verifying: t("Restoring the backup in isolation and verifying all objects…"),
    publishing: t("Publishing the verified history…"),
  };
  const label = cancelling ? t("Cancelling…") : labels[progress?.stage ?? "checking"] ?? t("Checking the sync branch…");
  const undo = report?.compacted;
  const canConfirm = report && report.commits > 1 && !restored && !error;
  return <DesktopModal opened size="lg" title={t("Compact history")} onClose={close}
    closeButtonProps={{ "aria-label": t("Close"), disabled: !!busy }}
    closeOnEscape={!busy} closeOnClickOutside={false}>
    <Stack gap="sm">
      <code className={styles.destination}>{destinationLabel(config)}</code>
      {busy ? <>
        <ScanStatus immediate label={label} />
        {!!progress?.total && progress.completed != null && <>
          <Progress aria-label={label} size="xs" value={progress.completed / progress.total * 100} />
          <Text size="xs">{progress.completed} / {progress.total} {progress.transfer}</Text>
        </>}
      </> : <>
        {error && <Text size="sm" role="alert" className={styles.error}>{error}</Text>}
        {!report && <>
          <Text size="sm">{t("Keep the current files and replace this branch’s history with one commit. Other branches, tags and local files stay unchanged.")}</Text>
          <Text size="sm" c="dimmed">{t("Preview downloads the full branch and keeps a private Git bundle on this computer. Allow space for two copies. No remote changes during preview.")}</Text>
        </>}
        {report && <>
          <Text size="sm" role="status" fw={600}>{restored ? t("Original history restored.") : undo
            ? t("History compacted. All {0} files are unchanged.", report.files)
            : report.commits === 1 ? t("This branch already has a single commit.")
            : t("{0} commits → 1 · Keep all {1} files", report.commits, report.files)}</Text>
          <Text size="xs">{t("Original revision {0} · Tree {1}", report.tip.slice(0, 12), report.tree.slice(0, 12))}</Text>
          {!undo && !restored && report.commits > 1 && <>
            <Text size="sm">{t("History-only objects: {0} · Current snapshot: {1}", formatSize(report.history_bytes), formatSize(report.snapshot_bytes))}</Text>
            <Text size="xs" c="dimmed">{t("Local estimates only. Shared objects and server retention can delay or reduce space savings.")}</Text>
          </>}
          <Group justify="space-between">
            <Text size="sm">{t("Local Git backup · {0}", formatSize(report.backup_bytes))}</Text>
            <CopyButton value={report.backup}>{({ copy, copied }) =>
              <Button variant="subtle" onClick={copy}>{t(copied ? "Copied" : "Copy path")}</Button>}
            </CopyButton>
          </Group>
          <code className={styles.destination}>{report.backup}</code>
          {canConfirm && <>
            <Text size="sm" c="orange">{undo
              ? t("Restore from this device before the next commit. The backup remains available afterward.")
              : t("Pause sync on other devices. Old commits and previous cleanup undo points will leave this branch. The backup can contain sensitive data.")}</Text>
            <Checkbox checked={confirmed} size="xs" onChange={event => setConfirmed(event.currentTarget.checked)}
              label={undo ? t("Restore the original history on this branch") : t("I understand this rewrites the remote branch history")} />
          </>}
        </>}
      </>}
      <Group justify="flex-end" gap={8}>
        {busy ? busy === "prepare" && <Button variant="subtle" disabled={cancelling} onClick={cancel}>{t("Cancel")}</Button> : <>
          <Button variant="default" onClick={close}>{t("Close")}</Button>
          {(!report || error) && <Button disabled={disabled} onClick={() => void run({ action: "prepare" })}>
            {t("Back up and preview")}
          </Button>}
          {canConfirm && report && <Button color="red" disabled={!confirmed || disabled}
            onClick={() => void run(undo ? { action: "restore", revision: undo } : { action: "apply", plan: report.plan })}>
            {t(undo ? "Restore original history" : "Confirm compaction")}
          </Button>}
        </>}
      </Group>
    </Stack>
  </DesktopModal>;
}
