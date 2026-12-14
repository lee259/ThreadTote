import { useEffect, useRef, useState } from "react";
import { Button, CloseButton, Text, TextInput } from "@mantine/core";
import { useLanguage } from "../i18n/i18n";
import {
  IconBot,
  IconChevronDown,
  IconChevronRight,
  IconSearch,
  IconTerminal,
  IconUser,
} from "../shared/icons";
import type { ItemPreview, PreviewMessage } from "../tauri/protocol";
import * as styles from "./ItemPreviewModal.css";
import { MarkdownPreview } from "./MarkdownPreview";

const LOAD_MORE_STEP = 30;
const LOAD_ALL_LIMIT = 500;

function formatTimestamp(value: string | null | undefined, language: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString(language) : undefined;
}

function turnMatchesQuery(turn: PreviewMessage, query: string): boolean {
  const needle = query.toLowerCase();
  if (turn.text.toLowerCase().includes(needle)) return true;
  if (turn.thinking?.toLowerCase().includes(needle)) return true;
  if (turn.tools?.some(tool =>
    tool.name.toLowerCase().includes(needle) ||
    tool.summary?.toLowerCase().includes(needle),
  )) {
    return true;
  }
  return false;
}

function TurnStepsFold({
  turn,
  defaultOpen,
}: {
  turn: PreviewMessage;
  defaultOpen: boolean;
}) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(defaultOpen);

  useEffect(() => {
    setOpen(defaultOpen);
  }, [defaultOpen]);

  const tools = turn.tools ?? [];
  const hasThinking = Boolean(turn.thinking);
  if (!hasThinking && tools.length === 0) return null;

  const uniqueTools = Array.from(new Set(tools.map(tool => tool.name))).slice(0, 4);
  const labelParts: string[] = [];
  if (hasThinking) labelParts.push(t("Thinking"));
  if (tools.length > 0) labelParts.push(t("{0} tool calls", tools.length));

  return (
    <div className={styles.stepFold}>
      <button
        type="button"
        className={styles.stepFoldTrigger}
        aria-expanded={open}
        onClick={() => setOpen(prev => !prev)}
      >
        {open ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
        <IconTerminal size={12} />
        <span className="tabular">{labelParts.join(" · ")}</span>
        {uniqueTools.length > 0 && !open && (
          <span className={`${styles.stepFoldPreview} mono`}>
            {uniqueTools.join(", ")}
          </span>
        )}
      </button>
      {open && (
        <div className={styles.stepFoldBody}>
          {turn.thinking && (
            <div className={styles.thinkingBlock}>
              <span className={styles.thinkingLabel}>{t("Thinking")}</span>
              <span>{turn.thinking}</span>
            </div>
          )}
          {tools.length > 0 && (
            <ul className={styles.toolList} aria-label={t("Execution steps")}>
              {tools.map((tool, index) => (
                <li key={`${index}:${tool.name}`} className={styles.toolRow}>
                  <span className={`${styles.toolName} mono`}>{tool.name}</span>
                  {tool.summary && (
                    <span className={`${styles.toolSummary} mono`}>{tool.summary}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function SessionTranscriptView({
  itemPath,
  itemName,
  result,
  loadingMore,
  onLoadMore,
}: {
  itemPath: string;
  itemName: string;
  result: Extract<ItemPreview, { kind: "session" }>;
  loadingMore?: boolean;
  onLoadMore?: (nextLimit: number) => void;
}) {
  const { language, t } = useLanguage();
  const [expandAllSteps, setExpandAllSteps] = useState(false);
  const [query, setQuery] = useState("");
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setExpandAllSteps(false);
    setQuery("");
  }, [itemPath]);

  const turns: PreviewMessage[] = result.messages && result.messages.length > 0
    ? result.messages
    : result.text
      ? [{ role: "user", text: result.text, timestamp: result.timestamp, truncated: result.truncated }]
      : [];

  if (turns.length === 0) {
    return (
      <div className={styles.metadataCard}>
        <Text size="sm" c="dimmed">
          {result.scanLimited
            ? t("No displayable user text was found in the first 4 MiB of the session.")
            : t("This session has no displayable user text.")}
        </Text>
      </div>
    );
  }

  const trimmedQuery = query.trim();
  const visibleTurns = trimmedQuery
    ? turns.filter(turn => turnMatchesQuery(turn, trimmedQuery))
    : turns;

  const hasAnySteps = turns.some(
    turn => Boolean(turn.thinking) || (turn.tools && turn.tools.length > 0),
  );
  const canLoadMore = Boolean(
    onLoadMore &&
    (result.messagesTruncated || (result.scanLimited && turns.length < LOAD_ALL_LIMIT)),
  );
  const nextStepCount = Math.min(
    LOAD_MORE_STEP,
    Math.max(1, (result.messageCount ?? turns.length + LOAD_MORE_STEP) - turns.length),
  );

  return (
    <div
      style={{ display: "contents" }}
      data-mantine-stop-propagation={query ? "true" : undefined}
      onKeyDown={event => {
        if (!event.nativeEvent.isComposing && event.key === "Escape" && query) {
          event.preventDefault();
          event.stopPropagation();
          setQuery("");
          searchInputRef.current?.focus();
        }
      }}
    >
      <div className={styles.contentToolbar}>
        <TextInput
          ref={searchInputRef}
          data-list-search
          data-mantine-stop-propagation={query ? "true" : undefined}
          size="xs"
          className={styles.searchInput}
          value={query}
          placeholder={t("Filter messages…")}
          aria-label={t("Filter messages…")}
          leftSection={<IconSearch size={13} />}
          rightSectionPointerEvents="auto"
          rightSection={query ? (
            <CloseButton
              size="xs"
              aria-label={t("Clear filter")}
              onClick={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
            />
          ) : undefined}
          onChange={event => setQuery(event.currentTarget.value)}
        />
        <div className={styles.footerGroup}>
          {trimmedQuery && (
            <span className={`${styles.noticeText} tabular`}>
              {t("{0} matching", visibleTurns.length)}
            </span>
          )}
          {hasAnySteps && (
            <Button
              variant="subtle"
              color="gray"
              onClick={() => setExpandAllSteps(prev => !prev)}
            >
              {expandAllSteps ? t("Collapse steps") : t("Expand steps")}
            </Button>
          )}
        </div>
      </div>

      <div className={styles.transcriptScroll} tabIndex={0} role="list" aria-label={itemName}>
        {visibleTurns.length === 0 ? (
          <div className={styles.metadataCard}>
            <Text size="sm" c="dimmed">{t("No matching messages")}</Text>
          </div>
        ) : visibleTurns.map((turn, index) => {
          const turnTime = formatTimestamp(turn.timestamp, language);
          return (
            <article
              key={index}
              role="listitem"
              className={styles.turnCard}
              data-role={turn.role}
            >
              <div className={styles.turnHeader}>
                <span className={styles.turnRole} data-role={turn.role}>
                  {turn.role === "user" ? <IconUser size={13} /> : <IconBot size={13} />}
                  <span>{turn.role === "user" ? t("User") : t("Assistant")}</span>
                </span>
                {turnTime && <span className={`${styles.turnTime} tabular`}>{turnTime}</span>}
              </div>
              {turn.role === "assistant" && (
                <TurnStepsFold turn={turn} defaultOpen={expandAllSteps} />
              )}
              {turn.text && (
                turn.role === "assistant" ? (
                  <MarkdownPreview text={turn.text} inline />
                ) : (
                  <div className={styles.turnBody}>{turn.text}</div>
                )
              )}
              {turn.truncated && (
                <span className={styles.noticeText}>{t("Message truncated.")}</span>
              )}
            </article>
          );
        })}

        {(result.messagesTruncated || canLoadMore) && (
          <div className={styles.loadMoreBar}>
            <span className={`${styles.noticeText} tabular`}>
              {result.messagesTruncated && result.messageCount !== undefined
                ? t("Showing first {0} of {1} messages.", turns.length, result.messageCount)
                : t("Showing the start of the message.")}
            </span>
            {canLoadMore && onLoadMore && (
              <div className={styles.loadMoreActions}>
                <Button
                  variant="default"
                  disabled={loadingMore}
                  onClick={() => onLoadMore(Math.min(LOAD_ALL_LIMIT, turns.length + LOAD_MORE_STEP))}
                >
                  {loadingMore ? t("Loading more…") : t("Load more (+{0})", nextStepCount)}
                </Button>
                {turns.length + LOAD_MORE_STEP < (result.messageCount ?? LOAD_ALL_LIMIT) && (
                  <Button
                    variant="subtle"
                    color="gray"
                    disabled={loadingMore}
                    onClick={() => onLoadMore(LOAD_ALL_LIMIT)}
                  >
                    {t("Load all")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {!result.messages?.length && result.truncated && (
        <span className={styles.noticeText}>{t("Showing the start of the message.")}</span>
      )}
    </div>
  );
}
