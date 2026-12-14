import { describe, expect, it } from "vitest";
import { workspaceTree } from "./workspaceTree";

describe("project navigation", () => {
  it("groups verified worktrees, leaves namesakes alone and surfaces pending temporary roots", () => {
    const main = "/repo/main";
    const child = "/tmp/.codex/worktrees/feature/main";
    const scratch = "/tmp/.t3/scratch/check";
    const busy = "/tmp/.t3/scratch/pending";
    const list = [main, child, scratch, busy, "/another/main", "/repo/recent", "/repo/favorite"];
    const groups = workspaceTree(list, path => path, new Map([[child, main]]), new Set(["/repo/favorite"]),
      path => path === busy, path => path === "/repo/recent" ? 300 : path === child ? 200 : 0);
    expect(groups.main).toEqual(["/repo/favorite", busy, "/repo/recent", main, "/another/main"]);
    expect(groups.children.get(main)).toEqual([child]);
    expect(groups.temporary).toEqual([scratch]);
    expect(list[0]).toBe(main);
  });
});
