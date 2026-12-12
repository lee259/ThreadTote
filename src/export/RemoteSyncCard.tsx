import { RemoteSyncProgress } from "../sync/RemoteSyncProgress";
import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { pill } from "../shared/appearance.css";
import { destinationLabel, gitWebUrl } from "../sync/destination";
import { IconFolder, IconGitBranch, IconSync } from "../shared/icons";
import { desktop } from "../tauri/native";
import type { AutoSyncConfig, AutoSyncProgress, AutoSyncReport } from "../tauri/protocol";
import * as previewStyles from "./ExportPreviewPanel.css";

interface RemoteSyncCardProps {
  config?: AutoSyncConfig | null;
  syncing: boolean;
  cancelling: boolean;
  progress?: AutoSyncProgress;
  lastReport?: AutoSyncReport;
  disabled: boolean;
  onConfigure: () => void;
}

export function RemoteSyncCard({
  config,
  syncing,
  cancelling,
  progress,
  lastReport,
  disabled,
  onConfigure,
}: RemoteSyncCardProps) {
  const { t, errorText } = useLanguage();
  const configured = Boolean(
    config && (config.transport.kind === "git"
      ? config.transport.repo_url.trim().length > 0
      : config.transport.path.trim().length > 0),
  );
  const webUrl = config?.transport.kind === "git" ? gitWebUrl(config.transport.repo_url) : null;

  if (!configured || !config) {
    return (
      <section className={previewStyles.remoteCard} aria-label={t("Remote sync")}>
        <div className={previewStyles.remoteCardRow}>
          <div className={previewStyles.remoteCardInfo}>
            <div className={previewStyles.remoteCardTitle}>
              <IconSync size={14} />
              <span>{t("Remote sync")}</span>
              <span className={pill()}>{t("Not configured yet")}</span>
            </div>
            <span className={previewStyles.remoteCardSubtitle}>
              {t("Push the selected agent files to this destination. Save a bundle to include the Git history and working changes.")}
            </span>
          </div>
          <div className={previewStyles.remoteCardActions}>
            <Button variant="default" disabled={disabled} onClick={onConfigure}>
              {t("Set up sync")}
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const address = config.transport.kind === "git" ? config.transport.repo_url : config.transport.path;
  return (
    <section className={previewStyles.remoteCard} aria-label={t("Remote sync")}>
      <div className={previewStyles.remoteCardRow}>
        <div className={previewStyles.remoteCardInfo}>
          <div className={previewStyles.remoteCardTitle}>
            {config.transport.kind === "git" ? <IconGitBranch size={14} /> : <IconFolder size={14} />}
            <span className={previewStyles.remoteAddress} title={destinationLabel(config)}>{destinationLabel(config)}</span>
            {config.enabled && (
              <span className={pill({ tone: "success" })}>{t("Auto-sync active")}</span>
            )}
          </div>
          <span className={`${previewStyles.remoteCardSubtitle} ${lastReport && !syncing ? "" : "mono"}`} title={address}>
            {lastReport && !syncing
              ? (lastReport.pushed_added + lastReport.pushed_updated > 0
                ? t("Synced +{0} ~{1} to remote.", lastReport.pushed_added, lastReport.pushed_updated)
                : t("Already up to date on remote."))
                + (lastReport.recording_error ? ` · ${lastReport.recording_error.split("\n").map(errorText).join(" ")}` : "")
              : address}
          </span>
        </div>

        <div className={previewStyles.remoteCardActions}>
          {!syncing && webUrl && (
            <Button
              variant="subtle"
              onClick={() => void desktop.openExternalUrl(webUrl).catch(() => {})}
            >
              {t("Open repo ↗")}
            </Button>
          )}
          {!syncing && (
            <Button variant="default" disabled={disabled} onClick={onConfigure}>
              {t("Sync settings")}
            </Button>
          )}
        </div>
      </div>

      {syncing && <RemoteSyncProgress progress={progress} cancelling={cancelling} />}
    </section>
  );
}
