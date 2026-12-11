# ThreadTote agent text inventory

The byte counts are raw UTF-8 sizes from the clean starting revision. The last column covers files with user or maintainer audiences that were available to every evaluation condition. The working copy already contained two user-guide edits unrelated to this audit.

| Path | Bytes | Audience |
| --- | ---: | --- |
| `AGENTS.md` | 3,221 | Agent treatment |
| `DESIGN.md` | 12,956 | Agent treatment |
| `README.md` | 6,832 | User documentation |
| `README.zh-CN.md` | 7,147 | User documentation |
| `docs/harness/frontend.md` | 8,532 | Agent treatment |
| `docs/harness/index.md` | 926 | Agent treatment |
| `docs/harness/rust.md` | 5,250 | Agent treatment |
| `docs/launch-copy.md` | 1,783 | Publication draft and maintainer decisions |
| `docs/releases/v0.4.10.md` | 1,002 | Release record |
| `docs/releases/v0.4.11.md` | 2,200 | Release record |
| `docs/releases/v0.4.12.md` | 2,736 | Release record |
| `docs/releases/v0.4.13.md` | 2,227 | Release record |
| `docs/releases/v0.4.14.md` | 2,324 | Release record |
| `docs/releases/v0.4.15.md` | 1,518 | Release record |
| `docs/releases/v0.4.4.md` | 1,748 | Release record |
| `docs/releases/v0.4.5.md` | 2,110 | Release record |
| `docs/releases/v0.4.6.md` | 2,219 | Release record |
| `docs/releases/v0.4.7.md` | 2,778 | Release record |
| `docs/releases/v0.4.8.md` | 1,689 | Release record |
| `docs/releases/v0.4.9.md` | 3,114 | Release record |
| `docs/roadmap.md` | 22,759 | Public product plan with architecture and verification claims |
| `docs/roadmap.zh-CN.md` | 19,538 | Public product plan with architecture and verification claims |
| `docs/user-guide.md` | 24,427 | User documentation |
| `docs/user-guide.zh-CN.md` | 25,333 | User documentation |
| `skills/threadtote/SKILL.md` | 8,262 | Agent treatment |

25 Markdown files, 173,709 bytes. The six treatment files account for 39,147 bytes. Two release workflows and the Verify workflow are executable rules. No nested AGENTS.md, Cursor rule, CLAUDE.md, or additional skill was found in tracked or unignored repository files. Dependency and build output, Git internals, binary media, and an untracked HTML prototype were outside the prose inventory.

## Claim classifications

**R** restates code, configuration, public help, or another instruction and can be removed. **M** can be enforced with a check. **J** requires review, product judgment, context, or human action. A single source range may contain multiple entries because the original wording combined different claims. Line numbers refer to the clean starting revision.

### AGENTS.md

| Lines | R | M | J |
| --- | --- | --- | --- |
| 5 | Rule index loading chain | Diagnostic IDs on executable checks | Human review relevance and consequences |
| 9–11 | Repository directory map | Build CLI without desktop features | Place shared migration decisions in the core |
| 15–20 | Package scripts, lockfile and build commands | Locked installs, compilation and artifacts in Verify | Which host run is relevant |
| 24 | Naming already apparent in the source | Strict TS, Rust formatting, zh-CN inline key coverage | Sensible exceptions to naming or layout conventions |
| 28–29 | Existing locales, tokens, design loading chain | Theme and language navigation matrix at configured window sizes | Language chosen for a new doc, use of shared visuals and checking the affected flow |
| 33–34 | Test entry points, test locations, Vitest/RTL and Rust setup | Verify executes both suites, reproducible synthetic fixtures for concrete cases | Whether a particular UI or native claim requires a different test |
| 38 | — | Recognizable private key material can be pattern-matched, with limited coverage | Commit and PR narrative, identifying private histories, documenting observed checks |

### docs/harness/index.md

| Lines | R | M | J |
| --- | --- | --- | --- |
| 3–8 | Filenames, language scopes, loading directions | File and line for violations emitted by checks | Explain consequences and distinguish new from pre-existing debt in review |

### docs/harness/frontend.md

| Lines | R | M | J |
| --- | --- | --- | --- |
| 3, 7–12 | App/feature folder layout, TSX-size warning, external references | Boundary and size checks where dependencies are static | Ownership, when to extract or share behavior, end-to-end review |
| 16–20 | Existing phase unions and input snapshots, background references | State types, stale-request, invalidation, approval and partial-result tests | Which concepts are independent or belong to a phase |
| 24–27 | Existing handler, listener and disposal patterns, React references | Hook rules and specific StrictMode/unsubscribe tests | Whether an effect represents an external system or derived view state |
| 31–34 | Protocol file, strict compiler setting, Tauri/TypeScript references | Native imports, compile-time types, runtime payload and older report fixtures | Whether a payload boundary needs runtime validation or cross-host review |
| 38–42 | Existing tokens, app styles, validation workflow, background links | Style and accessibility checks, localization, controlled async tests, desktop navigation size matrix | Choosing representative edge cases and interpreting actual native observations |
| 46–52 | Shared icons, recipes, stylesheet list, and existing diagnostics | Existing icon and stylesheet checks, JSX guardrails, localizable names, reduced-motion property presence | Whether controls share behavior, when Mantine lacks a required primitive, and semantics of shared styling |

### docs/harness/rust.md

| Lines | R | M | J |
| --- | --- | --- | --- |
| 3, 7–11 | Existing core/adapters and blocking worker, references | Desktop-free CLI build; slow work and entry point tests for specific operations | Shared versus host-specific logic and both call sites in review |
| 15–19 | Rust Result and typed state idioms, references | Parse, validation, typed status, and partial-success tests | Error context worth exposing and legitimate invariant panics |
| 23–26 | Existing serialization and public interfaces, references | Legacy fixtures, exit codes, payload shape and normal entry-point checks | Safe older defaults and which provider semantics to preserve |
| 30–34 | Existing preview/apply API, references | Stale content, stale targets, no-write preview, path confinement, backup/rollback, and updater integrity tests | Platform guarantees, lock participants, and what a recovery contract should promise |
| 38–42 | Suite locations, commands and references | Rust format, locked CLI tests, packages and artifact inspection in Verify | Sensitive fixture classification and recording native observations |

### DESIGN.md

| Lines | R | M | J |
| --- | --- | --- | --- |
| 3, 7–20 | Product summary, theme roles, appearance files and literal palette | Semantic color usage check | Intended density and what each stage should communicate |
| 22–31 | Existing status styles, alignment, typography, spacing, and path rendering | Specific theme/style and copy-full-path behavior tests | Where visual emphasis belongs, typography hierarchy, tradeoffs around truncation and contrast |
| 35–39 | Navigation structure and configured minimum dimensions | Native navigation fit/hit targets, initial route, scan failure, update and key actions | One primary action, grouping, long-path and focus review |
| 43, 47–50 | Shared shell and workflow phases | Preview and approval, continued background work, visible results/conflicts | Placement of scope, progress, destination and actions |
| 52–56 | Sync size limits and protocol capabilities | Bounded progress, confirmed versus prepared data, chunk limit and verify-before-apply cases | Interpreting provider replication, placement/stability of progress details |
| 60–63 | Existing authoring, project, selection, search, saving and handoff UI | Export defaults and selection, keyboard search, native save boundary, approved plan and saved path | Visual grouping density and appropriate options discoverability |
| 67–69 | Current restore screens and nested provider reports | Dropped bundle, adjacent session sync, encrypted prerequisites, new folder/plan, mixed provider results and verification | Discovery and ordering of restore details and next actions |
| 73–75 | Incremental sync and rollback result model | Scope, stale preview retry, backup path, mixed result UI | Prioritizing actionable failed items |
| 81–86 | Controls and existing notifications | Busy lock, disabled reason, keyboard names, focus return, reduced-motion, errors and retry | How to phrase feedback and where to move focus |
| 90–95 | Shared CSS and known style guards | Opacity, margin, disclosure, Modal/ActionIcon attributes, known footer overlap and focus cases | Visual craft, situational contrast, and unobtrusive feedback |
| 99–102 | Existing Windows navigation CI coverage | Workflow scenarios from the checklist; specific native checks where fixtures exist | Interpreting real host UI, keyboard and fit across affected surfaces |

### skills/threadtote/SKILL.md

| Lines | R | M | J |
| --- | --- | --- | --- |
| 2–3, 8 | Name and scope metadata, binary discovery via help | Command exists and help shows supported flags | Which device has the data, capability discovered at runtime |
| 12, 14–18 | TUI menu, navigation keys, defaults, supported scopes and portable profiles | Default selections, preview/confirm, provider detection, key input and scoped restore tests | Which interaction mode a user can access, close active sessions, sign in and reconnect |
| 22, 26–27 | JSON help, selection format, field names, archive status, project flags | Selection and project mapping, archive-only behavior | Resolve ambiguous sessions and judge a suggested workspace |
| 28, 30 | Export options, keygen flags, ZIP/age design | Exact approval, new output path, CLI rejects stale plan | Review selection, custody and sharing, display changes for fresh approval |
| 34, 36–38 | Open/restore/verify syntax, result fields and exit code | Handoff, no-write preview, exact approval, encrypted apply, mixed results and exact exit | Respect host choice, report actionable outcome and recover from expired preview |
| 42 | Incremental sync flags and report schema | Stale plan and current destination checks | Review conflicts, stop concurrent agents using target and surface changed scope |
| 47–52 | Transports, directions, config flags, selection schema, history and report columns | Preserve pending deletions, explicit removal plan, drift/file-conflict tests | Device configuration intent, review remote removal paths, user decides conflict winner |

## Public and human-facing claims

The English and Chinese roadmaps contain parallel claims. Current status, provider coverage, memory-store separation, history preservation, workspace layout, format versions and defaults restate the implementation or release guides (**R**). Stale approvals, conflict preservation, relinked files, isolation, path mapping, report categories, and observable continuation steps can become contract tests with fixtures (**M**). Second-device sign-in and native provider verification, feature order, what qualifies as supported, and expanding to other hosts are product or operational judgment (**J**). Baseline findings, their dated results, and links to historical reproduction evidence are records. Preserve those records in history when removing stale present-tense implementation claims.

Both READMEs are discovery and installation docs. Both user guides contain human-facing architecture explanations, concrete deployment procedures, CLI examples and compatibility notes. Their syntax, defaults and support matrix can be verified against CLI help, CI and code (**R/M**) while the user-facing explanation, migration choices and operational steps serve the product audience (**J**). The launch notes are publication copy and human release decisions (**J**). Release note entries describe what shipped at specific versions and are historical records. No release note was treated as active guidance.
