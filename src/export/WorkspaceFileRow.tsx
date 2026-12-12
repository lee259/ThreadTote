import { Button, Checkbox, Stack } from "@mantine/core";
import type { ReactNode } from "react";
import { useLanguage } from "../i18n/i18n";
import { pill } from "../shared/appearance.css";
import { IconCheck, IconSync } from "../shared/icons";
import type { AutoSyncItemStatus } from "../tauri/protocol";
import * as styles from "./WorkspaceScope.css";

type FileStatus = AutoSyncItemStatus | "syncing";

const fileStatus = {
  syncing: { label: "Syncing…", tone: "accent", icon: IconSync },
  synced: { label: "Synced", tone: "success", icon: IconCheck },
  pending_chunked: { label: "Pending chunked sync", tone: "accent" },
  excluded_size: { label: "Exceeds 256 MiB sync limit", tone: "warning" },
  pending_removal: { label: "Pending remote removal", tone: "warning" },
  pending_update: { label: "Pending update", tone: "warning" },
  pending_new: { label: "Pending upload", tone: "neutral" },
} as const;

export function WorkspaceFileRow({ title, path, metadata, selection, status, onPreview, disabled }: {
  title: string;
  path: string;
  metadata: ReactNode;
  selection?: { checked: boolean; disabled: boolean; onChange: (checked: boolean) => void };
  status?: FileStatus;
  onPreview?: (trigger: HTMLButtonElement) => void;
  disabled?: boolean;
}) {
  const { t } = useLanguage();
  const content = <>
    <span className={styles.itemTitle} title={title === path ? path : `${title}\n${path}`}>{title}</span>
    <span className={styles.itemMeta}>{metadata}</span>
  </>;
  const badge = status && fileStatus[status];
  const Icon = badge && "icon" in badge ? badge.icon : undefined;

  return (
    <li className={styles.itemRow}>
      {selection ? (
        <Checkbox size="xs" classNames={styles.itemCheckbox} checked={selection.checked}
          disabled={selection.disabled} aria-label={title} label={content}
          onChange={event => selection.onChange(event.currentTarget.checked)} />
      ) : (
        <Stack className={styles.readOnlyItem} gap={2}>{content}</Stack>
      )}
      {badge && (
        <span className={pill({ tone: badge.tone })}>
          {Icon && <Icon size={11} />}
          <span>{t(badge.label)}</span>
        </span>
      )}
      {onPreview && (
        <Button className={styles.previewBtn} size="compact-xs" variant="subtle" color="gray"
          disabled={disabled} aria-label={t("Preview {0}", path)} onClick={event => onPreview(event.currentTarget)}>
          {t("Preview")}
        </Button>
      )}
    </li>
  );
}
