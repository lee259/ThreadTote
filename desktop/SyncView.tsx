import { Button, CopyButton } from "@mantine/core";
import { type RefObject, useState } from "react";
import { RouteCard } from "./RouteCard";
import { SYNC_LABELS, SYNC_ORDER, parseSessionPath } from "./format";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconRefresh,
  IconSync,
  IconTerminal,
} from "./icons";
import type { SyncReport } from "./protocol";

export interface SyncViewProps {
  bundlePath: string;
  bundleEncrypted: boolean;
  identityPath: string;
  syncDestination: string;
  syncPreview?: SyncReport;
  syncResult?: SyncReport;
  syncError?: string;
  codexBin?: string;
  syncHeading: RefObject<HTMLHeadingElement | null>;
  disabled: boolean;
  onPickBundle: () => void;
  onPickDestination: () => void;
  onPickIdentity: () => void;
  onPickCodex: () => void;
  onOpenKeyModal: () => void;
  onPreview: () => void;
  onApply: () => void;
}

function SyncChanges({ report, applied }: { report: SyncReport; applied: boolean }) {
  const written = new Set(report.applied);
  const writeErrors = new Map(report.errors?.map(error => [error.id, error.reason]));
  const readErrors = new Map(report.verification?.failed.map(error => [error.id, error.reason]));
  const rows = SYNC_ORDER.flatMap(action =>
    report.sessions.filter(session => session.action === action),
  );

  if (rows.length === 0) {
    return <p className="view-subtitle">这个迁移包没有会话。</p>;
  }

  return (
    <ul className="sync-changes" aria-label="会话变更清单">
      {rows.map(session => {
        const parsed = parseSessionPath(session.path, session.id);
        const writes = session.action === "new" || session.action === "fast_forward";
        const writeError = writeErrors.get(session.id);
        const readError = readErrors.get(session.id);
        const label =
          applied && writes
            ? written.has(session.id)
              ? "已写入"
              : "写入失败"
            : SYNC_LABELS[session.action];
        const attention = Boolean(
          writeError ||
            readError ||
            session.action === "conflict" ||
            session.action === "unmapped",
        );

        return (
          <li key={session.id} className="sync-change">
            <div className="sync-change-main" title={session.path}>
              <div className="sync-change-file">
                <span className="sync-change-name tabular">{parsed.title}</span>
                {parsed.shortId && (
                  <span className="sync-change-id mono">{parsed.shortId}</span>
                )}
              </div>
              <span className="sync-change-path mono">{session.path}</span>
            </div>
            <div className="sync-change-status">
              <span
                className="pill"
                data-tone={attention ? "warning" : writes ? "accent" : "neutral"}
              >
                {label}
              </span>
              {readError && (
                <span className="pill" data-tone="warning">
                  验证失败
                </span>
              )}
            </div>
            {(writeError || readError) && (
              <span className="sync-change-error">{writeError || readError}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function SyncView({
  bundlePath,
  bundleEncrypted,
  identityPath,
  syncDestination,
  syncPreview,
  syncResult,
  syncError,
  codexBin,
  syncHeading,
  disabled,
  onPickBundle,
  onPickDestination,
  onPickIdentity,
  onPickCodex,
  onOpenKeyModal,
  onPreview,
  onApply,
}: SyncViewProps) {
  const [backupOpen, setBackupOpen] = useState(false);

  const previewSessions = syncPreview?.sessions ?? [];
  const syncNewCount = previewSessions.filter(item => item.action === "new").length;
  const syncUpdateCount = previewSessions.filter(item => item.action === "fast_forward").length;
  const syncUnchangedCount = previewSessions.filter(item => item.action === "unchanged").length;
  const syncAttentionCount = previewSessions.filter(
    item =>
      item.action === "conflict" ||
      item.action === "unmapped" ||
      item.action === "target_ahead",
  ).length;
  const canWriteSync = syncNewCount + syncUpdateCount > 0;
  const canPreview =
    Boolean(bundlePath) &&
    Boolean(syncDestination) &&
    (!bundleEncrypted || Boolean(identityPath));

  const showConfirmAction = Boolean(syncPreview && (canWriteSync || syncUnchangedCount > 0));

  return (
    <section className="view-shell" aria-label="同步 Codex 会话">
      <header className="view-head">
        <div className="view-head-copy">
          <h1>同步 Codex 会话</h1>
          <p className="view-subtitle">
            将新迁移包中的会话单向增量合并到已有恢复目录，写入前自动备份并可验证读取。
          </p>
        </div>
      </header>

      <div className="flow-scroll">
        <div className="flow-container">
          <RouteCard
            bundlePath={bundlePath}
            bundleEncrypted={bundleEncrypted}
            destinationLabel="已有恢复目录"
            destinationPlaceholder="选择之前恢复过的目标目录"
            destinationPath={syncDestination}
            destinationKind="sync"
            identityPath={identityPath}
            disabled={disabled}
            onPickBundle={onPickBundle}
            onPickDestination={onPickDestination}
            onPickIdentity={onPickIdentity}
            onOpenKeyModal={onOpenKeyModal}
          />

          {(syncPreview || syncResult || codexBin) && (
            <div className="cli-strip">
              <div className="cli-strip-info">
                <IconTerminal size={14} />
                <span>验证用 Codex CLI</span>
                {codexBin ? (
                  <code className="mono" title={codexBin}>
                    {codexBin}
                  </code>
                ) : (
                  <span className="view-subtitle">默认自动检测本机安装路径</span>
                )}
              </div>
              <Button size="xs" variant="default" disabled={disabled} onClick={onPickCodex}>
                选择 Codex CLI
              </Button>
            </div>
          )}

          <div className="stage-card">
            <div className="stage-body">
              {syncError ? (
                <div className="sync-warning-box" role="alert">
                  <div className="sync-warning-head">
                    <IconAlertTriangle size={17} />
                    <h2 tabIndex={-1} ref={syncHeading}>
                      需要重新预览
                    </h2>
                  </div>
                  <p className="sync-warning-text">{syncError}</p>
                </div>
              ) : syncPreview ? (
                <>
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <h2 tabIndex={-1} ref={syncHeading}>
                        会话同步预览
                      </h2>
                      <span className="view-subtitle tabular">
                        {previewSessions.length} 个会话 · {syncNewCount + syncUpdateCount} 个待写入
                      </span>
                    </div>
                    <div className="metric-pills">
                      {syncNewCount > 0 && (
                        <span className="pill" data-tone="accent">
                          新增 {syncNewCount}
                        </span>
                      )}
                      {syncUpdateCount > 0 && (
                        <span className="pill" data-tone="accent">
                          更新 {syncUpdateCount}
                        </span>
                      )}
                      {syncAttentionCount > 0 && (
                        <span className="pill" data-tone="warning">
                          需注意 {syncAttentionCount}
                        </span>
                      )}
                      {syncUnchangedCount > 0 && (
                        <span className="pill" data-tone="neutral">
                          已同步 {syncUnchangedCount}
                        </span>
                      )}
                    </div>
                  </div>

                  <SyncChanges report={syncPreview} applied={false} />

                  {!canWriteSync && (
                    <p className="view-subtitle">本次无需写入会话。</p>
                  )}
                </>
              ) : syncResult ? (
                <>
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <span className="status-badge-icon" data-tone="success">
                        <IconCheck size={15} />
                      </span>
                      <h2 tabIndex={-1} ref={syncHeading}>
                        会话同步结果
                      </h2>
                    </div>
                    <span className="pill" data-tone="success">
                      已写入 {syncResult.applied?.length ?? 0} 个会话。
                    </span>
                  </div>

                  {syncResult.verification_error && (
                    <div className="sync-warning-box" role="alert">
                      <div className="sync-warning-head">
                        <IconAlertTriangle size={16} />
                        <strong>无法完成读取验证</strong>
                      </div>
                      <p className="sync-warning-text">{syncResult.verification_error}</p>
                    </div>
                  )}

                  {syncResult.verification && (
                    <div className="verify-summary" role="status">
                      Codex 可读取 {syncResult.verification.verified.length} 个会话，验证失败{" "}
                      {syncResult.verification.failed.length} 个。
                    </div>
                  )}

                  <SyncChanges report={syncResult} applied />

                  {syncResult.backup_directory && (
                    <div className="backup-disclosure">
                      <button
                        type="button"
                        className="disclosure-btn"
                        aria-expanded={backupOpen}
                        onClick={() => setBackupOpen(prev => !prev)}
                      >
                        {backupOpen ? (
                          <IconChevronDown size={15} />
                        ) : (
                          <IconChevronRight size={15} />
                        )}
                        <span>备份目录</span>
                      </button>
                      {backupOpen && (
                        <div className="backup-path-row">
                          <code className="mono">{syncResult.backup_directory}</code>
                          <CopyButton value={syncResult.backup_directory}>
                            {({ copied, copy }) => (
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                leftSection={
                                  copied ? <IconCheck size={12} /> : <IconCopy size={12} />
                                }
                                onClick={copy}
                              >
                                {copied ? "已复制" : "复制"}
                              </Button>
                            )}
                          </CopyButton>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="stage-empty-body">
                  <span className="stage-empty-icon">
                    <IconSync size={22} />
                  </span>
                  <div className="stage-empty-copy">
                    <h2>会话变更</h2>
                    <p>选择迁移包和已有恢复目录，预览即将写入的会话。</p>
                  </div>
                </div>
              )}
            </div>

            <footer className="stage-footer">
              <span className="stage-footer-note">
                {syncPreview && canWriteSync
                  ? "确认前请先关闭使用此恢复目录的 Codex。"
                  : "同步仅处理迁移包中的会话，更新前会自动备份旧文件。"}
              </span>
              <div className="stage-footer-actions">
                {showConfirmAction ? (
                  <>
                    <Button
                      variant="default"
                      leftSection={<IconRefresh size={14} />}
                      disabled={disabled}
                      onClick={onPreview}
                    >
                      重新预览
                    </Button>
                    <Button disabled={disabled} onClick={onApply}>
                      {canWriteSync ? "确认同步" : "验证已有会话"}
                    </Button>
                  </>
                ) : (
                  <Button disabled={disabled || !canPreview} onClick={onPreview}>
                    {syncError || syncResult || syncPreview ? "重新预览" : "预览会话同步"}
                  </Button>
                )}
              </div>
            </footer>
          </div>
        </div>
      </div>
    </section>
  );
}
