import { ExportPreviewProgress } from "./ExportPreviewProgress";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import * as scopeStyles from "./WorkspaceScope.css";
import type { ExportViewProps } from "./ExportView.types";
import { SavedBundlePanel } from "./ExportOverview";
import { WorkspaceScope } from "./WorkspaceScope";
import { ExportPreviewPanel } from "./ExportPreviewPanel";
import { RemoteSyncModal } from "./RemoteSyncModal";
import { useLanguage } from "../i18n/i18n";
import { Checkbox, TextInput } from "@mantine/core";
import { type ReactNode, useEffect, useState } from "react";
import { ItemPreviewModal, type PreviewItem } from "./ItemPreviewModal";
import { isValidRecipient } from "./selection";
import type { Agent, ItemPreview } from "../tauri/protocol";

export function ExportView({
  canExport,
  bundleCount,
  agentScopes,
  sourceBytes,
  bundleWorkspaceCount,
  incompleteSourceSize,
  missingBundleWorkspaces,
  scopeEditor,
  scopeScroll,
  onScopeEditorChange,
  includedAgents,
  onToggleAgent,
  encrypt,
  recipient,
  exportPreview,
  stalePreviewReason,
  changedPreviewPaths,
  savedPath,
  savedBytes,
  exportHeading,
  disabled,
  scanning,
  preparingPreview,
  previewProviders,
  previewProgress,
  saving,
  onToggleFile,
  onBatchToggleFiles,
  onClearAgents,
  onSelectAllAgents,
  onPickProject,
  onIncludeProject,
  onRemoveProject,
  onToggleWorkspace,
  onPickKnowledge,
  onRemoveKnowledge,
  onExtrasChange,
  onEncryptChange,
  onDependenciesChange,
  onToggleDependency,
  onBatchToggleDependencies,
  onRecipientChange,
  onScan,
  onWorkspacesChange,
  onRestore,
  onPreviewItem,
  onPreview,
  onBackToSelect,
  onSave,
  remoteConfig,
  lastRemoteSyncReport,
  syncingRemote,
  remoteSyncCancelling,
  remoteSyncProgress,
  remoteSetupOpen,
  onSyncToRemote,
  onOpenRemoteSetup,
  onCancelRemoteSync,
  onCloseRemoteSetup,
  onRemoteSetupSaved,
  modeNav,
  onCancelTask,
}: ExportViewProps & {
  modeNav?: ReactNode;
  onCancelTask: () => void;
  onRestore: (bundlePath?: string) => void;
}) {
  const { t } = useLanguage();
  const [itemPreview, setItemPreview] = useState<{
    item: PreviewItem;
    agent?: Agent;
    result?: ItemPreview;
    error?: string;
    loadingMore?: boolean;
  }>();

  useEffect(() => {
    exportHeading.current?.focus({ preventScroll: true });
  }, [exportHeading, exportPreview, savedPath]);

  async function openItemPreview(item: PreviewItem, source?: Agent) {
    setItemPreview({ item, agent: source });
    try {
      const result = await onPreviewItem(item.category, item.path, source);
      setItemPreview(current => current?.item === item ? { item, agent: source, result } : current);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setItemPreview(current => current?.item === item ? { item, agent: source, error: message } : current);
    }
  }

  async function loadMoreItemPreview(nextLimit: number) {
    const active = itemPreview;
    if (!active || active.loadingMore) return;
    setItemPreview(current => current?.item === active.item ? { ...current, loadingMore: true } : current);
    try {
      const result = await onPreviewItem(active.item.category, active.item.path, active.agent, nextLimit);
      setItemPreview(current => current?.item === active.item
        ? { item: active.item, agent: active.agent, result, loadingMore: false }
        : current);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setItemPreview(current => current?.item === active.item
        ? { ...current, error: message, loadingMore: false }
        : current);
    }
  }

  const previewAgentScope = itemPreview?.agent
    ? agentScopes.find(scope => scope.agent === itemPreview.agent)
    : undefined;
  const previewItemIncluded = itemPreview && previewAgentScope
    ? previewAgentScope.selected[itemPreview.item.category].includes(itemPreview.item.path)
    : undefined;

  const trimmedRecipient = recipient.trim();
  const recipientError =
    encrypt && trimmedRecipient.length > 0 && !isValidRecipient(trimmedRecipient)
      ? t("Enter a public key starting with age1, using lowercase letters and digits.")
      : undefined;

  const encryptionControls = (
    <div className={scopeStyles.encryptBlock}>
      <Checkbox
        size="xs"
        label={t("Encrypt with the recipient’s public key")}
        checked={encrypt}
        disabled={disabled}
        onChange={event => onEncryptChange(event.currentTarget.checked)}
      />
      {encrypt && (
        <TextInput
          label={t("Recipient’s public key")}
          placeholder="age1…"
          spellCheck={false}
          disabled={disabled}
          value={recipient}
          description={trimmedRecipient.length === 0 ? t("Recipient public key required") : undefined}
          error={recipientError}
          classNames={{ input: "mono" }}
          onChange={event => onRecipientChange(event.currentTarget.value)}
        />
      )}
    </div>
  );

  const task = preparingPreview ? <ExportPreviewProgress providers={previewProviders} progress={previewProgress} />
    : saving ? <WorkbenchTask label={t("Exporting the bundle…")} running /> : undefined;

  if (savedPath) {
    return (
      <SavedBundlePanel
        modeNav={modeNav}
        disabled={disabled}
        savedPath={savedPath}
        savedBytes={savedBytes}
        heading={exportHeading}
        onRestore={onRestore}
        onBack={onBackToSelect}
      />
    );
  }

  if (exportPreview) {
    const providerCounts: Partial<Record<Agent, number>> = {};
    for (const scope of agentScopes) {
      providerCounts[scope.agent] = scope.count;
    }
    return (
      <>
        <ExportPreviewPanel
          modeNav={modeNav}
          task={task}
          onCancelTask={preparingPreview ? onCancelTask : undefined}
          plan={exportPreview.plan}
          heading={exportHeading}
          count={bundleCount}
          providerCounts={providerCounts}
          source={exportPreview.selections[0]?.agent ?? "codex"}
          encrypt={encrypt}
          recipient={recipient}
          includesMemories={exportPreview.selections.some(selection => selection.memories.length > 0)}
          disabled={disabled}
          onIncludeProject={(path, source) => onIncludeProject(path, source, true)}
          onBackToSelect={onBackToSelect}
          onSave={onSave}
          onRefreshPreview={onPreview}
          staleReason={stalePreviewReason}
          changedPaths={changedPreviewPaths}
          remoteConfig={remoteConfig}
          lastRemoteSyncReport={lastRemoteSyncReport}
          syncingRemote={syncingRemote}
          remoteSyncCancelling={remoteSyncCancelling}
          remoteSyncProgress={remoteSyncProgress}
          onSyncToRemote={onSyncToRemote}
          onOpenRemoteSetup={onOpenRemoteSetup}
          onCancelRemoteSync={onCancelRemoteSync}
        />
        <RemoteSyncModal
          opened={remoteSetupOpen}
          onClose={onCloseRemoteSetup}
          onSavedAndStart={config => onRemoteSetupSaved(config)}
        />
      </>
    );
  }

  return (
    <>
      <WorkspaceScope
        modeNav={modeNav}
        task={task}
        onCancelTask={preparingPreview ? onCancelTask : undefined}
        agentScopes={agentScopes}
        includedAgents={includedAgents}
        scopeEditor={scopeEditor}
        scopeScroll={scopeScroll}
        onScopeEditorChange={onScopeEditorChange}
        disabled={disabled}
        scanning={scanning}
        canExport={canExport}
        sourceBytes={sourceBytes}
        bundleCount={bundleCount}
        bundleWorkspaceCount={bundleWorkspaceCount}
        incompleteSourceSize={incompleteSourceSize}
        missingBundleWorkspaces={missingBundleWorkspaces}
        exportHeading={exportHeading}
        encrypted={encrypt}
        needsKey={encrypt && !isValidRecipient(recipient)}
        encryption={encryptionControls}
        onToggleAgent={onToggleAgent}
        onToggleWorkspace={onToggleWorkspace}
        onToggleFile={onToggleFile}
        onBatchToggleFiles={onBatchToggleFiles}
        onClearAgents={onClearAgents}
        onSelectAllAgents={onSelectAllAgents}
        onWorkspacesChange={onWorkspacesChange}
        onDependenciesChange={onDependenciesChange}
        onToggleDependency={onToggleDependency}
        onBatchToggleDependencies={onBatchToggleDependencies}
        onPickProject={onPickProject}
        onRemoveProject={onRemoveProject}
        onPickKnowledge={onPickKnowledge}
        onRemoveKnowledge={onRemoveKnowledge}
        onExtrasChange={onExtrasChange}
        onScan={onScan}
        onPreview={onPreview}
        remoteConfig={remoteConfig}
        lastRemoteSyncReport={lastRemoteSyncReport}
        syncingRemote={syncingRemote}
        remoteSyncCancelling={remoteSyncCancelling}
        remoteSyncProgress={remoteSyncProgress}
        onSyncToRemote={onSyncToRemote}
        onOpenRemoteSetup={onOpenRemoteSetup}
        onCancelRemoteSync={onCancelRemoteSync}
        onPreviewItem={(item, source) => void openItemPreview(item, source)}
      />
      <RemoteSyncModal
        opened={remoteSetupOpen}
        onClose={onCloseRemoteSetup}
        onSavedAndStart={config => onRemoteSetupSaved(config)}
      />
      <ItemPreviewModal
        preview={itemPreview}
        included={previewItemIncluded}
        onLoadMore={nextLimit => void loadMoreItemPreview(nextLimit)}
        onToggleInclude={itemPreview?.agent && previewItemIncluded !== undefined
          ? () => {
            if (!itemPreview.agent) return;
            onToggleFile(itemPreview.item.category, itemPreview.item.path, !previewItemIncluded, itemPreview.agent);
          }
          : undefined}
        onClose={() => setItemPreview(undefined)}
      />
    </>
  );
}
