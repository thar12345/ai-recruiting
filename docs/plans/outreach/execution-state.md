# Outreach execution state

**Updated 2026-09-08. Implementation in progress.**

The current machine-readable branch, lease and validation ledger is
[implementation-state.json](./implementation-state.json); it remains separately
maintained and may advance independently of this amendment. The manifest and the
reviewed amendment below own the correction delivery order. Read the
implementation-start record below for the owner's Git/merge authorization.
Earlier planning records retain their original dates and scope.

This is the resumption ledger, not proof that a future ticket passed. Read root
`AGENTS.md`, [README.md](./README.md), [decisions.md](./decisions.md),
[arch-alignment.md](./arch-alignment.md), then [execution-plan.md](./execution-plan.md)
and the selected project's `plan.md`. The issue body and recorded evidence are
the portable handoff; chat history is not required.

| Fact                             | Recorded value                                                                                                                         |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Planning branch                  | `docs/outreach-publishing-and-sending-plans`                                                                                           |
| Original planning HEAD           | `917a6a458f573ace43e35ff43d5eb74c598b0e62`                                                                                             |
| Main included for implementation | `ff76ef906f6ab425d352858d149227f01fc3d268`                                                                                             |
| Baseline checked                 | 2026-09-06; main merge completed without conflicts                                                                                     |
| Architecture acceptance          | Owner accepted reviewed Publish/Enrichment rev 4 and Sending rev 4.1 and requested delivery plans/Linear tracking                      |
| Current authorization            | Autonomous implementation, commits, pushes, PRs and exact-head CI/Database-checked merges to main; hosted/provider gates stay separate |
| Implementation branches / PRs    | Current details belong to implementation-state.json; this amendment records no new implementation branch or PR                         |
| Checked-in Outreach migrations   | Main contains logical M1–M9 through `20260908020000`; no hosted application is inferred                                                |
| Correction delivery frontier     | M9.C1 `021000` → C2 `022000` → C3 `023000` → C4 `024000` → M10 `030000`; all full timestamps begin `20260908`                          |
| Reserved test suites             | 37–50, after main's existing suite 36                                                                                                  |
| Hosted / provider changes        | Read-only migration-ledger evidence recorded below; no write, migration application, provider change or deployment                     |

## Resume and acquire ownership

1. Run `git status --short`, `git branch --show-current`, `git rev-parse HEAD`
   and `git rev-parse origin/main`. Preserve unrelated dirty files, especially
   the pre-existing untracked `.claude/` directory. Inspect relevant new code if
   either SHA differs; do not silently reuse old current-state claims.
2. Read this ledger, the ticket, its project plan and the binding alignment.
   Check predecessor issues and their actual merged code/evidence. Linear Done
   alone does not establish which commit is available locally.
3. Record the ticket owner, actual branch/base SHA and write-set lease before
   starting. Fetch/rebase/commit/PR actions use the authority of the active task;
   this planning record does not grant future Git or hosted release authority.
4. Reserve the single migration frontier and shared file leases as applicable.
   Reserve the local database/server test lane separately. Worktrees isolate
   files, not Docker, Supabase, fixed ports or the Member bootstrap database.
5. Use test-only synthetic identities and injected providers. Run ticket checks,
   independent review and applicable integration gates. Record exact commands,
   SHA, exit status and evidence; a blocked or unrun check stays unverified.
6. Update the issue, this ledger and the plan progress together before handoff
   or compaction. Release owned processes and leases. Name the next ready work
   and any remaining risk; never use a percentage as a substitute for evidence.

## Historical planning work and leases

This table records the original planning handoff. Current implementation leases
belong to `implementation-state.json`; do not infer availability from this table.

| Owner                         | Owned work                                                                              | State                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Planning orchestrator         | Shared execution/QA/state docs, architecture metadata, Linear creation and verification | Complete; independent review and Linear verification passed |
| Publish planning agent        | `docs/plans/publish/plan.md`                                                            | Complete; reviewed, indexed and mirrored to Linear          |
| Enrichment planning agent     | `docs/plans/contact-enrichment/plan.md`                                                 | Complete; reviewed, indexed and mirrored to Linear          |
| Sending planning agent        | `docs/plans/sending/plan.md`                                                            | Complete; reviewed, indexed and mirrored to Linear          |
| Migration / runtime test lane | No implementation migration or server-backed test lease                                 | Free                                                        |

## Reviewed migration amendment — 2026-09-08

Architecture alignment 3.3 inserts four forward-correction positions after
merged M9 and before unmerged M10. They are delivery positions only, not new
product phases or M14–M17:

1. M9.C1 / `20260908021000`: Contact Enrichment correctness.
2. M9.C2 / `20260908022000`: Campaign/Sequences audit and draft recovery.
3. M9.C3 / `20260908023000`: SND-06 inactive Launch recovery.
4. M9.C4 / `20260908024000`: PUB-08 exact HeyReach never-exported count.

Each position must rebase onto the previous merged exact head and pass clean
replay, previous-main upgrade, independent review, and exact-head CI/Database
before the next position is admitted. M10 retains `20260908030000`; M11 remains
one `20260908040000` migration. The binding cumulative compatibility floors are
in [arch-alignment.md](./arch-alignment.md). This documentation commit does not
rename or apply a migration or make pending behavior live.

### Read-only hosted-ledger observation — 2026-09-08

On 2026-09-08, the sole hosted Supabase project was queried read-only. Its
dashboard labels are `main` and `PRODUCTION`; the operator identifies that
project as staging, and no official production database exists. The migration
ledger query returned zero rows for `20260908120000`, `20260908130000`,
`20260908140000` and `20260908150000`.

This observation establishes only that the four old pending timestamps were
absent from that one ledger at query time. It does not show that checked-in M1–M9,
the correction frontier, or any product behavior has been deployed. No hosted
write or migration application is recorded by this amendment. Release ownership
must repeat the read-only inventory/ledger check if the environment set or ledger
may have changed before renaming a pending migration.

## Execution handoff record

For each future active ticket, add a row with: stable ticket key and Linear URL;
owner; branch; full base SHA; predecessor merged SHAs; migration frontier;
leased paths/processes; current implementation SHA; test command/result and
sanitized artifact path; independent reviewer/result; PR/head and CI/Database
state when a PR is authorized; remaining work; next ready ticket; lease release.
The current assignments and verification results are in implementation-state.json.

## External gates

- Crust contact endpoint/field entitlement and approved Phase B evidence remain
  unavailable. Complete fake-backed implementation and keep the connection's
  unavailable state truthful; no fabricated address, verification or cost.
- Instantly cap/window/reset/reopening, complaint signal and exact send-history
  attribution require the proof described by Sending. A pilot order alone does
  not establish these capabilities.
- Existing infrastructure pilot order is separately tracked as PRO-32. Do not
  place a paid order or change an operator-owned account under this planning task.
- Triage classification/working tab is a separate slice. Sending persists its
  pending handoff and safe stops; full reply-to-client workflow acceptance waits
  for that consumer. No issue here builds the Triage UI or classifier.
- Hosted activation and the first real send each require their explicit release
  authority. The owner's architecture acceptance does not imply either.

## Historical ready work at planning handoff

The first independent contract tickets are PUB-01, CE-01, CE-02, SND-01 and
SND-02. SND-03 follows SND-01's proof matrix; CE-12 tooling follows CE-01/02.
SEQ-DIFF can proceed independently in Campaign/Sequences. These are planning
readiness statements, not a record that implementation has started. The first
SQL ticket is PUB-02/M1 after PUB-01. Default target is main containing the
accepted planning change and actual predecessors; record real bases at assignment.
PRO-32 and CE-GATE appear as external graph nodes and must not be interpreted as
authorization for paid work simply because they have no further code dependency.

## Planning validation and durable review record

- Main merge completed without conflict, preserving pre-existing planning edits.
  No product implementation commit, push, PR, migration, provider configuration
  or send was created by this task. The requested main merge is the only Git
  history change in this checkout; unrelated `.claude/` remains untouched.
- Three slice agents authored the plans, then rotated independent reviews.
  The integration review checked current main, acceptance coverage, one-owner
  shared contracts, safe intermediate behavior, resource leases and the DAG.
- Resolved findings: CE-08 waits for the real member consumer and hands its action
  to PUB-09 without a cycle; CE-11 waits for mounted Publish/export; CE-10 waits
  for SND-13's actual bounce consumer; SND-16 supplies controls/facets and PUB-11
  alone mounts the final table binding; introducing-worker PRs own exact runtime/
  readiness registry assertions immediately; M9 cannot expose new intent through
  legacy actions before compatible consumers/recovery/UX are available.
- Reassign wording was reconciled with settled decisions/SS33: unusable mailbox
  only; health halts use Resume sends. The combined Save/review/Resume diff gap
  is tracked as SEQ-DIFF/PRO-96 in the existing Campaign/Sequences project.
- All 44 phase tickets and the separate Crust proof gate were read back through
  native Linear: full phase bodies, correct project/milestone and exact blocking
  relations matched the manifest with zero errors or mismatches. A second agent
  independently verified all three full plan documents and seven issue bodies/
  their thirty blocking relations.
- The machine graph is acyclic, has no dangling dependency, retains exactly
  M1–M13, and reserves each suite in 37–50 once. Earlier shipped suite 36 and
  historical review allocations are preserved. No projected phase is marked Done.
- Scoped installed-Prettier, whitespace, local links/anchors and command checks
  passed during review; the final publication pass repeats formatting/link/graph
  checks after indexes and this handoff are saved. Exact final result is recorded
  below. These are planning checks: no product/database/browser/provider test was
  run or represented as passing for the unimplemented slices.

The task-generated `.pnpm-store` residue from a failed tooling-install attempt was
removed after confirming its provenance; manifests, lockfile and node_modules
were preserved. Linear briefly returned 502 after creating CE-07; native readback
found PRO-116, so publication resumed by that ID without a duplicate.

## Published tracking

- [Outreach — Publish](https://linear.app/provena-os/project/outreach-publish-2588053c8959): [full implementation plan](https://linear.app/provena-os/document/outreach-publish-implementation-plan-ad5ad988f38c).
- [Outreach — Contact Enrichment](https://linear.app/provena-os/project/outreach-contact-enrichment-8956c804177b): [full implementation plan](https://linear.app/provena-os/document/outreach-contact-enrichment-implementation-plan-952482815aca).
- [Outreach — Sending](https://linear.app/provena-os/project/outreach-sending-524fd0686679): [full implementation plan](https://linear.app/provena-os/document/outreach-sending-implementation-plan-3e86f848b0d8).
- [Shared execution](https://linear.app/provena-os/document/outreach-shared-execution-order-and-ownership-0f7b76385916) and [automated/CPL QA](https://linear.app/provena-os/document/outreach-automated-verification-and-cpl-qa-61a8325adeea).
- [SEQ-DIFF / PRO-96](https://linear.app/provena-os/issue/PRO-96/seq-diff-show-reviewed-copy-changes-before-save-mark-reviewed-and), [Crust proof / PRO-97](https://linear.app/provena-os/issue/PRO-97/ce-gate-observe-enabled-crust-contact-enrichment-before-live-rollout); existing [pilot order / PRO-32](https://linear.app/provena-os/issue/PRO-32/r1-first-real-order-for-one-pilot-role-operational-act-tharsihan) is reused.

The [ticket manifest](./ticket-manifest.json) is the dependency graph and
[Linear map](./linear-map.json) is the publication/recovery record: 44 project
phases, two newly created prerequisite/proof issues, one reused pilot issue,
three new projects and thirteen wave/release milestones. Preserve those IDs.

### Final planning check — 2026-09-06

Passed: scoped formatting for nineteen Markdown and two JSON files; whitespace
checks; 147 local links/anchors; all 44 phase headings and their concrete ticket
index links; acyclic 47-node graph with no missing predecessor; exact M1–M13 and
unique suites 37–50. Native readback verified all 45 phase/proof dependency
records and all six full Linear documents, accounting for Linear's ordinary
Markdown formatting and issue-mention normalization. No body content was lost.

All planning leases are released; no implementation or test server is running
for this task. The next implementation task can start with the ready contract
work above. External entitlement, provider proof, Triage and release-authority
gates retain their explicit unfulfilled state.

## Implementation started — 2026-09-06

The owner explicitly authorized autonomous implementation of all three projects,
parallel agents/worktrees, commits, pushes, PRs and merging to main after checking
CI. This later task authorization overrides the repository's generic prohibition
on merging an agent-authored PR for these scoped tickets. It does not authorize
release workflow dispatch, hosted database/provider changes, paid orders or real
outreach. Those remain on the input/proof register.

The baseline was refreshed again before starting: main
`ff76ef906f6ab425d352858d149227f01fc3d268` is included in integration HEAD
`6315583667edc810785d1c388d5725b9347864d4`. The added staging rollout tooling is
manually dispatched; CI/Database run on PRs and main pushes. No new product
migration or pgTAP number was added, so M1–M13 and suites 37–50 remain valid.
GitHub access and native Docker Desktop 29.3.0 with approximately 8 GiB were
verified without reading credentials. Database/server-backed tests remain under
one shared local lease; pure package work proceeds in isolated worktrees.

First dispatch: PUB-01/PRO-98, CE-01/PRO-110 and SND-01/PRO-122. The orchestrator
owns the planning baseline PR, dependency handoffs, integration review and merge
train. Each project agent owns one current ticket at a time, reports exact tests
and commits, and waits for the integration owner before pushing or merging.

Before every merge, inspect the complete diff and independent review, run the
applicable local gates, and require CI plus Database success on the exact current
PR head. Reconcile/retest any main drift; never bypass branch protection or
force-push to manufacture green. The authoritative live progress record is the
new implementation section and subsequent entries, not the historical planning
completion statements above.
