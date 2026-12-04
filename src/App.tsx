import { LanguageProvider, useLanguage } from "./i18n/i18n";
import "@mantine/core/styles.css";
import "./app.css";
import { MantineProvider, createTheme } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { ExportView } from "./export/ExportView";
import { useExportFlow } from "./export/useExportFlow";
import { KeyModal } from "./security/KeyModal";
import { RestoreView } from "./restore/RestoreView";
import { SettingsModal } from "./settings/SettingsModal";
import { SyncView } from "./sync/SyncView";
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
import type {
  ConfigurationAction,
  ConfigurationPlan,
  MemoryVerification,
  RestoreReport,
  SessionVerification,
  SyncReport,
  ReconnectionCheck,
  RestoreHistory,
  SyncRollback,
  SyncOptions,
} from "./tauri/protocol";

const SYNC_DESTINATION_KEY = "agent-move.last-sync-destination";
const brandMark = new URL("../docs/brand/threadtote-mark.png", import.meta.url).href;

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

export function App() {
  const { t, errorText } = useLanguage();

  const [view, setView] = useState<View>("export");
  const [keyModalOpen, setKeyModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [generatedRecipient, setGeneratedRecipient] = useState("");
  const [generatedIdentity, setGeneratedIdentity] = useState("");

  const [paths, setPaths] = useState({ bundle: "", identity: "", destination: "", project: "" });
  const [bundleEncrypted, setBundleEncrypted] = useState(false);
  const [incomingBundle, setIncomingBundle] = useState<string>();
  const [restorePreview, setRestorePreview] = useState<RestoreReport>();
  const [restoreError, setRestoreError] = useState<string>();
  const restoreHeading = useRef<HTMLHeadingElement>(null);
  const [relinks, setRelinks] = useState<Record<string, string>>({});
  const [configuration, setConfiguration] = useState<ConfigurationPlan>();
  const [restored, setRestored] = useState<RestoreReport>();
  const [sessionCheck, setSessionCheck] = useState<SessionVerification>();
  const [sessionCheckError, setSessionCheckError] = useState<{ report: RestoreReport; message: string }>();
  const [memoryCheck, setMemoryCheck] = useState<MemoryVerification>();
  const [reconnection, setReconnection] = useState<ReconnectionCheck>();

  const [syncDestination, setSyncDestination] = useState(
    () => window.localStorage.getItem(SYNC_DESTINATION_KEY) ?? "",
  );
  const [syncPreview, setSyncPreview] = useState<SyncReport>();
  const [syncResult, setSyncResult] = useState<SyncReport>();
  const [syncError, setSyncError] = useState<string>();
  const [syncWorkspaces, setSyncWorkspaces] = useState<RestoreReport["workspaces"]>();
  const [syncOptions, setSyncOptions] = useState<SyncOptions>({ mergeConfiguration: false });
  const [history, setHistory] = useState<RestoreHistory>();
  const [rollback, setRollback] = useState<SyncRollback>();
  const syncHeading = useRef<HTMLHeadingElement>(null);

  const [codexBin, setCodexBin] = useState<string>();
  const [busy, setBusy] = useState("");
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  const disabled = Boolean(busy || picking);

  async function work(
    label: string,
    task: () => Promise<void>,
    options?: { onError?: (message: string) => void; isPicker?: boolean },
  ) {
    setNotice(undefined);
    if (options?.isPicker) {
      setPicking(true);
    } else {
      setBusy(label);
    }
    try {
      await task();
    } catch (error) {
      const message = errorText(error instanceof Error ? error.message : String(error));
      if (options?.onError) options.onError(message);
      else setNotice({ text: message, error: true });
    } finally {
      if (options?.isPicker) {
        setPicking(false);
      } else {
        setBusy("");
      }
    }
  }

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
        const search = document.querySelector<HTMLInputElement>(".export-search-input input");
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

  useEffect(() => {
    syncHeading.current?.focus({ preventScroll: true });
    syncHeading.current?.scrollIntoView?.({ block: "start" });
  }, [syncPreview, syncResult, syncError]);

  useEffect(() => {
    restoreHeading.current?.focus({ preventScroll: true });
    restoreHeading.current?.scrollIntoView?.({ block: "start" });
  }, [restorePreview, restored, restoreError]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    async function receiveBundle() {
      if (!active) return;
      try {
        const path = await desktop.takeOpenedBundle();
        if (path && active) setIncomingBundle(path);
      } catch (error) {
        if (active) setNotice({ text: errorText(String(error)), error: true });
      }
    }

    void desktop.onBundleOpened(() => void receiveBundle()).then(stop => {
      if (!active) return stop();
      unlisten = stop;
      // Read the pending path after subscribing to cover launches before the webview is ready.
      void receiveBundle();
    }).catch(error => {
      if (active) setNotice({ text: errorText(String(error)), error: true });
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!incomingBundle || disabled) return;
    setIncomingBundle(undefined);
    setView("restore");
    setSettingsOpen(false);
    setKeyModalOpen(false);
    setPaths({ bundle: "", identity: "", destination: "", project: "" });
    void work(t("Checking the bundle…"), () => loadBundle(incomingBundle));
  }, [incomingBundle, disabled]);

  function setRestorePath(key: keyof typeof paths, value: string) {
    setPaths(previous => ({ ...previous, ...(key === "bundle" ? { project: "" } : {}), [key]: value }));
    if (key === "bundle") setRelinks({});
    setConfiguration(undefined);
    setRestorePreview(undefined);
    setRestoreError(undefined);
    setRestored(undefined);
    setSessionCheck(undefined);
    setMemoryCheck(undefined);
    setReconnection(undefined);
    setSyncPreview(undefined);
    setSyncResult(undefined);
    setSyncError(undefined);
  }

  async function previewRestore(links: Record<string, string>) {
    const identity = bundleEncrypted ? paths.identity : undefined;
    setRestored(undefined);
    setSessionCheck(undefined);
    setMemoryCheck(undefined);
    setReconnection(undefined);
    setConfiguration(undefined);
    setRestorePreview(undefined);
    setRestoreError(undefined);
    const args = [paths.bundle, identity, paths.destination] as const;
    setRestorePreview(await (paths.project
      ? desktop.restore(...args, undefined, links, paths.project)
      : Object.keys(links).length ? desktop.restore(...args, undefined, links)
      : desktop.restore(...args)));
  }

  function manageConfiguration(action: ConfigurationAction, plan?: string) {
    return work(t("Checking Codex configuration…"), async () => {
      if (!restored) return;
      setConfiguration(undefined);
      const result = await desktop.manageConfiguration(restored.destination, action, plan);
      if (plan) setNotice({ text: t("Configuration files changed: {0}", result.changed.length) });
      else setConfiguration(result);
    });
  }

  function rememberSyncDestination(path: string) {
    setSyncDestination(path);
    window.localStorage.setItem(SYNC_DESTINATION_KEY, path);
  }

  async function loadBundle(path: string) {
    setRestorePath("bundle", "");
    setBundleEncrypted(false);
    setBundleEncrypted(await desktop.bundleEncrypted(path));
    setRestorePath("bundle", path);
  }

  function pickRestorePath(
    key: keyof typeof paths,
    mode: "restore" | "sync",
  ) {
    return work(
      t("Waiting for a location…"),
      async () => {
        const pickKind =
          mode === "sync" && key === "destination" ? "syncDestination" : key;
        const path = await desktop.pick(pickKind);
        if (!path) return;

        if (mode === "sync" && key === "destination") {
          setSyncDestination(path);
          setSyncPreview(undefined);
          setSyncResult(undefined);
          setSyncError(undefined);
          return;
        }
        if (key === "bundle") {
          await loadBundle(path);
          return;
        }
        setRestorePath(key, path);
      },
      { isPicker: true },
    );
  }

  function pickCodexCli() {
    return work(
      t("Waiting for Codex CLI selection…"),
      async () => {
        const path = await desktop.pick("codex");
        if (path) setCodexBin(path);
      },
      { isPicker: true },
    );
  }

  useEffect(() => {
    let current = true;
    setSyncWorkspaces(undefined);
    setSyncOptions({ mergeConfiguration: false });
    setHistory(undefined);
    setRollback(undefined);
    if (syncDestination) {
      void Promise.resolve().then(() => desktop.loadRestoreReport(syncDestination)).then(report => {
        if (current) setSyncWorkspaces(report?.workspaces);
      }).catch(() => {});
    }
    return () => { current = false; };
  }, [syncDestination]);

  function updateSyncOptions(options: SyncOptions) {
    setSyncOptions(options);
    setSyncPreview(undefined);
    setSyncResult(undefined);
    setSyncError(undefined);
  }

  function previewRollback(operation: string, plan?: string) {
    return work(t("Checking sync rollback…"), async () => {
      setRollback(undefined);
      const result = await desktop.rollbackSync(syncDestination, operation, plan);
      setRollback(result);
      if (plan) {
        setSyncPreview(undefined);
        setSyncResult(undefined);
        setSyncError(undefined);
        setHistory(await desktop.restoreHistory(syncDestination));
      }
    });
  }

  function previewSync() {
    return work(
      t("Checking the bundle…"),
      async () => {
        setSyncPreview(undefined);
        setSyncResult(undefined);
        setSyncError(undefined);
        const args = [paths.bundle, bundleEncrypted ? paths.identity : undefined, syncDestination] as const;
        const scoped = syncOptions.workspace !== undefined || syncOptions.mergeConfiguration;
        const report = await (scoped
          ? desktop.syncSessions(...args, undefined, undefined, syncOptions)
          : desktop.syncSessions(...args));
        setSyncPreview(report);
        rememberSyncDestination(syncDestination);
      },
      { onError: setSyncError },
    );
  }

  function applySync() {
    if (!syncPreview) return;
    const writable = syncPreview.sessions.some(
      item => item.action === "new" || item.action === "fast_forward",
    ) || syncPreview.configuration?.some(item => item.status === "create");
    return work(
      writable ? t("Syncing and verifying sessions…") : t("Verifying existing sessions…"),
      async () => {
        const planId = syncPreview.plan_id;
        setSyncPreview(undefined);
        const args = [paths.bundle, bundleEncrypted ? paths.identity : undefined, syncDestination, planId, codexBin] as const;
        const scoped = syncOptions.workspace !== undefined || syncOptions.mergeConfiguration;
        setSyncResult(await (scoped ? desktop.syncSessions(...args, syncOptions) : desktop.syncSessions(...args)));
        setRollback(undefined);
        if (history) setHistory(await desktop.restoreHistory(syncDestination));
      },
      { onError: setSyncError },
    );
  }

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

        {view === "export" && <ExportView {...exportViewProps} />}

        {view === "restore" && (
          <RestoreView
            paths={paths}
            bundleEncrypted={bundleEncrypted}
            restorePreview={restorePreview}
            restoreError={restoreError}
            restoreHeading={restoreHeading}
            restored={restored}
            configuration={configuration}
            sessionCheck={sessionCheck}
            sessionCheckError={sessionCheckError?.report === restored ? sessionCheckError?.message : undefined}
            memoryCheck={memoryCheck}
            reconnection={reconnection}
            onCheckReconnection={() => void work(t("Checking Codex dependencies…"), async () => {
              if (restored) setReconnection(await desktop.checkReconnection(restored.destination));
            })}
            codexBin={codexBin}
            disabled={disabled}
            onPickBundle={() => void pickRestorePath("bundle", "restore")}
            onPickDestination={() => void pickRestorePath("destination", "restore")}
            onPickProject={() => void pickRestorePath("project", "restore")}
            onClearProject={() => setRestorePath("project", "")}
            onPickIdentity={() => void pickRestorePath("identity", "restore")}
            onPickCodex={() => void pickCodexCli()}
            onOpenKeyModal={() => setKeyModalOpen(true)}
            onOpenRestoreFolder={() => void work(t("Waiting for a location…"), async () => {
              const folder = await desktop.pick("syncDestination");
              if (!folder) return;
              const report = await desktop.loadRestoreReport(folder);
              setRestorePreview(undefined);
              setRestoreError(undefined);
              setSessionCheck(undefined);
              setMemoryCheck(undefined);
              setReconnection(undefined);
              setConfiguration(undefined);
              setRestored(report);
              rememberSyncDestination(report.destination);
            }, { isPicker: true })}
            onPreview={() => void work(t("Checking the bundle…"), () => previewRestore(relinks), { onError: setRestoreError })}
            onRelink={source => void work(t("Waiting for a location…"), async () => {
              const path = await desktop.pick("reference");
              if (!path) return;
              const updated = { ...relinks, [source]: path };
              await previewRestore(updated);
              setRelinks(updated);
            }, { isPicker: true })}
            onConfiguration={(action, plan) => void manageConfiguration(action, plan)}
            onConfirm={() =>
              void work(t("Restoring the workspace…"), async () => {
                if (!restorePreview) return;
                setRestorePreview(undefined);
                const args = [paths.bundle, bundleEncrypted ? paths.identity : undefined, paths.destination, restorePreview.plan_id] as const;
                const result = await (paths.project
                  ? desktop.restore(...args, relinks, paths.project)
                  : Object.keys(relinks).length ? desktop.restore(...args, relinks) : desktop.restore(...args));
                setConfiguration(undefined);
                setRestored(result);
                setSessionCheck(undefined);
                setMemoryCheck(undefined);
                setReconnection(undefined);
                rememberSyncDestination(result.destination);
              }, { onError: setRestoreError })
            }
            onOpenProject={index =>
              void work(t("Opening the project folder…"), async () => {
                if (!restored) return;
                if (index) await desktop.openRestoredProject(restored.destination, index);
                else await desktop.openRestoredProject(restored.destination);
              })
            }
            onVerify={() =>
              void work(t("Reading session history with Codex…"), async () => {
                if (!restored) return;
                setSessionCheck(undefined);
                setSessionCheckError(undefined);
                setSessionCheck(
                  await desktop.verifyRestoredSessions(restored.destination, codexBin),
                );
              }, { onError: message => {
                if (restored) setSessionCheckError({ report: restored, message });
              } })
            }
            onVerifyMemories={() =>
              void work(t("Checking memory summaries with Codex…"), async () => {
                if (!restored) return;
                setMemoryCheck(undefined);
                setMemoryCheck(await desktop.verifyRestoredMemories(restored.destination, codexBin));
              })
            }
            onReset={() => {
              setConfiguration(undefined);
              setRestorePreview(undefined);
              setRestoreError(undefined);
              setRestored(undefined);
              setSessionCheck(undefined);
              setMemoryCheck(undefined);
              setReconnection(undefined);
            }}
          />
        )}

        {view === "sync" && (
          <SyncView
            bundlePath={paths.bundle}
            bundleEncrypted={bundleEncrypted}
            identityPath={paths.identity}
            syncDestination={syncDestination}
            syncPreview={syncPreview}
            syncResult={syncResult}
            syncError={syncError}
            workspaces={syncWorkspaces}
            options={syncOptions}
            onOptionsChange={updateSyncOptions}
            history={history}
            rollback={rollback}
            onHistory={() => void work(t("Reading restore history…"), async () => setHistory(await desktop.restoreHistory(syncDestination)))}
            onRollback={(operation, plan) => void previewRollback(operation, plan)}
            codexBin={codexBin}
            syncHeading={syncHeading}
            disabled={disabled}
            onPickBundle={() => void pickRestorePath("bundle", "sync")}
            onPickDestination={() => void pickRestorePath("destination", "sync")}
            onPickIdentity={() => void pickRestorePath("identity", "sync")}
            onPickCodex={() => void pickCodexCli()}
            onOpenKeyModal={() => setKeyModalOpen(true)}
            onPreview={() => void previewSync()}
            onApply={() => void applySync()}
          />
        )}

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
                setRestorePath("identity", key.identity);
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
