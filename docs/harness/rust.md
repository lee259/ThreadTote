# Rust Core and Native Interfaces

These rules apply to `src-tauri/` and to the migration and native contracts it exposes. Rust, Cargo, and Tauri references describe the language and platform behavior. ThreadTote's project requirements come from [AGENTS.md](../../AGENTS.md) and the shared CLI and desktop interfaces.

## TT-RS-01 · Keep domain decisions in the shared core

- Keep bundle validation, planning, conflict decisions, and filesystem updates in the shared Rust library. The CLI and Tauri entry points translate inputs, invoke the shared operation, and present its result.
- Keep host-specific work in its adapter and avoid introducing a desktop feature dependency into the standalone CLI. Run blocking disk, archive, and subprocess work off the Tauri UI thread through the existing blocking worker.
- Review both call sites when changing a shared operation or its public contract.

Sources: [Rust Book, Separating Modules](https://doc.rust-lang.org/book/ch07-05-separating-modules-into-different-files.html), [Cargo features](https://doc.rust-lang.org/cargo/reference/features.html), [Tauri commands](https://v2.tauri.app/develop/calling-rust/).

## TT-RS-02 · Make failure and domain states explicit

- Return `Result` for errors caused by files, commands, networks, user input, or stored state. Include enough context to identify the failing operation. Reserve panic and `expect` for internal invariants whose proof is clear at the call site.
- Give changed plans, supported actions, and partial outcomes explicit Rust types when callers branch on them. Validate external data at the boundary. Preserve recoverable error categories through the core, and translate them for desktop and CLI users at the edge.
- Review mixed success independently of total failure. A completed write must stay visible when a subsequent history or resume check fails.

Sources: [Rust Book, To Panic or Not to Panic](https://doc.rust-lang.org/book/ch09-03-to-panic-or-not-to-panic.html), [Rust API Guidelines, Type Safety](https://rust-lang.github.io/api-guidelines/type-safety.html).

## TT-RS-03 · Preserve format and interface compatibility

- Treat bundle versions, persisted reports, CLI arguments and JSON output, and Tauri command arguments and responses as contracts. Evaluate older bundles and reports when changing a format. Supply defaults only when their semantics are safe for existing data, and reject unsupported versions with a clear error.
- When changing a native command shape, review the Rust serialization and the TypeScript protocol and adapter together. Add a compatibility fixture for a format change and test it through the normal entry point. Preserve host-specific Codex and Claude Code behavior where their formats differ.

Sources: [Serde container attributes](https://serde.rs/container-attrs.html), [Serde field attributes](https://serde.rs/field-attrs.html), [Tauri commands](https://v2.tauri.app/develop/calling-rust/).

## TT-RS-04 · Bind approval to the data that will be written

- Keep preview free of destination writes. Bind the approved plan to its inputs, options, and target. Recheck the plan and relevant target state before applying. Report stale approvals and preserve existing data when a change cannot be applied safely.
- Validate archive entries and keep writes confined to the intended destinations. For new files, use no-overwrite publication where the contract requires it. For replacements, stage on the destination filesystem and keep recoverable backups or a journal where the operation promises rollback. Review the guarantees of each affected platform and lock participant.
- For update changes, keep package selection, integrity verification, and replacement explicit. Verify the package before installing it. For migration and update writes, test the affected conflict or failure path and verify what remains on disk after retry or rollback.

Sources: [Rust standard library, File](https://doc.rust-lang.org/std/fs/struct.File.html), [Rust standard library, rename](https://doc.rust-lang.org/std/fs/fn.rename.html), [ThreadTote tests and fixture conventions](../../AGENTS.md).

## TT-RS-05 · Verify the entry points and feature sets affected by the change

- Use focused unit tests for pure Rust rules and `src-tauri/tests/cli_interop.rs` for CLI and shared-core behavior. Use temporary synthetic fixtures. Keep real session histories, credentials, and keys out of test artifacts.
- Run `cargo fmt --manifest-path src-tauri/Cargo.toml` for Rust changes. Run `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features --features cli` for shared-core and standalone CLI checks. Review Clippy findings in changed code separately from existing warnings.
- For changes to desktop commands, build the default desktop feature on the affected platform and exercise the changed command through the desktop app. For package or update changes, verify the relevant artifact as well. Record compilation, automated tests, and native behavior separately.

Sources: [Rust Book, Test Organization](https://doc.rust-lang.org/book/ch11-03-test-organization.html), [Cargo test](https://doc.rust-lang.org/cargo/commands/cargo-test.html), [Clippy](https://doc.rust-lang.org/clippy/usage.html).
