import { Button, Checkbox, Group, Progress, Stack, Text } from "@mantine/core";
import { useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { DesktopModal } from "../shared/DesktopModal";
import { pathName } from "../shared/format";
import { desktop } from "../tauri/native";
import type { PeerProject, RestorePlan } from "../tauri/protocol";
import * as styles from "./SyncProjects.css";

export type BatchReview = { plan: RestorePlan; peers: PeerProject[] };

export function BatchRestore({ review, disabled, onClose }: {
  review: BatchReview;
  disabled: boolean;
  onClose: (count: number, pull?: boolean) => void;
}) {
  const { t, errorText } = useLanguage();
  const { folder, rows } = review.plan;
  const byToken = new Map(review.peers.map(peer => [peer.token, peer]));
  const available = rows.filter(row => !row.manual);
  const [selected, select] = useState(new Set(available.filter(row => row.link).map(row => row.token)));
  const [progress, setProgress] = useState<number>();
  const [results, setResults] = useState(new Map<string, string | null>());
  const [error, setError] = useState("");
  const busy = progress !== undefined;
  const finished = results.size > 0;
  const completed = [...results.values()].filter(value => value === null).length;
  const choices = available.filter(row => finished ? results.get(row.token) : selected.has(row.token));
  const links = choices.filter(row => row.link).length;
  const close = () => { if (!busy) onClose(completed); };

  async function apply() {
    if (busy || disabled || !choices.length) return;
    setProgress(0);
    setError("");
    try {
      const outcome = await desktop.restoreProjects(folder, choices, setProgress);
      const next = new Map(results);
      for (const row of outcome) next.set(row.token, row.error);
      setResults(next);
    } catch (cause) {
      setError(errorText(cause instanceof Error ? cause.message : String(cause)));
    } finally {
      setProgress(undefined);
    }
  }

  return <DesktopModal opened title={t("Restore projects")} size="lg" onClose={close}
    closeButtonProps={{ "aria-label": t("Close project restore"), disabled: busy }} closeOnEscape={!busy} closeOnClickOutside={false}>
    <Stack gap="sm" className={styles.body}>
      <code className={styles.source}>{folder}</code>
      {!finished ? <>
        <Text size="sm">{t("Link existing checkouts without changing files. Select repositories to clone into new folders.")}</Text>
        {rows.some(row => byToken.get(row.token)?.changes) &&
          <Text size="xs" c="orange">{t("Shared edits are not included here. Restore them separately in project details.")}</Text>}
        <Checkbox size="xs" disabled={busy || !available.length} label={t("Select all")}
          checked={!!choices.length && choices.length === available.length}
          indeterminate={!!choices.length && choices.length < available.length}
          onChange={() => select(new Set(choices.length === available.length ? [] : available.map(row => row.token)))} />
      </> : <Text role="status" size="sm">{results.size === completed ? t("All {0} projects linked.", completed) : t("{0} linked · {1} failed", completed, results.size - completed)}</Text>}
      <div className={styles.reviewList}>
        {rows.map(row => {
          const peer = byToken.get(row.token)!;
          if (finished && !results.has(row.token)) return null;
          const result = results.get(row.token);
          return <div key={row.token} className={styles.reviewRow}>
            <Group gap={8} justify="space-between">
              {!finished ? <Checkbox size="xs" disabled={busy || row.manual} label={pathName(peer.source)}
                checked={selected.has(row.token)} onChange={() => {
                  const next = new Set(selected);
                  if (!next.delete(row.token)) next.add(row.token);
                  select(next);
                }} /> : <strong>{pathName(peer.source)}</strong>}
              <Text size="xs" c={result || row.manual ? "orange" : result === null ? "green" : "dimmed"}>
                {result === null ? t("Linked") : row.manual ? t("Review individually") : t(row.link ? "Link existing repository" : "Clone into a new folder")}
              </Text>
            </Group>
            <Text size="xs" c="dimmed">{peer.device} · {peer.branch || t("Detached HEAD")} · {peer.head.slice(0, 12)}</Text>
            <code className={styles.source}>{peer.origin || t("No portable Git remote")}</code>
            {!row.manual && <code className={styles.source}>→ {row.path}</code>}
            {result && <Text size="xs" c="red">{errorText(result)}</Text>}
          </div>;
        })}
      </div>
      {choices.some(row => !row.link && byToken.get(row.token)?.origin?.startsWith("http://")) &&
        <Text size="xs" c="orange">{t("HTTP is unencrypted. Verify the repository address and use a trusted network.")}</Text>}
      {error && <Text role="alert" size="sm" c="red">{error}</Text>}
      {busy && <Progress aria-label={t("Restore projects")} size="xs" value={100 * progress / choices.length} />}
      <Group justify="space-between" gap={8}>
        <Text size="xs" role="status">{busy ? t("Restoring project {0} of {1}…", Math.min(progress + 1, choices.length), choices.length)
          : !finished && (!available.length ? t("Review these projects individually in the overview.")
            : !choices.length ? t("Choose at least one project.") : t("Link {0} · Clone {1}", links, choices.length - links))}</Text>
        <Group gap={8}>
          <Button variant="default" disabled={busy} onClick={close}>{t("Close")}</Button>
          {finished && !choices.length && completed > 0 &&
            <Button disabled={disabled || busy} onClick={() => onClose(completed, true)}>{t("Pull files and refresh session links")}</Button>}
          {(!finished || choices.length > 0) && <Button disabled={disabled || busy || !choices.length} onClick={() => void apply()}>
            {t(finished ? "Retry failed projects" : "Confirm restore")}
          </Button>}
        </Group>
      </Group>
    </Stack>
  </DesktopModal>;
}
