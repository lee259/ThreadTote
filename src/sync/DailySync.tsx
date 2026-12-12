import { ActionIcon, Button } from "@mantine/core";
import type { ReactNode } from "react";
import type { WorkspaceSyncMode } from "../export/WorkspaceScope";
import { useLanguage } from "../i18n/i18n";
import { IconFolder, IconGitBranch, IconHistory, IconRefresh, IconSliders, IconSync } from "../shared/icons";
import { ScanStatus } from "../shared/ScanStatus";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import { RemoteSyncProgress } from "./RemoteSyncProgress";
import * as styles from "./DailySync.css";

const mark = new URL("../../docs/brand/threadtote-mark.png", import.meta.url).href;

export function DailySync({ mode, nav, disabled, refresh }: {
  mode: WorkspaceSyncMode; nav: ReactNode; disabled: boolean; refresh: () => void;
}) {
  const { t } = useLanguage();
  const busy = mode.syncing || mode.previewing;
  return <section className={`view-shell ${styles.home}`} aria-label={t("Auto-sync")}>
    <header className={styles.header} data-tauri-drag-region>
      <div className="migration-brand" data-tauri-drag-region>
        <img src={mark} width={21} height={21} alt="" /><span>ThreadTote</span>
      </div>
      {nav}
    </header>
    <div className={styles.scroll}>
      <div className={styles.content}>
        <div className={styles.tools}>
          <h1>{t("Sync overview")}</h1>
          {!busy && mode.checkLabel && <ScanStatus label={mode.checkLabel} />}
          <ActionIcon variant="subtle" color="gray" aria-label={t("Refresh sync status")} title={t("Refresh sync status")}
            disabled={disabled || busy || !!mode.checkLabel} onClick={refresh}><IconRefresh size={15} /></ActionIcon>
        </div>
        {mode.syncing ? <RemoteSyncProgress progress={mode.progress} cancelling={mode.cancelling} confirmed={mode.confirmedPushes} />
          : mode.previewing ? <WorkbenchTask label={t("Checking remote removals…")} running /> : mode.result}
        {mode.content}
        <div className={styles.links}>
          {mode.activity}
          <Button variant="subtle" color="gray" leftSection={<IconFolder size={14} />} onClick={() => mode.onNavigate("files")}>{t("Local files")}</Button>
          <Button variant="subtle" color="gray" leftSection={<IconGitBranch size={14} />} onClick={() => mode.onNavigate("projects")}>{t("Git workspaces")}</Button>
        </div>
      </div>
    </div>
    <footer className={`stage-footer ${styles.footer}`}>
      <div className={styles.destination} title={`${mode.deviceLabel} → ${mode.destinationLabel}`}>
        {mode.onOpenRepo ? <button type="button" onClick={mode.onOpenRepo} aria-label={t("Open repo ↗")}>
          <IconGitBranch size={14} /><span>{mode.destinationLabel}</span></button> : <span>{mode.destinationLabel}</span>}
      </div>
      <Button variant="subtle" color="gray" onClick={() => mode.onNavigate("history")} leftSection={<IconHistory size={14} />}>{t("Sync history")}</Button>
      <ActionIcon variant="subtle" color="gray" disabled={disabled || busy} aria-label={t("Sync settings")} title={t("Sync settings")} onClick={mode.onConfigure}><IconSliders /></ActionIcon>
      {mode.syncing ? <Button variant="subtle" color="red" disabled={mode.cancelling} onClick={mode.onCancelSync}>
        {mode.cancelling ? t("Cancelling…") : t("Cancel")}
      </Button> : <Button disabled={disabled || mode.previewing} leftSection={<IconSync size={14} />} onClick={mode.onSyncNow}>
        {t(mode.repairable ? "Repair and sync" : mode.reviewRemovals ? "Review removals" : "Sync now")}
      </Button>}
    </footer>
  </section>;
}
