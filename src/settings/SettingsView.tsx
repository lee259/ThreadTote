import * as styles from "./SettingsModal.css";
import { ActionIcon, Button, SegmentedControl, useMantineColorScheme } from "@mantine/core";
import { useFocusTrap, useReducedMotion } from "@mantine/hooks";
import {
  IconChevronRight,
  IconClose,
  IconMonitor,
  IconMoon,
  IconSettings,
  IconSun,
  IconSync,
  IconWebhook,
} from "../shared/icons";
import { type ReactNode, useRef, useState } from "react";
import { useLanguage, type Language } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { AutoSyncConfig } from "../tauri/protocol";
import { AutoSyncTab } from "./AutoSyncTab";
import { HooksTab } from "./HooksTab";
import pkg from "../../package.json";

const brandMark = new URL("../../docs/brand/threadtote-mark.png", import.meta.url).href;

export type SettingsSection = "general" | "auto-sync" | "hooks";

interface SettingsViewProps {
  onClose: () => void;
  onLanguageChange: () => void;
  onOpenKeys: () => void;
  onPushSelection?: () => void;
  onAutoSyncConfigChange?: (config: AutoSyncConfig) => void;
  initialSection?: SettingsSection;
  disabled: boolean;
  version?: string;
  updates: ReactNode;
}

export function SettingsView({
  onClose,
  onLanguageChange,
  onOpenKeys,
  onAutoSyncConfigChange,
  onPushSelection,
  initialSection = "general",
  disabled,
  version,
  updates,
}: SettingsViewProps) {
  const { language, setLanguage, t } = useLanguage();
  const { colorScheme, setColorScheme } = useMantineColorScheme({ keepTransitions: true });
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [visited, setVisited] = useState<Record<SettingsSection, boolean>>({
    general: initialSection === "general",
    "auto-sync": initialSection === "auto-sync",
    hooks: initialSection === "hooks",
  });
  const transitionDuration = useReducedMotion() ? 0 : undefined;
  const focusTrapRef = useFocusTrap(true);
  const scrollPane = useRef<HTMLDivElement>(null);

  function openSection(next: SettingsSection) {
    if (next !== section && scrollPane.current) scrollPane.current.scrollTop = 0;
    setSection(next);
    setVisited(prev => prev[next] ? prev : { ...prev, [next]: true });
  }
  const displayVersion = version ?? pkg.version;

  const appearances = [
    { value: "auto", label: t("System"), Icon: IconMonitor },
    { value: "light", label: t("Light"), Icon: IconSun },
    { value: "dark", label: t("Dark"), Icon: IconMoon },
  ] as const;

  const sectionLabel: Record<SettingsSection, string> = {
    general: t("General"),
    "auto-sync": t("Auto-sync"),
    hooks: t("Lifecycle hooks"),
  };

  return (
    <div
      className={styles.overlay}
      onMouseDown={event => {
        if (event.target === event.currentTarget && !disabled) onClose();
      }}
    >
      <div
        ref={focusTrapRef}
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={t("Settings")}
      >
        <aside className={styles.sidebar} aria-label={t("Settings")}>
          <div className={styles.navGroup}>
            <button
              type="button"
              className={styles.navBtn}
              data-active={section === "general" || undefined}
              aria-current={section === "general" ? "page" : undefined}
              onClick={() => openSection("general")}
            >
              <IconSettings size={15} className={styles.navIcon} />
              <span>{t("General")}</span>
            </button>
          </div>
          <div className={styles.navGroup}>
            <span className={styles.navGroupLabel}>{t("Sync & automation")}</span>
            <button
              type="button"
              className={styles.navBtn}
              data-active={section === "auto-sync" || undefined}
              aria-current={section === "auto-sync" ? "page" : undefined}
              onClick={() => openSection("auto-sync")}
            >
              <IconSync size={15} className={styles.navIcon} />
              <span>{t("Auto-sync")}</span>
            </button>
            <button
              type="button"
              className={styles.navBtn}
              data-active={section === "hooks" || undefined}
              aria-current={section === "hooks" ? "page" : undefined}
              onClick={() => openSection("hooks")}
            >
              <IconWebhook size={15} className={styles.navIcon} />
              <span>{t("Lifecycle hooks")}</span>
            </button>
          </div>
        </aside>

        <section className={styles.main} aria-label={t("Settings")}>
          <header className={styles.topBar}>
            <div className={styles.breadcrumb}>
              <span className={styles.breadcrumbMuted}>{t("Settings")}</span>
              <span className={styles.breadcrumbMuted}>/</span>
              <span>{sectionLabel[section]}</span>
            </div>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={t("Close settings")}
              title={t("Close settings")}
              disabled={disabled}
              onClick={onClose}
            >
              <IconClose size={15} />
            </ActionIcon>
          </header>

          <div ref={scrollPane} className={styles.body} data-sync={section === "auto-sync" || undefined}>
            <div className={styles.container}>
              {section === "general" && (
                <>
                  <div className={styles.groupSection}>
                    <h2 className={styles.groupTitle}>{t("Preferences")}</h2>
                    <div className={styles.card}>
                      <div className={styles.settingRow}>
                        <div className={styles.settingCopy}>
                          <span id="settings-language" className={styles.label}>{t("Language")}</span>
                          <span className={styles.desc}>{t("Choose the display language for the interface and system menu.")}</span>
                        </div>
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
                      <div className={styles.settingRow}>
                        <div className={styles.settingCopy}>
                          <span id="settings-appearance" className={styles.label}>{t("Appearance")}</span>
                          <span className={styles.desc}>{t("Follow the system theme or pin light/dark mode.")}</span>
                        </div>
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
                    </div>
                  </div>

                  <div className={styles.groupSection}>
                    <h2 className={styles.groupTitle}>{t("Encryption")}</h2>
                    <div className={styles.card}>
                      <div className={styles.settingRow}>
                        <div className={styles.settingCopy}>
                          <span className={styles.label}>{t("Receiving keys")}</span>
                          <span className={styles.desc}>{t("Generate or view age key pairs for encrypted bundles and per-file sync.")}</span>
                        </div>
                        <Button variant="default" disabled={disabled} rightSection={<IconChevronRight size={13} />} onClick={onOpenKeys}>
                          {t("Receiving keys")}
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div className={styles.groupSection}>
                    <h2 className={styles.groupTitle}>{t("About")}</h2>
                    <div className={styles.card}>
                      <div className={styles.settingRow}>
                        <div className={styles.aboutBrand}>
                          <img className={styles.aboutIcon} src={brandMark} alt="" width={30} height={30} />
                          <div className={styles.settingCopy}>
                            <span className={styles.aboutTitle}>
                              <span>ThreadTote</span>
                              <span className={`${styles.aboutVersion} mono`}>v{displayVersion}</span>
                            </span>
                            <span className={styles.desc}>{t("Move Codex and Claude Code environments between devices.")}</span>
                          </div>
                        </div>
                        <div className={styles.aboutLinks}>
                          <a
                            className={styles.aboutLink}
                            href="https://github.com/lee259/ThreadTote"
                            target="_blank"
                            rel="noreferrer"
                            onClick={event => {
                              event.preventDefault();
                              void desktop.openExternalUrl("https://github.com/lee259/ThreadTote").catch(() => {});
                            }}
                          >
                            GitHub
                          </a>
                          <span className={`${styles.desc} mono`}>{pkg.license}</span>
                        </div>
                      </div>
                      <div className={styles.settingBlock}>
                        {updates}
                      </div>
                    </div>
                  </div>
                </>
              )}
              {visited["auto-sync"] && (
                <div hidden={section !== "auto-sync"} style={{ display: section === "auto-sync" ? "contents" : "none" }}>
                  <AutoSyncTab disabled={disabled} onPushSelection={onPushSelection} onConfigSaved={onAutoSyncConfigChange} />
                </div>
              )}
              {visited.hooks && (
                <div hidden={section !== "hooks"} style={{ display: section === "hooks" ? "contents" : "none" }}>
                  <HooksTab disabled={disabled} />
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
