import { Button, Checkbox, Modal, SegmentedControl, TextInput } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import * as settingsStyles from "../settings/SettingsModal.css";
import { desktop } from "../tauri/native";
import type { AutoSyncConfig } from "../tauri/protocol";

interface RemoteSyncModalProps {
  opened: boolean;
  preserveBackgroundSetting?: boolean;
  onClose: () => void;
  onSavedAndStart: (config: AutoSyncConfig) => void;
}

export function RemoteSyncModal({ opened, onClose, onSavedAndStart, preserveBackgroundSetting }: RemoteSyncModalProps) {
  const { t, errorText } = useLanguage();
  const reducedMotion = useReducedMotion();
  const [config, setConfig] = useState<AutoSyncConfig | null>(null);
  const [icloudFolder, setIcloudFolder] = useState<string | null>(null);
  const [enableAutoBackground, setEnableAutoBackground] = useState(true);
  const [gitMemory, setGitMemory] = useState({ repo_url: "", branch: "main", local_clone: "" });
  const [folderMemory, setFolderMemory] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!opened) return;
    let active = true;
    setError(undefined);
    void desktop.getAutoSyncConfig().then(res => {
      if (!active) return;
      setConfig(res.config);
      setIcloudFolder(res.icloud_folder ?? null);
      setEnableAutoBackground(preserveBackgroundSetting ? res.config.enabled : true);
      if (res.config.transport.kind === "git") {
        setGitMemory({
          repo_url: res.config.transport.repo_url,
          branch: res.config.transport.branch || "main",
          local_clone: res.config.transport.local_clone,
        });
      } else {
        setFolderMemory(res.config.transport.path);
      }
    }).catch(err => {
      if (active) setError(errorText(String(err)));
    });
    return () => { active = false; };
  }, [opened, errorText, preserveBackgroundSetting]);

  const hasDestination = Boolean(
    config && (config.transport.kind === "git"
      ? config.transport.repo_url.trim().length > 0
      : config.transport.path.trim().length > 0),
  );

  function setTransportKind(kind: string) {
    if (!config || config.transport.kind === kind) return;
    if (config.transport.kind === "git") {
      setGitMemory({
        repo_url: config.transport.repo_url,
        branch: config.transport.branch || "main",
        local_clone: config.transport.local_clone,
      });
    } else {
      setFolderMemory(config.transport.path);
    }
    setConfig(prev => {
      if (!prev || prev.transport.kind === kind) return prev;
      return kind === "folder"
        ? { ...prev, transport: { kind: "folder", path: folderMemory } }
        : { ...prev, transport: { kind: "git", ...gitMemory } };
    });
  }

  async function handleSaveAndSync() {
    if (!config || !hasDestination) return;
    setSaving(true);
    setError(undefined);
    try {
      const nextConfig: AutoSyncConfig = {
        ...config,
        enabled: enableAutoBackground,
        keep_running_in_background: enableAutoBackground ? true : config.keep_running_in_background,
      };
      const saved = await desktop.saveAutoSyncConfig(nextConfig);
      if (enableAutoBackground) {
        await desktop.setAutostartEnabled?.(true)?.catch(() => {});
      }
      onSavedAndStart(saved.config);
    } catch (err) {
      setError(errorText(err instanceof Error ? err.message : String(err)));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={saving ? () => {} : onClose}
      title={t("Configure sync destination")}
      centered
      size="md"
      closeOnClickOutside={!saving}
      closeOnEscape={!saving}
      closeButtonProps={{ "aria-label": t("Close") }}
      transitionProps={{ duration: reducedMotion ? 0 : 120 }}
    >
      <div style={{ display: "grid", gap: 14 }}>
        <span className={settingsStyles.desc}>
          {t("Set up once to push this preview directly and keep syncing automatically across your devices.")}
        </span>

        {config && (
          <>
            <SegmentedControl
              size="xs"
              fullWidth
              disabled={saving}
              value={config.transport.kind}
              onChange={setTransportKind}
              data={[
                { value: "git", label: t("Private Git repo") },
                { value: "folder", label: t("Shared folder") },
              ]}
            />

            {config.transport.kind === "git" ? (
              <div className={settingsStyles.inlineField}>
                <TextInput
                  size="xs"
                  style={{ flex: 1 }}
                  label={t("Repository URL")}
                  placeholder="git@github.com:user/threadtote-sync.git"
                  disabled={saving}
                  value={config.transport.repo_url}
                  onChange={event => {
                    const repo_url = event.currentTarget.value;
                    setConfig(prev => prev && prev.transport.kind === "git"
                      ? { ...prev, transport: { ...prev.transport, repo_url } }
                      : prev);
                  }}
                />
                {!hasDestination && (
                  <Button
                    size="xs"
                    variant="default"
                    disabled={saving}
                    onClick={() => void desktop.openExternalUrl("https://github.com/new?name=threadtote-sync&visibility=private").catch(() => {})}
                  >
                    {t("New repo ↗")}
                  </Button>
                )}
              </div>
            ) : (
              <div className={settingsStyles.inlineField}>
                <TextInput
                  size="xs"
                  style={{ flex: 1 }}
                  label={t("Sync folder")}
                  placeholder="/Users/.../Library/Mobile Documents/com~apple~CloudDocs/ThreadTote"
                  disabled={saving}
                  value={config.transport.path}
                  onChange={event => {
                    const path = event.currentTarget.value;
                    setConfig(prev => prev && prev.transport.kind === "folder"
                      ? { ...prev, transport: { kind: "folder", path } }
                      : prev);
                  }}
                />
                {icloudFolder && config.transport.path !== icloudFolder && (
                  <Button
                    size="xs"
                    variant="default"
                    disabled={saving}
                    onClick={() => setConfig(prev => prev
                      ? { ...prev, transport: { kind: "folder", path: icloudFolder } }
                      : prev)}
                  >
                    {t("iCloud Drive")}
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="default"
                  disabled={saving}
                  onClick={() => void desktop.pick("syncDestination").then(path => {
                    if (path) {
                      setConfig(prev => prev && prev.transport.kind === "folder"
                        ? { ...prev, transport: { kind: "folder", path } }
                        : prev);
                    }
                  })}
                >
                  {t("Choose folder")}
                </Button>
              </div>
            )}

            <Checkbox
              size="xs"
              disabled={saving}
              checked={enableAutoBackground}
              onChange={event => setEnableAutoBackground(event.currentTarget.checked)}
              label={t("Also enable background auto-sync & launch at login")}
            />
          </>
        )}

        {error && (
          <p className={settingsStyles.statusError} role="alert">{error}</p>
        )}

        <div className={settingsStyles.actionRow} style={{ justifyContent: "flex-end" }}>
          <Button size="xs" variant="default" disabled={saving} onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button size="xs" disabled={saving || !hasDestination} onClick={() => void handleSaveAndSync()}>
            {saving ? t("Saving…") : t("Save & sync now")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
