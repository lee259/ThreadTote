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

- Use a top navigation bar for Export and Import and a sidebar for source agents. Use the sidebar checkbox to include each agent and the adjacent button to open its export summary. Both agents are selected initially. Import detects the providers in the bundle and provides access to session sync. Keep preferences, receiving keys and update controls in Settings. Show a compact Settings indicator when an update is available or a restart is required. Keep receiving keys reachable from the encrypted restore flow.
- Open Move out when the local scan finds migratable content. When all supported agents have been checked and the inventory is empty, open Move in. Keep a visible scan error and rescan action when detection fails.
- Give each stage one primary action. Use secondary controls for choosing files, reviewing details, and revisiting the other direction.
- The current minimum window is `720 × 560`. Check long paths, English and Chinese labels, scrollable content, and footer actions at that size. Keep the primary action reachable and any blocking reason discoverable. Keep keyboard focus visible as it moves through scrollable regions.

## Move out

- Show the focused agent’s inventory in the summary and the full bundle scope beside the export action. Include all migratable items from each selected agent by default. Save one bundle for the selection. Show session, workspace, skill, configuration and instruction, and memory counts. Show selected and total counts when the user narrows the scope. Show an approximate size when the inventory can estimate it, including the effect of workspace selection.
- Open the agent's details for search, individual selection, content previews and manual additions. Group sessions by workspace, using the project and session title or timestamp as the primary labels. Keep exclusions when the user returns to the summary or switches agents.
- Include eligible Git workspaces associated with selected sessions by default. Let users turn off automatic inclusion or remove individual workspaces while retaining their sessions. Explain that a bundled Git workspace carries repository history, and distinguish sessions that will need a workspace from those without a known workspace.
- Fold encryption and the reconnection checklist under bundle options. Default to ZIP. Ask for the recipient's public key inline when encryption is enabled. Remind users that their own content can contain sensitive information.
- Create bundle prepares the validated export plan and opens the native save dialog. Offer a detailed export preview on demand. After saving, show the saved path and how to use the bundle on the other computer.

## Move in

Use the same centered, compact panel as Move out. Show a file drop target and file picker in the empty state. After opening a bundle, show its path and destination in compact rows. In the preview, show the agent and summary counts with the full file list collapsed. Ask for the receiving private key inline when the package is encrypted. Restore to a new directory by default and show the planned writes before the primary restore action.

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

## UI checks

- Review light and dark themes, English and Chinese labels, and both a typical window and the `720 × 560` minimum. Check lists, long paths, statuses, and footer actions.
- Walk through default selection, removing a session or workspace, creating and saving a bundle, restoring it, verifying with Codex, and copying the resume command. Check the primary action at each stage.
- Check archive-only sessions, expired previews, sync conflicts, and verification failures. Confirm that the reasons and next actions are visible. Use the keyboard to select items, confirm, close dialogs, and copy a command.
