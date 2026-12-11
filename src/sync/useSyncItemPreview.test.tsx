// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ItemPreviewContent } from "../export/ItemPreviewModal";
import type { ItemPreview } from "../tauri/protocol";
import { useSyncItemPreview } from "./useSyncItemPreview";

const item = { name: "Example", path: "sessions/sample.jsonl", category: "sessions" as const };
function transcript(text: string): ItemPreview {
  return {
    kind: "session",
    cwd: "/synthetic",
    timestamp: null,
    text,
    truncated: false,
    scanLimited: false,
    messages: [{ role: "user", text }],
    messageCount: 70,
    messagesTruncated: true,
  };
}
function pending() {
  let resolve!: (value: ItemPreview) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<ItemPreview>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.stubGlobal("matchMedia", vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("same item reopen ignores old success even when the newer read resolves first", async () => {
  const older = pending();
  const fresh = transcript("fresh");
  const read = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(fresh);
  const { result } = renderHook(() => useSyncItemPreview(read));

  act(() => { void result.current.openItemPreview(item, "codex"); });
  act(() => result.current.closeItemPreview());
  await act(async () => result.current.openItemPreview(item, "codex"));
  await act(async () => older.resolve(transcript("older")));

  expect(result.current.itemPreview?.result).toEqual(fresh);
});

it("same object across providers ignores an earlier rejection", async () => {
  const older = pending();
  const fresh = transcript("from Claude");
  const read = vi.fn().mockReturnValueOnce(older.promise).mockResolvedValueOnce(fresh);
  const { result } = renderHook(() => useSyncItemPreview(read));

  act(() => { void result.current.openItemPreview(item, "codex"); });
  await act(async () => result.current.openItemPreview(item, "claude-code"));
  await act(async () => older.reject(new Error("older error")));

  expect(result.current.itemPreview).toMatchObject({ agent: "claude-code", result: fresh });
  expect(result.current.itemPreview?.error).toBeUndefined();
});

it("close prevents late initial success from restoring a dismissed preview", async () => {
  const older = pending();
  const read = vi.fn().mockReturnValueOnce(older.promise);
  const { result } = renderHook(() => useSyncItemPreview(read));

  act(() => { void result.current.openItemPreview(item, "codex"); });
  act(() => result.current.closeItemPreview());
  await act(async () => older.resolve(transcript("too late")));

  expect(result.current.itemPreview).toBeUndefined();
});

it.each(["success", "failure"])("old pagination %s cannot appear in a pending new preview", async outcome => {
  const older = pending();
  const fresh = pending();
  const read = vi.fn().mockResolvedValueOnce(transcript("page one"))
    .mockReturnValueOnce(older.promise).mockReturnValueOnce(fresh.promise);
  const { result } = renderHook(() => useSyncItemPreview(read));

  await act(async () => result.current.openItemPreview(item, "codex"));
  act(() => { void result.current.loadMoreItemPreview(40); });
  act(() => result.current.closeItemPreview());
  act(() => { void result.current.openItemPreview(item, "claude-code"); });
  await act(async () => {
    if (outcome === "success") older.resolve(transcript("stale extended page"));
    else older.reject(new Error("stale error"));
  });

  expect(result.current.itemPreview?.agent).toBe("claude-code");
  expect(result.current.itemPreview?.error).toBeUndefined();
  expect(result.current.itemPreview?.result).toBeUndefined();
  await act(async () => fresh.resolve(transcript("fresh page")));
  expect(result.current.itemPreview?.result).toEqual(transcript("fresh page"));
});

it("ignores a stale pagination callback after changing the preview in the same batch", async () => {
  const fresh = pending();
  const nextItem = { ...item, path: "sessions/other.jsonl" };
  const read = vi.fn().mockResolvedValueOnce(transcript("first page"))
    .mockReturnValueOnce(fresh.promise).mockResolvedValue(transcript("stale page"));
  const { result } = renderHook(() => useSyncItemPreview(read));

  await act(async () => result.current.openItemPreview(item, "codex"));
  const { openItemPreview, loadMoreItemPreview } = result.current;
  await act(async () => {
    void openItemPreview(nextItem, "claude-code");
    await loadMoreItemPreview(40);
  });
  await act(async () => fresh.resolve(transcript("new file")));

  expect(result.current.itemPreview).toMatchObject({
    item: nextItem, agent: "claude-code", result: transcript("new file"),
  });
  expect(read).toHaveBeenCalledTimes(2);
});

it("current pagination failure keeps content and supports retry with the same limit", async () => {
  const user = userEvent.setup();
  const read = vi.fn().mockResolvedValueOnce(transcript("Visible first page"))
    .mockRejectedValueOnce(new Error("temporary timeout"))
    .mockResolvedValueOnce(transcript("Result after retry"));
  function Probe() {
    const flow = useSyncItemPreview(read);
    return (
      <>
        <button onClick={() => void flow.openItemPreview(item, "codex")}>Open preview</button>
        {flow.itemPreview && (
          <ItemPreviewContent preview={flow.itemPreview} onLoadMore={flow.loadMoreItemPreview} />
        )}
      </>
    );
  }
  render(<MantineProvider><Probe /></MantineProvider>);
  await user.click(screen.getByRole("button", { name: "Open preview" }));
  await user.click(await screen.findByRole("button", { name: /Load more/ }));
  expect(screen.getByText("Visible first page")).toBeTruthy();
  expect(screen.getByText(/temporary timeout/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: /Load more|Retry/ }));
  expect(await screen.findByText("Result after retry")).toBeTruthy();
  const firstLimit = read.mock.calls[1]?.[3];
  expect(firstLimit).toBeGreaterThan(0);
  expect(read.mock.calls[2]).toEqual(["sessions", item.path, "codex", firstLimit]);
});
