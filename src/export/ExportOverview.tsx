import { CopyAction } from "../shared/CopyAction";
import { WorkbenchFooter, WorkbenchRoute } from "../shared/Workbench";
import { WorkbenchTask } from "../shared/WorkbenchTask";
import { Button } from "@mantine/core";
import type { RefObject } from "react";
import { formatSize, pathName } from "../shared/format";
import { useLanguage } from "../i18n/i18n";
import * as stageStyles from "../shared/MigrationStage.css";
import * as workbench from "../shared/Workbench.css";
import * as styles from "./ExportOverview.css";

export function SavedBundlePanel({
  disabled,
  savedPath,
  savedBytes,
  heading,
  onRestore,
  onBack,
}: {
  disabled: boolean;
  savedPath: string;
  savedBytes?: number;
  heading: RefObject<HTMLHeadingElement | null>;
  onRestore: (bundlePath?: string) => void;
  onBack: () => void;
}) {
  const { t } = useLanguage();
  return (
    <section className="view-shell" aria-label={t("Move out")}>
      <div className={workbench.singlePane}>
        <div className={workbench.main}>
          <header className={workbench.mainHeader} data-tauri-drag-region>
            <div className={workbench.mainHeaderTop}>
              <h1 className={workbench.mainTitle} tabIndex={-1} ref={heading}>{t("Your bundle is ready")}</h1>
            </div>
            <WorkbenchRoute
              source={{ label: t("Source"), value: t("Local agent files") }}
              destination={{ label: t("Destination"), value: pathName(savedPath), path: true }}
            />
          </header>
          <div className={stageStyles.body}>
            <WorkbenchTask label={t("Bundle saved")} tone="success" meta={savedBytes !== undefined ? formatSize(savedBytes) : undefined} />
            <div className={`${stageStyles.stage} ${stageStyles.taskPanel}`}>
              <div className={stageStyles.content}>
                <p className={stageStyles.metadata}>{t("Take this file to the other computer and open it in ThreadTote.")}</p>
                <div className={styles.savedPathRow}>
                  <code className="mono" style={{ overflowWrap: "anywhere", userSelect: "text", flex: "1 1 240px", fontSize: 12 }}>{savedPath}</code>
                  <CopyAction value={savedPath} label={t("Copy path")} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <WorkbenchFooter>
        <p className={stageStyles.metadata}>{t("Migration bundle")}</p>
        <div className={workbench.footerActions}>
          <Button variant="subtle" disabled={disabled} onClick={() => onRestore(savedPath)}>{t("Move in on this computer")}</Button>
          <Button disabled={disabled} onClick={onBack}>{t("Back to export")}</Button>
        </div>
      </WorkbenchFooter>
    </section>
  );
}
