import { Button, Group, Modal, Progress, Stack, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { agentName } from "../shared/agents";
import { IconCheck } from "../shared/icons";
import type { Agent, ExportPreviewProgress } from "../tauri/protocol";
import * as styles from "./ExportPreviewProgressModal.css";

type StepState = "pending" | "active" | "done";

function computePercent(progress?: ExportPreviewProgress): number {
  if (!progress || progress.total <= 0) return 5;
  const providerCount = Math.max(1, progress.provider_total || 1);
  const providerIndex = Math.min(providerCount - 1, Math.max(0, progress.provider_index || 0));
  const stepRatio = Math.min(1, Math.max(0, progress.completed / progress.total));
  const withinProvider = progress.phase === "workspaces"
    ? stepRatio * 0.48
    : 0.48 + stepRatio * 0.48;
  const overall = (providerIndex + withinProvider) / providerCount;
  return Math.max(5, Math.min(99, Math.round(overall * 100)));
}

export function ExportPreviewProgressModal({
  active,
  providers,
  progress,
  onCancel,
}: {
  active: boolean;
  providers: Agent[];
  progress?: ExportPreviewProgress;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const reducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [maxPct, setMaxPct] = useState(5);
  const [workspaceSummary, setWorkspaceSummary] = useState<{ completed: number; total: number }>();

  useEffect(() => {
    if (!active) {
      setVisible(false);
      setMaxPct(5);
      setWorkspaceSummary(undefined);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    if (!active || !progress) return;
    setMaxPct(prev => Math.max(prev, computePercent(progress)));
    if (progress.phase === "workspaces") {
      setWorkspaceSummary({ completed: progress.completed, total: progress.total });
    }
  }, [active, progress]);

  const phase = progress?.phase;
  const providerTotal = Math.max(1, providers.length);
  const providerIndex = progress?.provider_index ?? 0;
  const multiProvider = providerTotal > 1;
  const isLastProvider = providerIndex >= providerTotal - 1;
  const finalizing = isLastProvider
    && phase === "files"
    && Boolean(progress && progress.total > 0 && progress.completed >= progress.total);

  const liveSubStatus = !progress || progress.total <= 0
    ? t("Scanning selected items…")
    : progress.phase === "workspaces"
      ? `${t("Checking Git workspaces ({0}/{1})", progress.completed, progress.total)}${progress.detail ? ` · ${progress.detail}` : ""}`
      : t("Hashing files ({0}/{1})", progress.completed, progress.total);

  const steps: Array<{
    key: string;
    label: string;
    state: StepState;
    count?: string;
    detail?: string;
  }> = multiProvider
    ? [
      ...providers.map((provider, index) => ({
        key: provider,
        label: agentName(provider),
        state: (providerIndex > index
          ? "done"
          : providerIndex === index
            ? (isLastProvider && finalizing ? "done" : "active")
            : "pending") as StepState,
        detail: providerIndex > index
          ? t("Ready")
          : providerIndex === index
            ? (isLastProvider && finalizing ? t("Ready") : liveSubStatus)
            : t("Waiting"),
      })),
      {
        key: "finalize",
        label: t("Build migration plan"),
        state: finalizing ? "active" : "pending",
        detail: finalizing ? t("Combining provider plans…") : t("Waiting"),
      },
    ]
    : [
      {
        key: "workspaces",
        label: t("Check Git workspaces"),
        state: !phase || phase === "workspaces" ? "active" : "done",
        count: phase === "workspaces" && progress && progress.total > 0
          ? `${progress.completed} / ${progress.total}`
          : workspaceSummary && workspaceSummary.total > 0
            ? `${workspaceSummary.total} / ${workspaceSummary.total}`
            : undefined,
        detail: phase === "workspaces"
          ? (progress?.detail ?? t("Scanning selected items…"))
          : phase ? t("Ready") : t("Scanning selected items…"),
      },
      {
        key: "files",
        label: t("Verify sessions and files"),
        state: !phase || phase === "workspaces" ? "pending" : finalizing ? "done" : "active",
        count: phase === "files" && progress && progress.total > 0
          ? `${progress.completed} / ${progress.total}`
          : undefined,
        detail: phase === "files"
          ? (finalizing ? t("Ready") : t("Hashing files ({0}/{1})", progress?.completed ?? 0, progress?.total ?? 0))
          : t("Waiting"),
      },
      {
        key: "finalize",
        label: t("Build migration plan"),
        state: finalizing ? "active" : "pending",
        detail: finalizing ? t("Combining provider plans…") : t("Waiting"),
      },
    ];

  return (
    <Modal
      opened={visible}
      onClose={onCancel}
      centered
      size={420}
      withCloseButton={false}
      closeButtonProps={{ "aria-label": t("Cancel") }}
      closeOnClickOutside={false}
      closeOnEscape
      transitionProps={{ duration: reducedMotion ? 0 : 120 }}
      title={<span className="modal-title">{t("Preparing the export preview…")}</span>}
    >
      <Stack gap="sm">
        <div className={styles.headerMeta}>
          <span>{t("Overall progress")}</span>
          <span className="tabular">{maxPct}%</span>
        </div>

        <Progress
          value={maxPct}
          size="xs"
          radius="xl"
          animated={!reducedMotion}
          aria-label={t("Preparing the export preview…")}
        />

        <div className={styles.stepList} role="list">
          {steps.map(step => (
            <div key={step.key} className={styles.stepRow} data-state={step.state} role="listitem">
              <span className={styles.stepIndicator} aria-hidden="true">
                {step.state === "done" ? (
                  <span className={styles.stepDoneIcon}><IconCheck size={11} /></span>
                ) : step.state === "active" ? (
                  <span className={styles.stepSpinner} />
                ) : (
                  <span className={styles.stepPendingDot} />
                )}
              </span>
              <div className={styles.stepBody}>
                <div className={styles.stepTop}>
                  <span className={styles.stepLabel}>{step.label}</span>
                  {step.count && <span className={`${styles.stepCount} tabular`}>{step.count}</span>}
                </div>
                <Text className={`${styles.stepDetail} mono`} title={step.detail}>
                  {step.detail ?? "\u00A0"}
                </Text>
              </div>
            </div>
          ))}
        </div>

        <Group justify="flex-end" mt={4}>
          <Button size="xs" variant="default" onClick={onCancel}>
            {t("Cancel")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
