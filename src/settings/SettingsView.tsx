import * as styles from "./SettingsModal.css";
import { ActionIcon, Button, Group, Stack, Text, SegmentedControl, useMantineColorScheme } from "@mantine/core";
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
import { type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { useLanguage, type Language } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { AutoSyncConfig } from "../tauri/protocol";
import { DesktopModal } from "../shared/DesktopModal";
import { AutoSyncTab } from "./AutoSyncTab";
import { HooksTab } from "./HooksTab";
import pkg from "../../package.json";

const brandMark = new URL("../../docs/brand/threadtote-mark.png", import.meta.url).href;

export type SettingsSection = "general" | "auto-sync" | "hooks";

export interface SettingsHandle { requestClose(): void; showGeneral(): void }
export interface DraftState { dirty: boolean; busy: boolean }
export interface DraftHandle extends DraftState { save(): Promise<boolean> }

interface SettingsViewProps {
  ref?: Ref<SettingsHandle>;
  onClose: () => void;
  onLanguageChange: () => void;
  onOpenKeys: () => void;
  onPushSelection?: () => void;
  onAutoSyncConfigChange?: (config: AutoSyncConfig) => void;
  initialSection?: SettingsSection;
  disabled: boolean;
  version?: string;
  updates: (dirty: boolean, busy: boolean) => ReactNode;
}

export function SettingsView({
  ref, onClose,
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
  const [confirm, setConfirm] = useState(false);
  const focusTrapRef = useFocusTrap(!confirm);
  const scrollPane = useRef<HTMLDivElement>(null);

  const offsets = useRef<Record<SettingsSection, number>>({ general: 0, "auto-sync": 0, hooks: 0 });
  const syncDraft = useRef<DraftHandle>(null);
  const hookDraft = useRef<DraftHandle>(null);
  const [syncState, setSyncState] = useState<DraftState>({ dirty: false, busy: false });
  const [hookState, setHookState] = useState<DraftState>({ dirty: false, busy: false });
  const busy = syncState.busy || hookState.busy;
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState<SettingsSection[]>([]);
  useLayoutEffect(() => {
    if (scrollPane.current) scrollPane.current.scrollTop = offsets.current[section];
  }, [section]);
  function requestClose() {
    if (disabled || saving || confirm || syncDraft.current?.busy || hookDraft.current?.busy) return;
    const sections: SettingsSection[] = [];
    if (syncDraft.current?.dirty) sections.push("auto-sync");
    if (hookDraft.current?.dirty) sections.push("hooks");
    if (!sections.length) { onClose(); return; }
    setPending(sections);
    setConfirm(true);
  }

  useImperativeHandle(ref, () => ({ requestClose, showGeneral: () => openSection("general") }));

  async function saveAndClose() {
    if (saving) return;
    setSaving(true);
    try {
      for (const key of pending) {
        const draft = key === "hooks" ? hookDraft.current : syncDraft.current;
        if (draft?.dirty && !(await draft.save())) {
          setConfirm(false);
          openSection(key);
          return;
        }
      }
      onClose();
    } finally { setSaving(false); }
  }

  function openSection(next: SettingsSection) {
    if (next === section) return;
    offsets.current[section] = scrollPane.current?.scrollTop ?? 0;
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
        if (event.target === event.currentTarget && !disabled) requestClose();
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
              disabled={disabled || busy || saving}
              onClick={requestClose}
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
                        {updates(syncState.dirty || hookState.dirty, busy)}
                      </div>
                    </div>
                  </div>
                </>
              )}
              {visited["auto-sync"] && (
                <div hidden={section !== "auto-sync"} style={{ display: section === "auto-sync" ? "contents" : "none" }}>
                  <AutoSyncTab ref={syncDraft} onStateChange={setSyncState} hookDraftOpen={hookState.dirty} disabled={disabled || hookState.busy} onPushSelection={onPushSelection} onConfigSaved={onAutoSyncConfigChange} />
                </div>
              )}
              {visited.hooks && (
                <div hidden={section !== "hooks"} style={{ display: section === "hooks" ? "contents" : "none" }}>
                  <HooksTab ref={hookDraft} onStateChange={setHookState} disabled={disabled || syncState.busy} />
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
      <DesktopModal opened={confirm} size="sm" title={t("Unsaved changes")}
        closeButtonProps={{ "aria-label": t("Close"), disabled: saving }}
        onClose={() => { if (!saving) setConfirm(false); }} closeOnClickOutside={false} closeOnEscape={!saving}>
        <Stack gap="md">
          <Text size="sm">{t("Save changes to {0} before closing?", pending.map(key => sectionLabel[key]).join(" · "))}</Text>
          {pending.includes("hooks") && <Text size="xs" c="dimmed">{t("Saving will add and enable the new hook.")}</Text>}
          <Group justify="space-between" gap={8}>
            <Button variant="subtle" color="red" disabled={saving} onClick={onClose}>{t("Discard changes")}</Button>
            <Group gap={8}>
              <Button data-autofocus variant="default" disabled={saving} onClick={() => {
                setConfirm(false);
                if (!pending.includes(section) && pending[0]) openSection(pending[0]);
              }}>{t("Keep editing")}</Button>
              <Button loading={saving} onClick={() => void saveAndClose()}>{t("Save and close")}</Button>
            </Group>
          </Group>
        </Stack>
      </DesktopModal>
    </div>
  );
}
