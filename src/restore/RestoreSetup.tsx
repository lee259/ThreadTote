import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { pill, surfaceIcon } from "../shared/appearance.css";
import { pathName } from "../shared/format";
import { IconChevronRight, IconFolderPlus, IconKey, IconLock, IconPackage } from "../shared/icons";
import * as stage from "../shared/MigrationStage.css";
import * as styles from "./RestoreView.css";
import type { RestoreViewProps } from "./RestoreView";

type SetupProps = Pick<RestoreViewProps,
  "paths" | "bundleEncrypted" | "disabled" | "dragging" | "onPickBundle" | "onPickDestination" |
  "onPickIdentity" | "onOpenKeyModal" | "onPickProject" | "onClearProject"
>;

export function RestoreSetup({
  paths, bundleEncrypted, disabled, dragging, onPickBundle, onPickDestination,
  onPickIdentity, onOpenKeyModal, onPickProject, onClearProject,
}: SetupProps) {
  const { t } = useLanguage();
  if (!paths.bundle) {
    return (
      <button
        type="button"
        className={styles.dropArea}
        data-dragging={dragging || undefined}
        disabled={disabled}
        onClick={onPickBundle}
      >
        <span className={surfaceIcon({ shape: "route", tone: "neutral" })}><IconPackage size={19} /></span>
        <span className={styles.setupText}>
          <strong>{t("Drop a migration bundle here")}</strong>
          <span className={stage.metadata}>{t("Select a .zip or .age migration bundle")}</span>
        </span>
      </button>
    );
  }

  return (
    <>
      <div className={styles.setupRows} data-dragging={dragging || undefined}>
        <div className={styles.setupRow}>
          <span className={surfaceIcon({ shape: "route", tone: "neutral" })}>
            {bundleEncrypted ? <IconLock size={16} /> : <IconPackage size={16} />}
          </span>
          <div className={styles.setupText}>
            <span className={stage.metadata}>{t("Migration bundle")}</span>
            <strong>{pathName(paths.bundle)}</strong>
            <span className={styles.path + " mono"}>{paths.bundle}</span>
          </div>
          <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={onPickBundle}>{t("Choose file")}</Button>
        </div>
        {bundleEncrypted && (
          <div className={styles.setupRow}>
            <span className={surfaceIcon({ shape: "route", tone: paths.identity ? "neutral" : "warning" })}><IconKey size={16} /></span>
            <div className={styles.setupText}>
              <strong>{t("Local private key")}</strong>
              {paths.identity
                ? <span className={styles.path + " mono"}>{paths.identity}</span>
                : <span className={stage.metadata}>{t("This bundle is encrypted. Select its matching private key.")}</span>}
            </div>
            <div className={styles.verifyPanelActions}>
              <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={onOpenKeyModal}>{t("Generate receiving keys")}</Button>
              <Button size="compact-xs" variant="default" disabled={disabled} onClick={onPickIdentity}>{t("Choose private key")}</Button>
            </div>
          </div>
        )}
        <div className={styles.setupRow}>
          <span className={surfaceIcon({ shape: "route", tone: "neutral" })}><IconFolderPlus size={16} /></span>
          <div className={styles.setupText}>
            <span className={stage.metadata}>{t("New restore folder")}</span>
            {paths.destination
              ? <><strong>{pathName(paths.destination)}</strong><span className={styles.path + " mono"}>{paths.destination}</span></>
              : <strong>{t("Choose a folder for the restored files")}</strong>}
          </div>
          <Button size="compact-xs" variant={paths.destination ? "subtle" : "default"} disabled={disabled} onClick={onPickDestination}>{t("Choose location")}</Button>
        </div>
      </div>

      <details className={stage.detail}>
        <summary className={stage.disclosure}><IconChevronRight size={14} className={stage.disclosureIcon} />
          {t("Restore options")}{paths.project && <span className={pill()}>{t("Linked Git checkout")}</span>}
        </summary>
        {paths.project && <p className={styles.path + " mono"}>{paths.project}</p>}
        <div className={styles.verifyPanelActions}>
          {paths.project && <Button size="compact-xs" variant="subtle" disabled={disabled} onClick={onClearProject}>{t("Remove link")}</Button>}
          <Button size="compact-xs" variant="default" disabled={disabled} onClick={onPickProject}>
            {t(paths.project ? "Change checkout" : "Link existing checkout")}
          </Button>
        </div>
      </details>
    </>
  );
}
