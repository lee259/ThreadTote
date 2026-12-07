import * as styles from "./SettingsModal.css";
import { Button, Modal, SegmentedControl, useMantineColorScheme } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { IconChevronRight, IconMonitor, IconMoon, IconSettings, IconSun } from "../shared/icons";
import type { ReactNode } from "react";
import { useLanguage, type Language } from "../i18n/i18n";

interface SettingsModalProps {
  opened: boolean;
  onClose: () => void;
  onLanguageChange: () => void;
  onOpenKeys: () => void;
  disabled: boolean;
  updates: ReactNode;
}

export function SettingsModal({ opened, onClose, onLanguageChange, onOpenKeys, disabled, updates }: SettingsModalProps) {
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
      closeOnEscape={!disabled}
      closeOnClickOutside={!disabled}
      title={<span className="modal-title"><IconSettings size={17} />{t("Settings")}</span>}
      closeButtonProps={{ "aria-label": t("Close settings"), disabled }}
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
        <div className={styles.row}>
          <span className={styles.label}>{t("Encryption")}</span>
          <Button size="compact-sm" variant="subtle" disabled={disabled} rightSection={<IconChevronRight size={14} />} onClick={onOpenKeys}>
            {t("Receiving keys")}
          </Button>
        </div>
        <section className={styles.updateRow} aria-labelledby="settings-updates">
          <h2 id="settings-updates" className={styles.sectionHeading}>{t("Updates")}</h2>
          {updates}
        </section>
      </div>
    </Modal>
  );
}
