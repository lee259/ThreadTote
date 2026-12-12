import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { pill } from "../shared/appearance.css";
import { RouteCard } from "../shared/RouteCard";
import { IconChevronRight } from "../shared/icons";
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
  return (
    <>
      <RouteCard
        bundlePath={paths.bundle}
        bundleEncrypted={bundleEncrypted}
        destinationLabel={t("New restore folder")}
        destinationPlaceholder={t("Choose a folder for the restored files")}
        destinationPath={paths.destination}
        destinationKind="restore"
        identityPath={paths.identity}
        disabled={disabled}
        dragging={dragging}
        onPickBundle={onPickBundle}
        onPickDestination={onPickDestination}
        onPickIdentity={onPickIdentity}
        onOpenKeyModal={onOpenKeyModal}
      />

      {paths.bundle && <details className={stage.detail}>
        <summary className={stage.disclosure}><IconChevronRight size={14} className={stage.disclosureIcon} />
          {t("Restore options")}{paths.project && <span className={pill()}>{t("Linked Git checkout")}</span>}
        </summary>
        {paths.project && <p className={styles.path + " mono"}>{paths.project}</p>}
        <div className={styles.verifyPanelActions}>
          {paths.project && <Button variant="subtle" disabled={disabled} onClick={onClearProject}>{t("Remove link")}</Button>}
          <Button variant="default" disabled={disabled} onClick={onPickProject}>
            {t(paths.project ? "Change checkout" : "Link existing checkout")}
          </Button>
        </div>
      </details>}
    </>
  );
}
