import { Button, Group, Modal, Progress, Stack, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useEffect, useState } from "react";
import { useLanguage } from "../i18n/i18n";
import type { ExportPreviewProgress } from "../tauri/protocol";

function computePercent(progress?: ExportPreviewProgress): number {
  if (!progress || progress.total <= 0) return 4;
  const providerCount = Math.max(1, progress.provider_total || 1);
  const providerIndex = Math.min(providerCount - 1, Math.max(0, progress.provider_index || 0));
  const stepRatio = Math.min(1, Math.max(0, progress.completed / progress.total));
  // Within each provider, workspace snapshots account for 0-50%, file hashing for 50-100%.
  const withinProvider = progress.phase === "workspaces"
    ? stepRatio * 0.5
    : 0.5 + stepRatio * 0.5;
  const overall = (providerIndex + withinProvider) / providerCount;
  return Math.max(4, Math.min(99, Math.round(overall * 100)));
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
  const [maxPct, setMaxPct] = useState(4);

  useEffect(() => {
    if (!active) {
      setVisible(false);
      setMaxPct(4);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 150);
    return () => window.clearTimeout(timer);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const next = computePercent(progress);
    setMaxPct(prev => Math.max(prev, next));
  }, [active, progress]);

  const phaseText = !progress || progress.total <= 0
    ? t("Scanning selected items…")
    : progress.phase === "workspaces"
      ? t("Checking Git workspaces ({0}/{1})", progress.completed, progress.total)
      : t("Hashing files ({0}/{1})", progress.completed, progress.total);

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
        <Group justify="space-between" wrap="nowrap" gap="xs">
          <Text size="sm" c="dimmed" truncate="end" style={{ minWidth: 0 }}>
            {phaseText}
          </Text>
          <Text size="xs" c="dimmed" className="tabular" style={{ flexShrink: 0 }}>
            {maxPct}%
          </Text>
        </Group>

        <Progress
          value={maxPct}
          size="sm"
          radius="xl"
          animated={!reducedMotion}
          aria-label={t("Preparing the export preview…")}
        />

        <Text
          size="xs"
          c="dimmed"
          className="mono"
          truncate="end"
          style={{ minHeight: "1.25em" }}
        >
          {progress?.detail ?? ""}
        </Text>

        <Group justify="flex-end" mt="xs">
          <Button size="xs" variant="default" onClick={onCancel}>
            {t("Cancel")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
