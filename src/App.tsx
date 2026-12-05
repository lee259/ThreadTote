import { LanguageProvider, useLanguage } from "./i18n/i18n";
import "./mantine.css";
import "./app.css";
import "./shared/flow.css";
import { MantineProvider, createTheme } from "@mantine/core";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";
import { ExportView } from "./export/ExportView";
import { useExportFlow } from "./export/useExportFlow";
import { KeyModal } from "./security/KeyModal";
import { useRestoreFlow } from "./restore/useRestoreFlow";
import { SettingsModal } from "./settings/SettingsModal";
import { useSyncFlow } from "./sync/useSyncFlow";
import { SidebarUpdate } from "./updates/SidebarUpdate";
import type { MigrationSource, Work } from "./shared/migrationFlow";
import {
  IconAlertTriangle,
  IconCheck,
  IconClose,
  IconExport,
  IconKey,
  IconRestore,
  IconSettings,
  IconSync,
} from "./shared/icons";
import { desktop } from "./tauri/native";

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
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  const { selectedCount, viewProps: exportViewProps } = useExportFlow({
    disabled,
    work,
    notify: text => setNotice({ text }),
  });

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || disabled) return;
      if (settingsOpen || keyModalOpen) return;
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
  }, [disabled, settingsOpen, keyModalOpen, view, exportViewProps]);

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
      setSettingsOpen(false);
      setKeyModalOpen(false);
      restore.resetForHandoff();
      setSource({ identity: "" });
      await readBundle(path);
    });
  });

  useEffect(() => {
    if (incomingBundle && !hasWork) openHandedOffBundle(incomingBundle);
  }, [incomingBundle, hasWork]);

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

  const migrationControls = {
    disabled,
    onPickBundle: () => void pickBundle(),
    onPickIdentity: () => void pickIdentity(),
    onPickCodex: () => void pickCodexCli(),
    onOpenKeyModal: () => setKeyModalOpen(true),
  };
  return (
    <div className="app-shell">
      <aside className="app-sidebar" aria-label={t("Main navigation")}>
        <div className="sidebar-brand">
          <img className="brand-mark" src={brandMark} alt="" width={24} height={24} />
          <span className="brand-title">ThreadTote</span>
        </div>

        <nav className="sidebar-nav" aria-label={t("Migration modes")}>
          <button
            type="button"
            className="nav-item"
            data-active={view === "export" || undefined}
            aria-pressed={view === "export"}
            disabled={disabled}
            onClick={() => {
              setView("export");
              setNotice(undefined);
            }}
          >
            <IconExport size={15} />
            <span className="nav-item-label">{t("Export workspace")}</span>
            {selectedCount > 0 && (
              <span className="nav-badge tabular">{selectedCount}</span>
            )}
          </button>

          <button
            type="button"
            className="nav-item"
            data-active={view === "restore" || undefined}
            aria-pressed={view === "restore"}
            disabled={disabled}
            onClick={() => {
              setView("restore");
              setNotice(undefined);
            }}
          >
            <IconRestore size={15} />
            <span className="nav-item-label">{t("Restore bundle")}</span>
          </button>

          <button
            type="button"
            className="nav-item"
            data-active={view === "sync" || undefined}
            aria-pressed={view === "sync"}
            disabled={disabled}
            onClick={() => {
              setView("sync");
              setNotice(undefined);
            }}
          >
            <IconSync size={15} />
            <span className="nav-item-label">{t("Sync sessions")}</span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="nav-item"
            aria-haspopup="dialog"
            disabled={disabled}
            onClick={() => setKeyModalOpen(true)}
          >
            <IconKey size={15} />
            <span className="nav-item-label">{t("Receiving keys")}</span>
            {generatedRecipient && (
              <span className="dot-indicator" title={t("Receiving keys generated")} />
            )}
          </button>
          <SidebarUpdate disabled={disabled} work={work} />
          <button
            type="button"
            className="nav-item"
            aria-haspopup="dialog"
            disabled={disabled}
            onClick={() => setSettingsOpen(true)}
          >
            <IconSettings size={15} />
            <span className="nav-item-label">{t("Settings")}</span>
          </button>
        </div>
      </aside>

      <main className="app-main" aria-busy={Boolean(busy)}>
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
          {view === "export" && <ExportView {...exportViewProps} />}
          {view === "restore" && <RestoreView {...restore.viewProps} {...migrationControls} />}
          {view === "sync" && <SyncView {...sync.viewProps} {...migrationControls} />}
        </Suspense>

        <SettingsModal
          opened={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          onLanguageChange={() => setNotice(undefined)}
        />

        <KeyModal
          opened={keyModalOpen}
          onClose={() => setKeyModalOpen(false)}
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
