# Repository Guidelines

## ThreadTote Harness

- Read [ThreadTote's engineering rules](docs/harness/index.md) before planning, implementing, or reviewing changes to the desktop frontend, Rust core, CLI, or native command interface. Apply the linked rules to the affected behavior and cite the relevant rule IDs in review findings.

## Project Structure & Module Organization

- `src/` contains the React and TypeScript desktop UI. Export, restore, and sync each have a workflow directory. Shared components live in `src/shared/`, translations in `src/i18n/`, and native bindings and types in `src/tauri/`.
- `src-tauri/src/migration.rs` and `src-tauri/src/migration/` contain the Rust core shared by the Tauri app (`main.rs`) and standalone CLI (`bin/threadtote.rs`). Keep bundle and migration behavior in the shared core.
- `src-tauri/icons/` contains app icons. `docs/` contains roadmaps, screenshots, and brand assets. `skills/threadtote/` contains the companion CLI skill.

## Build, Test, and Development Commands

Run these from the repository root. Desktop development requires Node.js, pnpm, Rust, and the platform's Tauri prerequisites.

- `pnpm install --frozen-lockfile` installs the locked frontend dependencies.
- `pnpm start` runs the native Tauri app. `pnpm dev` runs the Vite frontend.
- `pnpm build` type-checks TypeScript and builds frontend assets. `pnpm build:desktop` packages the desktop app.
- `cargo build --release --locked --manifest-path src-tauri/Cargo.toml --no-default-features --features cli --bin threadtote` builds the standalone CLI.

## Coding Style & Naming Conventions

Use two-space indentation and strict TypeScript. Use PascalCase for React component files and camelCase for hooks and functions. Update both English and Simplified Chinese when changing user-facing text. Use snake_case for Rust modules and functions, and run `cargo fmt --manifest-path src-tauri/Cargo.toml` for Rust changes.

## Documentation and Desktop Design

- Write repository design specifications and agent-facing engineering guides in English by default. Follow an explicitly requested language and preserve existing localized counterparts such as `README.zh-CN.md`.
- Read [DESIGN.md](DESIGN.md) before changing the desktop UI. Reuse the shared semantic tokens, components, and localization. Check the affected flow in light and dark themes, including the minimum window size when the layout changes.

## Testing Guidelines

- Run `pnpm check:frontend` for frontend conventions and `pnpm test` for Vitest. Co-locate tests as `*.test.ts` or `*.test.tsx`. Use React Testing Library with jsdom for UI behavior.
- Run `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --features cli` for Rust core and CLI integration tests. Keep unit tests in `#[cfg(test)]` modules and CLI integration cases in `src-tauri/tests/cli_interop.rs`. Use temporary fixtures for migration data.

## Commit & Pull Request Guidelines

Use short, imperative commit subjects such as “Validate Codex migration plans.” In PRs, describe the behavior change, link related issues when available, and list the checks you ran. Keep private keys, credentials, and real Codex history out of fixtures and screenshots.
