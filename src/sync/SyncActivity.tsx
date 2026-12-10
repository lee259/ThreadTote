import { Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useMemo, useState } from "react";
import type { AgentScopeSummary } from "../export/ExportView.types";
import type { PreviewItem } from "../export/ItemPreviewModal";
import { useLanguage } from "../i18n/i18n";
import { desktop } from "../tauri/native";
import type { Agent, AutoSyncHistoryEntry, AutoSyncStatusItem } from "../tauri/protocol";
import * as styles from "./SyncActivity.css";
import { SyncHistoryList } from "./SyncHistoryList";
import { SyncPreviewFiles } from "./SyncPreviewFiles";

function HistoryContent() {
  const { t, errorText } = useLanguage();
  const [history, setHistory] = useState<AutoSyncHistoryEntry[]>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    void desktop.getAutoSyncHistory(20).then(
      result => { if (active) setHistory(result.history); },
      cause => { if (active) setError(errorText(cause instanceof Error ? cause.message : String(cause))); },
    );
    return () => { active = false; };
  }, [retry, errorText]);

  if (error) return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" role="alert">{error}</Text>
      <Button size="compact-sm" variant="default" onClick={() => {
        setError(undefined);
        setRetry(value => value + 1);
      }}>{t("Retry")}</Button>
    </Stack>
  );

  if (!history) return <Group role="status" gap="xs"><Loader size={14} /><Text size="sm">{t("Loading sync history…")}</Text></Group>;
  if (!history.length) return <Text size="sm" c="dimmed">{t("No sync runs yet.")}</Text>;
  return <SyncHistoryList entries={history} />;
}

export function SyncActivity({ items, excluded, scopes, disabled, onPreview }: {
  items?: AutoSyncStatusItem[];
  excluded: number;
  scopes: AgentScopeSummary[];
  disabled: boolean;
  onPreview: (item: PreviewItem, agent: Agent) => void;
}) {
  const { t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const [dialog, setDialog] = useState<"pending" | "history" | null>(null);
  const sessionDetails = useMemo(() => {
    const details = new Map<string, { title?: string; workspace?: string }>();
    for (const { agent, inventory } of scopes) {
      if (!inventory) continue;
      const projects = new Map<string, string>();
      for (const { project, sessions } of inventory.session_projects) {
        if (project) for (const path of sessions) projects.set(path, project);
      }
      for (const path of inventory.sessions) {
        details.set(`${agent}:${path}`, {
          title: inventory.session_titles?.[path],
          workspace: projects.get(path) ?? inventory.session_locations?.[path]?.git_root ?? undefined,
        });
      }
    }
    return details;
  }, [scopes]);

  return (
    <>
      <Group gap={4}>
        {items && (items.length > 0 ? (
          <Button size="compact-sm" variant="light" className={styles.pending} onClick={() => setDialog("pending")}>
            {t("{0} pending sync", items.length)}
          </Button>
        ) : <Text size="xs" c="dimmed">{t("No files pending sync.")}</Text>)}
        {excluded > 0 && <Text size="xs" c="dimmed">{t("{0} exceed the sync size limit", excluded)}</Text>}
        <Button size="compact-sm" variant="subtle" className={styles.history} onClick={() => setDialog("history")}>
          {t("Sync history")}
        </Button>
      </Group>
      <Modal opened={dialog !== null} onClose={() => setDialog(null)} size="lg" centered
        title={t(dialog === "pending" ? "All pending sync items" : "Sync history")}
        closeButtonProps={{ "aria-label": t("Close") }}
        transitionProps={{ duration: reducedMotion ? 0 : 120 }}>
        {dialog === "pending" ? (
          <SyncPreviewFiles
            mode="pending"
            items={items ?? []}
            disabled={disabled}
            describeItem={item => item.category === "sessions"
              ? sessionDetails.get(`${item.agent}:${item.relative_path}`) ?? {}
              : {}}
            onPreview={(item, agent) => {
              setDialog(null);
              onPreview(item, agent);
            }}
          />
        ) : dialog === "history" ? <HistoryContent /> : null}
      </Modal>
    </>
  );
}
