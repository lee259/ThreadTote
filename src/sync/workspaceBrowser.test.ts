// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { WorkspaceBrowser } from "./workspaceBrowser";

it("restores the visible expanded row even when a refresh inserts earlier projects", () => {
  const browser = new WorkspaceBrowser();
  const pane = document.createElement("section");
  Object.defineProperty(pane, "clientHeight", { value: 400 });
  pane.getBoundingClientRect = () => new DOMRect(0, 100, 900, 400);
  const row = document.createElement("div");
  row.dataset.workspaceId = "active";
  browser.expanded = "active";
  let top = 150;
  row.getBoundingClientRect = vi.fn(() => new DOMRect(0, top, 900, 100));
  pane.append(row);
  const dispose = browser.restoreScroll(pane);
  pane.scrollTop = 400;
  pane.dispatchEvent(new Event("scroll"));
  top = 250;
  browser.restoreAnchor();
  expect(pane.scrollTop).toBe(500);
  dispose?.();
});
