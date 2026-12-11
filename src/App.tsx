import { LanguageProvider, useLanguage } from "./i18n/i18n";
import "./mantine.css";
import "./app.css";
import "./shared/flow.css";
import { MantineProvider, VisuallyHidden, createTheme } from "@mantine/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ExportView } from "./export/ExportView";
import { useExportFlow } from "./export/useExportFlow";
import { RestoreView } from "./restore/RestoreView";
import { KeyModal } from "./security/KeyModal";
import { useRestoreFlow } from "./restore/useRestoreFlow";
import { SettingsView, type SettingsSection } from "./settings/SettingsView";
import { AutoSyncWorkbench } from "./sync/AutoSyncWorkbench";
import { SyncView } from "./sync/SyncView";
import { useSyncFlow } from "./sync/useSyncFlow";
import { UpdateBanner } from "./updates/UpdateBanner";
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
import { desktop } from "./tauri/native";
import type { AutoSyncReport, BundleDrag, MenuAction } from "./tauri/protocol";

const theme = createTheme({
  primaryColor: "blue",
  primaryShade: { light: 6, dark: 5 },
  defaultRadius: 6,
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  fontFamilyMonospace:
    'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

type View = "export" | "restore" | "sync" | "auto-sync";
type Operation = { kind: "picker" } | { kind: "work"; label: string; allowNavigation?: boolean; onCancel?: () => void };

export function App() {
  const { language, t, errorText } = useLanguage();

  const [view, setView] = useState<View>("export");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"settings-keys" | "receiving-keys">();
  const update = useDesktopUpdate();
  const updateNotice = update.state.phase === "ready" && update.state.status?.status === "available"
    ? t("New version {0}", update.state.status.version)
    : update.state.phase === "restart_required" ? t("Update installed. Restart to finish.") : undefined;

  const [generatedRecipient, setGeneratedRecipient] = useState("");
  const [generatedIdentity, setGeneratedIdentity] = useState("");

  const [source, setSource] = useState<MigrationSource>({ identity: "" });
  const [incomingBundle, setIncomingBundle] = useState<{ path: string; target: "restore" | "sync" }>();
  const [codexBin, setCodexBin] = useState<string>();
  const [operation, setOperation] = useState<Operation>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [toastPaused, setToastPaused] = useState(false);
  const [autoSyncConfigVersion, setAutoSyncConfigVersion] = useState(0);

  function clearNotice() {
    setToastPaused(false);
    setNotice(undefined);
  }

  const busy = operation?.kind === "work" ? operation.label : undefined;
  const hasWork = operation !== undefined;
  const disabled = hasWork || incomingBundle !== undefined;
  const navigationDisabled = incomingBundle !== undefined || (hasWork && !(operation.kind === "work" && operation.allowNavigation));

  const working = useRef(false);
  const workSeq = useRef(0);
  const cancelActiveWork = () => {
    if (operation?.kind !== "work" || !operation.onCancel) return;
    workSeq.current += 1;
    working.current = false;
    const cancel = operation.onCancel;
    setOperation(undefined);
    setDelayedBusy(undefined);
    cancel();
  };
  const work: Work = async (label, task, options) => {
    if (working.current) return;
    working.current = true;
    const seq = ++workSeq.current;
    clearNotice();
    setOperation(options?.isPicker ? { kind: "picker" } : { kind: "work", label, allowNavigation: options?.allowNavigation, onCancel: options?.onCancel });
    try {
      await task();
    } catch (error) {
      if (workSeq.current !== seq) return;
      const message = errorText(error instanceof Error ? error.message : String(error));
      if (options?.onError) options.onError(message);
      else setNotice({ text: message, error: true });
    } finally {
      if (workSeq.current === seq) {
        working.current = false;
        setOperation(undefined);
      }
    }
  };

  const sync = useSyncFlow({ source, work, codexBin });
  const restore = useRestoreFlow({
    source, work, codexBin, rememberSyncDestination: sync.rememberDestination,
    notify: text => setNotice({ text }),
  });

  const exportViewProps = useExportFlow({
    disabled,
    work,
    onEmpty: () => setView(previous => previous === "export" ? "restore" : previous),
    notify: (text, error) => setNotice({ text, error }),
  });

  const suppressFloatingStatus = ((view === "export" || view === "auto-sync") && (exportViewProps.scanning || (view === "export" && (exportViewProps.preparingPreview || exportViewProps.saving || exportViewProps.syncingRemote))))
    || (view === "restore" && Boolean(restore.viewProps.restoreOperation))
    || settingsOpen;
  const [delayedBusy, setDelayedBusy] = useState<string>();

  useEffect(() => {
    if (!busy || suppressFloatingStatus) {
      setDelayedBusy(undefined);
      return;
    }
    const timer = window.setTimeout(() => setDelayedBusy(busy), 180);
    return () => window.clearTimeout(timer);
  }, [busy, suppressFloatingStatus]);

  useEffect(() => {
    if (!notice || notice.error || toastPaused) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [notice, toastPaused]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && operation?.kind === "work" && operation.onCancel) {
        event.preventDefault();
        cancelActiveWork();
        return;
      }
      if (event.key === "Escape" && settingsOpen && !dialog && !disabled) {
        event.preventDefault();
        closeSettings();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (dialog || settingsOpen) return;
      const target = event.target;
      const editing = target instanceof HTMLElement && target.matches("input, textarea, select, [contenteditable='true']");
      if (event.key === "1" && !navigationDisabled) {
        event.preventDefault();
        navigate("auto-sync");
      } else if (event.key === "2" && !navigationDisabled) {
        event.preventDefault();
        navigate("export");
      } else if (event.key === "3" && !navigationDisabled) {
        event.preventDefault();
        navigate("restore");
      } else if (disabled) {
        return;
      } else if (event.key === ",") {
        event.preventDefault();
        openSettings();
      } else if (event.key.toLowerCase() === "f" && view === "export" && !exportViewProps.exportPreview && !exportViewProps.savedPath) {
        const search = document.querySelector<HTMLInputElement>("#bundle-scope-search");
        if (search) {
          event.preventDefault();
          search.focus();
          search.select();
        }
      } else if (event.key.toLowerCase() === "r" && !editing &&
        view === "export" && !exportViewProps.exportPreview) {
        event.preventDefault();
        exportViewProps.onScan();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled, navigationDisabled, dialog, settingsOpen, view, exportViewProps, operation]);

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
          setIncomingBundle({ path, target: "restore" });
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

  useEffect(() => {
    void desktop.syncMenuLanguage(language).catch(() => {});
  }, [language]);

  const reportAutoSyncAttention = useEffectEvent((report: AutoSyncReport) => {
    const text = [
      report.conflicts.length ? t("Auto-sync finished with {0} conflicts (local files preserved).", report.conflicts.length) : undefined,
      report.pull_issues?.length ? t("{0} incoming items need attention", report.pull_issues.length) : undefined,
      report.recording_error ? t("Sync records could not be saved") : undefined,
    ].filter(Boolean).join(" · ");
    if (!text) return;
    setNotice({
      text,
      error: true,
    });
  });

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncConfig?.()?.then(res => {
      if (!active || !res?.config?.enabled) return;
      const hasDest = res.config.transport.kind === "git"
        ? res.config.transport.repo_url.trim().length > 0
        : res.config.transport.path.trim().length > 0;
      if (hasDest) {
        setView(prev => prev === "export" ? "auto-sync" : prev);
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    void desktop.onAutoSyncCompleted?.(report => {
      reportAutoSyncAttention(report);
    })?.then(unlisten => {
      if (active) {
        dispose = unlisten;
      } else {
        unlisten();
      }
    }).catch(() => {});
    return () => {
      active = false;
      dispose?.();
    };
  }, []);

  const handleMenuAction = useEffectEvent((action: MenuAction) => {
    if (disabled) return;
    if (action === "settings") {
      openSettings("general");
      return;
    }
    if (action === "auto-sync-settings") {
      openSettings("auto-sync");
      return;
    }
    if (action === "receiving-keys") {
      setDialog("receiving-keys");
      return;
    }
    if (action === "check-update") {
      openSettings();
      void update.check();
      return;
    }
    if (action === "open-bundle") {
      setDialog(undefined);
      void work(t("Waiting for a location…"), async () => {
        const path = await desktop.pick("bundle");
        if (path) {
          await changeBundle(path);
          if (view !== "sync") setView("restore");
        }
      }, { isPicker: true });
      return;
    }
    if (action === "open-restore-folder") {
      setDialog(undefined);
      navigate("restore");
      restore.viewProps.onOpenRestoreFolder();
      return;
    }
    if (action === "view-export") {
      setDialog(undefined);
      navigate("export");
      return;
    }
    if (action === "view-import") {
      setDialog(undefined);
      navigate("restore");
      return;
    }
    if (action === "view-sync") {
      setDialog(undefined);
      navigate("sync");
      return;
    }
    if (action === "rescan") {
      setDialog(undefined);
      navigate("export");
      if (!exportViewProps.exportPreview) exportViewProps.onScan();
      return;
    }
    if (action === "find") {
      setDialog(undefined);
      if (view !== "export") navigate("export");
      window.setTimeout(() => {
        const search = document.querySelector<HTMLInputElement>("#bundle-scope-search");
        if (search) {
          search.focus();
          search.select();
        }
      }, 0);
    }
  });

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void desktop.onMenuAction(action => {
      if (active) handleMenuAction(action);
    }).then(stop => {
      if (active) unlisten = stop;
      else stop();
    }).catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  async function changeBundle(path: string) {
    const encrypted = await desktop.bundleEncrypted(path);
    restore.resetInputs();
    setSource({ identity: "", bundle: { path, encrypted } });
  }

  const openHandedOffBundle = useEffectEvent((incoming: { path: string; target: "restore" | "sync" }) => {
    void work(t("Checking the bundle…"), async () => {
      setIncomingBundle(undefined);
      await changeBundle(incoming.path);
      setView(incoming.target);
      setDialog(undefined);
    });
  });

  useEffect(() => {
    if (incomingBundle && !hasWork) openHandedOffBundle(incomingBundle);
  }, [incomingBundle, hasWork]);

  const [draggingBundle, setDraggingBundle] = useState(false);
  const canDropBundle = !dialog && !settingsOpen && !disabled;
  const handleBundleDrag = useEffectEvent((event: BundleDrag) => {
    if (event.type === "leave") {
      setDraggingBundle(false);
      return;
    }
    if (!canDropBundle) return;
    const valid = event.paths.length === 1 && /\.(zip|age)$/i.test(event.paths[0] ?? "");
    setDraggingBundle(event.type === "enter" && valid);
    if (event.type === "drop") {
      if (valid) setIncomingBundle({ path: event.paths[0]!, target: view === "sync" ? "sync" : "restore" });
      else setNotice({ text: t("Drop one .zip or .age migration bundle."), error: true });
    }
  });

  useEffect(() => {
    if (!canDropBundle) return;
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
  }, [canDropBundle]);

  function pickBundle() {
    return work(t("Waiting for a location…"), async () => {
      const path = await desktop.pick("bundle");
      if (path) await changeBundle(path);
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
    setSettingsOpen(false);
    setView(next);
    clearNotice();
  }

  function openSettings(section: SettingsSection = "general") {
    setSettingsSection(section);
    setSettingsOpen(true);
    setDialog(undefined);
  }

  function closeSettings() {
    setSettingsOpen(false);
    window.setTimeout(() => settingsButtonRef.current?.focus(), 0);
  }

  const migrationControls = {
    disabled,
    onPickBundle: () => void pickBundle(),
    onPickIdentity: () => void pickIdentity(),
    onPickCodex: () => void pickCodexCli(),
    onOpenKeyModal: () => setDialog("receiving-keys"),
  };
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const settingsButton = (
    <>
      <button
        ref={settingsButtonRef}
        type="button"
        className="nav-item migration-settings"
        aria-label={t("Settings")}
        title={t("Settings")}
        aria-pressed={settingsOpen}
        data-active={settingsOpen || undefined}
        aria-describedby={updateNotice ? "update-notice" : undefined}
        disabled={disabled}
        onClick={() => settingsOpen ? closeSettings() : openSettings()}
      >
        <IconSettings size={15} />
        {updateNotice && <span className="migration-update-dot" aria-hidden="true" />}
      </button>
      {updateNotice && <VisuallyHidden id="update-notice" role="status">{updateNotice}</VisuallyHidden>}
    </>
  );
  const modeNav = (
    <div className="sidebar-chrome" data-platform={isMac ? "macos" : "desktop"}>
      {isMac && (
        <div className="sidebar-brand-bar" data-tauri-drag-region>
          {settingsButton}
        </div>
      )}
      <div className="sidebar-mode-nav">
        <nav
          className="migration-tabs"
          data-mode={view === "auto-sync" ? "auto-sync" : view === "export" ? "export" : "import"}
          aria-label={t("Migration modes")}
        >
          <button type="button" className="nav-item" aria-pressed={view === "auto-sync"}
            data-active={view === "auto-sync" || undefined} disabled={navigationDisabled} onClick={() => navigate("auto-sync")}>
            <IconSync size={13} />
            {t("Sync")}
          </button>
          <button type="button" className="nav-item" aria-pressed={view === "export"}
            data-active={view === "export" || undefined} disabled={navigationDisabled} onClick={() => navigate("export")}>
            <IconExport size={13} />
            {t("Export")}
          </button>
          <button type="button" className="nav-item" aria-pressed={view === "restore" || view === "sync"}
            data-active={view === "restore" || view === "sync" || undefined} disabled={navigationDisabled} onClick={() => navigate("restore")}>
            <IconRestore size={13} />
            {t("Import")}
          </button>
        </nav>
        {!isMac && settingsButton}
      </div>
      {!settingsOpen && (
        <UpdateBanner
          disabled={disabled}
          update={update}
          onOpenSettings={() => openSettings()}
          onRestart={() => void work(t("Restarting ThreadTote…"), update.restart)}
        />
      )}
    </div>
  );

  return (
    <div className="app-shell">
      <main className="app-main" aria-busy={Boolean(busy && !suppressFloatingStatus)}>
        {delayedBusy && !suppressFloatingStatus && (
          <div className="floating-status" role="status" aria-live="polite">
            <div className="floating-status-row">
              <span className="spinner" aria-hidden="true" />
              <span className="floating-status-text">{delayedBusy}</span>
              {operation?.kind === "work" && operation.onCancel && (
                <button
                  type="button"
                  className="floating-status-cancel"
                  onClick={cancelActiveWork}
                >
                  {t("Cancel")}
                </button>
              )}
            </div>
          </div>
        )}

        {notice && (
          <div
            className="floating-toast"
            data-tone={notice.error ? "error" : "success"}
            role={notice.error ? "alert" : "status"}
            onMouseEnter={() => setToastPaused(true)}
            onMouseLeave={() => setToastPaused(false)}
            onFocus={() => setToastPaused(true)}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setToastPaused(false);
            }}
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
              onClick={clearNotice}
            >
              <IconClose size={14} />
            </button>
          </div>
        )}

        {draggingBundle && view !== "restore" && view !== "sync" && (
          <div className="bundle-drop-overlay" role="status" aria-live="polite">
            <div className="bundle-drop-card">
              <IconRestore size={20} />
              <div>
                <strong>{t("Drop a migration bundle here")}</strong>
                <span>{t("Select a .zip or .age migration bundle")}</span>
              </div>
            </div>
          </div>
        )}

        {view === "export" && <ExportView
          {...exportViewProps}
          onCancelTask={cancelActiveWork}
          modeNav={modeNav}
          onRestore={bundlePath => {
            if (!bundlePath) {
              navigate("restore");
              return;
            }
            void work(t("Checking the bundle…"), async () => {
              await changeBundle(bundlePath);
              setView("restore");
            });
          }}
        />}
        {view === "restore" && <RestoreView {...restore.viewProps} {...migrationControls}
          modeNav={modeNav}
          dragging={draggingBundle}
          onOpenSync={() => navigate("sync")}
          onRestoreAnother={() => {
            restore.resetInputs();
            setSource({ identity: "" });
          }}
        />}
        {view === "sync" && <SyncView {...sync.viewProps} {...migrationControls}
          modeNav={modeNav}
          dragging={draggingBundle}
          onBackToRestore={() => navigate("restore")}
          onOpenRestoreFolder={() => {
            navigate("restore");
            restore.viewProps.onOpenRestoreFolder();
          }}
        />}
        <AutoSyncWorkbench
          active={view === "auto-sync"}
          configVersion={autoSyncConfigVersion}
          modeNav={modeNav}
          disabled={disabled}
          agentScopes={exportViewProps.agentScopes}
          includedAgents={exportViewProps.includedAgents}
          scanning={exportViewProps.scanning}
          onScan={exportViewProps.onScan}
          onPreviewItem={exportViewProps.onPreviewItem}
          onOpenSyncSettings={() => openSettings("auto-sync")}
          onNotify={(text, error) => setNotice({ text, error })}
        />

        {settingsOpen && <SettingsView
          key={settingsSection}
          initialSection={settingsSection}
          onClose={closeSettings}
          onLanguageChange={clearNotice}
          onOpenKeys={() => setDialog("settings-keys")}
          onAutoSyncConfigChange={() => setAutoSyncConfigVersion(version => version + 1)}
          disabled={disabled}
          version={update.state.phase === "ready" && update.state.status && "current_version" in update.state.status ? update.state.status.current_version : undefined}
          updates={<UpdateControls disabled={disabled} work={work} update={update} />}
        />}

        <KeyModal
          opened={dialog === "receiving-keys" || dialog === "settings-keys"}
          onClose={() => setDialog(undefined)}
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
