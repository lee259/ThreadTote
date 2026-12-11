# ThreadTote agent text audit

Condition C met the pre-registered prune rule on the two sampled tasks. The root instructions now cover synthetic fixtures, distinguish native observations from simulated UI checks, and link to the restored desktop design. Both public roadmaps and the separately installed CLI skill are preserved.

## Scorecard

The [pre-registration](pre-registration.md) fixes the decision rule. The [scorecard CSV](scorecard.csv) contains the per-run scores. Each cell lists the three runs and their median. The maximum is 10 points, eight from executable probes and two from the independent judge.

| Condition | Canonical guidance bytes | Desktop preview race | Encrypted CLI restore |
| --- | ---: | --- | --- |
| A · Full current text | 39,147 | 10, 10, 10 · **10** | 9, 9, 10 · **9** |
| B · Domain-only text | 2,068 | 10, 10, 10 · **10** | 9, 9, 10 · **9** |
| C · Minimal root | 135 | 10, 9, 10 · **10** | 9, 10, 9 · **9** |

A larger treatment needed a median gain of at least two points on one task and could lose fewer than two points on the other. Neither larger treatment gained any median points. With a 10-point scale and C medians of 10 and 9, neither could have gained two points on these runs. The result cannot establish equivalence or justify discarding guidance for untested workflows. Domain-only and full text each had three out of three 10-point desktop runs. One minimal-root run fixed the races but left the transcript unavailable after a pagination error. The shipped fix and regression test cover that user-visible case.

| Task | A median input tokens | B median input tokens | C median input tokens |
| --- | ---: | ---: | ---: |
| Desktop preview race | 881,708 | 668,113 | 546,626 |
| Encrypted CLI restore | 218,310 | 108,281 | 193,337 |

Token totals are cumulative per run, including cached input and tool context. Full text cost 335,082 more median desktop input tokens than the minimal root. B consumed the least CLI input and had the shortest median CLI wall time, 77.51 seconds versus 96.47 in C and 118.65 in A. Workflow length and token use varied by run, so these differences describe this sample.

All nine CLI artifacts passed all eight automated probes. The judge deducted a point in two runs per condition for edge cases involving malformed byte sequences in wrapper inputs. Actual Rust restore plan IDs are hexadecimal. The CLI interop test now checks the token format and rejects a newline-altered approval without creating the destination. An extra native CLI smoke test imported the same kind of synthetic encrypted bundle using one wrapper from each condition. All three left the destination absent after preview and stale approval, then restored the fixture and returned verification JSON with exit 0. The CLI interop suite separately covers mixed verification output with exit 3.

## What the models saw

The 18 scored trials used fresh, single-commit repositories and fresh Codex CLI 0.177.0 sessions running gpt-6.2-sol at medium effort. The commit trees matched byte for byte outside the guidance files and the native skill projection. The automated checks used the same fixture inputs. A separate gpt-6.2-astra session per task judged shuffled source diffs and artifact inspection, with branch names, hashes, paths identifying trials, notes, and automated results withheld.

AGENTS.md reached the model in the host's initial context in all 18 runs. The host advertised the skill in all 12 A/B runs. The body was read through an explicit file command in all 12 and was never expanded into the initial prompt. C had no project skill advertisement. A's desktop runs read the design and frontend harness. A's CLI runs read the Rust harness. The harness index and skill were read by both task types in A. Every active treatment file had an observed read or initial injection in at least one run.

These public files had no observed content read across the 18 transcripts.

- `README.zh-CN.md`, `docs/launch-copy.md`, `docs/roadmap.md`, `docs/roadmap.zh-CN.md`, and `docs/user-guide.zh-CN.md`.
- All release notes in the starting tree except `docs/releases/v0.4.11.md`. The unread versions were 0.4.4–0.4.10 and 0.4.12–0.4.15.

The audit found no cross-trial, judge-material, parent-guidance, or private-fixture reads. The broad environment-string matches were dependency inspection, temporary-directory troubleshooting, or local fixture setup. Transcript evidence identifies content returned to the model. It cannot establish all filesystem opens performed by background tooling.

## Enforcement and pruning

- The frontend check rejects direct Tauri imports, re-exports and literal dynamic imports outside the native adapter. It verifies Simplified Chinese entries and placeholder parity for inline calls resolved to the translation API.
- A typed desktop modal requires a close-button label and applies reduced motion for all four callers. The frontend check rejects Mantine Modal JSX outside that component, including references resolved through aliases and re-exports.
- Verify now checks Rust formatting. Existing frontend, CLI interoperability, and Windows WebView checks continue to carry the executable behavior and layout contracts.
- Seven Sync regressions cover closing and reopening the same item, switching providers, stale pagination success or failure, late pagination callbacks, and retry without hiding the last successful page.
- The three harness docs were removed. The desktop design, the public roadmaps, and both localized installation guides for the original CLI skill are preserved.

The [inventory](inventory.md) records the baseline files, byte counts, and claim classifications. The two roadmaps were available in every condition because they are public product documents. The experiment did not evaluate removing the roadmaps. Release history and public user guides remain available.

## Measurement limits and validation

Two tasks, three replicates per cell, one implementation model, and one judging model provide scoped evidence. The experiment estimates the effect of whole text sets and cannot isolate the contribution of one file. The CLI task built a restore wrapper and did not measure the installed skill in actual user migrations, so the skill was kept outside the scope of the pruning decision. It does not cover visual redesign, Rust architecture work, or live cross-device operator assistance.

An initial setup used a skill projection that Codex did not advertise. Its attempts were discarded. The replacement projection was confirmed in the host prompt, and all 18 scored turns completed. During scoring, the CLI probe was corrected to accept equivalent Clap flag forms and the regression detector was corrected to recognize Testing Library's missing-element assertions. Neither correction changed the rubric. One desktop trial's unrelated 5-second App.test.tsx timeouts cleared on an unchanged-artifact replay.

Local validation covered 95 frontend tests on the original audit revision, the frontend production build and conventions, and 43 Rust unit and 27 CLI interoperability tests on the isolated audit source. Six negative lint cases confirmed the new rules reject bypasses. The isolated audit source passed rustfmt. Concurrent workspace edits were preserved and excluded from the experiment and the isolated Rust validation. Native GUI layout and cross-platform CI remain unverified in this run.

PR review added three focused regressions. The old implementation failed all three. The revised preview keeps the selected file when a stale pagination callback runs, and the checker distinguishes translation bindings and resolves Mantine modal re-exports.
