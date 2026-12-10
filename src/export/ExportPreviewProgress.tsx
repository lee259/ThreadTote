import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import type { Agent, ExportPreviewProgress as PreviewProgress } from "../tauri/protocol";

export function ExportPreviewProgress({ progress, providers }: { progress?: PreviewProgress; providers: Agent[] }) {
  const { t } = useLanguage();
  const measured = progress && progress.total > 0 && progress.completed < progress.total;
  const provider = providers[progress?.provider_index ?? 0];
  const phase = progress?.phase;
  const label = phase === "workspaces" ? t("Check Git workspaces")
    : phase === "files" && measured ? t("Verify sessions and files")
      : phase === "files" ? t("Build migration plan")
        : t("Preparing the export preview…");
  return <WorkbenchTask label={label} running
    percent={measured ? progress.completed / progress.total * 100 : undefined}
    meta={measured ? [provider && agentName(provider), `${progress.completed} / ${progress.total}`].filter(Boolean).join(" · ") : undefined}
    detail={progress?.detail ? <code>{progress.detail}</code> : t("No file details for this step.")} />;
}
