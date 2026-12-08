export type Agent = "codex" | "claude-code";

export interface Inventory {
  agent?: Agent;
  sessions: string[];
  session_root?: string;
  artifacts: string[];
  skills: string[];
  guidance: string[];
  memories: string[];
  configuration: string[];
  memory_sizes?: Record<string, number>;
  memory_workspaces?: Record<string, string>;
  memory_sessions?: Record<string, string[]>;
  artifact_workspaces?: Record<string, string>;
  artifact_sessions?: Record<string, string[]>;
  session_sizes?: Record<string, number>;
  workspace_object_sizes?: Record<string, number>;
  session_projects: { project: string | null; sessions: string[] }[];
  session_locations?: Record<string, { git_root: string | null; within_codex_home: boolean }>;
  session_dates?: Record<string, string | null>;
  session_titles?: Record<string, string>;
  session_activity_ms?: Record<string, number>;
  dependencies?: DependencyChecklist;
}

export interface Selection {
  agent?: Agent;
  sessions: string[];
  artifacts: string[];
  skills: string[];
  guidance: boolean;
  memories: string[];
  project?: string;
  projectFiles: string[];
  includeDependencies?: boolean;
  dependencies?: string[];
  workspaces?: string[];
  knowledge?: string[];
  configuration?: string[];
}

export interface Dependency {
  kind: "plugin" | "mcp" | "hook";
  name: string;
  workspace: number | null;
  enabled: boolean;
  marketplace: string | null;
  marketplace_source?: string;
  version: string | null;
  transport: "http" | "stdio" | null;
  environment: string[];
}

export interface DependencyChecklist {
  entries: Dependency[];
  unreadable: string[];
}

export interface ReconnectionCheck {
  items: { entry: Dependency; status: string }[];
  unreadable: string[];
}

export interface SyncOptions {
  workspace?: number;
  mergeConfiguration: boolean;
}

export interface RestoreHistory {
  destination?: string;
  restored_at?: number | null;
  operations: { id: string; timestamp: number; workspace?: number | null; changes: number; recoverable: number; rolled_back?: number }[];
}

export interface SyncRollback {
  plan_id: string;
  operation_id: string;
  items: { path: string; status: "already_rolled_back" | "remove_added" | "restore_backup" | "backup_unavailable" | "changed_kept" }[];
  changed: string[];
  errors: { id: string; reason: string }[];
}

export interface ExportPreview {
  providers?: (ExportPreview & { agent: Agent })[];
  agent?: Agent;
  dependencies?: DependencyChecklist | null;
  plan_id: string;
  files: string[];
  project: string | null;
  project_head?: string | null;
  project_branch?: string | null;
  project_tracked_files: string[];
  project_tracked_changes: string[];
  workspaces?: { source: string; head: string; branch: string; tracked_files: string[]; changes: string[] }[];
  knowledge?: Record<string, string>;
  memory_files?: Record<string, number>;
  session_plan?: {
    id: string;
    path: string;
    cwd: string;
    status: "pending_native_verification" | "archive_only";
    suggested_project: string | null;
    reason?: string | null;
  }[];
}

export type ItemPreview =
  | { kind: "session"; cwd: string; timestamp: string | null; text: string | null; truncated: boolean; scanLimited: boolean }
  | { kind: "text"; text: string; truncated: boolean }
  | { kind: "image"; mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; data: string }
  | { kind: "metadata"; fileType: string | null; bytes: number; imageTooLarge?: boolean };

export interface SavedBundle {
  bundle: string;
  bundle_bytes?: number | null;
}

export interface RestoreReport {
  providers?: (RestoreReport & { agent: Agent })[];
  agent?: Agent;
  claude_profile?: {
    settings: string | null;
    memories: { source: string; destination: string | null; files: string[]; index_included: boolean }[];
  };
  claude_sessions?: { id: string; source: string; cwd: string | null; resume_command?: string }[];
  dependencies?: DependencyChecklist | null;
  plan_id: string;
  destination: string;
  selected_files: string[];
  native_candidates?: string[];
  archive_only?: string[];
  skills_need_link?: string[];
  codex_home?: string;
  project_directory?: string | null;
  linked_checkout?: {
    path: string;
    head: string;
    branch: string;
    changes: string[];
    snapshot_directory: string;
  } | null;
  continue_command?: string;
  command_shell?: "posix" | "powershell";
  memory_stores?: MemoryStore[];
  workspaces?: { source: string; destination: string; head: string; branch: string }[];
  configuration?: string[];
  references?: FileReference[];
}

export interface FileReference {
  session_id?: string;
  source_file?: string;
  source: string;
  target: string | null;
  status: "linked" | "missing" | "archive_only";
}

export type ConfigurationAction = "activate" | "rollback";

export interface ConfigurationPlan {
  plan_id: string;
  action: ConfigurationAction;
  items: { path: string; status: "create" | "unchanged" | "conflict_skipped" | "remove" | "already_missing" | "edited_skipped"; preview?: string | null }[];
  changed: string[];
  rollback_available: boolean;
}

export interface MemoryStore {
  version: "v1" | "v2";
  directory: string;
  path: string;
  files: number;
  bytes: number;
  status: "will_restore" | "restored_unverified" | "summary_missing" | "summary_unsupported";
  launch_command?: string | null;
}

export interface MemoryVerification {
  verified: { version: MemoryStore["version"]; status: "summary_readable"; launch_command?: string }[];
  failed: { version: MemoryStore["version"]; reason: string }[];
}

export interface SessionVerification {
  verified: { id: string; name?: string | null; turns: number; turns_truncated?: boolean; cwd?: string; resume_command?: string }[];
  failed: { id: string; reason: string }[];
  archive_only: string[];
  codex_client?: string | null;
}

export interface SyncReport {
  destination: string;
  plan_id: string;
  sessions: { id: string; path: string; action: "new" | "fast_forward" | "unchanged" | "target_ahead" | "conflict" | "unmapped" }[];
  configuration?: { path: string; status: "create" | "unchanged" | "conflict_skipped"; preview: string }[];
  configuration_applied?: string[];
  operation_id?: string | null;
  applied?: string[];
  errors?: { id: string; reason: string }[];
  backup_directory?: string;
  verification?: SessionVerification;
  verification_error?: string;
}

export type Pick = "bundle" | "identity" | "project" | "destination" | "syncDestination" | "codex" | "knowledge" | "reference";
export type UpdateStatus =
  | { status: "unsupported" | "unconfigured" }
  | { status: "current"; current_version: string }
  | { status: "available"; version: string };

export type UpdateDownloadProgress =
  | { phase: "installing" }
  | { phase: "downloading"; percent: number | null };

export type RestoreProgress =
  | { phase: "reading"; percent: number }
  | { phase: "opening" }
  | { phase: "checking"; agent: Agent; percent: number }
  | { phase: "workspace"; agent: Agent }
  | { phase: "finishing" };

export type BundleDrag =
  | { type: "enter" | "drop"; paths: string[] }
  | { type: "leave" };

export type MenuAction =
  | "settings"
  | "receiving-keys"
  | "check-update"
  | "open-bundle"
  | "open-restore-folder"
  | "view-export"
  | "view-import"
  | "view-sync"
  | "rescan"
  | "find";

export interface Desktop {
  inventory(agent?: Agent): Promise<Inventory>;
  onBundleOpened(notify: () => void): Promise<() => void>;
  onBundleDrag(notify: (event: BundleDrag) => void): Promise<() => void>;
  onMenuAction(notify: (action: MenuAction) => void): Promise<() => void>;
  syncMenuLanguage(language: string): Promise<void>;
  takeOpenedBundle(): Promise<string | null>;
  checkUpdate(): Promise<UpdateStatus>;
  installUpdate(version: string, onProgress: (progress: UpdateDownloadProgress) => void): Promise<void>;
  restartAfterUpdate(): Promise<void>;
  pick(kind: Pick): Promise<string | null>;
  previewItem(category: "skills" | "sessions" | "artifacts" | "guidance" | "memories" | "configuration", name: string, agent?: Agent): Promise<ItemPreview>;
  previewExport(selection: Selection, recipient?: string): Promise<ExportPreview>;
  saveExport(selection: Selection, approvedPlan: string, recipient?: string): Promise<SavedBundle | null>;
  previewExportSet(selections: Selection[], recipient?: string): Promise<ExportPreview>;
  saveExportSet(selections: Selection[], approvedPlan: string, recipient?: string): Promise<SavedBundle | null>;
  generateKey(): Promise<{ identity: string; recipient: string } | null>;
  bundleEncrypted(bundle: string): Promise<boolean>;
  restore(bundle: string, identity: string | undefined, dest: string, approvedPlan?: string, relinks?: Record<string, string>, existingProject?: string, onProgress?: (progress: RestoreProgress) => void): Promise<RestoreReport>;
  openRestoredProject(dest: string, index?: number): Promise<void>;
  loadRestoreReport(dest: string): Promise<RestoreReport>;
  manageConfiguration(dest: string, action: ConfigurationAction, plan?: string): Promise<ConfigurationPlan>;
  verifyRestoredSessions(dest: string, codexBin?: string): Promise<SessionVerification>;
  verifyRestoredMemories(dest: string, codexBin?: string): Promise<MemoryVerification>;
  syncSessions(bundle: string, identity: string | undefined, dest: string, plan?: string, codexBin?: string, options?: SyncOptions): Promise<SyncReport>;
  checkReconnection(dest: string): Promise<ReconnectionCheck>;
  restoreHistory(dest: string): Promise<RestoreHistory>;
  rollbackSync(dest: string, operation: string, plan?: string): Promise<SyncRollback>;
}
