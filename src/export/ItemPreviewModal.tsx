import * as styles from "./ItemPreviewModal.css";
import { useLanguage } from "../i18n/i18n";
import { Modal, Stack, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useState } from "react";
import type { CategoryKey } from "./selection";
import type { ItemPreview } from "../tauri/protocol";
import { formatSize } from "../shared/format";

export interface PreviewItem {
  category: CategoryKey;
  path: string;
  displayPath?: string;
  name: string;
  project?: string | null;
}

function PreviewImage({ preview, name }: {
  preview: Extract<ItemPreview, { kind: "image" }>;
  name: string;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  if (failed) return <Text size="sm" role="status">{t("This image could not be displayed.")}</Text>;
  return (
    <img
      className={styles.itemPreviewImage}
      src={`data:${preview.mime};base64,${preview.data}`}
      alt={name}
      onError={() => setFailed(true)}
    />
  );
}

function PreviewContent({ item, result }: { item: PreviewItem; result: ItemPreview }) {
  const { language, t } = useLanguage();
  switch (result.kind) {
    case "session": {
      const date = result.timestamp ? new Date(result.timestamp) : undefined;
      const time = date && Number.isFinite(date.getTime()) ? date.toLocaleString(language) : item.name;
      return (
        <>
          <Text size="sm" className="item-preview-path">{t("Project {0}", item.project || result.cwd)}</Text>
          <Text size="sm" c="dimmed">{t("Time {0}", time)}</Text>
          <Text size="sm" fw={600}>{t("First user message")}</Text>
          {result.text ? (
            <div className="item-preview-text" tabIndex={0}>{result.text}</div>
          ) : (
            <Text size="sm" c="dimmed">
              {result.scanLimited ? t("No displayable user text was found in the first 4 MiB of the session.") : t("This session has no displayable user text.")}
            </Text>
          )}
          {result.truncated && <Text size="xs" c="dimmed">{t("Showing the start of the message.")}</Text>}
        </>
      );
    }
    case "text":
      return (
        <>
          <pre className="item-preview-text" tabIndex={0}>{result.text || t("This file is empty.")}</pre>
          {result.truncated && <Text size="xs" c="dimmed">{t("Showing the start of the file.")}</Text>}
        </>
      );
    case "image":
      return <PreviewImage preview={result} name={item.name} />;
    case "metadata":
      return (
        <>
          <Text size="sm">{result.fileType ?? t("Unknown format")} · {formatSize(result.bytes)}</Text>
          <Text size="sm" c="dimmed">
            {result.imageTooLarge ? t("Image exceeds 8 MiB. Showing file details only.") : t("Only file details are available for this format.")}
          </Text>
        </>
      );
  }
}

export function ItemPreviewModal({ preview, onClose }: {
  preview?: { item: PreviewItem; result?: ItemPreview; error?: string };
  onClose: () => void;
}) {
  const { t, errorText } = useLanguage();
  const transitionDuration = useReducedMotion() ? 0 : 120;
  return (
    <Modal
      opened={Boolean(preview)}
      onClose={onClose}
      title={<span className="modal-title">{t("Content preview")}</span>}
      closeButtonProps={{ "aria-label": t("Close content preview") }}
      centered
      size="lg"
      radius={12}
      transitionProps={{ duration: transitionDuration }}
    >
      {preview && (
        <Stack gap="xs">
          {preview.item.category !== "sessions" && (
            <Text fw={600} className="item-preview-path">
              {preview.item.category === "skills" ? `${preview.item.name}/SKILL.md` : preview.item.name}
            </Text>
          )}
          {preview.item.path !== preview.item.name && (
            <Text size="xs" c="dimmed" className="mono item-preview-path">{preview.item.displayPath ?? preview.item.path}</Text>
          )}
          {preview.error ? (
            <Text size="sm" c="red" role="alert">{t("Preview unavailable · {0}", errorText(preview.error))}</Text>
          ) : preview.result ? (
            <PreviewContent item={preview.item} result={preview.result} />
          ) : (
            <Text size="sm" c="dimmed" role="status">{t("Reading…")}</Text>
          )}
        </Stack>
      )}
    </Modal>
  );
}
