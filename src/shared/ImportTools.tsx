import { Button } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import { IconFolder, IconRestore, IconSync } from "./icons";
import * as styles from "./Workbench.css";

export function ImportTools({ incremental = false, disabled, onSwitch, onOpenFolder }: {
  incremental?: boolean;
  disabled: boolean;
  onSwitch: () => void;
  onOpenFolder: () => void;
}) {
  const { t } = useLanguage();
  return <aside className={styles.importTools} aria-label={t("Restore tools")} data-tauri-drag-region>
    <div className={styles.importModes}>
      <button type="button" className={styles.navButton} data-active={!incremental || undefined}
        aria-current={!incremental ? "page" : undefined} disabled={disabled || !incremental} onClick={onSwitch}>
        <IconRestore size={14} className={styles.navIcon} />{t("Import bundle")}
      </button>
      <button type="button" className={styles.navButton} data-active={incremental || undefined}
        aria-current={incremental ? "page" : undefined} disabled={disabled || incremental} onClick={onSwitch}>
        <IconSync size={14} className={styles.navIcon} />{t("Update from bundle")}
      </button>
    </div>
    <Button variant="subtle" color="gray" disabled={disabled} onClick={onOpenFolder} leftSection={<IconFolder size={14} />}>
      {t("Open existing restore folder")}
    </Button>
  </aside>;
}
