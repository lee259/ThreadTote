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
import { SettingsView, type SettingsHandle, type SettingsSection } from "./settings/SettingsView";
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
  IconSearch,
  IconSettings,
  IconSync,
} from "./shared/icons";
import { agentLogos, agentName } from "./shared/agents";
import { CommandPalette, type PaletteCommand } from "./shared/CommandPalette";
import { desktop } from "./tauri/native";
import { useAutoSyncEvents } from "./sync/useAutoSyncEvents";
import type { BundleDrag, MenuAction } from "./tauri/protocol";

const mark = new URL("../docs/brand/threadtote-mark.png", import.meta.url).href;

const theme = createTheme({
  primaryColor: "blue",
  primaryShade: { light: 6, dark: 5 },
  defaultRadius: 6,
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  fontFamilyMonospace:
    'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

const shortcuts: Partial<Record<string, MenuAction>> = { "1": "view-sync", "2": "view-export", "3": "view-import", ",": "settings" };

type View = "export" | "restore" | "sync" | "auto-sync";
type Operation = { kind: "picker" } | { kind: "work"; label: string; allowNavigation?: boolean; onCancel?: () => void };

function isEditing(target: EventTarget | null) {
  return target instanceof HTMLElement && target.matches("input, textarea, select, [contenteditable='true']");
}

function focusListSearch() {
  const container = Array.from(document.querySelectorAll(".mantine-Modal-content[role=dialog]")).at(-1)
    ?? document.querySelector(".view-shell");
  const input = Array.from(container?.querySelectorAll<HTMLInputElement>('[data-list-search], input[type="search"]') ?? [])
    .find(field => !field.closest("[hidden]"));
  input?.focus();
  input?.select();
}

export function App() {
  const { language, t, errorText } = useLanguage();

  const [view, setView] = useState<View>("export");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [pushAfterSetup, setPushAfterSetup] = useState(false);
  const settingsRef = useRef<SettingsHandle>(null);
  const settingsOpener = useRef<HTMLElement | null>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"settings-keys" | "receiving-keys">();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const update = useDesktopUpdate();
  const updateNotice = update.state.phase === "ready" && update.state.status?.status === "available"
    ? t("New version {0}", update.state.status.version)
    : update.state.phase === "restart_required" ? t("Update installed. Restart to finish.") : undefined;

  const [keyError, setKeyError] = useState<string>();
  const [generatedRecipient, setGeneratedRecipient] = useState("");
  const [generatedIdentity, setGeneratedIdentity] = useState("");

  const [source, setSource] = useState<MigrationSource>({ identity: "" });
  const [incomingBundle, setIncomingBundle] = useState<{ path: string; target: "restore" | "sync" }>();
  const [codexBin, setCodexBin] = useState<string>();
  const [operation, setOperation] = useState<Operation>();
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [toastPaused, setToastPaused] = useState(false);
  const autoSync = useAutoSyncEvents(
    () => setView(prev => prev === "export" ? "auto-sync" : prev),
    text => setNotice({ text, error: true }),
  );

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
    onConfigureRemote: push => openSettings("auto-sync", push),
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
      // Let the foreground dialog handle Escape and shortcuts before the workbench.
      if (event.defaultPrevented || event.isComposing) return;
      // A nested dialog may unmount during capture, before this window listener.
      // Use the original path so Escape never dismisses its parent as well.
      if (event.key === "Escape" && event.composedPath().some(node =>
        node instanceof Element && node.matches(".mantine-Modal-content, .mantine-Popover-dropdown"))) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
        if (dialog || settingsOpen || document.querySelector(".mantine-Modal-content[role=dialog]")) return;
        event.preventDefault();
        setPaletteOpen(open => !open);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        handleMenuAction("find");
        return;
      }
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        if (!isEditing(event.target)) handleMenuAction("rescan");
        return;
      }
      if (document.querySelector(".mantine-Modal-content[role=dialog], .mantine-Popover-dropdown")) return;
      if (event.key === "Escape" && operation?.kind === "work" && operation.onCancel) {
        event.preventDefault();
        cancelActiveWork();
        return;
      }
      if (event.key === "Escape" && settingsOpen && !dialog && !disabled) {
        event.preventDefault();
        settingsRef.current?.requestClose();
        return;
      }
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (dialog || settingsOpen) return;
      const action = shortcuts[event.key];
      if (action) {
        event.preventDefault();
        handleMenuAction(action);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [disabled, dialog, settingsOpen, operation]);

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

  const handleMenuAction = useEffectEvent((action: MenuAction) => {
    const modal = document.querySelector(".mantine-Modal-content[role=dialog]");
    if (action === "find") {
      if (!settingsOpen || modal) focusListSearch();
      return;
    }
    if (modal || dialog || document.querySelector(".mantine-Popover-dropdown")) return;
    if (settingsOpen && action !== "check-update") return;
    if (action === "view-sync" || action === "view-export" || action === "view-import" || action === "update-from-bundle") {
      if (!navigationDisabled) navigate(action === "view-sync" ? "auto-sync" : action === "view-export" ? "export"
        : action === "view-import" ? "restore" : "sync");
      return;
    }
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
      if (settingsOpen) settingsRef.current?.showGeneral();
      else openSettings();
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
    if (action === "rescan" && !isEditing(document.activeElement)) {
      document.querySelector<HTMLButtonElement>(".view-shell [data-refresh-list]")?.click();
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
    if (!canDropBundle || document.querySelector(".mantine-Modal-content[role=dialog]")) {
      setDraggingBundle(false);
      return;
    }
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

  function openSettings(section: SettingsSection = "general", push = false) {
    settingsOpener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
    setPushAfterSetup(push);
    setSettingsSection(section);
    setSettingsOpen(true);
    setDialog(undefined);
  }

  function closeSettings() {
    setSettingsOpen(false);
    const opener = settingsOpener.current;
    window.setTimeout(() => {
      (opener?.isConnected && !opener.matches(":disabled") ? opener : settingsButtonRef.current)?.focus({ preventScroll: true });
    }, 0);
  }

  const migrationControls = {
    disabled,
    onPickBundle: () => void pickBundle(),
    onPickIdentity: () => void pickIdentity(),
    onPickCodex: () => void pickCodexCli(),
  };
  const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const modKey = isMac ? "⌘" : "Ctrl+";
  const paletteCommands: PaletteCommand[] = [
    { id: "sync", label: t("Sync"), hint: t("Daily multi-device sync"), shortcut: `${modKey}1`, icon: "sync", disabled: navigationDisabled, run: () => navigate("auto-sync") },
    { id: "export", label: t("Export"), hint: t("Create a migration bundle"), shortcut: `${modKey}2`, icon: "export", disabled: navigationDisabled, run: () => navigate("export") },
    { id: "import", label: t("Import"), hint: t("Restore from a bundle"), shortcut: `${modKey}3`, icon: "import", disabled: navigationDisabled, run: () => navigate("restore") },
    { id: "update-bundle", label: t("Update from bundle"), hint: t("Bring over newer sessions"), icon: "import", disabled: navigationDisabled, run: () => navigate("sync") },
    { id: "rescan", label: t("Rescan"), hint: t("Refresh local agents"), shortcut: `${modKey}R`, icon: "refresh", disabled, run: () => exportViewProps.onScan() },
    { id: "settings", label: t("Settings"), hint: t("Sync destination, appearance and language"), shortcut: `${modKey},`, icon: "settings", disabled, run: () => openSettings("general") },
  ];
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
        onClick={() => settingsOpen ? settingsRef.current?.requestClose() : openSettings()}
      >
        <IconSettings size={15} />
        <span className="settings-label">{t("Settings")}</span>
        {updateNotice && <span className="migration-update-dot" aria-hidden="true" />}
      </button>
      {updateNotice && <VisuallyHidden id="update-notice" role="status">{updateNotice}</VisuallyHidden>}
    </>
  );
  const sidebar = (
    <aside className="app-sidebar" data-platform={isMac && isTauri ? "macos" : "desktop"}>
      <div className="sidebar-drag" data-tauri-drag-region>
        <div className="migration-brand" data-tauri-drag-region>
          <img src={mark} width={22} height={22} alt="" /><span data-tauri-drag-region>ThreadTote</span>
        </div>
      </div>

      <button
        type="button"
        className="sidebar-cmd-btn"
        title={`${t("Quick actions…")} (${modKey}K)`}
        disabled={disabled}
        onClick={() => setPaletteOpen(true)}
      >
        <IconSearch size={13} />
        <span>{t("Quick actions…")}</span>
        <kbd className="command-kbd">{modKey}K</kbd>
      </button>

      <nav
        className="migration-tabs"
        data-mode={view === "auto-sync" ? "auto-sync" : view === "export" ? "export" : "import"}
        aria-label={t("Migration modes")}
      >
        <button type="button" className="nav-item" title={t("Sync")} aria-pressed={view === "auto-sync"}
          data-active={view === "auto-sync" || undefined} disabled={navigationDisabled} onClick={() => navigate("auto-sync")}>
          <IconSync size={15} />
          <span>{t("Sync")}</span>
        </button>
        <button type="button" className="nav-item" title={t("Export")} aria-pressed={view === "export"}
          data-active={view === "export" || undefined} disabled={navigationDisabled} onClick={() => navigate("export")}>
          <IconExport size={15} />
          <span>{t("Export")}</span>
        </button>
        <button type="button" className="nav-item" title={t("Import")} aria-pressed={view === "restore" || view === "sync"}
          data-active={view === "restore" || view === "sync" || undefined} disabled={navigationDisabled} onClick={() => navigate("restore")}>
          <IconRestore size={15} />
          <span>{t("Import")}</span>
        </button>
      </nav>

      <div className="sidebar-agents" aria-label={t("Connected agents")}>
        <span className="sidebar-section-label">{t("Connected agents")}</span>
        {exportViewProps.agentScopes.map(scope => {
          const sessions = scope.inventory?.sessions.length ?? 0;
          return (
            <div key={scope.agent} className="sidebar-agent-row">
              <img src={agentLogos[scope.agent]} width={15} height={15} alt="" />
              <span className="sidebar-agent-name">{agentName(scope.agent)}</span>
              <span className="sidebar-agent-count tabular">{scope.scanning ? "…" : sessions}</span>
            </div>
          );
        })}
      </div>

      <div className="sidebar-footer">
        {!settingsOpen && (
          <UpdateBanner
            disabled={disabled}
            update={update}
            onOpenSettings={() => openSettings()}
            onRestart={() => void work(t("Restarting ThreadTote…"), update.restart)}
          />
        )}
        {settingsButton}
      </div>
    </aside>
  );

  return (
    <div className="app-shell">
      {sidebar}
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
          dragging={draggingBundle}
          onOpenSync={() => navigate("sync")}
          onRestoreAnother={() => {
            restore.resetInputs();
            setSource({ identity: "" });
          }}
        />}
        {view === "sync" && <SyncView {...sync.viewProps} {...migrationControls}
          dragging={draggingBundle}
          onBackToRestore={() => navigate("restore")}
          onOpenRestoreFolder={() => {
            navigate("restore");
            restore.viewProps.onOpenRestoreFolder();
          }}
        />}
        <AutoSyncWorkbench
          active={view === "auto-sync"}
          configVersion={autoSync.configVersion}
          disabled={disabled}
          agentScopes={exportViewProps.agentScopes}
          includedAgents={exportViewProps.includedAgents}
          scanning={exportViewProps.scanning}
          onScan={exportViewProps.onScan}
          onPreviewItem={exportViewProps.onPreviewItem}
          onOpenSyncSettings={() => openSettings("auto-sync")}
          onNotify={(text, error) => setNotice({ text, error })}
        />

        {settingsOpen && <SettingsView ref={settingsRef}
          key={settingsSection}
          initialSection={settingsSection}
          onClose={closeSettings}
          onLanguageChange={clearNotice}
          onOpenKeys={() => setDialog("settings-keys")}
          onAutoSyncConfigChange={config => {
            autoSync.refreshConfig();
            exportViewProps.refreshDestination(config);
          }}
          onPushSelection={pushAfterSetup && view === "export" ? () => {
            closeSettings();
            exportViewProps.pushPreview();
          } : undefined}
          disabled={disabled}
          version={update.state.phase === "ready" && update.state.status && "current_version" in update.state.status ? update.state.status.current_version : undefined}
          updates={(dirty, saving) => <UpdateControls unsaved={dirty} disabled={disabled || saving} work={work} update={update} />}
        />}

        <CommandPalette
          opened={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          commands={paletteCommands}
        />

        <KeyModal
          opened={dialog === "receiving-keys" || dialog === "settings-keys"}
          onClose={() => { setKeyError(undefined); setDialog(undefined); }}
          error={keyError}
          generatedRecipient={generatedRecipient}
          identityPath={generatedIdentity}
          disabled={disabled}
          generating={busy === t("Generating receiving keys…")}
          onGenerate={() =>
            void work(t("Generating receiving keys…"), async () => {
              setKeyError(undefined);
              const key = await desktop.generateKey();
              if (key) {
                setSource(previous => ({ ...previous, identity: key.identity }));
                setGeneratedIdentity(key.identity);
                setGeneratedRecipient(key.recipient);
              }
            }, { onError: setKeyError })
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
