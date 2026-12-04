import { Button } from "@mantine/core";
import { pathName } from "./format";
import {
  IconArrowRight,
  IconFolder,
  IconFolderPlus,
  IconKey,
  IconLock,
  IconPackage,
} from "./icons";

export interface RouteCardProps {
  bundlePath: string;
  bundleEncrypted: boolean;
  destinationLabel: string;
  destinationPlaceholder: string;
  destinationPath: string;
  destinationKind: "restore" | "sync";
  identityPath: string;
  disabled: boolean;
  onPickBundle: () => void;
  onPickDestination: () => void;
  onPickIdentity: () => void;
  onOpenKeyModal: () => void;
}

export function RouteCard({
  bundlePath,
  bundleEncrypted,
  destinationLabel,
  destinationPlaceholder,
  destinationPath,
  destinationKind,
  identityPath,
  disabled,
  onPickBundle,
  onPickDestination,
  onPickIdentity,
  onOpenKeyModal,
}: RouteCardProps) {
  const DestIcon = destinationKind === "restore" ? IconFolderPlus : IconFolder;

  return (
    <div className="route-section">
      <div className="route-grid" aria-label="迁移路径">
        <section className="route-slot" data-filled={Boolean(bundlePath) || undefined}>
          <div className="route-slot-head">
            <div className="route-slot-title">
              <span className="route-slot-icon" data-tone={bundleEncrypted ? "warning" : "accent"}>
                {bundleEncrypted ? <IconLock size={16} /> : <IconPackage size={16} />}
              </span>
              <span className="route-slot-label">迁移包</span>
              {bundlePath && (
                <span className="pill" data-tone={bundleEncrypted ? "warning" : "neutral"}>
                  {bundleEncrypted ? "已加密 .age" : "普通 .zip"}
                </span>
              )}
            </div>
            <Button size="xs" variant="default" disabled={disabled} onClick={onPickBundle}>
              选择文件
            </Button>
          </div>
          <div className="route-slot-body">
            {bundlePath ? (
              <>
                <strong className="route-slot-name">{pathName(bundlePath)}</strong>
                <span className="route-slot-path mono" title={bundlePath}>
                  {bundlePath}
                </span>
              </>
            ) : (
              <span className="route-slot-empty">选择导出的 .zip 或 .age 迁移包</span>
            )}
          </div>
        </section>

        <div className="route-arrow" aria-hidden="true">
          <IconArrowRight size={16} />
        </div>

        <section className="route-slot" data-filled={Boolean(destinationPath) || undefined}>
          <div className="route-slot-head">
            <div className="route-slot-title">
              <span className="route-slot-icon" data-tone="neutral">
                <DestIcon size={16} />
              </span>
              <span className="route-slot-label">{destinationLabel}</span>
            </div>
            <Button size="xs" variant="default" disabled={disabled} onClick={onPickDestination}>
              设置位置
            </Button>
          </div>
          <div className="route-slot-body">
            {destinationPath ? (
              <>
                <strong className="route-slot-name">{pathName(destinationPath)}</strong>
                <span className="route-slot-path mono" title={destinationPath}>
                  {destinationPath}
                </span>
              </>
            ) : (
              <span className="route-slot-empty">{destinationPlaceholder}</span>
            )}
          </div>
        </section>
      </div>

      {bundleEncrypted && (
        <div className="key-bar" data-ready={Boolean(identityPath) || undefined}>
          <div className="key-bar-info">
            <span className="route-slot-icon" data-tone={identityPath ? "success" : "warning"}>
              <IconKey size={15} />
            </span>
            <div className="key-bar-text">
              <div className="key-bar-title-row">
                <strong>本机私钥</strong>
                <span className="pill" data-tone={identityPath ? "success" : "warning"}>
                  {identityPath ? "已选择" : "必需"}
                </span>
              </div>
              {identityPath ? (
                <span className="key-bar-path mono" title={identityPath}>
                  {identityPath}
                </span>
              ) : (
                <span className="key-bar-hint">该迁移包已加密，请选择对应的本机私钥文件</span>
              )}
            </div>
          </div>
          <div className="key-bar-actions">
            <Button size="xs" variant="subtle" disabled={disabled} onClick={onOpenKeyModal}>
              生成接收密钥
            </Button>
            <Button size="xs" variant="default" disabled={disabled} onClick={onPickIdentity}>
              选择私钥
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
