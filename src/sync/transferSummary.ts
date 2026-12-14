import type { Translate } from "../i18n/i18n";
import type { AutoSyncHistoryEntry } from "../tauri/protocol";

type Totals = Pick<AutoSyncHistoryEntry, "pushed_added" | "pushed_updated" | "pushed_removed" | "pulled_new" | "pulled_updated">;

export function transferSummary(t: Translate, totals: Totals) {
  return [
    totals.pushed_added && t("Uploaded {0} new", totals.pushed_added),
    totals.pushed_updated && t("Updated {0} remote", totals.pushed_updated),
    totals.pushed_removed && t("Removed: {0}", totals.pushed_removed),
    totals.pulled_new && t("Received {0} new", totals.pulled_new),
    totals.pulled_updated && t("Updated {0} local", totals.pulled_updated),
  ].filter(Boolean).join(" · ");
}
