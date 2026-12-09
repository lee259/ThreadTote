import { useEffect, useState } from "react";
import { Button, Modal, SegmentedControl, Text } from "@mantine/core";
import { useReducedMotion } from "@mantine/hooks";
import { useLanguage } from "../i18n/i18n";
import { agentLogos, agentName } from "../shared/agents";
import { pill } from "../shared/appearance.css";
import { formatSize } from "../shared/format";
import {
  IconCheck,
  IconCopy,
  IconFolder,
} from "../shared/icons";
import type { Agent, ItemPreview } from "../tauri/protocol";
import * as styles from "./ItemPreviewModal.css";
import { MarkdownPreview } from "./MarkdownPreview";
import { SessionTranscriptView } from "./SessionTranscriptView";
import type { CategoryKey } from "./selection";

export interface PreviewItem {
  category: CategoryKey;
  path: string;
  displayPath?: string;
  name: string;
  project?: string | null;
}

const categoryLabels: Record<CategoryKey, string> = {
  sessions: "Sessions",
  skills: "Skills",
  memories: "Memories",
  guidance: "Instructions",
  configuration: "Configuration",
  artifacts: "Files & outputs",
};

function isMarkdownItem(item: PreviewItem): boolean {
  if (item.category === "skills" || item.category === "guidance" || item.category === "memories") {
    return true;
  }
  const lower = item.path.toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".mdx") || lower.endsWith(".markdown");
}

function formatTimestamp(value: string | null | undefined, language: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(language) : undefined;
}

function PreviewImage({ preview, name }: {
  preview: Extract<ItemPreview, { kind: "image" }>;
  name: string;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState(false);
  if (failed) return <Text size="sm" role="status">{t("This image could not be displayed.")}</Text>;
  return (
    <div className={styles.imageFrame}>
      <img
        className={styles.itemPreviewImage}
        src={`data:${preview.mime};base64,${preview.data}`}
        alt={name}
        onError={() => setFailed(true)}
      />
      <span className={`${styles.noticeText} mono tabular`}>
        {preview.mime.replace("image/", "").toUpperCase()}
        {preview.bytes !== undefined ? ` · ${formatSize(preview.bytes)}` : ""}
      </span>
    </div>
  );
}

function RawCodeViewer({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  return (
    <div className={styles.codeViewport} tabIndex={0}>
      <table className={`${styles.codeTable} mono`}>
        <tbody>
          {lines.map((line, index) => (
            <tr key={index}>
              <td className={`${styles.codeLineNumber} tabular`}>{index + 1}</td>
              <td className={styles.codeLineText}>{line || " "}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TextPreviewBody({
  item,
  result,
  loadingMore,
  onLoadMore,
}: {
  item: PreviewItem;
  result: Extract<ItemPreview, { kind: "text" }>;
  loadingMore?: boolean;
  onLoadMore?: (nextLimit: number) => void;
}) {
  const { t } = useLanguage();
  const supportsMarkdown = isMarkdownItem(item);
  const [viewMode, setViewMode] = useState<"formatted" | "raw">(
    supportsMarkdown ? "formatted" : "raw",
  );

  useEffect(() => {
    setViewMode(supportsMarkdown ? "formatted" : "raw");
  }, [item.path, supportsMarkdown]);

  if (!result.text) {
    return (
      <div className={styles.metadataCard}>
        <Text size="sm" c="dimmed">{t("This file is empty.")}</Text>
      </div>
    );
  }

  const currentBytes = new TextEncoder().encode(result.text).length;
  const canLoadMoreText = Boolean(result.truncated && onLoadMore && currentBytes < 1024 * 1024);

  return (
    <>
      {supportsMarkdown && (
        <div className={styles.contentToolbar}>
          <span className={styles.toolbarLabel}>Markdown</span>
          <SegmentedControl
            size="xs"
            value={viewMode}
            onChange={value => setViewMode(value as "formatted" | "raw")}
            data={[
              { label: t("Formatted"), value: "formatted" },
              { label: t("Raw"), value: "raw" },
            ]}
          />
        </div>
      )}
      {viewMode === "formatted" && supportsMarkdown ? (
        <MarkdownPreview text={result.text} />
      ) : (
        <RawCodeViewer text={result.text} />
      )}
      {result.truncated && (
        <div className={styles.loadMoreBar}>
          <span className={styles.noticeText}>{t("Showing the start of the file.")}</span>
          {canLoadMoreText && onLoadMore && (
            <Button
              size="compact-xs"
              variant="default"
              disabled={loadingMore}
              onClick={() => onLoadMore(Math.min(1024 * 1024, Math.max(256 * 1024, currentBytes * 4)))}
            >
              {loadingMore ? t("Loading more…") : t("Load more")}
            </Button>
          )}
        </div>
      )}
    </>
  );
}

function copyableContent(result?: ItemPreview): string | undefined {
  if (!result) return undefined;
  if (result.kind === "text") return result.text || undefined;
  if (result.kind === "session") {
    if (result.messages && result.messages.length > 0) {
      return result.messages
        .map(turn => {
          const heading = turn.role === "user" ? "### User" : "### Assistant";
          const parts = [heading];
          if (turn.tools && turn.tools.length > 0) {
            const toolLines = turn.tools
              .map(tool => `- \`${tool.name}\`${tool.summary ? `: ${tool.summary}` : ""}`)
              .join("\n");
            parts.push(toolLines);
          }
          if (turn.text) parts.push(turn.text);
          return parts.join("\n\n");
        })
        .join("\n\n---\n\n");
    }
    return result.text || undefined;
  }
  return undefined;
}

export function ItemPreviewModal({
  preview,
  included,
  onLoadMore,
  onToggleInclude,
  onClose,
}: {
  preview?: { item: PreviewItem; agent?: Agent; result?: ItemPreview; error?: string; loadingMore?: boolean };
  included?: boolean;
  onLoadMore?: (nextLimit: number) => void;
  onToggleInclude?: () => void;
  onClose: () => void;
}) {
  const { language, t, errorText } = useLanguage();
  const transitionDuration = useReducedMotion() ? 0 : 120;
  const [copiedKey, setCopiedKey] = useState<"path" | "content" | null>(null);

  useEffect(() => {
    setCopiedKey(null);
  }, [preview?.item.path]);

  useEffect(() => {
    if (!copiedKey) return;
    const timer = window.setTimeout(() => setCopiedKey(null), 1600);
    return () => window.clearTimeout(timer);
  }, [copiedKey]);

  async function copyText(kind: "path" | "content", text: string) {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(kind);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  }

  const item = preview?.item;
  const result = preview?.result;
  const displayPath = item ? (item.displayPath ?? item.path) : "";
  const titleText = item
    ? item.category === "skills"
      ? `${item.name}/SKILL.md`
      : item.name
    : "";
  const sessionTime = result?.kind === "session"
    ? formatTimestamp(result.timestamp, language)
    : undefined;
  const projectLabel = item && result?.kind === "session"
    ? (item.project || result.cwd)
    : item?.project;
  const fileBytes = result && "bytes" in result ? result.bytes : undefined;
  const contentText = copyableContent(result);

  return (
    <Modal
      opened={Boolean(preview)}
      onClose={onClose}
      title={<span className="modal-title">{t("Content preview")}</span>}
      closeButtonProps={{ "aria-label": t("Close content preview") }}
      centered
      size="xl"
      radius={12}
      transitionProps={{ duration: transitionDuration }}
      classNames={{
        content: styles.modalContent,
        header: styles.modalHeader,
        body: styles.modalShellBody,
      }}
    >
      {preview && item && (
        <div className={styles.modalBody}>
          <div className={styles.headerCard}>
            <div className={styles.headerTop}>
              <div className={styles.headerIdentity}>
                {preview.agent && (
                  <img
                    width={16}
                    height={16}
                    src={agentLogos[preview.agent]}
                    alt=""
                  />
                )}
                <h2 className={styles.itemTitle}>{titleText}</h2>
              </div>
              <div className={styles.footerGroup}>
                {preview.agent && (
                  <span className={pill()}>{agentName(preview.agent)}</span>
                )}
                <span className={pill()}>{t(categoryLabels[item.category])}</span>
              </div>
            </div>

            {displayPath !== titleText && (
              <div className={styles.pathRow}>
                <span className={`${styles.pathText} mono`}>{displayPath}</span>
              </div>
            )}

            {(projectLabel || sessionTime || fileBytes !== undefined || (result?.kind === "session" && (result.messageCount || result.toolCount || result.model)) || (result?.kind === "text" && result.lineCount !== undefined)) && (
              <div className={styles.metaStrip}>
                {projectLabel && (
                  <span className={`${styles.metaItem} mono`}>
                    <IconFolder size={13} />
                    <span>{projectLabel}</span>
                  </span>
                )}
                {result?.kind === "session" && result.model && (
                  <span className={`${pill()} mono`}>{result.model}</span>
                )}
                {sessionTime && <span className="tabular">{sessionTime}</span>}
                {result?.kind === "session" && result.messageCount !== undefined && result.messageCount > 0 && (
                  <span className="tabular">{t("{0} messages", result.messageCount)}</span>
                )}
                {result?.kind === "session" && result.toolCount !== undefined && result.toolCount > 0 && (
                  <span className="tabular">{t("{0} tool calls", result.toolCount)}</span>
                )}
                {result?.kind === "text" && result.lineCount !== undefined && (
                  <span className="tabular">{t("{0} lines", result.lineCount)}</span>
                )}
                {fileBytes !== undefined && (
                  <span className="tabular">{formatSize(fileBytes)}</span>
                )}
              </div>
            )}
          </div>

          {preview.error ? (
            <div className={styles.metadataCard}>
              <Text size="sm" c="red" role="alert">
                {t("Preview unavailable · {0}", errorText(preview.error))}
              </Text>
            </div>
          ) : result ? (
            result.kind === "session" ? (
              <SessionTranscriptView
                itemPath={item.path}
                itemName={item.name}
                result={result}
                loadingMore={preview.loadingMore}
                onLoadMore={onLoadMore}
              />
            ) : result.kind === "text" ? (
              <TextPreviewBody
                item={item}
                result={result}
                loadingMore={preview.loadingMore}
                onLoadMore={onLoadMore}
              />
            ) : result.kind === "image" ? (
              <PreviewImage preview={result} name={item.name} />
            ) : (
              <div className={styles.metadataCard}>
                <Text size="sm" fw={600}>
                  {result.fileType ?? t("Unknown format")} · {formatSize(result.bytes)}
                </Text>
                <Text size="sm" c="dimmed">
                  {result.imageTooLarge
                    ? t("Image exceeds 8 MiB. Showing file details only.")
                    : t("Only file details are available for this format.")}
                </Text>
              </div>
            )
          ) : (
            <div className={styles.metadataCard}>
              <Text size="sm" c="dimmed" role="status">{t("Reading…")}</Text>
            </div>
          )}

          <div className={styles.footerBar}>
            <div className={styles.footerGroup}>
              {contentText && (
                <Button
                  size="xs"
                  variant="default"
                  leftSection={copiedKey === "content" ? <IconCheck size={13} /> : <IconCopy size={13} />}
                  onClick={() => void copyText("content", contentText)}
                >
                  {copiedKey === "content"
                    ? t("Copied")
                    : result?.kind === "session"
                      ? t("Copy Markdown")
                      : t("Copy content")}
                </Button>
              )}
              <Button
                size="xs"
                variant="subtle"
                color="gray"
                leftSection={copiedKey === "path" ? <IconCheck size={13} /> : <IconCopy size={13} />}
                onClick={() => void copyText("path", displayPath)}
              >
                {copiedKey === "path" ? t("Copied") : t("Copy path")}
              </Button>
            </div>
            <div className={styles.footerGroup}>
              {onToggleInclude && included !== undefined && (
                <Button
                  size="xs"
                  variant={included ? "default" : "filled"}
                  onClick={onToggleInclude}
                >
                  {included ? t("Remove from bundle") : t("Include in bundle")}
                </Button>
              )}
              <Button size="xs" variant="default" onClick={onClose}>
                {t("Close")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
