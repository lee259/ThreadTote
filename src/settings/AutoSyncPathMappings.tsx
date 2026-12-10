import { Button, TextInput } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import type { AutoSyncPathMapping } from "../tauri/protocol";
import * as styles from "./SettingsModal.css";

interface AutoSyncPathMappingsProps {
  disabled: boolean;
  mappings: AutoSyncPathMapping[];
  onChange: (next: AutoSyncPathMapping[]) => void;
}

export function AutoSyncPathMappings({ disabled, mappings, onChange }: AutoSyncPathMappingsProps) {
  const { t } = useLanguage();

  function updateRow(index: number, field: keyof AutoSyncPathMapping, value: string) {
    const next = mappings.map((row, idx) => (idx === index ? { ...row, [field]: value } : row));
    onChange(next);
  }

  function removeRow(index: number) {
    onChange(mappings.filter((_, idx) => idx !== index));
  }

  function addRow() {
    onChange([...mappings, { remote_prefix: "", local_prefix: "" }]);
  }

  return (
    <div className={styles.groupSection}>
      <h2 className={styles.groupTitle}>{t("Cross-device path mapping")}</h2>
      <div className={styles.card}>
        <div className={styles.settingBlock}>
          <span className={styles.desc}>
            {t("Home directories are remapped automatically when usernames differ. Add custom rules only if your project folders live under different paths across devices.")}
          </span>
          {mappings.map((row, index) => (
            <div key={index} className={styles.fieldGrid}>
              <TextInput
                size="xs"
                label={t("Remote path prefix")}
                placeholder="/Users/work/projects"
                disabled={disabled}
                value={row.remote_prefix}
                onChange={event => updateRow(index, "remote_prefix", event.currentTarget.value)}
              />
              <TextInput
                size="xs"
                label={t("Local path prefix")}
                placeholder="/Users/home/code"
                disabled={disabled}
                value={row.local_prefix}
                onChange={event => updateRow(index, "local_prefix", event.currentTarget.value)}
              />
              <div className={styles.actionRow}>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  disabled={disabled}
                  onClick={() => removeRow(index)}
                >
                  {t("Remove")}
                </Button>
              </div>
            </div>
          ))}
          <div className={styles.actionRow}>
            <Button size="xs" variant="default" disabled={disabled} onClick={addRow}>
              {t("Add path mapping")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
