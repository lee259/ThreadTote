import { currentLanguage, translate, type Translate } from "../i18n/i18n";
import { createBrowserPreviewDesktop } from "./browserPreview";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { AutoSyncConfig, AutoSyncConfigResponse, AutoSyncProgress, AutoSyncReport, AutoSyncStatusSnapshot, AutostartStatus, HookLogsResponse, HookRule, HookRunRecord, HooksConfigResponse, ReconnectionCheck, RestoreHistory, SyncRollback, ConfigurationPlan, Desktop, ExportPreview, Inventory, ItemPreview, MemoryVerification, MenuAction, Pick, RestoreProgress, RestoreReport, SavedBundle, SessionVerification, SyncReport, UpdateDownloadProgress, UpdateStatus } from "./protocol";

const t: Translate = (message, ...args) => translate(currentLanguage(), message, ...args);
const pickers: Record<Pick, () => Promise<string | null>> = {
  projectsFolder: () => open({ title: t("Choose a parent folder for projects"), directory: true, multiple: false }),
  project: () => open({ title: t("Choose Git workspace"), directory: true, multiple: false }),
  bundle: () => open({ title: t("Choose migration bundle"), filters: [{ name: t("Migration bundle"), extensions: ["zip", "age"] }], multiple: false }),
  identity: () => open({ title: t("Choose receiving private key"), multiple: false }),
  destination: () => save({ title: t("Set a new restore folder"), defaultPath: "Agent-Recovery" }),
  syncDestination: () => open({ title: t("Select existing restore folder"), directory: true, multiple: false }),
  knowledge: () => open({ title: t("Choose a knowledge file"), multiple: false }),
  reference: () => open({ title: t("Choose a replacement file"), multiple: false }),
  codex: () => open({ title: t("Select Codex CLI executable"), multiple: false }),
};

function pickExportPath(recipient?: string) {
  const filter = recipient
    ? { name: t("Encrypted migration bundle"), extensions: ["age"] }
    : { name: t("Migration bundle"), extensions: ["zip"] };
  return save({
    title: recipient ? t("Save encrypted bundle") : t("Save bundle"),
    defaultPath: `ThreadTote.${filter.extensions[0]}`,
    filters: [filter],
  });
}

const nativeDesktop: Desktop = {
  inventory: agent => invoke<Inventory>("inventory", { agent }),
  onBundleOpened: notify => listen("bundle-opened", notify),
  onBundleDrag: notify => getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type !== "over") notify(payload);
  }),
  onMenuAction: notify => listen<MenuAction>("menu-action", event => notify(event.payload)),
  syncMenuLanguage: language => invoke<void>("sync_menu_language", { language }),
  takeOpenedBundle: () => invoke<string | null>("take_opened_bundle"),
  checkUpdate: () => invoke<UpdateStatus>("check_update"),
  installUpdate(version, onProgress) {
    const progress = new Channel<UpdateDownloadProgress>(onProgress);
    return invoke<void>("install_update", { version, progress });
  },
  restartAfterUpdate: () => invoke<void>("restart_after_update"),
  pick: (kind) => pickers[kind](),
  previewItem: (category, name, agent, limit) => invoke<ItemPreview>("preview_item", { category, name, agent, limit }),
  previewExport: (selection, recipient, onProgress) => {
    const progress = onProgress && new Channel(onProgress);
    return invoke<ExportPreview>("preview_export", { selection, recipient, progress });
  },
  previewExportSet: (selections, recipient, onProgress) => {
    const progress = onProgress && new Channel(onProgress);
    return invoke<ExportPreview>("preview_export_set", { selections, recipient, progress });
  },
  cancelExportPreview: () => invoke<void>("cancel_export_preview"),
  async saveExport(selection, approvedPlan, recipient, onProgress) {
    const output = await pickExportPath(recipient);
    const progress = output && onProgress ? new Channel(onProgress) : undefined;
    return output ? invoke<SavedBundle>("save_export", { selection, approvedPlan, recipient, output, progress }) : null;
  },
  async saveExportSet(selections, approvedPlan, recipient, onProgress) {
    const output = await pickExportPath(recipient);
    const progress = output && onProgress ? new Channel(onProgress) : undefined;
    return output ? invoke<SavedBundle>("save_export_set", { selections, approvedPlan, recipient, output, progress }) : null;
  },
  bundleEncrypted: (bundle) => invoke<boolean>("bundle_encrypted", { bundle }),
  async generateKey() {
    const identity = await save({ title: t("Save the receiving private key"), defaultPath: "threadtote.key" });
    return identity ? invoke<{ identity: string; recipient: string }>("generate_key", { identity }) : null;
  },
  restore(bundle, identity, dest, approvedPlan, relinks, existingProject, onProgress) {
    const progress = onProgress && new Channel<RestoreProgress>(onProgress);
    return invoke<RestoreReport>("restore", { bundle, identity, dest, approvedPlan, relinks, existingProject, progress });
  },
  openRestoredProject: (dest, index) => invoke<void>("open_restored_project", { dest, index }),
  openExternalUrl: url => invoke<void>("open_external_url", { url }),
  loadRestoreReport: dest => invoke<RestoreReport>("load_restore_report", { dest }),
  manageConfiguration: (dest, action, approvedPlan) => invoke<ConfigurationPlan>("manage_configuration", { dest, action, approvedPlan }),
  verifyRestoredSessions: (dest, codexBin) => invoke<SessionVerification>("verify_restored_sessions", { dest, codexBin }),
  verifyRestoredMemories: (dest, codexBin) => invoke<MemoryVerification>("verify_restored_memories", { dest, codexBin }),
  syncSessions: (bundle, identity, dest, approvedPlan, codexBin, options) =>
    invoke<SyncReport>("sync_sessions", { bundle, identity, dest, approvedPlan, codexBin, options }),
  checkReconnection: dest => invoke<ReconnectionCheck>("check_reconnection", { dest }),
  restoreHistory: dest => invoke<RestoreHistory>("restore_history", { dest }),
  rollbackSync: (dest, operation, approvedPlan) => invoke<SyncRollback>("rollback_sync", { dest, operation, approvedPlan }),
  getHooksConfig: () => invoke<HooksConfigResponse>("get_hooks_config"),
  saveHooksConfig: hooks => invoke<HooksConfigResponse>("save_hooks_config", { config: { hooks } }),
  testHook: id => invoke<HookRunRecord>("test_hook", { id }),
  getHookLogs: limit => invoke<HookLogsResponse>("get_hook_logs", { limit }),
  getAutoSyncConfig: () => invoke<AutoSyncConfigResponse>("get_auto_sync_config"),
  saveAutoSyncConfig: config => invoke<AutoSyncConfigResponse>("save_auto_sync_config", { config }),
  configureWorkspaces: enabled => invoke("sync_workspaces", { request: { action: "configure", enabled } }),
  compactSyncHistory: (request, runId, progress, expectedTransport) => invoke("compact_sync_history", {
    expectedTransport,
    request, runId, progress: new Channel(progress),
  }),
  syncCleanup: (request, onProgress) => invoke("sync_cleanup", {
    request, progress: onProgress && new Channel(onProgress),
  }),
  planProjects: (folder, tokens) => invoke("restore_projects", { request: { action: "plan", folder, tokens }, progress: new Channel() }),
  restoreProjects: (folder, items, progress) => invoke("restore_projects", { request: { action: "apply", folder, items }, progress: new Channel(progress) }),
  listSyncWorkspaces: search => invoke("sync_workspaces", { request: search ? { action: "list", search } : { action: "local" } }),
  previewWorkspaceChanges: (root, include) => invoke("sync_workspaces", { request: { action: "preview", root, include } }),
  shareWorkspaceChanges: (root, include, plan) => invoke("sync_workspaces", { request: { action: "share", root, include, plan } }),
  restoreSyncWorkspace: request => invoke("sync_workspaces", { request }),
  getIncomingSync: afterSync => invoke("get_incoming_sync", { afterSync }),
  repairGitCache: onProgress => invoke("repair_git_cache", {
    progress: onProgress && new Channel(onProgress),
  }),
  getAutoSyncStatus: (preview, removalsOnly) => invoke<AutoSyncStatusSnapshot>("get_auto_sync_status", { preview, removalsOnly }),
  runWorkbenchSync: (approvedRemovals, runId) => invoke<AutoSyncReport>("run_workbench_sync", { approvedRemovals, runId }),
  runAutoSync: (direction, approvedPlan, runId) => invoke<AutoSyncReport>("run_auto_sync", { direction, approvedPlan, runId }),
  pushSelectionToRemote: (selections, runId) => invoke<AutoSyncReport>("push_selection_to_remote", { selections, runId }),
  cancelAutoSync: runId => invoke<void>("cancel_auto_sync", { runId }),
  installClaudeSyncHook: options => invoke<{ settings_path: string; installed: boolean }>("install_claude_sync_hook", options ?? {}),
  installCodexSyncHook: options => invoke<{ settings_path: string; installed: boolean }>("install_codex_sync_hook", options ?? {}),
  testAutoSyncConnection: config => invoke("test_auto_sync_connection", { config }),
  getAutoSyncHistory: limit => invoke("get_auto_sync_history", { limit }),
  previewAutoSyncConflict: conflict => invoke("preview_auto_sync_conflict", { conflict }),
  resolveAutoSyncConflict: options => invoke("resolve_auto_sync_conflict", options),
  getAutoSyncScheduler: () => invoke("get_auto_sync_scheduler"),
  installAutoSyncScheduler: config => invoke("install_auto_sync_scheduler", { config }),
  uninstallAutoSyncScheduler: () => invoke("uninstall_auto_sync_scheduler"),
  getAutostartStatus: () => invoke<AutostartStatus>("get_autostart_status"),
  setAutostartEnabled: enabled => invoke<AutostartStatus>("set_autostart_enabled", { enabled }),
  onAutoSyncCompleted: handler => listen<AutoSyncReport>("auto-sync-completed", event => {
    handler(event.payload);
  }),
  onAutoSyncProgress: handler => listen<AutoSyncProgress>("auto-sync-progress", event => {
    handler(event.payload);
  }),
};

const isTauriRuntime = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const desktop: Desktop = import.meta.env.DEV && !isTauriRuntime
  ? createBrowserPreviewDesktop(nativeDesktop)
  : nativeDesktop;
