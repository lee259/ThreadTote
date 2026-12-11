// @vitest-environment jsdom
import { MantineProvider } from "@mantine/core";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/i18n";
import { ItemPreviewModal } from "./ItemPreviewModal";
import { ExportPreviewPanel } from "./ExportPreviewPanel";
import { createRef } from "react";

beforeAll(() => {
  localStorage.setItem("threadtote.language", "en");
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

afterEach(cleanup);

function renderModal(props: React.ComponentProps<typeof ItemPreviewModal>) {
  return render(
    <MantineProvider>
      <LanguageProvider>
        <ItemPreviewModal {...props} />
      </LanguageProvider>
    </MantineProvider>,
  );
}

describe("ItemPreviewModal", () => {
  it("renders multi-turn session transcript with metadata, load-more, search, and toggle action", async () => {
    const user = userEvent.setup();
    const onToggleInclude = vi.fn();
    const onLoadMore = vi.fn();
    renderModal({
      preview: {
        item: {
          category: "sessions",
          path: "sessions/2026/04/rollout-1.jsonl",
          name: "Fix login timeout",
          project: "/work/demo",
        },
        agent: "codex",
        result: {
          kind: "session",
          cwd: "/work/demo",
          timestamp: "2026-04-16T10:00:00Z",
          model: "gpt-5-codex",
          text: "First prompt",
          truncated: false,
          scanLimited: false,
          bytes: 4096,
          messageCount: 12,
          messagesTruncated: true,
          toolCount: 2,
          messages: [
            { role: "user", text: "First prompt" },
            {
              role: "assistant",
              text: "## Root Cause\n\nChecked `timeout.ts` and updated the limit.",
              thinking: "Inspecting timeout configuration first.",
              tools: [
                { name: "Read", summary: "src/timeout.ts" },
                { name: "Edit", summary: "src/timeout.ts" },
              ],
            },
          ],
        },
      },
      included: true,
      onLoadMore,
      onToggleInclude,
      onClose: vi.fn(),
    });

    expect(await screen.findByText("First prompt")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Root Cause" })).toBeTruthy();
    expect(screen.getByText("gpt-5-codex")).toBeTruthy();
    expect(screen.getByText("12 messages")).toBeTruthy();
    expect(screen.getByText("2 tool calls")).toBeTruthy();
    expect(screen.getByText("Showing first 2 of 12 messages.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy Markdown" })).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Load more (+10)" }));
    expect(onLoadMore).toHaveBeenCalledWith(32);

    // Filter messages in-place.
    const filterInput = screen.getByPlaceholderText("Filter messages…");
    await user.type(filterInput, "timeout");
    expect(screen.getByText("1 matching")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear filter" }));

    // Steps are folded by default and reveal thinking + tool details on expand.
    expect(screen.queryByText("Inspecting timeout configuration first.")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Expand steps/i }));
    expect(screen.getByText("Inspecting timeout configuration first.")).toBeTruthy();
    expect(screen.getByText("Read")).toBeTruthy();
    expect(screen.getAllByText("src/timeout.ts").length).toBe(2);

    await user.click(screen.getByRole("button", { name: "Remove from bundle" }));
    expect(onToggleInclude).toHaveBeenCalledTimes(1);
  });

  it("renders markdown formatted view by default and switches to raw view", async () => {
    const user = userEvent.setup();
    renderModal({
      preview: {
        item: {
          category: "skills",
          path: "demo-skill",
          name: "demo-skill",
        },
        agent: "claude-code",
        result: {
          kind: "text",
          text: "# Skill Title\n\n- First item\n- Second item",
          truncated: false,
          bytes: 42,
          lineCount: 4,
        },
      },
      onClose: vi.fn(),
    });

    expect(await screen.findByRole("heading", { name: "Skill Title" })).toBeTruthy();
    expect(screen.getByText("4 lines")).toBeTruthy();

    await user.click(screen.getByText("Raw"));
    expect(screen.getByText("# Skill Title")).toBeTruthy();
  });
});

describe("ExportPreviewPanel", () => {
  it("groups selected files by category and summarizes workspaces and attention", async () => {
    const user = userEvent.setup();
    render(
      <MantineProvider>
        <LanguageProvider>
          <ExportPreviewPanel
            plan={{
              plan_id: "plan-1",
              agent: "codex",
              files: [
                "sessions/2026/04/rollout-1.jsonl",
                "skills/demo/SKILL.md",
                "AGENTS.md",
              ],
              project: "/work/demo",
              project_branch: "main",
              project_head: "abcdef1234567890",
              project_tracked_files: ["src/index.ts", "README.md"],
              project_tracked_changes: ["src/index.ts"],
            }}
            heading={createRef<HTMLHeadingElement>()}
            count={3}
            source="codex"
            encrypt={false}
            recipient=""
            includesMemories={false}
            disabled={false}
            onIncludeProject={vi.fn()}
            onBackToSelect={vi.fn()}
            onSave={vi.fn()}
            onRefreshPreview={vi.fn()}
          />
        </LanguageProvider>
      </MantineProvider>,
    );

    expect(screen.getByText("Selected items")).toBeTruthy();
    expect(screen.getByText("Git workspaces")).toBeTruthy();
    expect(screen.getByText(".zip")).toBeTruthy();
    expect(screen.getByText("1 uncommitted")).toBeTruthy();
    expect(screen.getByText("2 tracked")).toBeTruthy();

    const skillsToggle = screen.getByRole("button", { name: /Skills/i });
    await user.click(skillsToggle);
    expect(screen.getByText("skills/demo/SKILL.md")).toBeTruthy();
  });
});
