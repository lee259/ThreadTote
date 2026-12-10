import { useState } from "react";
import { useLanguage } from "../i18n/i18n";
import type { MigrationSource, Work } from "../shared/migrationFlow";
import { desktop } from "../tauri/native";
import type {
  ConfigurationPlan,
  MemoryVerification,
  ReconnectionCheck,
  RestoreProgress,
  RestoreReport,
  SessionVerification,
} from "../tauri/protocol";
import type { RestoreViewProps } from "./RestoreView";

type SessionCheck =
  | { status: "verified"; result: SessionVerification }
  | { status: "failed"; message: string };

interface RestoredState {
  status: "restored";
  report: RestoreReport;
  combinedReport?: RestoreReport;
  configuration?: ConfigurationPlan;
  sessionCheck?: SessionCheck;
  memoryCheck?: MemoryVerification;
  reconnection?: ReconnectionCheck;
}

type RestorePhase =
  | { status: "editing" }
  | { status: "running"; progress?: RestoreProgress; previewing: boolean }
  | { status: "preview"; report: RestoreReport; request: RestoreRequest }
  | { status: "failed"; message: string }
  | RestoredState;

interface RestoreRequest {
  bundle: string;
  identity?: string;
  destination: string;
  project: string;
  links: Record<string, string>;
}

interface RestoreFlowOptions {
  source: MigrationSource;
  work: Work;
  codexBin?: string;
  rememberSyncDestination: (path: string, workspaces: RestoreReport["workspaces"]) => void;
  notify: (message: string) => void;
}

type RestoreFlowProps = Omit<RestoreViewProps,
  "disabled" | "dragging" | "onRestoreAnother" | "onPickBundle" | "onPickIdentity" | "onPickCodex" | "onOpenKeyModal" | "onOpenSync"
>;

const editing: RestorePhase = { status: "editing" };
const noRelinks: Record<string, string> = {};

export function useRestoreFlow({
  source, work, codexBin, rememberSyncDestination, notify,
}: RestoreFlowOptions) {
  const { t } = useLanguage();
  const [destination, setDestination] = useState("");
  const [projectSelection, setProjectSelection] = useState<{ bundle: MigrationSource["bundle"]; path: string }>();
  const [referenceSelection, setReferenceSelection] = useState<{
    bundle: MigrationSource["bundle"];
    links: Record<string, string>;
  }>();
  const [savedPhase, setSavedPhase] = useState<{ source: MigrationSource; phase: RestorePhase }>();

  const phase = savedPhase?.source === source ? savedPhase.phase : editing;
  const project = projectSelection?.bundle === source.bundle
    ? projectSelection?.path ?? ""
    : "";
  const relinks = referenceSelection?.bundle === source.bundle
    ? referenceSelection?.links ?? noRelinks
    : noRelinks;
  const previewReport = phase.status === "preview" ? phase.report : undefined;
  const error = phase.status === "failed" ? phase.message : undefined;
  const restored = phase.status === "restored" ? phase : undefined;
  const restoredReport = restored?.report;
  const combinedReport = restored?.combinedReport;
  const paths = {
    bundle: source.bundle?.path ?? "",
    identity: source.identity,
    destination,
    project,
  };

  function setPhase(next: RestorePhase) {
    setSavedPhase({ source, phase: next });
  }

  async function requestRestore(request: RestoreRequest, plan?: string) {
    let active = true;
    const previewing = plan === undefined;
    setPhase({ status: "running", previewing });
    try {
      return await desktop.restore(
        request.bundle, request.identity, request.destination, plan,
        request.project || Object.keys(request.links).length ? request.links : undefined,
        request.project || undefined,
        progress => { if (active) setPhase({ status: "running", progress, previewing }); },
      );
    } finally {
      active = false;
    }
  }

  function resetInputs() {
    setDestination("");
    setProjectSelection(undefined);
    setReferenceSelection(undefined);
    setSavedPhase(undefined);
  }

  function updateRestored(report: RestoreReport, updates: Partial<Omit<RestoredState, "status" | "report" | "combinedReport">>) {
    setSavedPhase(current =>
      current?.source === source && current.phase.status === "restored" && current.phase.report === report
        ? { source, phase: { ...current.phase, ...updates } }
        : current,
    );
  }

  function pickPath(key: "destination" | "project") {
    return work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick(key);
      if (!path) return;
      if (key === "destination") setDestination(path);
      else setProjectSelection({ bundle: source.bundle, path });
      setPhase(editing);
    }, { isPicker: true });
  }

  async function preview(links: Record<string, string>) {
    const request: RestoreRequest = {
      ...paths,
      identity: source.bundle?.encrypted ? source.identity : undefined,
      links,
    };
    const report = await requestRestore(request);
    setPhase({ status: "preview", report, request });
  }

  function fail(message: string) {
    setPhase({ status: "failed", message });
  }

  function showRestored(report: RestoreReport, combinedReport?: RestoreReport) {
    setPhase({ status: "restored", report, combinedReport });
    const codex = report.providers
      ? report.providers.find(provider => provider.agent === "codex")
      : report.agent === "claude-code" ? undefined : report;
    if (codex) rememberSyncDestination(codex.destination, codex.workspaces);
  }

  const viewProps: RestoreFlowProps = {
    paths,
    bundleEncrypted: source.bundle?.encrypted ?? false,
    restorePreview: previewReport,
    restoreOperation: phase.status === "running" ? phase : undefined,
    restoreError: error,
    restored: restoredReport,
    configuration: restored?.configuration,
    sessionCheck: restored?.sessionCheck?.status === "verified" ? restored.sessionCheck.result : undefined,
    sessionCheckError: restored?.sessionCheck?.status === "failed" ? restored.sessionCheck.message : undefined,
    memoryCheck: restored?.memoryCheck,
    reconnection: restored?.reconnection,
    codexBin,
    onPickDestination: () => void pickPath("destination"),
    onPickProject: () => void pickPath("project"),
    onClearProject: () => {
      setProjectSelection(undefined);
      setPhase(editing);
    },
    onOpenRestoreFolder: () => void work(t("Waiting for a location…"), async () => {
      const folder = await desktop.pick("syncDestination");
      if (folder) showRestored(await desktop.loadRestoreReport(folder));
    }, { isPicker: true }),
    onOpenProvider: destination => void work(t("Opening the restore folder…"), async () => {
      if (!restoredReport?.providers) return;
      showRestored(await desktop.loadRestoreReport(destination), restoredReport);
    }),
    onBackToCombined: combinedReport ? () => showRestored(combinedReport) : undefined,
    onPreview: () => void work(t("Checking the bundle…"), () => preview(relinks), { onError: fail, allowNavigation: true }),
    onRelink: reference => void work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("reference");
      if (!path) return;
      const links = { ...relinks, [reference]: path };
      setReferenceSelection({ bundle: source.bundle, links });
      await preview(links);
    }, { isPicker: true, onError: fail }),
    onConfirm: () => {
      if (phase.status !== "preview") return;
      void work(t("Restoring the workspace…"), async () => {
        showRestored(await requestRestore(phase.request, phase.report.plan_id));
      }, { onError: fail, allowNavigation: true });
    },
    onOpenProject: index => {
      if (!restored) return;
      void work(t("Opening the project folder…"), async () => {
        if (index) await desktop.openRestoredProject(restored.report.destination, index);
        else await desktop.openRestoredProject(restored.report.destination);
      });
    },
    onConfiguration: (action, plan) => {
      if (!restored) return;
      const { report } = restored;
      void work(t("Checking restored configuration…"), async () => {
        updateRestored(report, { configuration: undefined });
        const result = await desktop.manageConfiguration(report.destination, action, plan);
        if (plan) notify(t("Configuration files changed: {0}", result.changed.length));
        else updateRestored(report, { configuration: result });
      });
    },
    onCheckReconnection: () => {
      if (!restored) return;
      const { report } = restored;
      void work(t("Checking Codex dependencies…"), async () => {
        updateRestored(report, { reconnection: await desktop.checkReconnection(report.destination) });
      });
    },
    onVerify: () => {
      if (!restored) return;
      const { report } = restored;
      void work(t("Reading session history with Codex…"), async () => {
        updateRestored(report, { sessionCheck: undefined });
        const result = await desktop.verifyRestoredSessions(report.destination, codexBin);
        updateRestored(report, { sessionCheck: { status: "verified", result } });
      }, { onError: message => updateRestored(report, { sessionCheck: { status: "failed", message } }) });
    },
    onVerifyMemories: () => {
      if (!restored) return;
      const { report } = restored;
      void work(t("Checking memory summaries with Codex…"), async () => {
        updateRestored(report, { memoryCheck: undefined });
        const memoryCheck = await desktop.verifyRestoredMemories(report.destination, codexBin);
        updateRestored(report, { memoryCheck });
      });
    },
    onReset: () => setPhase(editing),
  };

  return { viewProps, resetInputs };
}
