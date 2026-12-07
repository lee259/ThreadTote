import { describe, expect, it } from "vitest";
import type { Inventory } from "../tauri/protocol";
import { allItems, associatedWorkspaces, isValidRecipient, parseExtraProjectFiles } from "./selection";

describe("selection helpers", () => {
  it("validates age recipient public keys", () => {
    expect(isValidRecipient("age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p")).toBe(true);
    expect(isValidRecipient("  age1abc123  ")).toBe(true);
    expect(isValidRecipient("AGE1ABC")).toBe(false);
    expect(isValidRecipient("not-a-key")).toBe(false);
    expect(isValidRecipient("")).toBe(false);
  });

  it("parses deduplicated extra project file lines", () => {
    expect(parseExtraProjectFiles(" .env.local \n\nconfig/dev.json\r\n.env.local\n")).toEqual([
      ".env.local",
      "config/dev.json",
    ]);
    expect(parseExtraProjectFiles("   \n\n  ")).toEqual([]);
  });

  it("extracts all inventory categories with configuration fallback", () => {
    const inventory: Inventory = {
      skills: ["s1"],
      sessions: ["sessions/a.jsonl"],
      artifacts: ["a1"],
      guidance: ["AGENTS.md"],
      memories: ["m1"],
      configuration: [],
      session_projects: [],
    };
    expect(allItems(inventory)).toEqual({
      skills: ["s1"],
      sessions: ["sessions/a.jsonl"],
      artifacts: ["a1"],
      guidance: ["AGENTS.md"],
      memories: ["m1"],
      configuration: [],
    });
  });

  it("returns unique external Git workspaces for selected sessions", () => {
    const inventory: Inventory = {
      skills: [],
      sessions: ["s1", "s2", "s3", "s4"],
      artifacts: [],
      guidance: [],
      memories: [],
      configuration: [],
      session_projects: [],
      session_locations: {
        s1: { git_root: "/work/app", within_codex_home: false },
        s2: { git_root: "/work/app", within_codex_home: false },
        s3: { git_root: "/Users/me/.codex", within_codex_home: true },
        s4: { git_root: null, within_codex_home: false },
      },
    };
    expect(associatedWorkspaces(inventory, ["s1", "s2", "s3", "s4"])).toEqual(["/work/app"]);
  });
});
