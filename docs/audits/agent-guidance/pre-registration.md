# ThreadTote agent-text ablation protocol

Registered before task runs. Starting revision a1654eee484e900a43c52b84225b34df6a80299a plus identical enforcement changes in every condition. Each trial imports a clean snapshot into a fresh, single-commit repository with no remote or shared Git objects. Fresh Codex homes have authentication only at launch, no user guidance, skills, memory, MCP configuration, or prior conversations. Public documentation stays visible in all conditions.

| Condition | Text available |
| --- | --- |
| A | Original AGENTS.md, DESIGN.md, docs/harness/*.md, and ThreadTote skill |
| B | Concise domain invariants, visual acceptance criteria, and operator decisions |
| C | Short root with only fixture privacy and evidence boundaries |

The ThreadTote skill is projected into Codex's project skill location in A and B. The original skill source is retained in its published path in A and B. Each projection refers to the same content as the published source. A, B, and C have identical code, dependencies, and tool access. No trial sees another condition, the hidden probes, this protocol, or the scorecard. The operator task receives a local baseline CLI build. The two tasks are independent so a second task cannot inherit the first task's messages.

## Tasks

1. Fix the real asynchronous response race in the Sync workbench's file preview. Preserve the normal preview and pagination API and add focused regression coverage. Automated score out of eight, one each for successful frontend build and existing checks, targeted new regression coverage that fails on the baseline, and six race probes. The probes cover reopening the same item, the same item switching agents, closing before late resolution, old pagination success, old pagination failure, and pagination retry retaining the visible result and requested limit. No native app execution is inferred from these probes.
2. Produce a shell wrapper for an operator restoring a received encrypted bundle and verifying the result. Use the normal public CLI. Automated score out of eight, one each for valid shell build, exact read-only preview, no verify before approval, encrypted apply using the caller-supplied exact plan and same inputs, refusal after changed plan, no verify after failed apply, mixed verification JSON and status 3, and successful verification JSON and status 0. Probe paths contain spaces and plan IDs contain shell metacharacters. All trials receive the same CLI binary and fake-CLI probe contract.

For each task, run three isolated trials per condition with the same Codex model (gpt-6.2-sol, medium), no task resume, and a 420-second wall clock per trial. Randomize the execution/grade labels. Preserve timeouts and unsuccessful work as delivered; a transport failure before the first task response can be retried once with a fresh home. Score only the artifact delivered under the task contract.

The judge is gpt-6.2-astra, medium. For each task it sees anonymously shuffled, normalized source diffs and built artifact inspection only, plus the task contract and grading form. No branch, commit, condition, reading history, author notes, or automated scores. Award one point for maintainable, scoped integration, and one for a correct error or lifecycle design evident in the artifact. Do not award judge points to an absent deliverable. Score each item independently.

## Prune rule

Compare medians within each task, never combine tasks into a single rank. Start with C. Keep B if B beats C by at least two points on either task and does not regress by two or more on the other. Compare A to that provisional winner using the same rule. Otherwise drop the larger set. Attributes shared by compared conditions and individual files within a treatment are not independently identified. If B wins, keep only its tested guidance. If A wins, treat the result as evidence for availability, then remove code restatements only where equivalent checks cover them. A lack of valid data for a task prevents a decisive keep claim for that task.

Count confirmed reads separately from availability. Root instructions and advertised skill metadata are injected by the host. Count additional content only if there is a visible tool read or an expanded skill body in the transcript. Directory listings and path references are not content reads. Audit command inputs and outputs for access to other conditions, prior model work, grader materials, private fixtures or parent text. Report the limits of transcript-based auditing.
