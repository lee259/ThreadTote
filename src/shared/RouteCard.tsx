import { routeArrow, routeGrid, routeSlot } from "./RouteCard.css";
import { pill, surfaceIcon } from "./appearance.css";
import { useLanguage } from "../i18n/i18n";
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
  const { t } = useLanguage();
  const DestIcon = destinationKind === "restore" ? IconFolderPlus : IconFolder;

  return (
    <div className="route-section">
      <div className={routeGrid} role="group" aria-label={t("Migration paths")}>
        <section
          className={routeSlot({ state: bundlePath ? "filled" : disabled ? undefined : "selectable" })}
          onClick={event => {
            if (bundlePath || disabled) return;
            if ((event.target as HTMLElement).closest("button")) return;
            onPickBundle();
          }}
        >
          <div className="route-slot-head">
            <div className="route-slot-title">
              <span className={surfaceIcon({ shape: "route", tone: "neutral" })}>
                {bundleEncrypted ? <IconLock size={15} /> : <IconPackage size={15} />}
              </span>
              <span className="route-slot-label">{t("Migration bundle")}</span>
            </div>
            <Button size="xs" variant={bundlePath ? "subtle" : "default"} color={bundlePath ? "gray" : undefined} disabled={disabled} onClick={onPickBundle}>{t("Choose file")}</Button>
          </div>
          <div className="route-slot-body">
            {bundlePath ? (
              <>
                <div className="route-slot-file">
                  <strong className="route-slot-name">{pathName(bundlePath)}</strong>
                  <span className={pill({ fixed: true })}>{bundleEncrypted ? t("Encrypted .age") : t("Plain .zip")}</span>
                </div>
                <span className="route-slot-path mono" title={bundlePath}>
                  {bundlePath}
                </span>
              </>
            ) : (
              <span className="route-slot-empty">{t("Select a .zip or .age migration bundle")}</span>
            )}
          </div>
        </section>

        <div className={routeArrow} aria-hidden="true">
          <IconArrowRight size={16} />
        </div>

        <section
          className={routeSlot({ state: destinationPath ? "filled" : disabled ? undefined : "selectable" })}
          onClick={event => {
            if (destinationPath || disabled) return;
            if ((event.target as HTMLElement).closest("button")) return;
            onPickDestination();
          }}
        >
          <div className="route-slot-head">
            <div className="route-slot-title">
              <span className={surfaceIcon({ shape: "route", tone: "neutral" })}>
                <DestIcon size={15} />
              </span>
              <span className="route-slot-label">{destinationLabel}</span>
            </div>
            <Button size="xs" variant={destinationPath ? "subtle" : "default"} color={destinationPath ? "gray" : undefined} disabled={disabled} onClick={onPickDestination}>{t("Choose location")}</Button>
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
            <span className={surfaceIcon({ shape: "route", tone: identityPath ? "neutral" : "warning" })}>
              <IconKey size={15} />
            </span>
            <div className="key-bar-text">
              <div className="key-bar-title-row">
                <strong>{t("Local private key")}</strong>
                <span className={pill({ tone: identityPath ? "neutral" : "warning" })}>
                  {identityPath ? t("Key selected") : t("Required")}
                </span>
              </div>
              {identityPath ? (
                <span className="key-bar-path mono" title={identityPath}>
                  {identityPath}
                </span>
              ) : (
                <span className="key-bar-hint">{t("This bundle is encrypted. Select its matching private key.")}</span>
              )}
            </div>
          </div>
          <div className="key-bar-actions">
            <Button size="xs" variant="subtle" disabled={disabled} onClick={onOpenKeyModal}>{t("Generate receiving keys")}</Button>
            <Button size="xs" variant="default" disabled={disabled} onClick={onPickIdentity}>{t("Choose private key")}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
