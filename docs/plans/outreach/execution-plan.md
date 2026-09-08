# Outreach delivery coordination

**Status: Implementation in progress, 2026-09-07.**

The owner authorized autonomous implementation, commits, pushes, PRs and merges
after exact-head CI and Database success. The [implementation checkpoint](./implementation-state.json)
records actual branches, accepted commits, review evidence and shared test leases.
Planning dates below describe the baseline; they are not current execution status.

The CPL will publish reviewed people, see which have usable email, launch reviewed
copy when a mailbox is ready, and see truthful delivery/reply states with clear
recovery controls. Publish, Contact Enrichment and Sending are three projects
with one integration schedule. Each numbered project phase is one issue and one
reviewable outcome; waves are checkpoints across several phases.

The owner accepted Publish/Enrichment architecture revision 4 and Sending 4.1.
[Alignment revision 3.3](./arch-alignment.md) binds ownership, locks, reads,
migration order and suite allocation. [Settled decisions](./decisions.md) retain
authority over stale PRD text. Implementation follows the accepted plans and Linear tracking. Hosted deployment,
provider orders and real sends remain separately gated.

| Project            | Delivery contract                        | Integration responsibility                                                                                                                     |
| ------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Publish            | [plan.md](../publish/plan.md)            | Ready selection, protected publication, Members base read/coordinator, immutable HeyReach export and final facet composition                   |
| Contact Enrichment | [plan.md](../contact-enrichment/plan.md) | Verified personal-email outcomes, durable paced work/recovery, Crust health, contact invalidation and enrichment facets                        |
| Sending            | [plan.md](../sending/plan.md)            | Provider campaign controls, release accounting, durable stops, observations/replies, sending facets/health and full-stack synthetic acceptance |

## Current baseline and changed assumptions

Revision 3.3 was reviewed against main
`6e52836cfcc022682defa77499e7ca8f5c11b57b`, verified 2026-09-08. Main contains
logical M1–M9 through `20260908020000`. Product code, tests and the root README
establish current behavior; a checked migration or planning row does not prove a
hosted database or product workflow is live.

The planned test range remains **37–50** and global MIN remains
`20260828111059`. Ordinarily migration timestamps are minted when their merge
position is reached. Alignment 3.3 explicitly reserves the four M9.C1–C4
timestamps below because M9 is shipped and M10 is not. Never rename a migration
that has reached a persistent environment or reuse these slots outside their
named corrections.

Current implementation status is recorded in
[implementation-state.json](./implementation-state.json) and the root README.
The correction slots allocated here are pending integration and are not evidence
of deployment, provider activation, email sending or reply handling. Production
candidate creation/Ready supply remains separately owned.

## Work that can proceed together

| Wave                                    | Work and permitted parallelism                                                                                                                                                                                                                                                            | Exit checkpoint                                                                                                                                                                                   |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 — Contracts                           | PUB-01; CE-01 and CE-02; SND-01, SND-02 and SND-03. Pure models, public ports, strict provider-shaped fakes and conformance/proof preparation can be authored independently after their internal dependencies.                                                                            | Contract names, ownership, refusal unions and shared fixtures reviewed across consumers; provider defaults remain unavailable; unit/conformance tests pass.                                       |
| 1 — Publish and Enrich                  | PUB-02/03/04 establish M1–3; CE-03 establishes M4. Publish Members/dialog work runs beside CE workers/recovery and CE-06/M5. PUB-07/M6 then CE-07/M7 follow the merge frontier. CE worker authoring can overlap this wave; completion and public Publish/Retry exposure belong to Wave 2. | Protected Publish/Enrichment commands, Members base/optional unavailable facets and immutable scoped export pass; no public intent without a consumer.                                            |
| 2 — Sending admission                   | Sending M8–10 and their campaign/day/release workers. Worker/model authoring may start against agreed ports before the SQL frontier reaches it; Enrichment workers/recovery finish, Publish/Retry becomes reachable after that handoff, and export/browser work continues.                | Inactive launch, verified day authorization, frozen release and crash recovery compose through fakes; missing proof denies real activation.                                                       |
| 3 — Stops, observations and integration | Sending M11–13; sent/reply/bounce/reconcile consumers can be developed on disjoint files after their common contracts. Enrichment bounce tests and Publish final Sending facet integrate when those contracts land.                                                                       | Synthetic full journey, authorization/races, CPL browser/computer-use QA, clean migration replay, recovery and independent review pass. External provider/Triage gates remain explicitly tracked. |

Use the exact predecessor lists in the project plans and Linear for dispatch.
The default integration target is `main` after the accepted planning change and
actual predecessor merges. A stack is optional only when the orchestrator records
its real branch, parent PR and full base SHA at assignment. No named integration
branch or future commit is assumed here.
A ticket can be drafted before a merge dependency lands using its reviewed port;
it cannot claim integration acceptance against an absent implementation. One
agent never edits another active agent's owned file without a handoff. Prefer
three slice owners plus one orchestrator. Within a project, allocate spare agent
capacity to a bounded independent implementation or review task; do not spawn
agents that only wait on the same dependency.

### Serial migration frontier

| Merge position | Ticket              | Suite                             | Compatibility floor raised |
| -------------- | ------------------- | --------------------------------- | -------------------------- |
| M1             | PUB-02              | 37                                | MAX                        |
| M2             | PUB-03              | 38; existing 06 updated           | MAX                        |
| M3             | PUB-04              | 39                                | MAX, WEB                   |
| M4             | CE-03               | 40                                | MAX, WORKER                |
| M5             | CE-06               | 41                                | MAX                        |
| M6             | PUB-07              | 42                                | MAX, WEB                   |
| M7             | CE-07               | 43                                | MAX, WORKER                |
| M8             | SND-04              | 44                                | MAX                        |
| M9             | SND-05              | 45                                | MAX                        |
| M9.C1          | CE correction       | Existing 40/43 extended           | MAX, runtime, WEB, WORKER  |
| M9.C2          | Campaign correction | Existing campaign suites extended | MAX, runtime, WEB, WORKER  |
| M9.C3          | SND-06 correction   | Existing 45 extended              | MAX, WORKER                |
| M9.C4          | PUB-08 correction   | Existing 42/UI suites extended    | MAX, WEB                   |
| M10            | SND-08              | 46                                | MAX                        |
| M11            | SND-10              | 47                                | MAX                        |
| M12            | SND-11              | 48, 49                            | MAX, WORKER                |
| M13            | SND-16              | 50                                | MAX, WEB                   |

M9.C1–C4 use exact timestamps `20260908021000`, `20260908022000`,
`20260908023000` and `20260908024000` respectively. They are reviewed forward
corrections between M9 and M10, not M14–M17, and allocate no new pgTAP suites.
The cumulative runtime/WEB/WORKER floors are defined in alignment 3.3.

Every row merges after the preceding row, even when its semantic prerequisites
are earlier. For example M6 logically needs M2 but still merges after M5. Code
preparation and unit tests may run early; minting/rebasing/applying/reviewing the
combined database change is serialized. The row owner includes public ports,
adapter wiring needed to exercise its protected commands, grants/RLS, immutable
history, Prisma projection, catalogue/privilege assertions, backup/retention
classification and all compatibility changes. No extra migration is silently
split off to make a ticket appear smaller. Escalate a necessary split as a
reviewed alignment amendment before execution, preserving coherent deployment.
For every correction and M10/M11, rebase onto the exact merged predecessor and
run a clean zero-to-head replay plus a previous-main-to-head upgrade. The next
position cannot merge on tests from an earlier base. M11 remains one coherent
`20260908040000` migration unless another reviewed amendment changes that fact.

### Shared file and resource leases

| Surface                                                                     | Final owner / handoff rule                                                                                                        |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Suppression function                                                        | PUB-02 → PUB-03 → SND-10, preserving both earlier suites; only the frontier owner edits the current body                          |
| Launch function and summary                                                 | PUB-04 → SND-05; preserve eligible-member count and reviewed version gates                                                        |
| Normalizers and shared vectors                                              | PUB-01/03 own TS/SQL pairing; CE/Sending import public contracts and add reviewed vectors through the owner                       |
| Effect store claim fencing                                                  | CE-03 owns completion-delegating enrichment semantics; SND-05 extends shared fencing compatibly and tests every existing consumer |
| Members read/coordinator                                                    | Publish owns base rows and same-snapshot optional facets; CE-07 and SND-16 each own one facet, never a second base read           |
| Public exports, event registry, runtime composition                         | Ticket's slice owner proposes its patch; integration owner leases/merges each shared file, preserving A2/A3/A4 and generic lanes  |
| `apps/web/messages/en.json` and shared Outreach/Settings shell              | One leased editor at a time; other agents prepare scoped key/component patches and tests in their own branch                      |
| Schema catalogue, compatibility constants, Prisma and backup classification | Current migration owner; regenerate/check on the combined frontier, never copy another branch's generated output blindly          |
| Local Supabase, Docker, Inngest and app/browser ports                       | One test owner per machine. No concurrent reset, foundation, backup, runtime or authenticated browser runs against the same stack |

File-only unit tests may run in parallel worktrees. Separate CI jobs/hosts can
run isolated databases when the checked workflow supplies isolation; worktrees
alone are insufficient. Record owned server PIDs/session IDs and origins; stop
only the processes started for the ticket. Never substitute a hosted database
when local Docker is unavailable.

## Definition of a completed phase

Each issue contains its CPL outcome, scope, dependencies, concrete acceptance,
tests/faults, safe intermediate behavior and handoff. The author completes the
slice and scoped checks, then another agent reviews the actual diff for missing
requirements, safety, authorization, duplicate effects and regressions. Fix
findings and rerun affected checks; a review verdict is not a test result.

Run `pnpm check` for code. Changes to database/jobs also run
`pnpm check:foundation`; user-visible web changes run `pnpm test:e2e` and visual
inspection of affected states. Add only meaningful invariant, failure and
journey tests; do not fill coverage with assertions that mirror implementation.
The [QA runbook](./qa-runbook.md) defines wave checks, evidence and human QA.
Failing, missing, skipped or flaky required checks never count as passing.

A migration-first ticket can finish with a protected callable slice while its
public entry point remains truthfully unavailable. New outbox intent must not
become reachable from a public action before its consumer, durable recovery and
controlled failure UX exist. Publish exposure is PUB-10; Sending activation also
requires its external proof gates. No dummy success control is acceptable.

When Git/PR work is authorized by the implementation task, record actual branch
bases and PR heads. Revalidate affected checks after integration changes. Before
handoff, wait for both CI and Database workflows on the exact current PR head;
`bash scripts/codex/ci-status.sh PR_NUMBER` distinguishes pending/missing/stale
from success. Implementation PR and push authority was subsequently granted by the owner;
the exact-head checks above still govern every merge.

## Release and completion boundaries

**Local implementation complete** means all fake-backed slices and their full
cross-project tests pass, no known unresolved acceptance defect remains, and
the CPL can distinguish pending, failed, unavailable and confirmed states after
reload. It does not certify a provider capability never observed. A test failure
or a missing local runner must be resolved in Docker-capable local/CI execution,
not converted to a documentation-only pass.

Crust entitlement/probe, Instantly cap/window/history/complaint evidence, the
pilot order and explicit first real send are separate external gates. Local
adapter/probe tooling can finish while external proof is blocked. Sending's
reply handoff can pass while classification stays pending; full Triage/client
approval acceptance remains outside these three projects. Keep production sends
inactive until every required gate and release authority is present.

Database changes are forward-only. Stop new admissions, persist provider pause/
stop intent and confirm readbacks before provider-impacting rollback. Retain
durable intent, observations, safety evidence and reservations; never delete an
ambiguous operation to make retry convenient. Deploy database before a consumer
whose floor it raises; roll back that consumer before changing compatibility.
M9 replaces already-callable Launch/Pause/Resume functions: do not deploy those
new intents behind exposed legacy actions before matching consumers/recovery
and controlled failure UX are integrated, unless an explicit reviewed truthful
availability guard prevents admission.
Do not destroy a paid domain or mailbox as a rollback shortcut.

## Tracking and continuity

[execution-state.md](./execution-state.md) records actual work, leases, SHAs and
proof. Project plans own detailed phases; Linear mirrors full ticket bodies,
milestones and blocking relations. Update both on a scope or dependency change
and run the graph check again. The machine-readable Linear map is created with
the tickets so interrupted publication resumes by saved IDs instead of creating
duplicates. Dates and estimates must reflect evidence; none are promised here.

The [ticket manifest](./ticket-manifest.json) is the checked completion/merge DAG.
Its external nodes are gates, not automatically ready work: PRO-32 still needs
paid-order authorization, and CE-GATE still needs entitlement and approved proof.
The [Linear map](./linear-map.json) preserves created IDs for idempotent resumption.
