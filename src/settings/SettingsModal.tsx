import * as styles from "./SettingsModal.css";
import { Modal, SegmentedControl, useMantineColorScheme } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { IconMonitor, IconMoon, IconSettings, IconSun } from "../shared/icons";
import { useLanguage, type Language } from "../i18n/i18n";

interface SettingsModalProps {
  opened: boolean;
  onClose: () => void;
  onLanguageChange: () => void;
}

export function SettingsModal({ opened, onClose, onLanguageChange }: SettingsModalProps) {
  const { language, setLanguage, t } = useLanguage();
  const { colorScheme, setColorScheme } = useMantineColorScheme({ keepTransitions: true });
  const transitionDuration = useReducedMotion() ? 0 : undefined;
  const appearances = [
    { value: "auto", label: t("System"), Icon: IconMonitor },
    { value: "light", label: t("Light"), Icon: IconSun },
    { value: "dark", label: t("Dark"), Icon: IconMoon },
  ] as const;
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={<span className="modal-title"><IconSettings size={17} />{t("Settings")}</span>}
      closeButtonProps={{ "aria-label": t("Close settings") }}
      centered
      size="md"
      radius={12}
    >
      <div className={styles.preferences}>
        <div className={styles.row}>
          <span id="settings-language" className={styles.label}>{t("Language")}</span>
          <SegmentedControl<Language>
            aria-labelledby="settings-language"
            size="sm"
            transitionDuration={transitionDuration}
            value={language}
            onChange={value => {
              setLanguage(value);
              onLanguageChange();
            }}
            data={[
              { value: "en", label: "English" },
              { value: "zh-CN", label: "简体中文" },
            ]}
          />
        </div>
        <div className={styles.row}>
          <span id="settings-appearance" className={styles.label}>{t("Appearance")}</span>
          <SegmentedControl
            aria-labelledby="settings-appearance"
            size="sm"
            transitionDuration={transitionDuration}
            value={colorScheme}
            onChange={setColorScheme}
            data={appearances.map(({ value, label, Icon }) => ({
              value,
              label: <span className={styles.option}><Icon size={14} />{label}</span>,
            }))}
          />
        </div>
      </div>
    </Modal>
  );
}
