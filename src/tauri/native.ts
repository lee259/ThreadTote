import { currentLanguage, translate } from "../i18n/i18n";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { ReconnectionCheck, RestoreHistory, SyncRollback, ConfigurationPlan, Desktop, ExportPreview, Inventory, ItemPreview, MemoryVerification, Pick, RestoreReport, SessionVerification, SyncReport, UpdateStatus } from "./protocol";

const t = (message: string) => translate(currentLanguage(), message);
const pickers: Record<Pick, () => Promise<string | null>> = {
  project: () => open({ title: t("Choose Git workspace"), directory: true, multiple: false }),
  bundle: () => open({ title: t("Choose migration bundle"), filters: [{ name: t("Migration bundle"), extensions: ["zip", "age"] }], multiple: false }),
  identity: () => open({ title: t("Choose receiving private key"), multiple: false }),
  destination: () => save({ title: t("Set a new restore folder"), defaultPath: "Agent-Recovery" }),
  syncDestination: () => open({ title: t("Select existing restore folder"), directory: true, multiple: false }),
  knowledge: () => open({ title: t("Choose a knowledge file"), multiple: false }),
  reference: () => open({ title: t("Choose a replacement file"), multiple: false }),
  codex: () => open({ title: t("Select Codex CLI executable"), multiple: false }),
};

export const desktop: Desktop = {
  inventory: agent => invoke<Inventory>("inventory", { agent }),
  onBundleOpened: notify => listen("bundle-opened", notify),
  takeOpenedBundle: () => invoke<string | null>("take_opened_bundle"),
  checkUpdate: () => invoke<UpdateStatus>("check_update"),
  async downloadUpdate({ version, asset_name }) {
    const path = await save({
      title: t("Save update installer"),
      defaultPath: asset_name,
      filters: [{ name: t("Disk image"), extensions: ["dmg"] }],
    });
    if (!path) return false;
    await invoke("download_update", { version, path });
    return true;
  },
  pick: (kind) => pickers[kind](),
  previewItem: (category, name, agent) => invoke<ItemPreview>("preview_item", { category, name, agent }),
  previewExport: (selection, recipient) => invoke<ExportPreview>("preview_export", { selection, recipient }),
  async saveExport(selection, approvedPlan, recipient) {
    const filter = recipient
      ? { name: t("Encrypted migration bundle"), extensions: ["age"] }
      : { name: t("Migration bundle"), extensions: ["zip"] };
    const output = await save({ title: recipient ? t("Save encrypted bundle") : t("Save bundle"), defaultPath: `ThreadTote.${filter.extensions[0]}`, filters: [filter] });
    return output ? invoke<{ bundle: string }>("save_export", { selection, approvedPlan, recipient, output }) : null;
  },
  bundleEncrypted: (bundle) => invoke<boolean>("bundle_encrypted", { bundle }),
  async generateKey() {
    const identity = await save({ title: t("Save the receiving private key"), defaultPath: "threadtote.key" });
    return identity ? invoke<{ identity: string; recipient: string }>("generate_key", { identity }) : null;
  },
  restore: (bundle, identity, dest, approvedPlan, relinks, existingProject) => invoke<RestoreReport>("restore", { bundle, identity, dest, approvedPlan, relinks, existingProject }),
  openRestoredProject: (dest, index) => invoke<void>("open_restored_project", { dest, index }),
  loadRestoreReport: dest => invoke<RestoreReport>("load_restore_report", { dest }),
  manageConfiguration: (dest, action, approvedPlan) => invoke<ConfigurationPlan>("manage_configuration", { dest, action, approvedPlan }),
  verifyRestoredSessions: (dest, codexBin) => invoke<SessionVerification>("verify_restored_sessions", { dest, codexBin }),
  verifyRestoredMemories: (dest, codexBin) => invoke<MemoryVerification>("verify_restored_memories", { dest, codexBin }),
  syncSessions: (bundle, identity, dest, approvedPlan, codexBin, options) =>
    invoke<SyncReport>("sync_sessions", { bundle, identity, dest, approvedPlan, codexBin, options }),
  checkReconnection: dest => invoke<ReconnectionCheck>("check_reconnection", { dest }),
  restoreHistory: dest => invoke<RestoreHistory>("restore_history", { dest }),
  rollbackSync: (dest, operation, approvedPlan) => invoke<SyncRollback>("rollback_sync", { dest, operation, approvedPlan }),
};
