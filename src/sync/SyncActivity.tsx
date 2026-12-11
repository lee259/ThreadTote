import { Button, Group, Loader, Modal, Stack, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AgentScopeSummary } from "../export/ExportView.types";
import { ItemPreviewContent } from "../export/ItemPreviewModal";
import * as previewStyles from "../export/ItemPreviewModal.css";
import { useLanguage } from "../i18n/i18n";
import { IconArrowLeft } from "../shared/icons";
import { desktop } from "../tauri/native";
import type { AutoSyncHistoryEntry, AutoSyncStatusItem, Desktop } from "../tauri/protocol";
import * as styles from "./SyncActivity.css";
import { SyncHistoryList } from "./SyncHistoryList";
import { SyncPreviewFiles } from "./SyncPreviewFiles";
import { useSyncItemPreview } from "./useSyncItemPreview";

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

export function SyncActivity({ items, excluded, scopes, disabled, readPreview }: {
  items?: AutoSyncStatusItem[];
  excluded: number;
  scopes: AgentScopeSummary[];
  disabled: boolean;
  readPreview: Desktop["previewItem"];
}) {
  const { t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const [dialog, setDialog] = useState<"pending" | "history" | null>(null);
  const { itemPreview, openItemPreview, loadMoreItemPreview, closeItemPreview } = useSyncItemPreview(readPreview);
  const list = useRef<HTMLDivElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<{ trigger: HTMLButtonElement; scrollTop: number }>(null);
  const showingPreview = Boolean(itemPreview);

  useLayoutEffect(() => {
    if (dialog !== "pending") return;
    if (showingPreview) {
      backButton.current?.focus();
    } else if (returnTo.current && list.current) {
      const { trigger, scrollTop } = returnTo.current;
      list.current.scrollTop = scrollTop;
      const target = list.current.contains(trigger) && !trigger.disabled ? trigger : list.current;
      target.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [dialog, showingPreview]);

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
      <Modal opened={dialog !== null} onClose={() => {
        returnTo.current = null;
        closeItemPreview();
        setDialog(null);
      }} size={dialog === "pending" ? "xl" : "lg"} centered
        title={t(dialog === "pending" ? showingPreview ? "Content preview" : "All pending sync items" : "Sync history")}
        closeButtonProps={{ "aria-label": t("Close") }}
        classNames={dialog === "pending" ? {
          content: `${previewStyles.modalContent} ${styles.pendingContent}`,
          header: previewStyles.modalHeader,
          body: previewStyles.modalShellBody,
        } : undefined}
        transitionProps={{ duration: reducedMotion ? 0 : 120 }}>
        {dialog === "pending" ? <>
          <div ref={list} className={styles.pendingList} hidden={showingPreview} tabIndex={-1}>
            <SyncPreviewFiles
              mode="pending"
              items={items ?? []}
              disabled={disabled}
              describeItem={item => item.category === "sessions"
                ? sessionDetails.get(`${item.agent}:${item.relative_path}`) ?? {}
                : {}}
              onPreview={(item, agent, trigger) => {
                returnTo.current = { trigger, scrollTop: list.current?.scrollTop ?? 0 };
                void openItemPreview(item, agent);
              }}
            />
          </div>
          {itemPreview && <>
            <Button ref={backButton} size="compact-sm" variant="subtle" className={styles.backButton}
              leftSection={<IconArrowLeft size={14} />} onClick={closeItemPreview}>
              {t("Back to pending sync items")}
            </Button>
            <ItemPreviewContent preview={itemPreview} onLoadMore={limit => void loadMoreItemPreview(limit)} />
          </>}
        </> : dialog === "history" ? <HistoryContent /> : null}
      </Modal>
    </>
  );
}
