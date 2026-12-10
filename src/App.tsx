import { LanguageProvider, useLanguage } from "./i18n/i18n";
import "./mantine.css";
import "./app.css";
import "./shared/flow.css";
import { MantineProvider, VisuallyHidden, createTheme } from "@mantine/core";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ExportView } from "./export/ExportView";
import { ExportPreviewProgressModal } from "./export/ExportPreviewProgressModal";
import { useExportFlow } from "./export/useExportFlow";
import { RestoreView } from "./restore/RestoreView";
import { KeyModal } from "./security/KeyModal";
import { useRestoreFlow } from "./restore/useRestoreFlow";
import { SettingsView } from "./settings/SettingsView";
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
} from "./shared/icons";
import { desktop } from "./tauri/native";
import type { AutoSyncConfig, BundleDrag, MenuAction } from "./tauri/protocol";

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
type Operation = { kind: "picker" } | { kind: "work"; label: string; onCancel?: () => void };

export function App() {
  const { language, t, errorText } = useLanguage();

  const [view, setView] = useState<View>("export");
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [autoSyncConfig, setAutoSyncConfig] = useState<AutoSyncConfig>();
  const [operation, setOperation] = useState<Operation>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [toastPaused, setToastPaused] = useState(false);

  const busy = operation?.kind === "work" ? operation.label : undefined;
  const hasWork = operation !== undefined;
  const disabled = hasWork || incomingBundle !== undefined;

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
    setNotice(undefined);
    setOperation(options?.isPicker ? { kind: "picker" } : { kind: "work", label, onCancel: options?.onCancel });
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
  });

  const suppressFloatingStatus = (view === "export" && (exportViewProps.scanning || exportViewProps.preparingPreview))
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
      if (!(event.metaKey || event.ctrlKey) || event.altKey || disabled) return;
      if (dialog || settingsOpen) return;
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
  }, [disabled, dialog, settingsOpen, view, exportViewProps, operation]);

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

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncConfig().then(res => {
      if (active) setAutoSyncConfig(res.config);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const reportAutoSyncConflict = useEffectEvent((count: number) => {
    setNotice({
      text: t("Auto-sync finished with {0} conflicts (local files preserved).", count),
      error: true,
    });
  });

  useEffect(() => {
    if (!autoSyncConfig?.enabled) return;
    const schedule = autoSyncConfig.schedule ?? { mode: "interval" as const, minutes: Math.max(1, autoSyncConfig.interval_minutes || 15) };
    let running = false;
    let lastMinuteKey = "";

    const trigger = () => {
      if (running || working.current) return;
      running = true;
      void desktop.runAutoSync("both").then(report => {
        if (report.conflicts.length > 0) reportAutoSyncConflict(report.conflicts.length);
      }).catch(() => {}).finally(() => {
        running = false;
      });
    };

    if (schedule.mode === "interval") {
      const ms = Math.max(1, schedule.minutes) * 60_000;
      const timer = window.setInterval(trigger, ms);
      return () => window.clearInterval(timer);
    }

    const checkClock = () => {
      const now = new Date();
      const hour = now.getHours();
      const minute = now.getMinutes();
      const isoDay = now.getDay() === 0 ? 7 : now.getDay();
      const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${hour}-${minute}`;
      if (minuteKey === lastMinuteKey) return;

      const due = (schedule.mode === "hourly" && minute === schedule.minute)
        || (schedule.mode === "daily" && hour === schedule.hour && minute === schedule.minute)
        || (schedule.mode === "weekly" && schedule.days.includes(isoDay) && hour === schedule.hour && minute === schedule.minute);
      if (due) {
        lastMinuteKey = minuteKey;
        trigger();
      }
    };

    const timer = window.setInterval(checkClock, 20_000);
    return () => window.clearInterval(timer);
  }, [autoSyncConfig]);

  const handleMenuAction = useEffectEvent((action: MenuAction) => {
    if (disabled) return;
    if (action === "settings") {
      openSettings();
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
  const canDropBundle = (view === "restore" || view === "sync") && !dialog && !disabled;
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
    setNotice(undefined);
  }

  function openSettings() {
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
        <nav className="migration-tabs" data-mode={view === "export" ? "export" : "import"} aria-label={t("Migration modes")}>
          <button type="button" className="nav-item" aria-pressed={view === "export"}
            data-active={view === "export" || undefined} disabled={disabled} onClick={() => navigate("export")}>
            <IconExport size={13} />
            {t("Export")}
          </button>
          <button type="button" className="nav-item" aria-pressed={view === "restore" || view === "sync"}
            data-active={view === "restore" || view === "sync" || undefined} disabled={disabled} onClick={() => navigate("restore")}>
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
      <main className="app-main" aria-busy={Boolean(busy)}>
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
              onClick={() => setNotice(undefined)}
            >
              <IconClose size={14} />
            </button>
          </div>
        )}

        {view === "export" && <ExportView
          {...exportViewProps}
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

        {settingsOpen && <SettingsView
          onClose={closeSettings}
          onLanguageChange={() => setNotice(undefined)}
          onOpenKeys={() => setDialog("settings-keys")}
          onAutoSyncConfigChange={setAutoSyncConfig}
          disabled={disabled}
          version={update.state.phase === "ready" && update.state.status && "current_version" in update.state.status ? update.state.status.current_version : undefined}
          updates={<UpdateControls disabled={disabled} work={work} update={update} />}
        />}

        <ExportPreviewProgressModal
          active={view === "export" && exportViewProps.preparingPreview}
          providers={exportViewProps.previewProviders}
          progress={exportViewProps.previewProgress}
          onCancel={cancelActiveWork}
        />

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
