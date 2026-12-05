import styles from "./SettingsModal.module.css";
import { Button, Modal, SegmentedControl, useMantineColorScheme } from "@mantine/core";
import { useState } from "react";
import { IconMonitor, IconMoon, IconSettings, IconSun } from "../shared/icons";
import { useLanguage, type Language } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { UpdateStatus } from "../tauri/protocol";

interface SettingsModalProps {
  opened: boolean;
  onClose: () => void;
  onLanguageChange: () => void;
}

export function SettingsModal({ opened, onClose, onLanguageChange }: SettingsModalProps) {
  const { language, setLanguage, t, errorText } = useLanguage();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const [update, setUpdate] = useState<UpdateStatus>();
  const [updateError, setUpdateError] = useState("");
  const [updateTask, setUpdateTask] = useState<"check" | "download">();
  const [downloaded, setDownloaded] = useState(false);
  const appearances = [
    { value: "auto", label: t("System"), Icon: IconMonitor },
    { value: "light", label: t("Light"), Icon: IconSun },
    { value: "dark", label: t("Dark"), Icon: IconMoon },
  ] as const;
  const updateMessage = downloaded
    ? t("Installer verified and saved. Open the disk image, quit ThreadTote, and replace it in Applications.")
    : update?.status === "available"
      ? t("Version {0} is available. You have {1}.", update.version, update.current_version)
      : update?.status === "unavailable"
        ? t("Version {0} is published, but its installer is not available yet.", update.version)
        : update?.status === "unsupported"
          ? t("Update downloads are available for macOS Apple Silicon.")
          : update && t("ThreadTote {0} is up to date.", update.current_version);

  async function checkUpdate() {
    setUpdateTask("check");
    setUpdate(undefined);
    setUpdateError("");
    setDownloaded(false);
    try {
      setUpdate(await desktop.checkUpdate());
    } catch (error) {
      setUpdateError(errorText(String(error)));
    } finally {
      setUpdateTask(undefined);
    }
  }

  async function downloadUpdate() {
    if (update?.status !== "available") return;
    setUpdateTask("download");
    setUpdateError("");
    try {
      setDownloaded(await desktop.downloadUpdate(update));
    } catch (error) {
      setUpdateError(errorText(String(error)));
    } finally {
      setUpdateTask(undefined);
    }
  }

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
            value={colorScheme}
            onChange={setColorScheme}
            data={appearances.map(({ value, label, Icon }) => ({
              value,
              label: <span className={styles.option}><Icon size={14} />{label}</span>,
            }))}
          />
        </div>
        <div className={styles.row}>
          <span className={styles.label}>{t("Updates")}</span>
          <Button size="xs" variant="default" onClick={checkUpdate}
            loading={updateTask === "check"} disabled={updateTask === "download"}>
            {t("Check for updates")}
          </Button>
          {updateError && <p className={styles.updateStatus} role="alert">{updateError}</p>}
          {updateMessage && <p className={styles.updateStatus} role="status">{updateMessage}</p>}
          {update?.status === "available" && !downloaded && (
            <Button size="xs" onClick={downloadUpdate} loading={updateTask === "download"}>
              {t("Download update")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
