import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { Desktop, ExportPreview, Inventory, ItemPreview, Pick, RestoreReport, SessionVerification, SyncReport } from "./protocol";

const bundleFilter = { name: "迁移包", extensions: ["zip"] };
const encryptedFilter = { name: "加密迁移包", extensions: ["age"] };
const pickers: Record<Pick, () => Promise<string | null>> = {
  project: () => open({ title: "选择 Git 工作区", directory: true, multiple: false }),
  bundle: () => open({ title: "选择迁移包", filters: [{ name: "迁移包", extensions: ["zip", "age"] }], multiple: false }),
  identity: () => open({ title: "选择接收设备私钥", multiple: false }),
  destination: () => save({ title: "设置新的恢复目录", defaultPath: "Agent-Recovery" }),
  syncDestination: () => open({ title: "选择已有恢复目录", directory: true, multiple: false }),
  codex: () => open({ title: "选择 Codex CLI 可执行文件", multiple: false }),
};

export const desktop: Desktop = {
  inventory: () => invoke<Inventory>("inventory"),
  pick: (kind) => pickers[kind](),
  previewItem: (category, name) => invoke<ItemPreview>("preview_item", { category, name }),
  previewExport: (selection) => invoke<ExportPreview>("preview_export", { selection }),
  async saveExport(selection, recipient) {
    const filter = recipient ? encryptedFilter : bundleFilter;
    const output = await save({ title: `保存${filter.name}`, defaultPath: `Agent-Migration.${filter.extensions[0]}`, filters: [filter] });
    return output ? invoke<{ bundle: string }>("save_export", { selection, recipient, output }) : null;
  },
  bundleEncrypted: (bundle) => invoke<boolean>("bundle_encrypted", { bundle }),
  async generateKey() {
    const identity = await save({ title: "把私钥保存到接收设备", defaultPath: "agent-migration.key" });
    return identity ? invoke<{ identity: string; recipient: string }>("generate_key", { identity }) : null;
  },
  restore: (bundle, identity, dest, apply) => invoke<RestoreReport>("restore", { bundle, identity, dest, apply }),
  openRestoredProject: dest => invoke<void>("open_restored_project", { dest }),
  verifyRestoredSessions: (dest, codexBin) => invoke<SessionVerification>("verify_restored_sessions", { dest, codexBin }),
  syncSessions: (bundle, identity, dest, approvedPlan, codexBin) =>
    invoke<SyncReport>("sync_sessions", { bundle, identity, dest, approvedPlan, codexBin }),
};
