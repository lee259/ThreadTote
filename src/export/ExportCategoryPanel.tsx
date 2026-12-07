import * as workbenchStyles from "./ExportWorkbench.css";
import { Button, Checkbox, CloseButton, TextInput } from "@mantine/core";
import { type ReactNode, useRef } from "react";
import { useLanguage } from "../i18n/i18n";
import { formatSize, parentPath, pathName } from "../shared/format";
import { IconSearch } from "../shared/icons";
import type { Inventory } from "../tauri/protocol";
import type { PreviewItem } from "./ItemPreviewModal";
import type { CategoryKey } from "./selection";

interface ExportCategoryPanelProps {
  activeCategory: CategoryKey;
  activeFiles: string[];
  selectedFiles: string[];
  query: string;
  isClaude: boolean;
  sessionRoot?: string;
  memorySizes?: Inventory["memory_sizes"];
  otherMatches: ReadonlyArray<{ key: CategoryKey; label: string; count: number }>;
  sessionContent: ReactNode;
  onJumpToCategory: (key: CategoryKey) => void;
  onQueryChange: (value: string) => void;
  onToggleFile: (key: CategoryKey, file: string, checked: boolean) => void;
  onBatchSetFiles: (key: CategoryKey, files: string[]) => void;
  previewButton: (item: PreviewItem) => ReactNode;
}

export function ExportCategoryPanel({
  activeCategory, activeFiles, selectedFiles, query, isClaude, sessionRoot, memorySizes,
  otherMatches, sessionContent, onJumpToCategory, onQueryChange, onToggleFile,
  onBatchSetFiles, previewButton,
}: ExportCategoryPanelProps) {
  const { t } = useLanguage();
  const searchInput = useRef<HTMLInputElement>(null);
  const search = query.trim();
  const activeSelectedSet = new Set(selectedFiles);
  const allVisibleSelected = activeFiles.every(file => activeSelectedSet.has(file));
  const hasSelectionToClear = search
    ? activeFiles.some(file => activeSelectedSet.has(file))
    : selectedFiles.length > 0;

  function selectVisibleInCategory() {
    onBatchSetFiles(activeCategory, [...new Set([...selectedFiles, ...activeFiles])]);
  }

  function clearSelection() {
    if (!search) {
      onBatchSetFiles(activeCategory, []);
      return;
    }
    const visible = new Set(activeFiles);
    onBatchSetFiles(activeCategory, selectedFiles.filter(file => !visible.has(file)));
    searchInput.current?.focus();
  }

  return (
    <>
    <div className={workbenchStyles.exportSubbar}>
      <div className={workbenchStyles.exportSubbarLeft}>
        <span className={workbenchStyles.exportSubbarStats}>{t("Showing {0} · Selected {1}", activeFiles.length, selectedFiles.length)}</span>
        <div className={workbenchStyles.exportSubbarActions}>
          {hasSelectionToClear && (
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              onClick={clearSelection}
            >{search ? t("Clear visible") : t("Clear category")}</Button>
          )}
          {activeFiles.length > 0 && !allVisibleSelected && (
            <Button size="compact-xs" variant="subtle" color="gray" onClick={selectVisibleInCategory}>{t("Select visible")}</Button>
          )}
        </div>
      </div>
      <TextInput
        id="export-search"
        ref={searchInput}
        className={workbenchStyles.exportSearchInput}
        classNames={{ input: workbenchStyles.exportSearchField }}
        size="xs"
        aria-label={t("Filter items")}
        placeholder={t("Search by path, project, or name")}
        value={query}
        leftSection={<IconSearch size={13} />}
        rightSectionPointerEvents="auto"
        rightSection={
          query ? (
            <CloseButton
              size={20}
              iconSize={12}
              radius="var(--radius-sm)"
              className={workbenchStyles.exportSearchClear}
              aria-label={t("Clear filter")}
              onClick={() => {
                onQueryChange("");
                searchInput.current?.focus();
              }}
            />
          ) : null
        }
        onKeyDown={event => {
          if (event.key === "Escape" && query) {
            event.stopPropagation();
            onQueryChange("");
          }
        }}
        onChange={event => onQueryChange(event.currentTarget.value)}
      />
    </div>

    {isClaude && activeCategory === "sessions" && (
      <p className={[workbenchStyles.sessionGroupOrigin, "view-subtitle"].join(" ")}>
        {t("Grouped by working directory")}
        {sessionRoot && (
          <> · {t("Session source folder")} <code className="mono">{sessionRoot}</code></>
        )}
      </p>
    )}
    <div className={workbenchStyles.exportScroll}>
      {activeFiles.length === 0 ? (
        <div className={workbenchStyles.emptyState}>
          <IconSearch size={24} />
          <strong>{search ? t("No matching items in this category") : t("No local items in this category")}</strong>
          {otherMatches.length > 0 && (
            <div className={workbenchStyles.otherMatches}>
              <span>{t("Matches in other categories:")}</span>
              <div className={workbenchStyles.otherMatchChips}>
                  {otherMatches.map(({ key, label, count }) => (
                  <button
                    key={key}
                    type="button"
                    className={workbenchStyles.jumpChip}
                    onClick={() => onJumpToCategory(key)}
                  >
                      {t(label)} ({count})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : activeCategory === "sessions" ? (
        sessionContent
      ) : (
        <div className={workbenchStyles.flatItemsList}>
          {isClaude && activeCategory === "memories" && (
            <p className="view-subtitle">{t("Include the matching Git workspace and MEMORY.md to restore auto memory.")}</p>
          )}
          {activeFiles.map(file => {
            const checked = activeSelectedSet.has(file);
            const dir = parentPath(file);
            const name = pathName(file);
            const memoryBytes = activeCategory === "memories" ? memorySizes?.[file] : undefined;
            return (
              <div
                key={file}
                className={workbenchStyles.itemRow}
                data-checked={checked || undefined}
              >
                <Checkbox
                  classNames={workbenchStyles.itemCheckbox}
                  aria-label={file}
                  checked={checked}
                  onChange={event =>
                    onToggleFile(
                      activeCategory,
                      file,
                      event.currentTarget.checked,
                    )
                  }
                  label={
                    dir ? (
                      <span className={workbenchStyles.itemLabelStack}>
                        <span className={workbenchStyles.itemTitle}>{name}</span>
                        <span className={[workbenchStyles.itemSubpath, "mono"].join(" ")} title={file}>
                          {file}{memoryBytes !== undefined && ` · ${formatSize(memoryBytes)}`}
                        </span>
                      </span>
                    ) : (
                      <span className={workbenchStyles.itemTitle}>{file}</span>
                    )
                  }
                />
                {previewButton({ category: activeCategory, path: file, name })}
              </div>
            );
          })}
        </div>
      )}
    </div>
    </>
  );
}
