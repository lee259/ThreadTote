# ThreadTote

Use synthetic fixtures for migration and sync checks. Report native app observations separately from simulated UI tests.

Read [the desktop design](DESIGN.md) before changing the desktop UI.

Before changing user-facing migration, restore, sync, or CLI behavior, read the relevant section of the [user guide](docs/user-guide.md).

Keep migration logic in the Rust core shared by the desktop and CLI, and preserve compatibility with older bundles and reports.
