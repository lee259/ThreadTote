# ThreadTote Desktop Design

ThreadTote moves Codex sessions and workspaces between devices so users can pick up where they left off. Each screen should answer what is selected, where it will be written, and what the user can do afterward. Use compact lists, thin separators, and subtle surface differences to make projects, paths, statuses, and actions easy to scan. The visual direction draws from [Linear’s DESIGN.md](https://getdesign.md/linear.app/design-md).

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

- Keep Export workspace, Restore bundle, and Sync sessions in the sidebar, with Receiving keys and Settings in secondary positions. Use the header for the current task and page-wide actions such as Rescan.
- Give each stage a single primary action. Highlight preview, write, verification, or command copying when it becomes the next step. Use secondary or text buttons for choosing files, opening details, and refreshing a preview when it is optional.
- Place the export list next to its selection summary on wide windows. Place source and destination side by side in restore and sync. Around 900 px, narrow the sidebar and selection summary. At 740 px and below, stack the selection summary below the list and stack source above destination.
- The current minimum window is `720 × 560`. Check long paths, English and Chinese labels, scrollable content, and footer actions at that size. Keep the primary action reachable and any blocking reason discoverable. Keep keyboard focus visible as it moves through scrollable regions.

## Export workspace

Group sessions by workspace. Lead with the project name and session title, falling back to the timestamp when a title is unavailable. Use the path and short ID as metadata. Make the scope of bulk selection explicit, including whether it affects the visible category items, the whole project group, or just that group’s search matches. In the summary, use the same category names and offer individual removal.

Start the preview with the selected scope, associated workspaces, and encryption status. Show archive-only sessions and how to associate a missing workspace near the relevant warning. Use details for file lists and Git changes. When the preview is ready, make Save bundle or Save encrypted bundle the primary action.

## Restore bundle

Show the migration bundle and new restore directory as source and destination. In the preview, show the full destination, planned writes, and items expected to be archive-only or to need attention. Ask for the decryption key within the flow for encrypted bundles. If the preview expires, show the reason and make generating a fresh preview the next action.

Give file restoration, Codex readability, archive-only status, and follow-up issues distinct labels. After Codex reads the history, tell users to run the resume command and sign in or configure their provider if prompted. Put Copy resume command beside the corresponding session. Keep configuration activation, rollback, and reference relinking in their own steps.

## Sync sessions

Use the same source and destination layout, with an existing restore folder as the destination. Summarize new, updated, already-synced, and attention-needed sessions before the per-session list. Highlight Confirm sync for a write plan or verification when only existing sessions need checking.

Show writes, write failures, retained conflicts, and verification results individually. Make backup paths visible and copyable. For partial success, retain the completed items and show which sessions still need attention.

## Feedback and accessibility

| State | Feedback |
| --- | --- |
| Empty | Explain what is missing in one sentence and show an available action, such as choosing a bundle. |
| Busy | Name the current operation and prevent duplicate submissions. Keep progress feedback near the operation. |
| Blocked or failed | Show the reason beside the affected item or section, with a way to choose again, refresh, or retry when available. Keep issues needing action visible in the page. |
| Complete or partially complete | Summarize the outcome and show per-item results. Use a short notification for acknowledgments such as copying a command. |

Keep native button, checkbox, and dialog interactions available by keyboard. Give icon buttons accessible names and show focus visibly. Return focus to the trigger when a dialog closes. On stage transitions, move focus to the new heading or relevant error. Use transitions to clarify state changes and respect the system’s reduced-motion setting.

## UI checks

- Review light and dark themes, English and Chinese labels, and both a typical window and the `720 × 560` minimum. Check lists, long paths, statuses, and footer actions.
- Walk through selecting a session and workspace, previewing and saving a bundle, restoring it, verifying with Codex, and copying the resume command. Check the primary action at each stage.
- Check archive-only sessions, expired previews, sync conflicts, and verification failures. Confirm that the reasons and next actions are visible. Use the keyboard to select items, confirm, close dialogs, and copy a command.
