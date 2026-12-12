import { Button, Group, Loader, Paper, Popover, Progress } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import type { ReactNode } from "react";
import { useLanguage } from "../i18n/i18n";
import { IconAlertTriangle, IconCheck } from "./icons";
import * as styles from "./WorkbenchTask.css";

export function WorkbenchTask({ regionLabel, label, running, tone, percent, meta, detail }: {
  regionLabel?: string;
  label: string;
  running?: boolean;
  tone?: "success" | "warning";
  percent?: number;
  meta?: ReactNode;
  detail?: ReactNode;
}) {
  const { t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const bounded = running && percent !== undefined && Number.isFinite(percent);
  return (
    <Paper component="section" className={styles.panel} aria-label={regionLabel ?? t("Task status")}>
      <Group gap={8} wrap="nowrap">
        <Group className={styles.summary} gap="2px 10px">
          <Group className={styles.status} data-tone={tone} gap={6} wrap="nowrap" role="status">
            {running && !bounded && (
              <span role="progressbar" aria-label={label}>
                {reducedMotion ? <span aria-hidden="true">●</span> : <Loader size={12} aria-hidden="true" />}
              </span>
            )}
            {tone === "success" && <IconCheck size={13} />}
            {tone === "warning" && <IconAlertTriangle size={13} />}
            <span>{label}</span>
          </Group>
          {meta && <span>{meta}</span>}
        </Group>
        {detail && (
          <Popover position="bottom-end" offset={4} trapFocus returnFocus
            transitionProps={{ duration: reducedMotion ? 0 : 100 }}>
            <Popover.Target>
              <Button size="compact-xs" variant="subtle" className={styles.detailButton}>{t("Task details")}</Button>
            </Popover.Target>
            <Popover.Dropdown aria-label={t("Task details")} className={styles.detail}>
              <div tabIndex={0} data-autofocus>{detail}</div>
            </Popover.Dropdown>
          </Popover>
        )}
      </Group>
      {bounded && <Progress className={styles.bar} aria-label={label} value={Math.min(100, Math.max(0, percent))} size={3} />}
    </Paper>
  );
}
