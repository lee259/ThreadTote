# ThreadTote Roadmap

English · [简体中文](roadmap.zh-CN.md)

ThreadTote aims to let a developer continue an in-progress Codex or Claude Code project on another computer, including the conversation and local Git changes. See the [user guide](user-guide.md) for current behavior and the [release notes](releases/) for shipped changes.

## Next milestones

| Milestone | Acceptance |
| --- | --- |
| Resume on a second device | With the source offline, restore to a different project path and sign in from the receiving device. Continue the original session through the native agent and append a turn that uses a prior decision. Check branch, staged and unstaged changes, one selected untracked file, project instructions, one skill, and an attachment. Verify Codex and Claude Code separately. |
| Verify the full environment | Exercise two workspaces, a long conversation, memory, project rules, an external skill, MCP, and a hook. Report which selected items are usable, preserved as originals, require reconnection or trust, or are unsupported. Check a new chat that needs an item stored only in memory. |
| Improve project-first migration | Use the same project fixture for a clean restore directory and a linked checkout. Check that users can review the target, conflicts, missing dependencies, and the next resume or recovery action. |
| Evaluate later hosts and cross-agent handoff | Prioritize based on demand. Require native continuation from the original or mapped session ID before claiming resume support. If only readable history is portable, evaluate handoff using task notes, working changes, and attachments. |

## Verification evidence

Earlier isolated macOS runs exercised native resume, a linked checkout, desktop restore, and relinked assets. The records distinguish readable history, resume, and a new model turn. They leave first sign-in on a separate receiving device open. See the [dated investigation and baseline evidence](https://github.com/lee259/ThreadTote/blob/a1654eee484e900a43c52b84225b34df6a80299a/docs/roadmap.md).
