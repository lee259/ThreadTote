# ThreadTote Harness Constraints

| File | Purpose | Load when |
| --- | --- | --- |
| [Desktop frontend engineering](frontend.md) | React workflow ownership, state and effects, Tauri contracts, UI conventions, and behavior tests | Planning, implementing, or reviewing changes in `src/`, or changing the native command interface consumed by the desktop UI |
| [Rust core and native interfaces](rust.md) | Shared migration logic, typed errors, compatible formats, filesystem writes, and CLI/desktop verification | Planning, implementing, or reviewing Rust or Cargo changes in `src-tauri/`, or changing a bundle, report, CLI, or desktop command contract |

Load the applicable rule before implementation or review. For a violation introduced or made worse by a change, report the rule ID, file and line, and the user-visible or maintenance consequence. Record existing debt separately when the current change does not touch it.
