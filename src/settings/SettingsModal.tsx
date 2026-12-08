import * as styles from "./SettingsModal.css";
import { Button, Modal, SegmentedControl, useMantineColorScheme } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { IconChevronRight, IconMonitor, IconMoon, IconSettings, IconSun } from "../shared/icons";
import type { ReactNode } from "react";
import { useLanguage, type Language } from "../i18n/i18n";
import pkg from "../../package.json";

const brandMark = new URL("../../docs/brand/threadtote-mark.png", import.meta.url).href;

interface SettingsModalProps {
  opened: boolean;
  onClose: () => void;
  onLanguageChange: () => void;
  onOpenKeys: () => void;
  disabled: boolean;
  version?: string;
  updates: ReactNode;
}

export function SettingsModal({ opened, onClose, onLanguageChange, onOpenKeys, disabled, version, updates }: SettingsModalProps) {
  const { language, setLanguage, t } = useLanguage();
  const { colorScheme, setColorScheme } = useMantineColorScheme({ keepTransitions: true });
  const transitionDuration = useReducedMotion() ? 0 : undefined;
  const displayVersion = version ?? pkg.version;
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
      transitionProps={{ duration: transitionDuration ?? 120 }}
    >
      <div className={styles.preferences}>
        <section className={styles.about} aria-label={t("About")}>
          <div className={styles.aboutBrand}>
            <img className={styles.aboutIcon} src={brandMark} alt="" width={32} height={32} />
            <div className={styles.aboutCopy}>
              <span className={styles.aboutTitle}>
                <span>ThreadTote</span>
                <span className={`${styles.aboutVersion} mono`}>v{displayVersion}</span>
              </span>
              <span className={styles.aboutMeta}>{t("Move Codex and Claude Code environments between devices.")}</span>
            </div>
          </div>
          <div className={styles.aboutLinks}>
            <a
              className={styles.aboutLink}
              href="https://github.com/lee259/ThreadTote"
              target="_blank"
              rel="noreferrer"
            >
              GitHub
            </a>
            <span className={`${styles.aboutMeta} mono`}>{pkg.license}</span>
          </div>
        </section>
        <div className={styles.row}>
          <span id="settings-language" className={styles.label}>{t("Language")}</span>
          <SegmentedControl<Language>
            aria-labelledby="settings-language"
            size="xs"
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
            size="xs"
            transitionDuration={transitionDuration}
            value={colorScheme}
            onChange={setColorScheme}
            data={appearances.map(({ value, label, Icon }) => ({
              value,
              label: <span className={styles.option}><Icon size={13} />{label}</span>,
            }))}
          />
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{t("Encryption")}</span>
          <Button size="compact-xs" variant="subtle" color="gray" disabled={disabled} rightSection={<IconChevronRight size={13} />} onClick={onOpenKeys}>
            {t("Receiving keys")}
          </Button>
        </div>
        <section className={styles.updateRow} aria-labelledby="settings-updates">
          {updates}
        </section>
      </div>
    </Modal>
  );
}
