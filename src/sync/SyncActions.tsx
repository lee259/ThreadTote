import { ActionIcon, Button } from "@mantine/core";
import type { WorkspaceSyncMode } from "../export/WorkspaceScope";
import { useLanguage } from "../i18n/i18n";
import { IconSliders, IconSync } from "../shared/icons";

export function SyncActions({ mode, disabled }: { mode: WorkspaceSyncMode; disabled: boolean }) {
  const { t } = useLanguage();
  if (mode.syncing) return <Button variant="subtle" color="red" disabled={mode.cancelling} onClick={mode.onCancelSync}>
    {mode.cancelling ? t("Cancelling…") : t("Cancel")}
  </Button>;
  if (mode.previewPending !== undefined) return <>
    <Button variant="subtle" onClick={mode.onBackToSync}>{t("Back")}</Button>
    <Button disabled={disabled} leftSection={<IconSync size={14} />} onClick={mode.onSyncNow}>
      {t("Confirm removals and sync")}
    </Button>
  </>;
  return <>
    <ActionIcon variant="subtle" color="gray" disabled={disabled || mode.previewing}
      aria-label={t("Sync settings")} title={t("Sync settings")} onClick={mode.onConfigure}><IconSliders /></ActionIcon>
    <Button disabled={disabled || mode.previewing} leftSection={<IconSync size={14} />} onClick={mode.onSyncNow}>
      {t(mode.repairable ? "Repair and sync" : mode.reviewRemovals ? "Review removals" : "Sync now")}
    </Button>
  </>;
}
