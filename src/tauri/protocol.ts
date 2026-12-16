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
  worktree_parents?: Record<string, string>;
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
  file_fingerprints?: Record<string, [string, number, number]>;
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

export interface PreviewToolCall {
  name: string;
  summary?: string | null;
}

export interface PreviewMessage {
  role: "user" | "assistant";
  text: string;
  timestamp?: string | null;
  truncated?: boolean;
  thinking?: string | null;
  tools?: PreviewToolCall[];
}

export type ItemPreview =
  | {
    kind: "session";
    cwd: string;
    timestamp: string | null;
    model?: string | null;
    text: string | null;
    truncated: boolean;
    scanLimited: boolean;
    bytes?: number;
    messages?: PreviewMessage[];
    messageCount?: number;
    messagesTruncated?: boolean;
    toolCount?: number;
  }
  | { kind: "text"; text: string; truncated: boolean; bytes?: number; lineCount?: number }
  | { kind: "image"; mime: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; data: string; bytes?: number }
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

export type Pick = "projectsFolder" | "bundle" | "identity" | "project" | "destination" | "syncDestination" | "codex" | "knowledge" | "reference";
export type UpdateStatus =
  | { status: "unsupported" | "unconfigured" }
  | { status: "current"; current_version: string }
  | { status: "available"; version: string };

export type UpdateDownloadProgress =
  | { phase: "installing" }
  | { phase: "downloading"; percent: number | null; received?: number; total?: number | null };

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
  | "auto-sync-settings"
  | "receiving-keys"
  | "check-update"
  | "open-bundle"
  | "open-restore-folder"
  | "view-export"
  | "view-import"
  | "view-sync"
  | "update-from-bundle"
  | "rescan"
  | "find";

export type HookEvent =
  | "pre_export"
  | "post_export"
  | "pre_restore"
  | "post_restore"
  | "pre_sync"
  | "post_sync"
  | "on_conflict"
  | "on_error";

export interface HookRule {
  id: string;
  event: HookEvent;
  command: string;
  args: string[];
  enabled: boolean;
  blocking?: boolean | null;
  timeout_secs: number;
  agents: string[];
  cwd?: string | null;
}

export interface HookRunRecord {
  timestamp: number;
  hook_id: string;
  event: HookEvent;
  blocking: boolean;
  success: boolean;
  exit_code?: number | null;
  timed_out: boolean;
  duration_ms: number;
  stdout: string;
  stderr: string;
  error?: string | null;
}

export interface HooksConfigResponse {
  config_path: string;
  hooks: HookRule[];
}

export interface HookLogsResponse {
  log_path: string;
  runs: HookRunRecord[];
}

export type SyncTransport =
  | { kind: "folder"; path: string }
  | { kind: "git"; repo_url: string; branch: string; local_clone: string };

export type SyncSchedule =
  | { mode: "interval"; minutes: number }
  | { mode: "hourly"; minute: number }
  | { mode: "daily"; hour: number; minute: number }
  | { mode: "weekly"; days: number[]; hour: number; minute: number };

export interface AutoSyncPathMapping {
  remote_prefix: string;
  local_prefix: string;
}

export interface AutoSyncConfig {
  share_workspaces?: boolean;
  enabled: boolean;
  transport: SyncTransport;
  device_id: string;
  agents: Agent[];
  recipient?: string | null;
  identity?: string | null;
  interval_minutes: number;
  schedule?: SyncSchedule | null;
  auto_merge: boolean;
  path_mappings?: AutoSyncPathMapping[];
  keep_running_in_background?: boolean;
}

export interface AutoSyncConfigResponse {
  config_path: string;
  config: AutoSyncConfig;
  icloud_folder?: string | null;
}

export interface ConflictPreview {
  local_path: string;
  local_bytes: number;
  remote_bytes: number;
  binary: boolean;
  truncated: boolean;
  lines: { local: number | null; remote: number | null; text: string }[];
}

export interface AutoSyncConflict {
  device_id: string;
  agent: Agent;
  category: string;
  relative_path: string;
  reason: string;
  local_missing?: boolean;
  review_hash?: string;
}

export interface SyncPullIssue {
  device_id: string;
  relative_path?: string | null;
  reason: string;
}

export interface ProgressCount {
  done: number;
  total: number;
}

export interface AutoSyncProgress {
  run_id?: string;
  source?: "manual" | "background" | "export";
  report?: AutoSyncReport;
  error?: string;
  stage: "idle" | "completed" | "cancelled" | "failed" | "connecting" | "scanning" | "pushing" | "uploading" | "pushed" | "pulling" | string;
  completed?: number | null;
  total?: number | null;
  transfer?: string | null;
  current_agent?: Agent | null;
  current_category?: string | null;
  current_file?: string | null;
  uploaded_files?: number | null;
  batch_index?: number | null;
  agent_progress?: Record<string, ProgressCount> | null;
  category_progress?: Record<string, ProgressCount> | null;
  synced_keys?: string[] | null;
}

export type AutoSyncItemStatus = "synced" | "pending_new" | "pending_update" | "pending_chunked" | "excluded_size" | "pending_removal";

export interface AutoSyncStatusItem {
  key: string;
  agent: Agent;
  category: string;
  relative_path: string;
  bytes: number;
  status: AutoSyncItemStatus;
}

export type RepairProgress =
  | { stage: "checking" | "downloading" | "verifying" | "replacing" }
  | { stage: "receiving" | "resolving" | "checking_out"; percent: number };

export interface SyncProject {
  source: string;
  origin: string | null;
  branch: string;
  head: string;
  sessions: number;
}

export interface PeerProject extends SyncProject {
  session_keys?: string[];
  memory_prefix?: string;
  device: string;
  token: string;
  matched: string | null;
  local_head: string | null;
  changes: number | null;
}

export type RestoreChoice = { token: string; link: boolean; path: string; manual?: false };
export type RestorePlan = { folder: string; rows: (RestoreChoice | { token: string; manual: true })[] };

export interface WorkspaceList {
  remote_error?: string | null;
  enabled: boolean;
  local: SyncProject[];
  remote: PeerProject[];
  legacy: string[];
}

export interface WorkspacePreview {
  plan: string;
  files: string[];
  untracked: string[];
  bytes: number;
  head: string;
  encrypted: boolean;
}

export type CompactRequest = { action: "prepare" } | { action: "apply"; plan: string } | { action: "restore"; revision: string };
export interface CompactReport {
  tip: string;
  tree: string;
  commits: number;
  files: number;
  history_bytes: number;
  snapshot_bytes: number;
  backup: string;
  backup_bytes: number;
  plan: string;
  compacted?: string | null;
}

export type CleanupRequest = { action: "preview" | "preview_storage" } | { action: "apply" | "migrate"; plan: string } | { action: "undo"; revision: string };
export interface CleanupResult {
  devices?: Record<string, number>;
  count?: number;
  migrated?: number;
  plan?: string;
  rows?: Array<{
    device: string;
    key: string;
    keep_device: string;
    keep_key: string;
    bytes: number;
    reason: "exact" | "paths" | "compression" | "prefix";
  }>;
  bytes?: number;
  skipped?: string[];
  undo?: { revision: string; count: number } | null;
  removed?: number;
  restored?: number;
}

export interface IncomingStatus {
  projects?: PeerProject[];
  stale_error?: string;
  duplicate_candidates?: number;
  cleanup_undo?: boolean;
  storage_undo?: boolean;
  legacy_files?: number;
  devices: string[];
  items: Array<{
    agent: Agent;
    category: string;
    relative_path: string;
    bytes: number;
    device_id: string;
    review: boolean;
  }>;
}

export interface AutoSyncStatusSnapshot {
  shared_origins?: Record<string, boolean>;
  pending_conflicts?: AutoSyncConflict[];
  can_repair_cache?: boolean;
  configured: boolean;
  total: number;
  synced: number;
  pending_new: number;
  pending_update: number;
  pending_removal?: number;
  excluded_size?: number;
  plan_id?: string;
  preview_config?: AutoSyncConfig;
  last_sync_at?: number | null;
  items: AutoSyncStatusItem[];
}

export interface AutoSyncReport {
  recording_error?: string | null;
  timestamp: number;
  direction: "both" | "push" | "pull";
  device_id: string;
  pushed_added: number;
  pushed_updated: number;
  pushed_removed: number;
  pending_removals?: number;
  pushed_unchanged: number;
  pulled_new: number;
  pulled_updated: number;
  pulled_skipped: number;
  pulled_recovered?: number;
  pull_issues?: SyncPullIssue[];
  conflicts: AutoSyncConflict[];
  backup_directory?: string | null;
  hooks_ran: HookRunRecord[];
}

export interface AutoSyncHistoryEntry {
  timestamp: number;
  trigger?: "manual" | "automatic" | "command_line" | "unknown";
  direction: "both" | "push" | "pull";
  device_id: string;
  pushed_added: number;
  pushed_updated: number;
  pushed_removed: number;
  pending_removals?: number;
  pushed_unchanged: number;
  pulled_new: number;
  pulled_updated: number;
  pulled_skipped: number;
  pulled_recovered?: number;
  pull_issues?: SyncPullIssue[];
  conflicts: AutoSyncConflict[];
  backup_directory?: string | null;
  error?: string | null;
}

export interface AutoSyncHistoryResponse {
  history: AutoSyncHistoryEntry[];
  pending_conflicts: AutoSyncConflict[];
}

export interface AutoSyncConnectionTest {
  ok: boolean;
  transport: string;
  detail: string;
  remote_devices: string[];
}

export type AutoSyncConflictResolution = "keep_local" | "use_remote";

export interface AutoSyncConflictResolveResult {
  resolved: boolean;
  resolution: AutoSyncConflictResolution;
  local_path: string;
  backup_path?: string | null;
  remaining_conflicts: AutoSyncConflict[];
}

export interface AutoSyncSchedulerStatus {
  supported: boolean;
  installed: boolean;
  backend: string;
  target_path?: string | null;
  cli_path?: string | null;
  detail: string;
}

export interface AutostartStatus {
  supported: boolean;
  enabled: boolean;
  backend: string;
  detail: string;
}

export interface ExportPreviewProgress {
  provider_index: number;
  provider_total: number;
  phase: "workspaces" | "files" | string;
  completed: number;
  total: number;
  detail?: string | null;
}

export interface Desktop {
  inventory(agent?: Agent): Promise<Inventory>;
  onBundleOpened(notify: () => void): Promise<() => void>;
  onBundleDrag(notify: (event: BundleDrag) => void): Promise<() => void>;
  onMenuAction(notify: (action: MenuAction) => void): Promise<() => void>;
  syncMenuLanguage(language: string): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  takeOpenedBundle(): Promise<string | null>;
  checkUpdate(): Promise<UpdateStatus>;
  installUpdate(version: string, onProgress: (progress: UpdateDownloadProgress) => void): Promise<void>;
  restartAfterUpdate(): Promise<void>;
  pick(kind: Pick): Promise<string | null>;
  previewItem(category: "skills" | "sessions" | "artifacts" | "guidance" | "memories" | "configuration", name: string, agent?: Agent, limit?: number): Promise<ItemPreview>;
  previewExport(selection: Selection, recipient?: string, onProgress?: (progress: ExportPreviewProgress) => void): Promise<ExportPreview>;
  saveExport(selection: Selection, approvedPlan: string, recipient?: string, onProgress?: (progress: ExportPreviewProgress) => void): Promise<SavedBundle | null>;
  previewExportSet(selections: Selection[], recipient?: string, onProgress?: (progress: ExportPreviewProgress) => void): Promise<ExportPreview>;
  cancelExportPreview(): Promise<void>;
  saveExportSet(selections: Selection[], approvedPlan: string, recipient?: string, onProgress?: (progress: ExportPreviewProgress) => void): Promise<SavedBundle | null>;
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
  getHooksConfig(): Promise<HooksConfigResponse>;
  saveHooksConfig(hooks: HookRule[]): Promise<HooksConfigResponse>;
  testHook(id: string): Promise<HookRunRecord>;
  getHookLogs(limit?: number): Promise<HookLogsResponse>;
  getAutoSyncConfig(): Promise<AutoSyncConfigResponse>;
  saveAutoSyncConfig(config: AutoSyncConfig): Promise<AutoSyncConfigResponse>;
  configureWorkspaces(enabled: boolean): Promise<{ enabled: boolean }>;
  planProjects(folder: string, tokens: string[]): Promise<RestorePlan>;
  restoreProjects(folder: string, items: RestoreChoice[], progress: (index: number) => void): Promise<{ token: string; error: string | null }[]>;
  listSyncWorkspaces(search?: string): Promise<WorkspaceList>;
  previewWorkspaceChanges(root: string, include: string[]): Promise<WorkspacePreview>;
  shareWorkspaceChanges(root: string, include: string[], plan: string): Promise<{ bytes: number }>;
  restoreSyncWorkspace(request: { action: "link" | "clone"; token: string; device: string; path: string; from?: string; changes?: boolean }): Promise<{ path: string; sessions: number }>;
  compactSyncHistory(request: CompactRequest, runId: string, progress: (event: AutoSyncProgress) => void, expectedTransport: AutoSyncConfig["transport"]): Promise<CompactReport>;
  syncCleanup(request: CleanupRequest, onProgress?: (progress: [number, number]) => void): Promise<CleanupResult>;
  getIncomingSync(afterSync?: boolean): Promise<IncomingStatus>;
  repairGitCache(onProgress?: (progress: RepairProgress) => void): Promise<string>;
  getAutoSyncStatus(preview?: boolean, removalsOnly?: boolean): Promise<AutoSyncStatusSnapshot>;
  runWorkbenchSync(approvedRemovals: string | undefined, runId: string): Promise<AutoSyncReport>;
  runAutoSync(direction?: "both" | "push" | "pull", approvedPlan?: string, runId?: string): Promise<AutoSyncReport>;
  pushSelectionToRemote(selections: Selection[], runId?: string): Promise<AutoSyncReport>;
  cancelAutoSync(runId?: string): Promise<void>;
  installClaudeSyncHook(options?: { bin?: string; event?: string; command?: string }): Promise<{ settings_path: string; installed: boolean }>;
  installCodexSyncHook(options?: { bin?: string; event?: string; command?: string }): Promise<{ settings_path: string; installed: boolean }>;
  testAutoSyncConnection(config?: AutoSyncConfig): Promise<AutoSyncConnectionTest>;
  getAutoSyncHistory(limit?: number): Promise<AutoSyncHistoryResponse>;
  previewAutoSyncConflict(conflict: AutoSyncConflict): Promise<ConflictPreview>;
  resolveAutoSyncConflict(options: {
    conflicts: AutoSyncConflict[];
    resolution: AutoSyncConflictResolution;
  }): Promise<AutoSyncConflictResolveResult>;
  getAutoSyncScheduler(): Promise<AutoSyncSchedulerStatus>;
  installAutoSyncScheduler(config?: AutoSyncConfig): Promise<AutoSyncSchedulerStatus>;
  uninstallAutoSyncScheduler(): Promise<AutoSyncSchedulerStatus>;
  getAutostartStatus(): Promise<AutostartStatus>;
  setAutostartEnabled(enabled: boolean): Promise<AutostartStatus>;
  onAutoSyncCompleted(handler: (report: AutoSyncReport) => void): Promise<() => void>;
  onAutoSyncProgress(handler: (progress: AutoSyncProgress) => void): Promise<() => void>;
}
