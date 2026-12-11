import type { Dispatch, RefObject, SetStateAction } from "react";
import type { Agent, AutoSyncConfig, AutoSyncProgress, AutoSyncReport, Desktop, ExportPreview, ExportPreviewProgress, Inventory, Selection } from "../tauri/protocol";
import type { CategoryKey, ExportSelectionState } from "./selection";

export interface ScopeEditorState {
  filter: Agent | "all";
  query: string;
  section: "workspaces" | "global";
  activeGroup?: string;
}

export interface AgentScopeSummary {
  agent: Agent;
  inventory?: Inventory;
  selected: ExportSelectionState;
  projects: string[];
  count: number;
  includeWorkspaces: boolean;
  includeDependencies: boolean;
  selectedDependencies: string[];
  knowledge: string[];
  extras: string;
}

export interface ExportViewProps {
  canExport: boolean;
  bundleCount: number;
  includedAgents: Agent[];
  agentScopes: AgentScopeSummary[];
  sourceBytes?: number;
  bundleWorkspaceCount: number;
  incompleteSourceSize: boolean;
  scopeEditor: ScopeEditorState;
  scopeScroll: RefObject<number>;
  onScopeEditorChange: Dispatch<SetStateAction<ScopeEditorState>>;
  missingBundleWorkspaces: number;
  onToggleAgent: (agent: Agent) => void;
  encrypt: boolean;
  recipient: string;
  exportPreview?: { selections: Selection[]; plan: ExportPreview };
  stalePreviewReason?: string;
  changedPreviewPaths?: string[];
  savedPath?: string;
  savedBytes?: number;
  exportHeading: RefObject<HTMLHeadingElement | null>;
  disabled: boolean;
  scanning: boolean;
  preparingPreview: boolean;
  saving: boolean;
  previewProviders: Agent[];
  previewProgress?: ExportPreviewProgress;
  onToggleFile: (key: CategoryKey, file: string, checked: boolean, agent?: Agent) => void;
  onBatchToggleFiles: (items: ReadonlyArray<{ agent: Agent; category: CategoryKey; path: string }>, checked: boolean) => void;
  onClearAgents: (agents: Agent[]) => void;
  onSelectAllAgents: (agents: Agent[]) => void;
  onPickProject: (source?: Agent) => void;
  onIncludeProject: (path: string, source?: Agent, refreshPreview?: boolean) => void;
  onRemoveProject: (path: string, source?: Agent) => void;
  onToggleWorkspace: (path: string, agents: Agent[], checked: boolean) => void;
  onPickKnowledge: (source?: Agent) => void;
  onRemoveKnowledge: (path: string, source?: Agent) => void;
  onExtrasChange: (value: string, source?: Agent) => void;
  onEncryptChange: (checked: boolean) => void;
  onDependenciesChange: (checked: boolean, source?: Agent) => void;
  onToggleDependency: (key: string, checked: boolean, source: Agent) => void;
  onBatchToggleDependencies: (keys: string[], checked: boolean, source: Agent) => void;
  onRecipientChange: (value: string) => void;
  onScan: () => void;
  onWorkspacesChange: (checked: boolean, source?: Agent) => void;
  onPreviewItem: Desktop["previewItem"];
  onPreview: () => void;
  onBackToSelect: () => void;
  onSave: () => void;
  remoteConfig?: AutoSyncConfig | null;
  lastRemoteSyncReport?: AutoSyncReport;
  syncingRemote: boolean;
  remoteSyncCancelling: boolean;
  remoteSyncProgress?: AutoSyncProgress;
  remoteSetupOpen: boolean;
  onSyncToRemote: () => void;
  onOpenRemoteSetup: () => void;
  onCancelRemoteSync: () => void;
  onCloseRemoteSetup: () => void;
  onRemoteSetupSaved: (config: AutoSyncConfig) => void;
}
