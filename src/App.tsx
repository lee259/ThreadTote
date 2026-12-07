import { LanguageProvider, useLanguage } from "./i18n/i18n";
import "./mantine.css";
import "./app.css";
import "./shared/flow.css";
import { Checkbox, MantineProvider, VisuallyHidden, createTheme } from "@mantine/core";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";
import { ExportView } from "./export/ExportView";
import { exportAgents, useExportFlow } from "./export/useExportFlow";
import { KeyModal } from "./security/KeyModal";
import { useRestoreFlow } from "./restore/useRestoreFlow";
import { SettingsModal } from "./settings/SettingsModal";
import { useSyncFlow } from "./sync/useSyncFlow";
import { UpdateControls } from "./updates/UpdateControls";
import { useDesktopUpdate } from "./updates/useDesktopUpdate";
import type { MigrationSource, Work } from "./shared/migrationFlow";
import {
  IconAlertTriangle,
  IconCheck,
  IconClose,
  IconExport,
  IconRestore,
  IconSettings,
  IconSync,
} from "./shared/icons";
import { agentLogos, agentName } from "./shared/agents";
import { desktop } from "./tauri/native";
import type { BundleDrag } from "./tauri/protocol";

const brandMark = new URL("../docs/brand/threadtote-mark.png", import.meta.url).href;
const RestoreView = lazy(() => import("./restore/RestoreView").then(module => ({ default: module.RestoreView })));
const SyncView = lazy(() => import("./sync/SyncView").then(module => ({ default: module.SyncView })));

const theme = createTheme({
  primaryColor: "blue",
  primaryShade: { light: 6, dark: 5 },
  defaultRadius: 6,
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  fontFamilyMonospace:
    'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

type View = "export" | "restore" | "sync";
type Operation = { kind: "picker" } | { kind: "work"; label: string };

export function App() {
  const { t, errorText } = useLanguage();

  const [view, setView] = useState<View>("export");
  const [dialog, setDialog] = useState<"settings" | "settings-keys" | "receiving-keys">();
  const update = useDesktopUpdate();
  const updateNotice = update.state.phase === "ready" && update.state.status?.status === "available"
    ? t("New version {0}", update.state.status.version)
    : update.state.phase === "restart_required" ? t("Update installed. Restart to finish.") : undefined;

  const [generatedRecipient, setGeneratedRecipient] = useState("");
  const [generatedIdentity, setGeneratedIdentity] = useState("");

  const [source, setSource] = useState<MigrationSource>({ identity: "" });
  const [incomingBundle, setIncomingBundle] = useState<string>();
  const [codexBin, setCodexBin] = useState<string>();
  const [operation, setOperation] = useState<Operation>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  const busy = operation?.kind === "work" ? operation.label : undefined;
  const hasWork = operation !== undefined;
  const disabled = hasWork || incomingBundle !== undefined;

  const working = useRef(false);
  const work: Work = async (label, task, options) => {
    if (working.current) return;
    working.current = true;
    setNotice(undefined);
    setOperation(options?.isPicker ? { kind: "picker" } : { kind: "work", label });
    try {
      await task();
    } catch (error) {
      const message = errorText(error instanceof Error ? error.message : String(error));
      if (options?.onError) options.onError(message);
      else setNotice({ text: message, error: true });
    } finally {
      working.current = false;
      setOperation(undefined);
    }
  };

  const sync = useSyncFlow({ source, work, codexBin });
  const restore = useRestoreFlow({
    source, work, codexBin, rememberSyncDestination: sync.rememberDestination,
    notify: text => setNotice({ text }),
  });

  const { viewProps: exportViewProps, includedAgents, toggleAgent } = useExportFlow({
    disabled,
    work,
    onEmpty: () => setView(previous => previous === "export" ? "restore" : previous),
  });

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || disabled) return;
      if (dialog) return;
      const target = event.target as HTMLElement | null;
      const editing = target?.matches("input, textarea, select, [contenteditable='true']");
      if (event.key === "1") {
        event.preventDefault();
        setView("export");
        setNotice(undefined);
      } else if (event.key === "2") {
        event.preventDefault();
        setView("restore");
        setNotice(undefined);
      } else if (event.key === "3") {
        event.preventDefault();
        setView("sync");
        setNotice(undefined);
      } else if (event.key.toLowerCase() === "f" && view === "export") {
        const search = document.querySelector<HTMLInputElement>("#export-search");
        if (search) {
          event.preventDefault();
          search.focus();
          search.select();
        }
      } else if (event.key.toLowerCase() === "r" && view === "export" && !editing && !exportViewProps.exportPreview) {
        event.preventDefault();
        exportViewProps.onScan();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled, dialog, view, exportViewProps]);

  const reportHandoffError = useEffectEvent((error: unknown) => {
    setNotice({ text: errorText(String(error)), error: true });
  });

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    let requested = 0;
    let received = 0;

    async function receiveBundle() {
      if (!active) return;
      const request = ++requested;
      try {
        const path = await desktop.takeOpenedBundle();
        if (path && active && request > received) {
          received = request;
          setIncomingBundle(path);
        }
      } catch (error) {
        if (active && request > received) reportHandoffError(error);
      }
    }

    void desktop.onBundleOpened(() => void receiveBundle()).then(stop => {
      if (!active) return stop();
      unlisten = stop;
      // Read the pending path after subscribing to cover launches before the webview is ready.
      void receiveBundle();
    }).catch(error => {
      if (active) reportHandoffError(error);
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  async function readBundle(path: string) {
    const encrypted = await desktop.bundleEncrypted(path);
    setSource(previous => ({ ...previous, bundle: { path, encrypted } }));
  }

  const openHandedOffBundle = useEffectEvent((path: string) => {
    void work(t("Checking the bundle…"), async () => {
      setIncomingBundle(undefined);
      setView("restore");
      setDialog(undefined);
      restore.resetForHandoff();
      setSource({ identity: "" });
      await readBundle(path);
    });
  });

  useEffect(() => {
    if (incomingBundle && !hasWork) openHandedOffBundle(incomingBundle);
  }, [incomingBundle, hasWork]);

  const [draggingBundle, setDraggingBundle] = useState(false);
  const handleBundleDrag = useEffectEvent((event: BundleDrag) => {
    if (event.type === "leave") {
      setDraggingBundle(false);
      return;
    }
    if (view !== "restore" || dialog || disabled) return;
    const valid = event.paths.length === 1 && /\.(zip|age)$/i.test(event.paths[0] ?? "");
    setDraggingBundle(event.type === "enter" && valid);
    if (event.type === "drop") {
      if (valid) setIncomingBundle(event.paths[0]);
      else setNotice({ text: t("Drop one .zip or .age migration bundle."), error: true });
    }
  });

  useEffect(() => {
    if (view !== "restore" || dialog || disabled) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    void desktop.onBundleDrag(event => {
      if (active) handleBundleDrag(event);
    }).then(stop => {
      if (active) unlisten = stop;
      else stop();
    }).catch(error => {
      if (active) reportHandoffError(error);
    });
    return () => {
      active = false;
      unlisten?.();
      setDraggingBundle(false);
    };
  }, [view, dialog, disabled]);

  function pickBundle() {
    return work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("bundle");
      if (!path) return;
      setSource(previous => ({ identity: previous.identity }));
      await readBundle(path);
    }, { isPicker: true });
  }

  function pickIdentity() {
    return work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("identity");
      if (path) setSource(previous => ({ ...previous, identity: path }));
    }, { isPicker: true });
  }

  function pickCodexCli() {
    return work(t("Waiting for Codex CLI selection…"), async () => {
      const path = await desktop.pick("codex");
      if (path) setCodexBin(path);
    }, { isPicker: true });
  }

  function navigate(next: View) {
    setView(next);
    setNotice(undefined);
  }

  const migrationControls = {
    disabled,
    onPickBundle: () => void pickBundle(),
    onPickIdentity: () => void pickIdentity(),
    onPickCodex: () => void pickCodexCli(),
    onOpenKeyModal: () => setDialog("receiving-keys"),
  };
  return (
    <div className="app-shell">
      <aside className="app-sidebar" aria-label={t("Main navigation")}>
        <div className="sidebar-brand">
          <img className="brand-mark" src={brandMark} alt="" width={24} height={24} />
          <span className="brand-title">ThreadTote</span>
        </div>

        <nav className="sidebar-nav" aria-label={t("Source agent")}>
          <div className="sidebar-label">{t("Providers")}</div>
          {exportAgents.map(agent => (
            <div className="sidebar-agent" key={agent}>
              {view === "export" && <Checkbox size="xs" checked={includedAgents.includes(agent)}
                aria-label={t("Include {0} in the bundle", agentName(agent))} disabled={disabled}
                onChange={() => toggleAgent(agent)} />}
              <button
                type="button"
                className="nav-item"
                data-active={view === "export" && exportViewProps.agent === agent || undefined}
                aria-pressed={view === "export" && exportViewProps.agent === agent}
                disabled={disabled}
                onClick={() => {
                  if (agent !== exportViewProps.agent) exportViewProps.onAgentChange(agent);
                  navigate("export");
                }}
              >
                <img className="agent-logo" src={agentLogos[agent]} alt="" width={16} height={16} />
                <span className="nav-item-label">{agentName(agent)}</span>
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="nav-item"
            aria-haspopup="dialog"
            disabled={disabled}
            aria-describedby={updateNotice ? "sidebar-update-notice" : undefined}
            onClick={() => setDialog("settings")}
          >
            <IconSettings size={15} />
            <span className="nav-item-label">{t("Settings")}</span>
            {updateNotice && <span className="update-indicator" aria-hidden="true" title={updateNotice} />}
          </button>
          {updateNotice && <VisuallyHidden id="sidebar-update-notice" role="status">{updateNotice}</VisuallyHidden>}
        </div>
      </aside>

      <main className="app-main" aria-busy={Boolean(busy)}>
        <nav className="migration-nav" aria-label={t("Migration modes")}>
          <button type="button" className="nav-item" aria-pressed={view === "export"}
            data-active={view === "export" || undefined} disabled={disabled} onClick={() => navigate("export")}>
            <IconExport size={15} />
            {t("Export")}
          </button>
          <button type="button" className="nav-item" aria-pressed={view !== "export"}
            data-active={view !== "export" || undefined} disabled={disabled} onClick={() => navigate("restore")}>
            <IconRestore size={15} />
            {t("Import")}
          </button>
          {view !== "export" && (
            <button type="button" className="nav-item migration-sync" aria-pressed={view === "sync"}
              data-active={view === "sync" || undefined} disabled={disabled} onClick={() => navigate("sync")}>
              <IconSync size={15} />
              {t("Sync sessions")}
            </button>
          )}
        </nav>
        {busy && (
          <div className="floating-status" role="status" aria-live="polite">
            <span className="spinner" aria-hidden="true" />
            <span>{busy}</span>
          </div>
        )}

        {notice && (
          <div
            className="floating-toast"
            data-tone={notice.error ? "error" : "success"}
            role={notice.error ? "alert" : "status"}
          >
            <span className="toast-icon">
              {notice.error ? (
                <IconAlertTriangle size={16} />
              ) : (
                <IconCheck size={16} />
              )}
            </span>
            <span className="toast-message">{notice.text}</span>
            <button
              type="button"
              className="toast-close"
              aria-label={t("Dismiss notification")}
              onClick={() => setNotice(undefined)}
            >
              <IconClose size={14} />
            </button>
          </div>
        )}

        <Suspense fallback={<p className="floating-status" role="status">{t("Loading workspace…")}</p>}>
          {view === "export" && <ExportView key={exportViewProps.agent} {...exportViewProps} onRestore={() => setView("restore")} />}
          {view === "restore" && <RestoreView {...restore.viewProps} {...migrationControls}
            dragging={draggingBundle}
            onRestoreAnother={() => {
              restore.resetForHandoff();
              setSource(previous => ({ identity: previous.identity }));
            }}
          />}
          {view === "sync" && <SyncView {...sync.viewProps} {...migrationControls} />}
        </Suspense>

        <SettingsModal
          opened={dialog === "settings"}
          onClose={() => setDialog(undefined)}
          onLanguageChange={() => setNotice(undefined)}
          onOpenKeys={() => setDialog("settings-keys")}
          disabled={disabled}
          updates={<UpdateControls disabled={disabled} work={work} update={update} />}
        />

        <KeyModal
          opened={dialog === "receiving-keys" || dialog === "settings-keys"}
          onClose={() => setDialog(dialog === "settings-keys" ? "settings" : undefined)}
          generatedRecipient={generatedRecipient}
          identityPath={generatedIdentity}
          disabled={disabled}
          onGenerate={() =>
            void work(t("Generating receiving keys…"), async () => {
              const key = await desktop.generateKey();
              if (key) {
                setSource(previous => ({ ...previous, identity: key.identity }));
                setGeneratedIdentity(key.identity);
                setGeneratedRecipient(key.recipient);
              }
            })
          }
        />
      </main>
    </div>
  );
}

export function DesktopApp() {
  return (
    <MantineProvider theme={theme} defaultColorScheme="auto">
      <LanguageProvider>
        <App />
      </LanguageProvider>
    </MantineProvider>
  );
}
