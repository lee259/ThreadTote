import * as styles from "./RouteCard.css";
import * as stage from "./MigrationStage.css";
import { pill, surfaceIcon } from "./appearance.css";
import { useLanguage } from "../i18n/i18n";
import { Button } from "@mantine/core";
import { pathName } from "./format";
import {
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
  dragging?: boolean;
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
  dragging,
  onPickBundle,
  onPickDestination,
  onPickIdentity,
  onOpenKeyModal,
}: RouteCardProps) {
  const { t } = useLanguage();
  const DestIcon = destinationKind === "restore" ? IconFolderPlus : IconFolder;

  return (
    <div
      className={styles.routeRows}
      role="group"
      aria-label={t("Migration paths")}
      data-dragging={dragging || undefined}
    >
      <div
        className={styles.routeRow({ state: !bundlePath && !disabled ? "selectable" : undefined })}
        onClick={event => {
          if (bundlePath || disabled) return;
          if ((event.target as HTMLElement).closest("button")) return;
          onPickBundle();
        }}
      >
        <span className={surfaceIcon({ shape: "route", tone: "neutral" })}>
          {bundleEncrypted ? <IconLock size={16} /> : <IconPackage size={16} />}
        </span>
        <div className={styles.routeText}>
          <span className={stage.metadata}>{t("Migration bundle")}</span>
          {bundlePath ? (
            <>
              <div className={styles.routeTitleRow}>
                <strong>{pathName(bundlePath)}</strong>
                <span className={pill({ fixed: true })}>
                  {bundleEncrypted ? t("Encrypted .age") : t("Plain .zip")}
                </span>
              </div>
              <span className={`${styles.routePath} mono`} title={bundlePath}>
                {bundlePath}
              </span>
            </>
          ) : (
            <strong>{t("Select a .zip or .age migration bundle")}</strong>
          )}
        </div>
        <Button
          size="compact-xs"
          variant={bundlePath ? "subtle" : "default"}
          disabled={disabled}
          onClick={onPickBundle}
        >
          {t("Choose file")}
        </Button>
      </div>

      {bundleEncrypted && (
        <div className={styles.routeRow({ state: identityPath ? undefined : "warning" })}>
          <span className={surfaceIcon({ shape: "route", tone: identityPath ? "neutral" : "warning" })}>
            <IconKey size={16} />
          </span>
          <div className={styles.routeText}>
            <div className={styles.routeTitleRow}>
              <strong>{t("Local private key")}</strong>
              <span className={pill({ tone: identityPath ? "neutral" : "warning" })}>
                {identityPath ? t("Key selected") : t("Required")}
              </span>
            </div>
            {identityPath ? (
              <span className={`${styles.routePath} mono`} title={identityPath}>
                {identityPath}
              </span>
            ) : (
              <span className={stage.metadata}>
                {t("This bundle is encrypted. Select its matching private key.")}
              </span>
            )}
          </div>
          <div className={styles.routeActions}>
            <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={onOpenKeyModal}>
              {t("Generate receiving keys")}
            </Button>
            <Button size="compact-xs" variant="default" disabled={disabled} onClick={onPickIdentity}>
              {t("Choose private key")}
            </Button>
          </div>
        </div>
      )}

      <div
        className={styles.routeRow({ state: !destinationPath && !disabled ? "selectable" : undefined })}
        onClick={event => {
          if (destinationPath || disabled) return;
          if ((event.target as HTMLElement).closest("button")) return;
          onPickDestination();
        }}
      >
        <span className={surfaceIcon({ shape: "route", tone: "neutral" })}>
          <DestIcon size={16} />
        </span>
        <div className={styles.routeText}>
          <span className={stage.metadata}>{destinationLabel}</span>
          {destinationPath ? (
            <>
              <strong>{pathName(destinationPath)}</strong>
              <span className={`${styles.routePath} mono`} title={destinationPath}>
                {destinationPath}
              </span>
            </>
          ) : (
            <strong>{destinationPlaceholder}</strong>
          )}
        </div>
        <Button
          size="compact-xs"
          variant={destinationPath ? "subtle" : "default"}
          disabled={disabled}
          onClick={onPickDestination}
        >
          {t("Choose location")}
        </Button>
      </div>
    </div>
  );
}
