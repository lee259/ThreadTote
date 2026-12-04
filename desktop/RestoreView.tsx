import { Button, CopyButton } from "@mantine/core";
import { RouteCard } from "./RouteCard";
import {
  IconAlertTriangle,
  IconCheck,
  IconInfo,
  IconRefresh,
  IconRestore,
  IconTerminal,
} from "./icons";
import type { RestoreReport, SessionVerification } from "./protocol";

export interface RestoreViewProps {
  paths: { bundle: string; identity: string; destination: string };
  bundleEncrypted: boolean;
  restorePreview?: RestoreReport;
  restored?: RestoreReport;
  sessionCheck?: SessionVerification;
  codexBin?: string;
  disabled: boolean;
  onPickBundle: () => void;
  onPickDestination: () => void;
  onPickIdentity: () => void;
  onPickCodex: () => void;
  onOpenKeyModal: () => void;
  onPreview: () => void;
  onConfirm: () => void;
  onOpenProject: () => void;
  onVerify: () => void;
  onReset: () => void;
}

function CopyCommand({ command, label, ariaLabel }: { command: string; label: string; ariaLabel?: string }) {
  return (
    <CopyButton value={command}>
      {({ copied, copy }) => (
        <Button size="xs" variant="default" onClick={copy} aria-label={copied ? undefined : ariaLabel}>
          {copied ? "已复制" : label}
        </Button>
      )}
    </CopyButton>
  );
}

function VerificationList({
  label,
  values,
  tone,
}: {
  label: string;
  values: string[];
  tone?: "success" | "warning" | "neutral";
}) {
  if (!values.length) return null;
  return (
    <div className="verify-group">
      <div className="verify-group-head">
        <span>{label}</span>
        <span className="pill" data-tone={tone ?? "neutral"}>
          {values.length}
        </span>
      </div>
      <ul className="mono-file-list" aria-label={label}>
        {values.map(value => (
          <li key={value} className="mono">
            {value}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function RestoreView({
  paths,
  bundleEncrypted,
  restorePreview,
  restored,
  sessionCheck,
  codexBin,
  disabled,
  onPickBundle,
  onPickDestination,
  onPickIdentity,
  onPickCodex,
  onOpenKeyModal,
  onPreview,
  onConfirm,
  onOpenProject,
  onVerify,
  onReset,
}: RestoreViewProps) {
  const canPreview =
    Boolean(paths.bundle) &&
    Boolean(paths.destination) &&
    (!bundleEncrypted || Boolean(paths.identity));

  return (
    <section className="view-shell" aria-label="导入并恢复">
      <header className="view-head">
        <div className="view-head-copy">
          <h1>导入并恢复</h1>
          <p className="view-subtitle">
            将迁移包恢复到新的独立目录，不覆盖本机现有配置。
          </p>
        </div>
      </header>

      <div className="flow-scroll">
        <div className="flow-container">
          <RouteCard
            bundlePath={paths.bundle}
            bundleEncrypted={bundleEncrypted}
            destinationLabel="新的恢复目录"
            destinationPlaceholder="设置用于存放恢复结果的目录"
            destinationPath={paths.destination}
            destinationKind="restore"
            identityPath={paths.identity}
            disabled={disabled}
            onPickBundle={onPickBundle}
            onPickDestination={onPickDestination}
            onPickIdentity={onPickIdentity}
            onOpenKeyModal={onOpenKeyModal}
          />

          <div className="stage-card">
            {restorePreview ? (
              <>
                <div className="stage-body">
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <h2>恢复预览</h2>
                      <span className="pill" data-tone="accent">
                        {restorePreview.selected_files.length} 个文件
                      </span>
                    </div>
                    <span className="mono stage-dest-path" title={restorePreview.destination}>
                      {restorePreview.destination}
                    </span>
                  </div>

                  {(restorePreview.native_candidates?.length || restorePreview.archive_only?.length) ? (
                    <div className="verify-results">
                      {Boolean(restorePreview.native_candidates?.length) && (
                        <p className="view-subtitle">
                          {restorePreview.native_candidates?.length} 个会话可映射工作目录，恢复后可用 Codex 验证。
                        </p>
                      )}
                      <VerificationList
                        label="恢复后仅保留原档"
                        tone="warning"
                        values={restorePreview.archive_only ?? []}
                      />
                    </div>
                  ) : null}

                  {restorePreview.selected_files.length > 0 ? (
                    <div className="restore-file-box">
                      <div className="restore-file-head">
                        <span>迁移包中的文件（{restorePreview.selected_files.length}）</span>
                      </div>
                      <ul
                        className="mono-file-list restore-file-scroll"
                        aria-label="迁移包中的文件"
                      >
                        {restorePreview.selected_files.map(file => (
                          <li key={file} className="mono">
                            {file}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="inline-note">
                      <IconInfo size={15} />
                      <span>迁移包校验通过，准备恢复到上述目标目录。</span>
                    </div>
                  )}
                </div>

                <footer className="stage-footer">
                  <span className="stage-footer-note">
                    恢复将写入独立目录，原有迁移包保持只读不变。
                  </span>
                  <div className="stage-footer-actions">
                    <Button
                      variant="default"
                      leftSection={<IconRefresh size={14} />}
                      disabled={disabled}
                      onClick={onPreview}
                    >
                      重新预览
                    </Button>
                    <Button disabled={disabled} onClick={onConfirm}>
                      确认恢复
                    </Button>
                  </div>
                </footer>
              </>
            ) : restored ? (
              <>
                <div className="stage-body">
                  <div className="stage-header-row">
                    <div className="stage-title-group">
                      <span className="status-badge-icon" data-tone="success">
                        <IconCheck size={15} />
                      </span>
                      <h2>恢复完成</h2>
                    </div>
                    <Button
                      size="xs"
                      variant="subtle"
                      color="gray"
                      disabled={disabled}
                      onClick={onReset}
                    >
                      恢复其他迁移包
                    </Button>
                  </div>

                  <div className="mono stage-dest-banner" title={restored.destination}>
                    {restored.destination}
                  </div>

                  <div className="metric-pills">
                    {!sessionCheck && restored.native_candidates?.length ? (
                      <span className="pill" data-tone="accent">
                        待验证会话 {restored.native_candidates.length}
                      </span>
                    ) : null}
                    {restored.archive_only?.length ? (
                      <span className="pill" data-tone="neutral">
                        原档保留 {restored.archive_only.length}
                      </span>
                    ) : null}
                    {restored.skills_need_link?.length ? (
                      <span className="pill" data-tone="warning">
                        需补链 Skill {restored.skills_need_link.length}
                      </span>
                    ) : null}
                  </div>

                  {(restored.project_directory || restored.continue_command) && (
                    <section className="verify-panel" aria-label="继续工作">
                      <div className="verify-panel-head">
                        <div>
                          <h3>继续工作</h3>
                          {restored.project_directory && (
                            <p className="view-subtitle item-preview-path">{restored.project_directory}</p>
                          )}
                          {restored.continue_command && (
                            <p className="view-subtitle">
                              在{restored.command_shell === "powershell" ? " PowerShell " : "终端"}运行复制的命令。
                            </p>
                          )}
                        </div>
                        <div className="verify-panel-actions">
                          {restored.project_directory && (
                            <Button size="xs" variant="default" disabled={disabled} onClick={onOpenProject}>
                              打开项目
                            </Button>
                          )}
                          {restored.continue_command && (
                            <CopyCommand command={restored.continue_command} label="复制启动命令" />
                          )}
                        </div>
                      </div>
                    </section>
                  )}

                  {!sessionCheck && (
                    <VerificationList label="仅保留原档" tone="neutral" values={restored.archive_only ?? []} />
                  )}

                  {restored.skills_need_link?.length ? (
                    <div className="inline-note" data-tone="warning">
                      <IconAlertTriangle size={15} />
                      <span>
                        需要补建链接的 Skill：{restored.skills_need_link.join("、")}
                      </span>
                    </div>
                  ) : null}

                  {restored.native_candidates?.length ? (
                    <section className="verify-panel" aria-label="验证已恢复的会话">
                      <div className="verify-panel-head">
                        <div>
                          <h3>验证已恢复的会话</h3>
                          <p className="view-subtitle">
                            使用本机 Codex CLI 启动临时会话读取历史，确认迁移后的可读性（不会发送模型请求）。
                          </p>
                        </div>
                        <div className="verify-panel-actions">
                          <Button
                            size="xs"
                            variant="default"
                            leftSection={<IconTerminal size={14} />}
                            disabled={disabled}
                            onClick={onPickCodex}
                          >
                            选择 Codex CLI
                          </Button>
                          <Button size="xs" disabled={disabled} onClick={onVerify}>
                            用 Codex 验证
                          </Button>
                        </div>
                      </div>

                      {codexBin && (
                        <div className="cli-path-chip mono" title={codexBin}>
                          Codex CLI: {codexBin}
                        </div>
                      )}

                      {sessionCheck && (
                        <div className="verify-results">
                          <div className="verify-summary" role="status">
                            Codex 可读取 {sessionCheck.verified.length} 个会话，失败{" "}
                            {sessionCheck.failed.length} 个。
                          </div>
                          {sessionCheck.verified.length > 0 && (
                            <div className="verify-group">
                              <div className="verify-group-head">已验证的会话</div>
                              <ul className="mono-file-list" aria-label="已验证的会话">
                                {sessionCheck.verified.map(item => (
                                  <li key={item.id} className="restore-resume-item">
                                    <span className="mono">{item.id} · {item.turns} 轮</span>
                                    {item.resume_command && (
                                      <CopyCommand command={item.resume_command} label="复制续用命令" ariaLabel={`复制续用命令 ${item.id}`} />
                                    )}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                          <VerificationList
                            label="验证失败"
                            tone="warning"
                            values={sessionCheck.failed.map(
                              item => `${item.id} · ${item.reason}`,
                            )}
                          />
                          <VerificationList
                            label="仅保留原档"
                            tone="neutral"
                            values={sessionCheck.archive_only}
                          />
                        </div>
                      )}
                    </section>
                  ) : null}
                </div>
              </>
            ) : (
              <>
                <div className="stage-empty-body">
                  <span className="stage-empty-icon">
                    <IconRestore size={22} />
                  </span>
                  <div className="stage-empty-copy">
                    <h2>准备恢复环境</h2>
                    <p>
                      恢复结果将按分类存放在目标目录下的{" "}
                      <code className="mono">project/</code>、<code className="mono">codex/</code>、
                      <code className="mono">original/</code> 与{" "}
                      <code className="mono">shared/skills/</code>。
                    </p>
                  </div>
                </div>
                <footer className="stage-footer">
                  <span className="stage-footer-note">
                    {canPreview
                      ? "路径已就绪，点击预览以校验迁移包完整性。"
                      : "请先在上方选择迁移包和新的恢复目录。"}
                  </span>
                  <div className="stage-footer-actions">
                    <Button disabled={!canPreview || disabled} onClick={onPreview}>
                      预览恢复内容
                    </Button>
                  </div>
                </footer>
              </>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
