import { Modal, Stack, Text } from "@mantine/core";
import { useState } from "react";
import type { CategoryKey } from "./format";
import type { ItemPreview } from "./protocol";

export interface PreviewItem {
  category: CategoryKey;
  path: string;
  name: string;
  project?: string | null;
}

function PreviewImage({ preview, name }: {
  preview: Extract<ItemPreview, { kind: "image" }>;
  name: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Text size="sm" role="status">无法显示这张图片。</Text>;
  return (
    <img
      className="item-preview-image"
      src={`data:${preview.mime};base64,${preview.data}`}
      alt={name}
      onError={() => setFailed(true)}
    />
  );
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
}

function PreviewContent({ item, result }: { item: PreviewItem; result: ItemPreview }) {
  switch (result.kind) {
    case "session": {
      const date = result.timestamp ? new Date(result.timestamp) : undefined;
      const time = date && Number.isFinite(date.getTime()) ? date.toLocaleString("zh-CN") : item.name;
      return (
        <>
          <Text size="sm" className="item-preview-path">项目 {item.project || result.cwd}</Text>
          <Text size="sm" c="dimmed">时间 {time}</Text>
          <Text size="sm" fw={600}>首条用户消息</Text>
          {result.text ? (
            <div className="item-preview-text" tabIndex={0}>{result.text}</div>
          ) : (
            <Text size="sm" c="dimmed">
              {result.scanLimited ? "在会话开头 4 MiB 内没有找到可显示的用户文字。" : "这段会话没有可显示的用户文字。"}
            </Text>
          )}
          {result.truncated && <Text size="xs" c="dimmed">仅显示消息开头。</Text>}
        </>
      );
    }
    case "text":
      return (
        <>
          <pre className="item-preview-text" tabIndex={0}>{result.text || "文件为空。"}</pre>
          {result.truncated && <Text size="xs" c="dimmed">仅显示文件开头。</Text>}
        </>
      );
    case "image":
      return <PreviewImage preview={result} name={item.name} />;
    case "metadata":
      return (
        <>
          <Text size="sm">{result.fileType ?? "未知格式"} · {formatSize(result.bytes)}</Text>
          <Text size="sm" c="dimmed">
            {result.imageTooLarge ? "图片超过 8 MiB，仅显示文件信息。" : "此文件格式仅显示文件信息。"}
          </Text>
        </>
      );
  }
}

export function ItemPreviewModal({ preview, onClose }: {
  preview?: { item: PreviewItem; result?: ItemPreview; error?: string };
  onClose: () => void;
}) {
  return (
    <Modal
      opened={Boolean(preview)}
      onClose={onClose}
      title={<span className="modal-title">内容预览</span>}
      closeButtonProps={{ "aria-label": "关闭内容预览" }}
      centered
      size="lg"
      radius="lg"
      transitionProps={{ duration: 120 }}
    >
      {preview && (
        <Stack gap="xs">
          {preview.item.category !== "sessions" && (
            <Text fw={600} className="item-preview-path">
              {preview.item.category === "skills" ? `${preview.item.name}/SKILL.md` : preview.item.name}
            </Text>
          )}
          {preview.item.path !== preview.item.name && (
            <Text size="xs" c="dimmed" className="mono item-preview-path">{preview.item.path}</Text>
          )}
          {preview.error ? (
            <Text size="sm" c="red" role="alert">无法预览 · {preview.error}</Text>
          ) : preview.result ? (
            <PreviewContent item={preview.item} result={preview.result} />
          ) : (
            <Text size="sm" c="dimmed" role="status">正在读取…</Text>
          )}
        </Stack>
      )}
    </Modal>
  );
}
