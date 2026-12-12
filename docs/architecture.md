# ThreadTote architecture

ThreadTote moves Codex and Claude Code work between devices. The Rust core owns the rules for identifying assets, choosing safe writes, and explaining the outcome of each operation. The desktop app, CLI, and background jobs expose those operations through their own controls and output formats.

## Current structure

The desktop app and CLI already share the [Rust library](../src-tauri/src/lib.rs). The core has three workflows with different write destinations. The [user guide](user-guide.md) describes how users enter each one.

| Workflow | Current entry point | Destination |
| --- | --- | --- |
| Move a work environment | [Bundle export and restore](../src-tauri/src/migration.rs) | A bundle on export. A new isolated restore directory on import, with optional links to existing projects. |
| Update an existing restore | [Bundle-based session sync](../src-tauri/src/migration/session_sync.rs) | Sessions and explicitly selected portable configuration in an existing restore directory. |
| Sync devices day to day | [File-level sync](../src-tauri/src/auto_sync.rs) | The configured sync destination on push. Selected files in the receiving device's agent profile on pull. |

Migration and sync share [provider discovery](../src-tauri/src/agents/mod.rs). Updating an existing restore has [per-operation records and backups](../src-tauri/src/migration/history.rs). File-level sync keeps a per-device index in the sync destination and records applied versions, local hashes, and conflicts in local state. Its usual completion path saves that state and appends history after the transfer loop. Individual file writes, Git pushes, and the local history append therefore have different commit points.

## Responsibilities

| Responsibility | Owns |
| --- | --- |
| **Agent assets** | Discover Codex and Claude Code assets, associate them with workspaces, interpret session formats, and translate paths on restore. Expose the asset kind, source, workspace when known, and supported operations. |
| **Workflow policy** | Decide which assets to read and where an operation may write. Bind an approved plan to the selected inputs and expected destination state where preview is required. Choose how to handle replacement, conflicts, and explicit deletion. |
| **Execution and recovery** | Validate write preconditions, record the intended effect, apply the write, and keep enough evidence to reconcile it after interruption. Expose results that distinguish completed effects, pending work, conflicts, and recording errors. |
| **Host entry points and transports** | Desktop, CLI, and background jobs supply inputs and present the core result. Git and shared folders publish and read sync data and report the progress each can observe. |

Asset identity belongs to the agent and its source, while a content hash identifies a version. A target path can change when the workspace moves. Preserve the source version and the destination content hash separately so a path rewrite or a local edit can be recognized on the next run. Use the formats and identity rules already supported by each provider as the starting point.

The three workflows share asset recognition, validation, and safe-write primitives. They retain their own policies for destination layout, destructive actions, and completion.

## Repository layout

The React app lives in `src/`. The Rust library and its desktop and CLI entry points live in `src-tauri/`. The public entry points in `auto_sync.rs` coordinate selection, approval, hooks and transfers. The desktop and CLI use the same implementation.

```text
src/
├── App.tsx                     Application composition and navigation
├── export/                     Asset selection and bundle export UI
├── restore/                    Bundle restore and session resume UI
├── sync/                       Sync controls, results, and history UI
├── settings/                   User preferences and sync configuration UI
├── tauri/                      Desktop command adapter and TypeScript contracts
├── shared/                     Reusable views, styling, and UI helpers
└── i18n/                       Translations and display of native errors

src-tauri/
├── src/
│   ├── lib.rs                  Library entry
│   ├── main.rs                 Tauri command registration and app lifecycle
│   ├── desktop_*.rs            Native menus, tray, and updates
│   ├── bin/threadtote.rs       CLI entry and output formatting
│   ├── bin/threadtote/         Terminal views and menus
│   ├── migration.rs           Public migration entry points and orchestration
│   ├── migration/
│   │   ├── bundle*.rs         Bundle contents, formats, and verification
│   │   ├── workspace.rs       Git workspace capture and restore
│   │   ├── session_sync.rs    Updates to existing restore directories
│   │   └── history.rs         Restore operations, backups, and rollback
│   ├── auto_sync.rs           Public sync entry points and run orchestration
│   ├── auto_sync/
│   │   ├── workspaces/       Repository identity, discovery, links and opt-in changes
│   │   ├── incoming.rs         Read-only peer previews
│   │   ├── repair.rs           Replacement of damaged default Git mirrors
│   │   ├── receive.rs         Incoming files, conflicts, and retry decisions
│   │   ├── state.rs           Local state, locks, and history
│   │   ├── publish.rs         File publication and batch accounting
│   │   ├── transport.rs       Git mirrors, shared folders and connection tests
│   │   ├── paths.rs           Session path mapping and compression
│   │   ├── scheduler.rs       OS scheduling, autostart and Stop hooks
│   │   ├── tests.rs           Cross-module sync scenarios
│   │   ├── mirror_file.rs     Stored copies, integrity checks, and parts
│   │   └── source_cache.rs    Scan cache for local sources
│   └── agents/
│       ├── mod.rs             Profile roots, discovery and portable paths
│       ├── claude.rs          Claude Code sessions, project keys and profile
│       ├── codex_config.rs    Codex configuration discovery
│       ├── codex_memory.rs    Codex memory formats and discovery
│       └── config.rs          Shared configuration validation
└── tests/                     CLI and library interoperability scenarios
```

The tree focuses on workflow ownership. Supporting files continue to live with the features that use them. Front-end tests and styles belong beside the relevant UI. Rust module tests belong beside the behavior they exercise, and cross-entry-point scenarios belong in `src-tauri/tests/`.

| File or directory | Placement rule |
| --- | --- |
| `src/{export,restore,sync}/` | Own the view and interaction state of that workflow. Use `src/tauri/` to call native operations and render their results. |
| `src/shared/` | Hold reusable UI and presentation helpers. Keep selection, conflict handling, and retry rules with the workflow that owns them. |
| `migration.rs` and `auto_sync.rs` | Preserve the library entry points used by desktop and CLI. Keep orchestration here and delegate filesystem work to the owning module. |
| `auto_sync/{state,publish,transport}.rs` | Put state format and persistence in `state.rs`, common publication and batch accounting in `publish.rs`, and Git or folder I/O in `transport.rs`. Selection and deletion approval belong to the calling workflow. |
| `agents/` | Own provider behavior shared by migration and daily sync. Keep bundle-specific restoration, preview and history in `migration/`. |

Host code depends on the relevant workflow entry points. The workflows depend on provider discovery and their own storage or transport modules. Provider modules interpret the agent's data and paths independently of desktop navigation, CLI output, and sync orchestration. Keep compatibility for existing bundle, index, and report formats when their implementations move.

### From discovery to publication

1. [Provider discovery](../src-tauri/src/agents/mod.rs) distinguishes daily sync from explicit export selections. Daily sync includes Claude plans and leaves Codex attachments and the Claude paste cache to explicit selection. Both paths prefer shared Codex skills over same-name legacy copies.
2. The caller chooses the files and checks removal approval. [Publication](../src-tauri/src/auto_sync/publish.rs) overlays updates on the previous device index. Git checkpoints retain unprocessed entries. Only the final index can drop approved removals, after rechecking the source. A selected push has no removal set.
3. [Transport](../src-tauri/src/auto_sync/transport.rs) prepares the locked destination and handles Git commits and pushes. A preview reads the confirmed remote index because a working tree can contain unpushed changes.
4. [Receipt](../src-tauri/src/auto_sync/receive.rs) checks pending writes against local files. [State](../src-tauri/src/auto_sync/state.rs) coordinates locks, persists those decisions and appends history. [Desktop sync events](../src/sync/useAutoSyncEvents.ts) handle startup configuration and background completion. Application navigation stays in `App.tsx`.

### Daily sync workspaces

The optional device index fields `workspaces` and `changes` leave the file map and bundle formats intact. [Workspace discovery](../src-tauri/src/auto_sync/workspaces/mod.rs) reads session working directories and sanitizes origins. Remote metadata can suggest a local link. It never authorizes a clone or a write into an existing project. Manual links are local to a transport, peer and repository identity. The incoming preview and receiver resolve the same mappings. On a changed binding the receiver checks prior writable state before rebasing session paths.

[Sharing](../src-tauri/src/auto_sync/workspaces/changes.rs) binds a one-time approval to the current config, workspace version and selected bytes. [Restoration](../src-tauri/src/auto_sync/workspaces/restore.rs) verifies the reviewed version, creates an isolated checkout, checks optional content digests and applies staged and unstaged diffs before publishing the new directory. Old readers ignore the extra fields. An older writer can drop them, so refresh from an updated source.

## Write and completion contracts

| Workflow | Allowed writes | Completion and retry |
| --- | --- | --- |
| **Move a work environment** | Publish the selected bundle or restore into the approved isolated destination. A linked checkout can supply a working directory under the existing linking rules. | A saved bundle or restored directory is a file outcome. Report session readability and resume readiness separately. If an approved plan's inputs changed, refresh the preview before applying it again. |
| **Update an existing restore** | Apply approved changes to the selected restored sessions and optional portable configuration. Keep backups where the operation can be rolled back. | Report the result per item. A fresh preview uses the files already present. Rollback checks that the current file still matches the operation's recorded result before restoring a backup or removing a created file. |
| **Sync devices day to day** | Publish selected source versions. On pull, install versions allowed by the workflow's conflict policy. Keep explicit approval for remote removal and for resolving local deletion. | A successful Git push confirms publication to Git. A shared-folder write confirms local publication to that folder. The receiving device confirms local application. Retry resumes from the effects that can be verified on the side performing the operation. |

A report should carry the evidence available for that operation. A pending receive can coexist with another file already applied. A history write failure can coexist with successful destination writes. A successful session history read can coexist with sign-in or workspace setup still needed before the user can resume. The UI and CLI should render those outcomes from the same core result.

## Recover an interrupted receive

Consider a daily sync interrupted after the first write.

1. A receiver plans to apply two incoming files. For each file, it knows the source version, the expected local state, and the intended resulting content.
2. The first write lands. The process exits before it completes recording that write or starts the second write.
3. After reopening, ThreadTote reconciles the first write against the destination. If the destination already matches the intended content, the file is satisfied. The second remains pending. If the first file was edited meanwhile, keep the edit and report that its destination changed.

The receiver must persist the intent before changing the destination, then record the observed outcome. An interrupted intent needs the target identity, the expected state including absence, the intended content hash or effect, and a source version that can be identified again. If the destination matches the expected state, the operation can try the same verified effect again. If the destination differs from both the expected and intended states, preserve it and report the conflict. If the intended source is temporarily unavailable, leave the work pending.

Serialize cooperating ThreadTote writers over the destination and the local state they share. Recheck the expected destination immediately before replacing it. An Agent or editor can still write independently, so the design review must specify what preconditions can be enforced on each platform and how an uncertain outcome is reported. Backups and recovery records must remain usable across a process restart. The [existing restore operation record](../src-tauri/src/migration/history.rs) is a reference for these semantics.

### Persistence and locking

On automatic pull, store pending writes alongside the existing applied versions in the local sync state. A confirmed write is checkpointed with the next intent or at run completion. Reconciliation checks the original transport, local destination, source version, and expected and intended hashes. An unreadable source index leaves the affected intent pending until the next scan can validate the destination. Keep the recovered count separate from files newly written in the current run.

An operating-system file lock coordinates ThreadTote runs that share the same local sync state. File creation uses a no-clobber write. Replacing an existing file uses a staged write with a final hash check before rename. An independent editor can still write between that check and replacement, so the check provides a bounded precondition and backups remain part of the replacement path.

## Compatibility

- Keep older bundles and reports readable. Evaluate changes against existing fixtures before changing formats. Preserve the distinctions among bundle manifests, peer indexes, and local operation records.
- Keep existing desktop and CLI commands and their result fields available as the core contracts become more explicit. Map the core result to the current public formats at the entry points. Consider additive fields when existing reports cannot express a useful outcome.
- Keep provider-native payloads and workspace metadata tied to their supported resume and restore behavior. Preserve user decisions for conflicts and local deletion when resuming an interrupted operation.

## Regression checks

- Run `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --features cli` with synthetic fixtures. The publication test cancels the second Git batch and resumes through daily sync. The [CLI interoperability tests](../src-tauri/tests/cli_interop.rs) cover interrupted receipt, local edits, missing copies, preview validity and rollback.
- Run `pnpm check:frontend`, `pnpm build` and `pnpm test` to check the adapter and simulated UI. A recovered write must be visible separately from new writes, pending issues and recording failures.
- Report native app observations separately. The [Windows installed-app checks](../.github/workflows/release.yml) exercise the packaged desktop build.
