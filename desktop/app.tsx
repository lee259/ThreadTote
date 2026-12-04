import "@mantine/core/styles.css";
import "./app.css";
import { MantineProvider, createTheme, useMantineColorScheme } from "@mantine/core";
import { useEffect, useRef, useState } from "react";
import { ExportView, type ExportSelectionState } from "./ExportView";
import { KeyModal } from "./KeyModal";
import { RestoreView } from "./RestoreView";
import { SyncView } from "./SyncView";
import {
  type CategoryKey,
  SYNC_DESTINATION_KEY,
  parseExtraProjectFiles,
} from "./format";
import {
  IconAlertTriangle,
  IconCheck,
  IconClose,
  IconExport,
  IconKey,
  IconMonitor,
  IconMoon,
  IconRestore,
  IconSun,
  IconSync,
  IconTransfer,
} from "./icons";
import { desktop } from "./native";
import type {
  ExportPreview,
  Inventory,
  RestoreReport,
  Selection,
  SessionVerification,
  SyncReport,
} from "./protocol";

const emptySelection: ExportSelectionState = {
  sessions: [],
  artifacts: [],
  skills: [],
  guidance: [],
};
const emptyInventory: Inventory = { ...emptySelection, session_projects: [] };

const theme = createTheme({
  primaryColor: "blue",
  primaryShade: { light: 6, dark: 5 },
  defaultRadius: "md",
  fontFamily:
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  fontFamilyMonospace:
    'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
});

type View = "export" | "restore" | "sync";

export function App() {
  const { colorScheme, setColorScheme } = useMantineColorScheme();

  const [view, setView] = useState<View>("export");
  const [keyModalOpen, setKeyModalOpen] = useState(false);

  const [inventory, setInventory] = useState<Inventory>(emptyInventory);
  const [selected, setSelected] = useState<ExportSelectionState>(emptySelection);
  const [query, setQuery] = useState("");
  const [project, setProject] = useState<string>();
  const [extras, setExtras] = useState("");
  const [encrypt, setEncrypt] = useState(false);
  const [recipient, setRecipient] = useState("");
  const [exportPreview, setExportPreview] = useState<{
    selection: Selection;
    plan: ExportPreview;
  }>();
  const exportHeading = useRef<HTMLHeadingElement>(null);

  const [generatedRecipient, setGeneratedRecipient] = useState("");
  const [generatedIdentity, setGeneratedIdentity] = useState("");

  const [paths, setPaths] = useState({ bundle: "", identity: "", destination: "" });
  const [bundleEncrypted, setBundleEncrypted] = useState(false);
  const [restorePreview, setRestorePreview] = useState<RestoreReport>();
  const [restored, setRestored] = useState<RestoreReport>();
  const [sessionCheck, setSessionCheck] = useState<SessionVerification>();

  const [syncDestination, setSyncDestination] = useState(
    () => window.localStorage.getItem(SYNC_DESTINATION_KEY) ?? "",
  );
  const [syncPreview, setSyncPreview] = useState<SyncReport>();
  const [syncResult, setSyncResult] = useState<SyncReport>();
  const [syncError, setSyncError] = useState<string>();
  const syncHeading = useRef<HTMLHeadingElement>(null);

  const [codexBin, setCodexBin] = useState<string>();
  const [busy, setBusy] = useState("");
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();

  const disabled = Boolean(busy || picking);
  const selectedCount =
    selected.skills.length +
    selected.sessions.length +
    selected.artifacts.length +
    selected.guidance.length +
    Number(Boolean(project));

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
      const message = error instanceof Error ? error.message : String(error);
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

  function scan() {
    return work("正在盘点本机内容", async () => {
      const items = await desktop.inventory();
      setInventory(items);
      setSelected(old => ({
        skills: old.skills.filter(item => items.skills.includes(item)),
        sessions: old.sessions.filter(item => items.sessions.includes(item)),
        artifacts: old.artifacts.filter(item => items.artifacts.includes(item)),
        guidance: old.guidance.filter(item => items.guidance.includes(item)),
      }));
      setExportPreview(undefined);
    });
  }

  useEffect(() => {
    void scan();
  }, []);

  useEffect(() => {
    syncHeading.current?.focus({ preventScroll: true });
  }, [syncPreview, syncResult, syncError]);

  useEffect(() => {
    exportHeading.current?.focus({ preventScroll: true });
  }, [exportPreview]);

  function currentSelection(): Selection {
    return {
      ...selected,
      guidance: selected.guidance.length > 0,
      project,
      projectFiles: project ? parseExtraProjectFiles(extras) : [],
    };
  }

  function setRestorePath(key: keyof typeof paths, value: string) {
    setPaths(previous => ({ ...previous, [key]: value }));
    setRestorePreview(undefined);
    setRestored(undefined);
    setSessionCheck(undefined);
    setSyncPreview(undefined);
    setSyncResult(undefined);
    setSyncError(undefined);
  }

  function rememberSyncDestination(path: string) {
    setSyncDestination(path);
    window.localStorage.setItem(SYNC_DESTINATION_KEY, path);
  }

  function pickRestorePath(
    key: keyof typeof paths,
    mode: "restore" | "sync",
  ) {
    return work(
      "等待选择位置",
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
          setRestorePath("bundle", "");
          setBundleEncrypted(false);
          setBundleEncrypted(await desktop.bundleEncrypted(path));
        }
        setRestorePath(key, path);
      },
      { isPicker: true },
    );
  }

  function pickCodexCli() {
    return work(
      "等待选择 Codex CLI",
      async () => {
        const path = await desktop.pick("codex");
        if (path) setCodexBin(path);
      },
      { isPicker: true },
    );
  }

  function previewSync() {
    return work(
      "正在校验迁移包",
      async () => {
        setSyncPreview(undefined);
        setSyncResult(undefined);
        setSyncError(undefined);
        const report = await desktop.syncSessions(
          paths.bundle,
          bundleEncrypted ? paths.identity : undefined,
          syncDestination,
        );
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
    );
    return work(
      writable ? "正在同步并验证会话" : "正在验证已有会话",
      async () => {
        const planId = syncPreview.plan_id;
        setSyncPreview(undefined);
        setSyncResult(
          await desktop.syncSessions(
            paths.bundle,
            bundleEncrypted ? paths.identity : undefined,
            syncDestination,
            planId,
            codexBin,
          ),
        );
      },
      { onError: setSyncError },
    );
  }

  function toggleFile(key: CategoryKey, file: string, checked: boolean) {
    setSelected(old => ({
      ...old,
      [key]: checked
        ? old[key].includes(file)
          ? old[key]
          : [...old[key], file]
        : old[key].filter(value => value !== file),
    }));
    setExportPreview(undefined);
  }

  function batchSetFiles(key: CategoryKey, files: string[]) {
    setSelected(old => ({ ...old, [key]: files }));
    setExportPreview(undefined);
  }

  function clearAllSelection() {
    setSelected(emptySelection);
    setProject(undefined);
    setExtras("");
    setExportPreview(undefined);
  }

  return (
    <div className="app-shell">
      <aside className="app-sidebar" aria-label="主导航">
        <div className="sidebar-brand">
          <span className="brand-badge">
            <IconTransfer size={16} />
          </span>
          <div className="brand-copy">
            <span className="brand-title">Agent 搬家</span>
            <span className="brand-sub">工作区与会话迁移</span>
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="迁移方式">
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
            <IconExport size={16} />
            <span className="nav-item-label">导出工作环境</span>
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
            <IconRestore size={16} />
            <span className="nav-item-label">导入并恢复</span>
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
            <IconSync size={16} />
            <span className="nav-item-label">同步会话</span>
          </button>
        </nav>

        <div className="sidebar-section">
          <span className="sidebar-section-label">安全工具</span>
          <button
            type="button"
            className="nav-item"
            disabled={disabled}
            onClick={() => setKeyModalOpen(true)}
          >
            <IconKey size={16} />
            <span className="nav-item-label">接收密钥</span>
            {generatedRecipient && (
              <span className="dot-indicator" title="已生成接收密钥" />
            )}
          </button>
        </div>

        <div className="sidebar-footer">
          <div className="appearance-switch" role="group" aria-label="外观模式">
            <button
              type="button"
              className="appearance-btn"
              data-active={colorScheme === "auto" || undefined}
              aria-pressed={colorScheme === "auto"}
              aria-label="跟随系统"
              title="跟随系统"
              onClick={() => setColorScheme("auto")}
            >
              <IconMonitor size={14} />
              <span>系统</span>
            </button>
            <button
              type="button"
              className="appearance-btn"
              data-active={colorScheme === "light" || undefined}
              aria-pressed={colorScheme === "light"}
              aria-label="浅色模式"
              title="浅色模式"
              onClick={() => setColorScheme("light")}
            >
              <IconSun size={14} />
              <span>浅色</span>
            </button>
            <button
              type="button"
              className="appearance-btn"
              data-active={colorScheme === "dark" || undefined}
              aria-pressed={colorScheme === "dark"}
              aria-label="深色模式"
              title="深色模式"
              onClick={() => setColorScheme("dark")}
            >
              <IconMoon size={14} />
              <span>深色</span>
            </button>
          </div>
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
              aria-label="关闭提示"
              onClick={() => setNotice(undefined)}
            >
              <IconClose size={14} />
            </button>
          </div>
        )}

        {view === "export" && (
          <ExportView
            inventory={inventory}
            selected={selected}
            query={query}
            project={project}
            extras={extras}
            encrypt={encrypt}
            recipient={recipient}
            exportPreview={exportPreview}
            exportHeading={exportHeading}
            disabled={disabled}
            onQueryChange={setQuery}
            onToggleFile={toggleFile}
            onBatchSetFiles={batchSetFiles}
            onClearAll={clearAllSelection}
            onPickProject={() =>
              void work(
                "等待选择项目",
                async () => {
                  const path = await desktop.pick("project");
                  if (path) {
                    setProject(path);
                    setExtras("");
                    setExportPreview(undefined);
                  }
                },
                { isPicker: true },
              )
            }
            onIncludeProject={path => {
              setProject(path);
              setExtras("");
              setExportPreview(undefined);
            }}
            onRemoveProject={() => {
              setProject(undefined);
              setExtras("");
              setExportPreview(undefined);
            }}
            onExtrasChange={value => {
              setExtras(value);
              setExportPreview(undefined);
            }}
            onEncryptChange={setEncrypt}
            onRecipientChange={setRecipient}
            onScan={() => void scan()}
            onPreviewItem={desktop.previewItem}
            onPreview={() =>
              void work("正在生成导出清单", async () => {
                const selection = currentSelection();
                setExportPreview({
                  selection,
                  plan: await desktop.previewExport(selection),
                });
              })
            }
            onBackToSelect={() => setExportPreview(undefined)}
            onSave={() =>
              void work("正在导出迁移包", async () => {
                if (!exportPreview) return;
                const result = await desktop.saveExport(
                  exportPreview.selection,
                  encrypt ? recipient.trim() : undefined,
                );
                if (result) {
                  setNotice({ text: `已保存迁移包\n${result.bundle}` });
                }
              })
            }
          />
        )}

        {view === "restore" && (
          <RestoreView
            paths={paths}
            bundleEncrypted={bundleEncrypted}
            restorePreview={restorePreview}
            restored={restored}
            sessionCheck={sessionCheck}
            codexBin={codexBin}
            disabled={disabled}
            onPickBundle={() => void pickRestorePath("bundle", "restore")}
            onPickDestination={() => void pickRestorePath("destination", "restore")}
            onPickIdentity={() => void pickRestorePath("identity", "restore")}
            onPickCodex={() => void pickCodexCli()}
            onOpenKeyModal={() => setKeyModalOpen(true)}
            onPreview={() =>
              void work("正在校验迁移包", async () => {
                const identity = bundleEncrypted ? paths.identity : undefined;
                setRestored(undefined);
                setSessionCheck(undefined);
                setRestorePreview(
                  await desktop.restore(paths.bundle, identity, paths.destination, false),
                );
              })
            }
            onConfirm={() =>
              void work("正在恢复工作环境", async () => {
                const result = await desktop.restore(
                  paths.bundle,
                  bundleEncrypted ? paths.identity : undefined,
                  paths.destination,
                  true,
                );
                setRestorePreview(undefined);
                setRestored(result);
                setSessionCheck(undefined);
                rememberSyncDestination(result.destination);
                const lines = [`已恢复到 ${result.destination}`];
                if (result.native_candidates?.length) {
                  lines.push(`待宿主验证的会话：${result.native_candidates.length}`);
                }
                if (result.archive_only?.length) {
                  lines.push(`保留为原始档案的会话：${result.archive_only.length}`);
                }
                if (result.skills_need_link?.length) {
                  lines.push(`需要补建链接的 Skill：${result.skills_need_link.join("、")}`);
                }
                setNotice({ text: lines.join("\n") });
              })
            }
            onOpenProject={() =>
              void work("正在打开项目目录", async () => {
                if (restored) await desktop.openRestoredProject(restored.destination);
              })
            }
            onVerify={() =>
              void work("正在用 Codex 读取会话历史", async () => {
                if (!restored) return;
                setSessionCheck(undefined);
                setSessionCheck(
                  await desktop.verifyRestoredSessions(restored.destination, codexBin),
                );
              })
            }
            onReset={() => {
              setRestorePreview(undefined);
              setRestored(undefined);
              setSessionCheck(undefined);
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

        <KeyModal
          opened={keyModalOpen}
          onClose={() => setKeyModalOpen(false)}
          generatedRecipient={generatedRecipient}
          identityPath={generatedIdentity}
          disabled={disabled}
          onGenerate={() =>
            void work("正在生成接收密钥", async () => {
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
      <App />
    </MantineProvider>
  );
}
