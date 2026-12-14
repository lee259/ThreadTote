// @vitest-environment jsdom
import { expect, it } from "vitest";
import { historyGroups } from "./SyncHistoryList";
import type { AutoSyncHistoryEntry } from "../tauri/protocol";

it("folds only consecutive identical quiet checks while keeping manual and actionable events", () => {
  const check: AutoSyncHistoryEntry = {
    device_id: "fixture", direction: "both", timestamp: 1, trigger: "automatic", pending_removals: 30,
    pushed_added: 0, pushed_updated: 0, pushed_unchanged: 10, pushed_removed: 0, pulled_new: 0,
    pulled_updated: 0, pulled_skipped: 2, conflicts: [],
  };
  const entries = [check, { ...check, timestamp: 2 }, { ...check, trigger: "manual" as const },
    { ...check, error: "offline" }, { ...check, pushed_added: 1 }, check, { ...check, pending_removals: 3 }];
  const groups = historyGroups(entries);
  expect(groups).toHaveLength(6);
  expect(groups.flatMap(group => [group.first, ...group.repeats])).toEqual(entries);
});
