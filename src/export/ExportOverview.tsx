import { Button, CopyButton } from "@mantine/core";
import type { ReactNode, RefObject } from "react";
import { formatSize } from "../shared/format";
import { useLanguage } from "../i18n/i18n";
import { IconCheck, IconCopy } from "../shared/icons";
import * as stageStyles from "../shared/MigrationStage.css";
import * as workbench from "../shared/Workbench.css";
import * as styles from "./ExportOverview.css";

export function SavedBundlePanel({
  modeNav,
  disabled,
  savedPath,
  savedBytes,
  heading,
  onRestore,
  onBack,
}: {
  modeNav?: ReactNode;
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
      <div className={workbench.workbench}>
        <div className={workbench.sidebar}>{modeNav}</div>
        <div className={workbench.main}>
          <div className={stageStyles.body}>
            <div className={`${stageStyles.stage} ${stageStyles.taskPanel}`}>
              <div className={stageStyles.content}>
                <h2 className={stageStyles.heading} tabIndex={-1} ref={heading}>{t("Your bundle is ready")}</h2>
                <p className={stageStyles.metadata}>{t("Take this file to the other computer and open it in ThreadTote.")}</p>
                <div className={styles.savedPathRow}>
                  <p className={`${styles.savedPath} mono`}>{savedPath}</p>
                  <CopyButton value={savedPath}>
                    {({ copied, copy }) => (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        leftSection={copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
                        onClick={copy}
                      >
                        {copied ? t("Copied") : t("Copy path")}
                      </Button>
                    )}
                  </CopyButton>
                </div>
                {savedBytes !== undefined && <span className={stageStyles.metadata}>{formatSize(savedBytes)}</span>}
              </div>
              <footer className={stageStyles.footer}>
                <Button disabled={disabled} onClick={onBack}>{t("Back to export")}</Button>
                <Button variant="subtle" disabled={disabled} onClick={() => onRestore(savedPath)}>{t("Move in on this computer")}</Button>
              </footer>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
