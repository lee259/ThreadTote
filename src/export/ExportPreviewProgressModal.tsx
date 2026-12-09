import { Button, Group, Modal, Progress, Stack, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import { IconCheck } from "../shared/icons";
import type { ExportPreviewProgress } from "../tauri/protocol";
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
  progress,
  onCancel,
}: {
  active: boolean;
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
    if (!active) return;
    setMaxPct(prev => Math.max(prev, computePercent(progress)));
    if (progress?.phase === "workspaces") {
      setWorkspaceSummary({ completed: progress.completed, total: progress.total });
    }
  }, [active, progress]);

  const phase = progress?.phase;
  const finalizing = phase === "files" && progress && progress.total > 0 && progress.completed >= progress.total;
  const workspacesState: StepState = !phase
    ? "active"
    : phase === "workspaces"
      ? "active"
      : "done";
  const filesState: StepState = !phase || phase === "workspaces"
    ? "pending"
    : finalizing
      ? "done"
      : "active";
  const finalizeState: StepState = finalizing ? "active" : "pending";

  const steps: Array<{
    key: string;
    label: string;
    state: StepState;
    count?: string;
    detail?: string;
  }> = [
    {
      key: "workspaces",
      label: t("Check Git workspaces"),
      state: workspacesState,
      count: phase === "workspaces" && progress && progress.total > 0
        ? `${progress.completed} / ${progress.total}`
        : workspaceSummary && workspaceSummary.total > 0
          ? `${workspaceSummary.total} / ${workspaceSummary.total}`
          : undefined,
      detail: phase === "workspaces" ? (progress?.detail ?? undefined) : undefined,
    },
    {
      key: "files",
      label: t("Verify sessions and files"),
      state: filesState,
      count: phase === "files" && progress && progress.total > 0
        ? `${progress.completed} / ${progress.total}`
        : undefined,
    },
    {
      key: "finalize",
      label: t("Build migration plan"),
      state: finalizeState,
    },
  ];

  const multiProvider = (progress?.provider_total ?? 1) > 1;
  const providerStep = (progress?.provider_index ?? 0) + 1;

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
          <span>
            {multiProvider
              ? t("Provider {0} of {1}", providerStep, progress?.provider_total ?? 1)
              : t("Scanning selected items…")}
          </span>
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
                {step.detail && (
                  <Text className={`${styles.stepDetail} mono`} title={step.detail}>
                    {step.detail}
                  </Text>
                )}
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
