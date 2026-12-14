import { WorkspaceFileRow } from "../export/WorkspaceFileRow";
import { useLanguage } from "../i18n/i18n";
import { agentLogos, agentName } from "../shared/agents";
import { formatSize, pathName } from "../shared/format";
import type { AutoSyncStatusItem } from "../tauri/protocol";
import { CATEGORIES } from "../export/selection";
import type { PreviewItem } from "../export/ItemPreviewModal";
import * as styles from "../export/WorkspaceScope.css";

export function SyncPreviewFiles({ items, disabled, onPreview, mode = "removals", describeItem }: {
  items: AutoSyncStatusItem[];
  disabled: boolean;
  mode?: "removals" | "pending";
  describeItem?: (item: AutoSyncStatusItem) => { title?: string; workspace?: string };
  onPreview: (item: PreviewItem, agent: AutoSyncStatusItem["agent"], trigger: HTMLButtonElement) => void;
}) {
  const { t } = useLanguage();
  if (!items.length) return <p className={styles.syncPreviewEmpty}>
    {t(mode === "pending" ? "No files pending sync." : "No matching remote removals.")}
  </p>;

  return (
    <ul className={styles.items} aria-label={t(mode === "pending" ? "All pending sync items" : "Pending remote removals")}>
      {items.map(item => {
        const category = CATEGORIES.find(([key]) => key === item.category)?.[0];
        const description = describeItem?.(item);
        const title = description?.title ?? pathName(item.relative_path);
        return (
          <WorkspaceFileRow key={item.key}
            title={title}
            path={item.relative_path}
            metadata={<>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <img src={agentLogos[item.agent]} width={13} height={13} alt="" style={{ borderRadius: 3 }} />
                {agentName(item.agent)}
              </span>
              {item.status !== "pending_removal" && <span className="tabular">{formatSize(item.bytes)}</span>}
              {description?.workspace && <span title={description.workspace}>{pathName(description.workspace)}</span>}
              <span className={`${styles.itemSubpath} mono`}>{item.relative_path}</span>
            </>}
            status={item.status}
            disabled={disabled}
            onPreview={category && item.status !== "pending_removal"
              ? trigger => onPreview({ category, path: item.relative_path, name: title }, item.agent, trigger)
              : undefined}
          />
        );
      })}
    </ul>
  );
}
