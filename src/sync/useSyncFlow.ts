import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import type { MigrationSource, Work } from "../shared/migrationFlow";
import { desktop } from "../tauri/native";
import type { RestoreHistory, RestoreReport, SyncOptions, SyncReport, SyncRollback } from "../tauri/protocol";
import type { SyncViewProps } from "./SyncView";

const SYNC_DESTINATION_KEY = "agent-move.last-sync-destination";
const defaultOptions: SyncOptions = { mergeConfiguration: false };

type SyncPhase =
  | { status: "editing" }
  | { status: "preview"; report: SyncReport; request: SyncRequest }
  | { status: "complete"; report: SyncReport }
  | { status: "failed"; message: string };

const editing: SyncPhase = { status: "editing" };

interface SyncRequest {
  bundle: string;
  identity?: string;
  destination: string;
  options: SyncOptions;
}

function requestSync(request: SyncRequest, approval?: { plan: string; codexBin?: string }) {
  const { bundle, identity, destination, options } = request;
  const args = [bundle, identity, destination] as const;
  const scoped = options.workspace !== undefined || options.mergeConfiguration;
  if (scoped) return desktop.syncSessions(...args, approval?.plan, approval?.codexBin, options);
  return approval ? desktop.syncSessions(...args, approval.plan, approval.codexBin) : desktop.syncSessions(...args);
}

type SyncFlowProps = Omit<SyncViewProps,
  "disabled" | "dragging" | "onPickBundle" | "onPickIdentity" | "onPickCodex" | "onBackToRestore" | "onOpenRestoreFolder"
>;

export function useSyncFlow({ source, work, codexBin }: {
  source: MigrationSource;
  work: Work;
  codexBin?: string;
}) {
  const { t, errorText } = useLanguage();
  const [destination, setDestination] = useState(
    () => window.localStorage.getItem(SYNC_DESTINATION_KEY) ?? "",
  );
  const [loadedDestination, setLoadedDestination] = useState<{
    path: string;
    workspaces: RestoreReport["workspaces"];
  }>();
  const [options, setOptions] = useState(defaultOptions);
  const [savedPhase, setSavedPhase] = useState<{ source: MigrationSource; phase: SyncPhase }>();
  const [history, setHistory] = useState<RestoreHistory>();
  const [historyError, setHistoryError] = useState<string>();
  const [rollback, setRollback] = useState<SyncRollback>();

  const phase = savedPhase?.source === source ? savedPhase.phase : editing;
  const preview = phase.status === "preview" ? phase.report : undefined;
  const result = phase.status === "complete" ? phase.report : undefined;
  const error = phase.status === "failed" ? phase.message : undefined;
  const workspaces = loadedDestination?.path === destination ? loadedDestination.workspaces : undefined;

  const destinationLoaded = loadedDestination?.path === destination;
  useEffect(() => {
    if (!destination || destinationLoaded) return;
    let active = true;

    async function loadWorkspaces() {
      try {
        const report = await desktop.loadRestoreReport(destination);
        if (active) setLoadedDestination({ path: destination, workspaces: report?.workspaces });
      } catch {
        // The sync preview reports a destination error if the folder cannot be used.
      }
    }

    void loadWorkspaces();
    return () => { active = false; };
  }, [destination, destinationLoaded]);

  function setPhase(next: SyncPhase) {
    setSavedPhase({ source, phase: next });
  }

  function changeDestination(path: string) {
    if (destination !== path) {
      setDestination(path);
      setLoadedDestination(undefined);
      setOptions(defaultOptions);
      setHistory(undefined);
      setHistoryError(undefined);
      setRollback(undefined);
    }
    setPhase(editing);
  }

  function rememberDestination(path: string, workspaces: RestoreReport["workspaces"]) {
    if (destination !== path) changeDestination(path);
    setLoadedDestination({ path, workspaces });
    window.localStorage.setItem(SYNC_DESTINATION_KEY, path);
  }

  function fail(message: string) {
    setPhase({ status: "failed", message });
  }

  const viewProps: SyncFlowProps = {
    bundlePath: source.bundle?.path ?? "",
    bundleEncrypted: source.bundle?.encrypted ?? false,
    identityPath: source.identity,
    syncDestination: destination,
    syncPreview: preview,
    syncResult: result,
    syncError: error,
    workspaces,
    options,
    history,
    historyError,
    rollback,
    codexBin,
    onPickDestination: () => void work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("syncDestination");
      if (path) changeDestination(path);
    }, { isPicker: true }),
    onOptionsChange: selection => {
      setOptions(selection);
      setPhase(editing);
    },
    onHistory: () => void work(t("Reading restore history…"), async () => {
      setHistoryError(undefined);
      setHistory(await desktop.restoreHistory(destination));
    }, { onError: message => setHistoryError(message) }),
    onRollback: (operation, plan) => void work(plan ? t("Rolling back sync…") : t("Checking sync rollback…"), async () => {
      setRollback(undefined);
      setRollback(await desktop.rollbackSync(destination, operation, plan));
      if (plan) {
        setPhase(editing);
        try {
          setHistoryError(undefined);
          setHistory(await desktop.restoreHistory(destination));
        } catch (error) {
          setHistoryError(errorText(error instanceof Error ? error.message : String(error)));
        }
      }
    }),
    onCancelRollback: () => setRollback(undefined),
    onPreview: () => void work(t("Checking the bundle…"), async () => {
      setPhase(editing);
      const request: SyncRequest = {
        bundle: source.bundle?.path ?? "",
        identity: source.bundle?.encrypted ? source.identity : undefined,
        destination,
        options,
      };
      const report = await requestSync(request);
      setPhase({ status: "preview", report, request });
      window.localStorage.setItem(SYNC_DESTINATION_KEY, destination);
    }, { onError: fail }),
    onApply: () => {
      if (phase.status !== "preview") return;
      const writes = phase.report.sessions.some(item => item.action === "new" || item.action === "fast_forward")
        || phase.report.configuration?.some(item => item.status === "create");
      void work(writes ? t("Syncing and verifying sessions…") : t("Verifying existing sessions…"), async () => {
        const report = await requestSync(phase.request, { plan: phase.report.plan_id, codexBin });
        setPhase({ status: "complete", report });
        setRollback(undefined);
        if (!history) return;
        try {
          setHistoryError(undefined);
          setHistory(await desktop.restoreHistory(phase.request.destination));
        } catch (error) {
          setHistoryError(errorText(error instanceof Error ? error.message : String(error)));
        }
      }, { onError: fail });
    },
  };

  return { viewProps, rememberDestination };
}
