import { useEffect, useEffectEvent, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { AutoSyncReport } from "../tauri/protocol";

export function useAutoSyncEvents(onConfigured: () => void, onAttention: (message: string) => void) {
  const { t } = useLanguage();
  const [configVersion, setConfigVersion] = useState(0);
  const openSync = useEffectEvent(onConfigured);
  const reportAutoSyncAttention = useEffectEvent((report: AutoSyncReport) => {
    const text = [
      report.conflicts.length ? t("Auto-sync finished with {0} conflicts (local files preserved).", report.conflicts.length) : undefined,
      report.pull_issues?.length ? t("{0} incoming items need attention", report.pull_issues.length) : undefined,
      report.recording_error ? t("Sync records could not be saved") : undefined,
    ].filter(Boolean).join(" · ");
    if (!text) return;
    onAttention(text);
  });

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncConfig?.()?.then(res => {
      if (!active || !res?.config?.enabled) return;
      const hasDest = res.config.transport.kind === "git"
        ? res.config.transport.repo_url.trim().length > 0
        : res.config.transport.path.trim().length > 0;
      if (hasDest) {
        openSync();
      }
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    void desktop.onAutoSyncCompleted?.(report => {
      if (active) reportAutoSyncAttention(report);
    })?.then(unlisten => {
      if (active) {
        dispose = unlisten;
      } else {
        unlisten();
      }
    }).catch(() => {});
    return () => {
      active = false;
      dispose?.();
    };
  }, []);

  return { configVersion, refreshConfig: () => setConfigVersion(version => version + 1) };
}
