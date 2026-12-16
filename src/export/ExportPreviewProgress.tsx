import { useEffect, useState, useSyncExternalStore } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import type { ExportViewProps } from "./ExportView.types";
import type { Agent, ExportPreviewProgress as PreviewProgress } from "../tauri/protocol";

export function ExportTask({ exportProgress, previewProviders, saving }: Pick<ExportViewProps, "exportProgress" | "previewProviders" | "saving">) {
  const progress = useSyncExternalStore(exportProgress.subscribe, exportProgress.getSnapshot);
  return saving
    ? <ExportSaveProgress providers={previewProviders} progress={progress} />
    : <ExportPreviewProgress providers={previewProviders} progress={progress} />;
}

function ExportPreviewProgress({ progress, providers }: { progress?: PreviewProgress; providers: Agent[] }) {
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

function ExportSaveProgress({ progress, providers }: { progress?: PreviewProgress; providers: Agent[] }) {
  const { t } = useLanguage();
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const timer = window.setInterval(() => setElapsed(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const phase = progress?.phase;
  const labels: Record<string, string> = {
    workspaces: t("Packing Git workspaces"),
    packing: t("Packing files"),
    combining: t("Combining bundles"),
    encrypting: t("Encrypting and saving"),
    writing: t("Writing the bundle"),
    finishing: t("Finishing export"),
  };
  const provider = progress && providers[progress.provider_index];
  const scoped = phase === "preparing" || phase === "workspaces" || phase === "packing" || phase === "combining";
  const percent = progress && progress.total > 0 ? progress.completed / progress.total * 100 : undefined;
  const meta = [
    scoped && provider && agentName(provider),
    phase === "workspaces" && progress ? `${progress.completed} / ${progress.total}`
      : percent !== undefined && `${Math.round(percent)}%`,
    elapsed >= 3 && t("{0}s elapsed", elapsed),
  ].filter(Boolean).join(" · ");
  return <WorkbenchTask label={labels[phase ?? ""] ?? t("Exporting the bundle…")} running
    percent={percent} meta={meta} />;
}
