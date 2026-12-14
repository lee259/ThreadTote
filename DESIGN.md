# ThreadTote Desktop Design

ThreadTote moves Codex and Claude Code environments between devices so users can pick up where they left off. Each screen should answer what is selected, where it will be written, and what the user can do afterward. Use compact lists, thin separators, and subtle surface differences to make projects, paths, statuses, and actions easy to scan. The visual direction draws from [Linear’s DESIGN.md](https://getdesign.md/linear.app/design-md).

## Color and surfaces

Use ThreadTote’s blue accent and support both light and dark themes. [`src/app.css`](src/app.css) defines the shared semantic tokens. Apply the same color roles to Mantine controls.

The [theme contract](src/shared/theme.css.ts) gives typed styles access to that same palette and the shared window breakpoints. Use [the appearance recipes](src/shared/appearance.css.ts) for status pills, icon backgrounds, and inline notices. A tone has the same meaning across workflows.

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Window background | `--bg-canvas` | `#f8f9fb` | `#0f1115` |
| Sidebar | `--bg-sidebar` | `#f2f4f8` | `#14171d` |
| Content surface | `--bg-surface` | `#ffffff` | `#191d24` |
| Primary text | `--ink-primary` | `#111827` | `#f3f4f6` |
| Secondary text | `--ink-secondary` | `#4b5563` | `#c2c8d2` |
| Metadata | `--ink-muted` | `#6b7280` | `#8b94a5` |
| Subtle divider | `--border-subtle` | `#e5e7eb` | `rgba(255, 255, 255, 0.09)` |
| Brand accent | `--accent` | `#2563eb` | `#3b82f6` |

- Reserve strong blue for the current primary action, focus, and selection. Use a subtle tint with a visible checkbox for selected rows and a neutral fill on hover.
- Use green for completed operations, amber for items requiring attention, and red for failures. Use neutral colors for counts, already-synced items, and archive-only items in result lists. Pair status colors with text and add icons where helpful.
- Divide regions with 1 px rules, surface color, and spacing. Keep persistent panels flat and reserve stronger shadows for dialogs and floating elements. Use dividers between rows within a project group.

## Typography and density

- Use the system font stack for English and Chinese. Aim for 20–22 px page titles, 14–16 px section headings, 13–14 px body text and controls, and 12–13 px secondary text.
- Lead with the project name, session title, or session timestamp. Set paths, session IDs, commands, and configuration filenames in monospace. Use tabular numerals for timestamps, sizes, and counts.
- Use a 4 px spacing base, favoring 8, 12, 16, and 24 px. Use 6–8 px corners for buttons, inputs, and selected items. Align related controls and give them a consistent height.
- Truncate long paths in lists to make room for the name and row actions. Show the full, selectable path in the preview or details. Let command blocks wrap or scroll independently, and copy the full command.

## Window layout and actions

- Use a calm macOS-native two-pane shell: a compact left sidebar (`216px`, collapsing cleanly down to `720 × 560`) paired with a clean single main canvas. Keep Sync, Export, and Import as fixed primary sidebar navigation entries, with connected source agent summaries (Codex / Claude Code logos and counts) below and a compact device/settings footer pinned at the bottom.
- Provide a global `Cmd/Ctrl+K` command palette for rapid view switching, rescanning, opening bundles, and jumping to settings without adding extra chrome to the header.
- Keep incremental sync from a migration bundle and existing restore folders accessible from Import. Show a compact Settings indicator when an update is available or a restart is required. Keep receiving keys reachable from the encrypted restore flow.
- Open Move out when the local scan finds migratable content. When all supported agents have been checked and the inventory is empty, open Move in. Keep a visible scan error and rescan action when detection fails.
- Give each stage one primary action. Use secondary controls for choosing files, reviewing details, and revisiting the other direction.
- The current minimum window is `720 × 560`. Check long paths, English and Chinese labels, scrollable content, and footer actions at that size. Keep the primary action reachable and any blocking reason discoverable. Keep keyboard focus visible as it moves through scrollable regions.

## Interaction and control consistency

- Keep the native View menu and keyboard shortcuts in the same order as the header. Cmd/Ctrl+1, 2 and 3 open Sync, Export and Import. Update from Bundle is a separate import action.
- Search and refresh operate on the current view. A dialog owns its keyboard input. Escape clears a filter before leaving a preview, then returns to its list and restores focus. Only close the topmost dialog.
- Keep feedback below the global header. Show failures within the dialog that initiated the action.

- Sidebar destinations switch the main pane in place and expose one current page. Keep projects and their repository actions on the sync overview. Open sync history in the same pane. Open a dialog for an individual confirmation, focused preview or settings. Keep brief task details in a popover. Native file and folder pickers open only for a selection.
- Sync and Export edit the same destination in Settings → Auto-sync. Saving settings alone never starts a transfer. Keep the selected-file push action explicit and separate from a full sync.
- Use the shared route card and file picker for both import flows. Show a remembered update destination before the user chooses a bundle.
- Use the shared 30 px control height in lists, toolbars, settings and dialogs. All workbench footer buttons use 34 px. Use 13 px text, 6 px corners and an 8 px action gap. Leave Mantine Button and ActionIcon sizes unset. Navigation rows and the Settings icon share the standard control height.

## Interaction details and recovery

Use the same interaction rules across Sync, Export, Import and Settings. Keep the existing top-level navigation. Reuse the shared controls in `src/shared`, including `DesktopModal`, `CopyAction`, `ScanStatus` and `WorkbenchTask`.

### Edits and confirmation

- Save standalone preferences immediately. Reflect pending changes, prevent duplicate requests and restore the last confirmed value on failure. Keep account, destination, mapping and schedule edits together as a draft. When a draft is open, a dependent switch joins that draft so changing the switch cannot save an unfinished address.
- Keep edited values and the scroll position for each settings section. Show unsaved changes beside the form actions. Route the close button, Escape and clicks outside Settings through the same decision. Offer **Keep editing**, **Discard changes** and **Save and close**. Default focus belongs to the least destructive choice. Return to the affected section on failure and keep the draft.
- Keep available storage actions in place while editing a saved Git connection. Disable operations that depend on the saved destination and explain how to re-enable them. Only a dedicated transfer action may start a transfer.
- Reject duplicate hook names before saving. Retain the full form on failure and clear it only after success. Confirm deletion with the name of the hook. Show a new hook's activation consequence before saving from the close dialog.

### Scope, lists and navigation

- Keep a single visible clear control in search fields. Cmd/Ctrl+F targets the foreground search. Preserve the filter and the originating control when returning from a dialog. Escape dismisses only the current step. Ignore Escape during IME composition.
- Make scope explicit beside each count. Export search shows the visible count and selection within that group. The footer totals the whole bundle. Hide global selection actions while searching. Only matching group rows may change through filtered selection. Summarize workspace requirements once for the applicable visible selection.
- Batch project restore uses all matching pending projects, including matches beyond the displayed page. Keep unrelated projects out of the plan. Review the affected count, source and destination before confirming. Keep ordinary **Sync now** independent of the project filter. Always show the complete removal scope before a destructive confirmation.
- Give conflict comparisons one scrollable content region with stable back, previous, next and resolution controls. Show the source and local path, line numbers and text labels on both sides. Preserve the comparison on return from replacement confirmation. Restore the originating row, scroll and keyboard focus when leaving comparison. Ignore late data from dismissed previews.
- Keep history summaries short. Omit zero counts, surface outstanding issues and retain the full details on demand. Show each distinct warning once in its context.

### Feedback and verification

- Keep controls in place while busy. Give immediate feedback for explicit work, delay brief passive indicators and announce the operation once. Use bounded progress only when the total is known. Keep preparation, download, verification, installation, retry and restart distinguishable.
- Make full paths and commands selectable in details and copy the entire value even when displayed text is clipped. Confirm copy only after the clipboard write succeeds. Show failure and allow retry. Use the original matching private key for existing encrypted packages. Keep key generation in Settings.
- Test filtered selections, draft close and save failure, switch rollback, duplicate hook names, deletion cancellation, late previews, narrow conflict navigation and clipboard errors with synthetic data. Check both languages, both appearances and long paths at 720 × 560 and a normal desktop size. Inspect pointer and keyboard behavior as well as control bounds. Report web simulations and native checks separately.

## Shared migration workbench

Mount the brand, update indicator, mode navigation and settings once in the app header. Keep their position stable across views. Use a centered single column for daily sync, project details, history, removal review and import. Reserve sidebars for local browsing and export selection or preview. Share the same sync actions across overview and detail footers. Keep the header focused on the current view and its controls. Place task progress and results near the top of the main pane. Keep the source and destination visible where the workflow has resolved them. Reuse the existing file selection, grouping, and detail controls where their behavior matches the task.

| Phase | Interaction |
| --- | --- |
| Prepare | Show the current scope and prerequisites. Import starts with a bundle, Export with local selection, and Sync with a configured destination. |
| Preview | Show the scope before writing. Import and Export use the validated migration plan. Manual Sync starts directly for additions and updates. Defer remote removals until the user separately reviews and confirms the exact list. Check for changes from other devices during execution. |
| Run | Show the active operation and provide cancellation when supported. Keep the same action area and allow navigation away while a migration task is running. The task continues and its status is available when the user returns. |
| Result | Preserve the outcome in the workbench. Distinguish files written, items left pending, conflicts, and verification failures. |

Show a progress bar only when the current operation reports a bounded measurement. Label it with the operation being measured. Use an indeterminate indicator when connecting, scanning without totals, pushing a Git batch, pulling, verifying, or saving without transfer metrics. Keep prepared files distinct from confirmed pushes. Preserve confirmed progress across phase changes and cancellation. For a synchronized folder, describe local writes as such because the cloud provider manages replication.

Keep task status in a compact row with the detail action at the end. During a run, keep the action in place as progress events change. Open details in a popover so the file list keeps its position.

File-level sync stores files over 64 MiB as verified parts, up to 256 MiB per source file. Show pending chunked sync for those files and an explicit size-limit status above that ceiling. Receivers must support chunked sync and verify the complete file before applying it.

## Daily sync

- Count sessions per agent, skills by directory and selected Git checkouts by distinct local root. Label workspaces used by both agents. Keep the byte estimate based on the actual export payload. Match local summary categories to the file browser. File-level transfer totals and removal plans always retain every file.
- Sort pinned families first, then changes and recent activity. Keep Git-verified worktrees under their primary checkout with independent actions. Show a pending count on collapsed families. Group idle, tool-created temporary workspaces separately. Never infer a shared repository from similar names. Search includes collapsed rows.
- Preserve the visible project's identity and offset through navigation and passive refresh. A manual refresh may reorder the list. Keep pins local and outside sync data.
- Dismiss ordinary success feedback after four seconds. Keep current failures and conflicts visible. Describe past removal reviews in the past tense. Collapse consecutive automated checks with the same quiet outcome, keeping individual timestamps accessible. Never combine error or transfer records.
- Show file sizes next to pending items, including large uploads. Use Git's measured upload or download progress when available. Distinguish object progress from confirmed files and avoid estimating speed from local file size.
- Keep the normal automatic sync switch, schedule and login preference visible. Put tray behavior, OS tasks and agent hooks in Advanced settings. Explicitly describe side effects of combined setup.

- Lead with the count of transfers and show incoming and outgoing counts. Keep removals outside that total. Collapse the app breakdown by default. Expand each agent to show its file types. Click counts to open filtered lists. Keep one count in the overview. Use the fixed footer to open the transfer list without repeating that count. Show previous results as such and never represent an unknown count as zero.
- Use one status next to the title for local scanning and remote checks. Keep the previous list during refresh. Show elapsed time after three seconds. Allow navigation during discovery. Show the provider that is still scanning when the other finishes.
- Keep Sync now available even with pending removals. It sends and receives changes across enabled agents without removing remote copies. Review removals is a separate optional action. Revalidate its plan on confirmation.
- Group changes by verified project identity, other sessions and global environment. Derive remote projects from the same manifest and path matches used for receiving files. Keep unmatched projects visible after file sync, with explicit link or clone actions. Distinguish an origin shared by the source from a confirmed checkout match on the receiver. Show the reason in details. Keep bulk restore in a single confirmation dialog with one parent folder, verified local matches, opt-in clones and retries limited to failures. Keep folder search candidates pending until confirmed. Expand a project to load local repository details on demand. Warn about unencrypted HTTP before cloning. Keep search, scroll and cached results scoped to the destination. Keep confirmations and write plans separate from the list.
- Show pending conflicts directly on Sync and share one dialog with Settings. Compare on demand using mapped local paths, source devices and labeled changed lines. Keep local copies in bulk only for existing files. For remote versions, confirm the list of replacements and restorations and back up existing copies first. Resolve competing sources for one destination individually. Historical conflicts are read-only.
- Keep storage management in Settings → Auto-sync. Keep Git storage upgrades distinct from duplicate cleanup. Show the branch, verified source size and per-device counts. Require explicit confirmation of client compatibility and expose undo until the next commit.
- Keep history compaction manual and separate from daily sync. Show the selected branch, verified backup path, preserved file count and estimated history size before requiring explicit confirmation. Offer restore only while the published revision is unchanged.
- Show possible duplicate counts separately from pending transfers. Verify content on request and show both paths before confirmation. Filtering must never silently change which copies are removed. Show the undo deadline.
- Separate local browsing from transfer actions. Workspace and global filters never limit a sync or hide items in a removal confirmation.
- Keep the secondary navigation mounted across Sync overview, Local files and Sync history. Share the same device and destination row, status area and footer controls. Preserve scroll and expanded details when switching between history and overview. Only the removal confirmation replaces normal navigation. Use one settings form for device sync setup and edits. Make changes to login and hooks explicit.
- Use **Update from bundle** under Import for an incremental restore. Use **Push selected files** in Export for the one-way action.

## Move out

- Open directly into the unified Move out workbench (no separate empty overview card or intermediate inventory page). Place agent include toggles (`Codex` / `Claude Code` with logos, counts, and a compact rescan control) at the top of the left sidebar, followed by a two-tab sidebar switch (`Workspaces` | `Global & options`) paired with a high-density right-hand content list.
- Avoid deeply nested accordions or raw browser `<details>` disclosures inside lists. Support global `Clear all` / `Select all`, group-level select/clear, inline content preview directly from list rows, and search clear (`CloseButton` + `Escape`). Place bundle encryption (`ZIP / .age` + inline recipient public key), workspace/reconnect options, manual Git projects, knowledge files, and untracked files together under `Global & options → Options & extra files`, with a quick status shortcut in the bottom action bar.
- Include eligible Git workspaces associated with selected sessions by default. Let users turn off automatic inclusion or remove individual workspaces while retaining their sessions. Show the selected Git workspace count and the measured source size in the bottom bar alongside the primary `Preview export` action, and show the actual size after saving the bundle.
- Preview export always opens the validated plan. Save from the preview to open the native destination dialog. After saving, show the saved path (with copy action) and how to use the bundle on the other computer (prefilling the saved bundle when moving in locally).

## Move in

Use a centered stage with a scrollable body and a full-width action bar. Full restore and incremental import share the same toolbar with a shortcut for existing restore folders. Show a compact file drop row and place the file picker in the action bar. After opening a bundle, show its path and destination in compact rows and request the receiving private key inline when the package is encrypted. Show the source and destination below the preview title. In the main pane, show the agent and summary counts with the full file list collapsed. Restore to a new directory by default and show the planned writes before the primary restore action.

For a combined bundle, preview each provider’s destination and restore all providers under the chosen folder. Let users open the individual provider reports to continue. Show the result summary and copyable resume commands. Place file lists, Git checkout association, reference relinking, verification, configuration activation and history rollback under details. Surface items that need attention and keep successful writes visible when verification fails. Ask users to sign in or configure their provider if the resumed agent requires it.

## Bring over newer sessions

Keep this action reachable from Move in on later launches. Selecting an existing compatible restore directory opens an incremental preview. Summarize new, updated, already-synced and conflicting sessions. Require confirmation of the active plan before writing. If the plan expires, preserve the source and destination and offer to refresh it.

Show writes, write failures, retained conflicts and verification results individually. Make backup paths visible and copyable. For partial success, retain the completed items and show which sessions still need attention.

## Feedback and accessibility

| State | Feedback |
| --- | --- |
| Empty | Explain what is missing in one sentence and show an available action, such as choosing a bundle. |
| Busy | Name the current operation and prevent duplicate submissions. Keep progress feedback near the operation. |
| Blocked or failed | Show the reason beside the affected item or section, with a way to choose again, refresh, or retry when available. Keep issues needing action visible in the page. |
| Complete or partially complete | Summarize the outcome and show per-item results. Use a short notification for acknowledgments such as copying a command. |

Keep native button, checkbox, and dialog interactions available by keyboard. Give icon buttons accessible names and show focus visibly. Return focus to the trigger when a dialog closes. On stage transitions, move focus to the new heading or relevant error. Use transitions to clarify state changes and respect the system’s reduced-motion setting.

## Minimalist craft and interaction details

- Treat Mantine as a structural primitive, never as raw default chrome: normalize buttons, checkboxes, inputs, segmented controls, and modals through [`src/app.css`](src/app.css) using hairline `1px` borders, subtle surface contrast, soft focus rings, and crisp typography (`-0.01em` to `-0.02em` headings, tabular numerals).
- Keep secondary row actions (such as `Preview` and `Remove`) subtly visible at rest (`opacity` around `0.45–0.55`, ramping to `1` on hover/focus) rather than hidden at `opacity: 0`.
- Never use negative margin hacks to overlap labels, badges, or controls. Use explicit flex or grid rows that wrap cleanly down to `720 × 560`.
- Never leave a primary action disabled without an inline blocking reason nearby (for example, missing recipient public key, private key, or destination folder).
- Style every `<details>` disclosure explicitly, give every `<Modal>` a localized `closeButtonProps` label and `useReducedMotion()`-aware `transitionProps`, and keep `:focus-visible` outlines visible on every custom interactive control.
- Position transient toasts where they cannot cover wrapped bottom footer actions, and pause auto-dismiss while hovered or focused.

## UI checks

- Keep the native macOS title bar separate from web content. Mark toolbar backgrounds as draggable and keep buttons and their icons clickable. When changing window chrome, test an installed Mac build with a pointer. Click each sync tab, drag the title bar and both empty sides of the toolbar, and confirm that the window position changes. Record any unverified gestures separately. Double-click zoom and DOM hit tests alone cannot establish window movement.

- Review light and dark themes, English and Chinese labels, and both a typical window and the `720 × 560` minimum. Check lists, long paths, statuses, and footer actions.
- The Windows Release job launches the installed app and checks navigation bounds and pointer hit targets in WebView2 at typical, narrow-sidebar, and minimum viewport sizes across both languages and themes.
- Walk through default selection, removing a session or workspace, creating and saving a bundle, restoring it, verifying with Codex, and copying the resume command. Check the primary action at each stage.
- Check archive-only sessions, expired previews, sync conflicts, and verification failures. Confirm that the reasons and next actions are visible. Use the keyboard to select items, confirm, close dialogs, and copy a command.
