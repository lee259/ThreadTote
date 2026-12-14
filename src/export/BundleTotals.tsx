import { useLanguage } from "../i18n/i18n";
import { formatSize } from "../shared/format";
import type { ExportViewProps } from "./ExportView.types";
import * as styles from "./ExportOverview.css";

export type BundleTotalsProps = Pick<ExportViewProps,
  "bundleCount" | "bundleWorkspaceCount" | "sourceBytes" | "incompleteSourceSize"
> & { shared?: number; filtered?: boolean };

export function BundleTotals({ shared = 0, filtered, bundleCount, bundleWorkspaceCount, sourceBytes, incompleteSourceSize }: BundleTotalsProps) {
  const { t } = useLanguage();
  return (
    <div className={styles.bundleTotals} aria-live="polite" aria-atomic="true">
      <span>{t(filtered ? "Bundle total: {0} selected" : "{0} selected", bundleCount)}
        {bundleWorkspaceCount > 0 && ` · ${bundleWorkspaceCount === 1 ? t("1 Git workspace") : t("{0} Git workspaces", bundleWorkspaceCount)}`}
        {shared > 0 && ` · ${t("{0} shared by both apps", shared)}`}
      </span>
      {sourceBytes !== undefined
        ? <small>{t(incompleteSourceSize
          ? "Measured sessions, memory and Git objects: about {0} (partial)"
          : "About {0} of sessions, memory and Git objects", formatSize(sourceBytes))}</small>
        : incompleteSourceSize && <small>{t("Source size unavailable")}</small>}
    </div>
  );
}
