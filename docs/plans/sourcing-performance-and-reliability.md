# Sourcing performance and reliability implementation plan

| Field                    | Value                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | In progress — OPT-1 evidence frozen; downstream delivery follows the dependency graph                                                 |
| Owner                    | Provena team; assign slice owners and an integration owner before implementation                                                      |
| Project                  | [Optimization](https://linear.app/provena-os/project/optimization-19b6b86fba8c)                                                       |
| Linear plan              | [Implementation plan](https://linear.app/provena-os/document/sourcing-performance-and-reliability-implementation-plan-4d34af625791)   |
| Source incident          | [PRO-219](https://linear.app/provena-os/issue/PRO-219/investigate-intermittent-sourcing-results-loading-failure)                      |
| Historical planning base | `4de9902aedcd7d17884984e78cea12d7fd7f1816`                                                                                            |
| Evidence date            | Historical observation: 2026-09-15; local baseline capture: 2026-09-16                                                                |
| Observed staging release | `e37f3063bfc295424b0064fb9940854758ac416e` — [successful release](https://github.com/provena-eng/provena-os/actions/runs/34933243129) |
| Target branch            | main, with exact implementation bases recorded when work starts                                                                       |
| Authority                | Implementation and PR workflow authorized; hosted deployment and provider activity remain excluded                                    |
| Review cadence           | Recheck after OPT-1 baseline, material rebases, each migration merge, and integrated acceptance                                       |

## Outcome

Make refresh and navigation into Sourcing responsive, keep current run/results
visible without whole-page refresh storms, and eliminate unexplained
intermittent results-load failures under a measured acceptance workload.
Preserve complete Review Queue evidence and all existing authorization,
suppression, provenance, exact-version and mutation guards.

The slow successful load and the intermittent failure overlap but are not
identical. Slow queries, redundant reads and serial waits are established.
Earlier staging out-of-memory kills show runtime pressure; they do not prove the
cause of the historical PRO-219 correlation.

## Verified evidence and its limits

| Finding                            | Evidence                                                                                                                                                                                                                                                                                                                                                                 | Implication                                                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Results read is expensive          | Retained staging statistics: 294 completed calls, mean 2.18 s, maximum 9.11 s, cumulative 3101 MiB temporary writes                                                                                                                                                                                                                                                      | Optimize the query, then compare matched samples; lifetime statistics are not current p95 or failure counts  |
| Other initial-load hotspots        | Strategy readiness mean 1.98 s/max 9.52 s; Run preparation mean 1.86 s/max 8.87 s                                                                                                                                                                                                                                                                                        | Results optimization alone will not fix slow Strategy/Run display                                            |
| Web read limit is 10 seconds       | [runtime settings](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/client.ts#L483)                                                                                                                                                                                                                         | Near-limit successful queries motivate diagnosis; do not raise the timeout to hide defects                   |
| Full details precede pagination    | [candidate CTE](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260911172000_candidate_receptivity_signals.sql#L820), [page selection](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260911172000_candidate_receptivity_signals.sql#L1014) | A 50-row page currently constructs details beyond those 50 rows                                              |
| Causes are discarded               | [application catch/parse fallback](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/application/src/sourcing-surface.ts#L299), [strict mapper](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/sourcing-surface-repository.ts#L278)                        | Classify before loss of cause; web catch-only logging is insufficient                                        |
| Strategy has serial waits          | [workspace then execution](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-slot.tsx#L10), [execution reads](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-execution-data.ts#L198)          | Show useful content before independent readiness details finish                                              |
| Run progress waits for preparation | [Run loader](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-run/sourcing-run-data.ts#L215)                                                                                                                                                                                                 | Start the summary-dependent branch without waiting for preparation                                           |
| Duplicate request work             | Workspace is read for Strategy and conversation; progress is read for Run and Results when both select latest                                                                                                                                                                                                                                                            | Deduplicate exact request-scoped promises, not global business state                                         |
| Many independent clients           | Normal existing-run hard reload: 21 explicit SQL calls/12 database handles; partial Run adds a retry-quote call. Nine page branches run concurrently                                                                                                                                                                                                                     | Counts exclude Auth HTTP, nested SQL and prefetch; do not add parallel timings into a page-duration estimate |
| Recurring route refreshes          | Run: 5 s; generation: 2 s/60 attempts; agent: 2 s/60 attempts                                                                                                                                                                                                                                                                                                            | Replace all three loops, not just the Run timer                                                              |
| List carries unused details        | [list projection](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-view.ts#L108), [shared Review reader](<https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx#L24>) | Add a compact list contract; retain the full Review contract                                                 |
| Resource pressure was observed     | Two Vercel memory kills on the Sourcing route earlier on September 15; intermittent other-panel failures                                                                                                                                                                                                                                                                 | Investigate allocation/connection/concurrency; no exact-match attribution to PRO-219                         |
| Query snapshot is stable           | Results and nested readers are STABLE and worker updates are transactional                                                                                                                                                                                                                                                                                               | No concrete inconsistent-snapshot worker race was found                                                      |

The affected observed Run had 79 results and 60 enriched profiles. Aggregate
stored JSON was approximately 2.56 MB of base profiles plus 2.30 MB of enriched
profiles across the whole Run. These are not measured browser response bytes or
per-request heap peaks. Staging JIT was off, work_mem was 2184 KB, and statement
tracking was top-level only. These are dated observations, not prescribed
infrastructure changes.

At the historical planning checkpoint, focused investigation tests passed but
did not reproduce hosted performance. The SQL/loader paths above were unchanged
between the observed staging release and historical planning base; some UI
copy/privacy behavior differed. OPT-1 has since completed its local correctness
gates and frozen production-build baseline; see the
[validation record](../performance/sourcing-baseline-v1/README.md#validation-record).
Local evidence does not establish hosted performance.

## Scope and invariants

In scope: Sourcing read diagnostics, reproducible performance measurements,
results SQL, repeated Strategy computation, server streaming/read deduplication,
compact list data, scoped refresh/recovery, navigation feedback, regression
coverage and a release handoff.

Out of scope: scoring/model/prompt policy changes, new paid Search/enrichment
runs, new candidate-review mutations, changing product eligibility, expanding
Auth privileges, persistent readiness caches, arbitrary infrastructure upgrades,
changing timeouts, global connection-pool redesign, deployment or production
access under this planning request.

- Authenticate the verified user and current active Member on every new
  protected request; derive actor identity server-side.
- Keep protected command admission fresh. A displayed quote, cached result,
  earlier approval or disabled/enabled button is never authority.
- Preserve Role/run/page/sort and exact version/generation context. Explicit
  historical selection never silently follows latest.
- Do not retain protected data after authorization denial. Only classified
  transient read errors may retain same-context stale display, with its actions
  disabled.
- A schema/projection failure is not successful stale data or zero results.
- Preserve one consistent results snapshot, complete totals, deterministic
  ordering and current suppression semantics.
- Preserve full Review Queue evidence and old strict JSON/API contracts through
  mixed-runtime rollout.
- Request-scoped memoization shares immutable results/promises, never
  independently closed live database handles or cross-request authorization
  state.
- Reads/polls create no business intent, outbox row, provider call or mutation
  retry.
- Diagnostics contain safe identifiers/stages/categories only. Never emit
  profile/strategy text, parameters, raw error/cause/Zod objects, credentials or
  hosted heaps.
- Current fallback tests intentionally hide raw correlation IDs/Next digests.
  Keep backend joins; do not undo this UX/privacy decision incidentally.
- Intentional cancellation is distinct from server failure. A completed Run may
  reopen for automatic enrichment; polling lifecycle uses durable
  pending-work/revision evidence.

## Delivery graph and parallel work

```text
OPT-1  Diagnostics + frozen baseline
  ├── OPT-2  Results SQL ─────────┐
  ├── OPT-3  Strategy SQL ─────────────────────────────────┐
  └── OPT-4  Streaming + dedupe ──┤                       │
               ├── OPT-7  Navigation feedback ────────────┤
               └─────────────── OPT-5 Compact list       │
                                      └── OPT-6 Scoped refresh/recovery
                                                   └── OPT-8 Integrated acceptance
```

OPT-8 depends on OPT-2, OPT-3, OPT-5, OPT-6 and OPT-7. OPT-5 requires both OPT-2
and OPT-4. OPT-6 requires OPT-4 and OPT-5. Actual Linear blocked-by
relationships are the authoritative dependency graph; the table below is
synchronized with them.

<!-- ticket-table -->

| Plan ID | Linear ticket / outcome                                                                                                                                                                                         | Depends on                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Parallel lane       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| OPT-1   | [PRO-220 — Expose Sourcing read failures and establish a reproducible performance baseline](https://linear.app/provena-os/issue/PRO-220/expose-sourcing-read-failures-and-establish-a-reproducible-performance) | None                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Evidence            |
| OPT-2   | [PRO-221 — Paginate Sourcing results before constructing full candidate details](https://linear.app/provena-os/issue/PRO-221/paginate-sourcing-results-before-constructing-full-candidate-details)              | [PRO-220](https://linear.app/provena-os/issue/PRO-220/expose-sourcing-read-failures-and-establish-a-reproducible-performance)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Core read paths     |
| OPT-3   | [PRO-222 — Remove repeated Strategy validation and projection work from Sourcing reads](https://linear.app/provena-os/issue/PRO-222/remove-repeated-strategy-validation-and-projection-work-from-sourcing)      | [PRO-220](https://linear.app/provena-os/issue/PRO-220/expose-sourcing-read-failures-and-establish-a-reproducible-performance)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Core read paths     |
| OPT-4   | [PRO-223 — Stream Sourcing panels sooner and deduplicate identical request reads](https://linear.app/provena-os/issue/PRO-223/stream-sourcing-panels-sooner-and-deduplicate-identical-request-reads)            | [PRO-220](https://linear.app/provena-os/issue/PRO-220/expose-sourcing-read-failures-and-establish-a-reproducible-performance)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Core read paths     |
| OPT-5   | [PRO-224 — Add a compact Sourcing list read while preserving full Review Queue evidence](https://linear.app/provena-os/issue/PRO-224/add-a-compact-sourcing-list-read-while-preserving-full-review-queue)       | [PRO-221](https://linear.app/provena-os/issue/PRO-221/paginate-sourcing-results-before-constructing-full-candidate-details), [PRO-223](https://linear.app/provena-os/issue/PRO-223/stream-sourcing-panels-sooner-and-deduplicate-identical-request-reads)                                                                                                                                                                                                                                                                                                                                                                             | Refresh and payload |
| OPT-6   | [PRO-225 — Replace whole-page polling with scoped refresh and safe failure recovery](https://linear.app/provena-os/issue/PRO-225/replace-whole-page-polling-with-scoped-refresh-and-safe-failure)               | [PRO-223](https://linear.app/provena-os/issue/PRO-223/stream-sourcing-panels-sooner-and-deduplicate-identical-request-reads), [PRO-224](https://linear.app/provena-os/issue/PRO-224/add-a-compact-sourcing-list-read-while-preserving-full-review-queue)                                                                                                                                                                                                                                                                                                                                                                              | Refresh and payload |
| OPT-7   | [PRO-226 — Provide immediate and accessible feedback when opening Sourcing](https://linear.app/provena-os/issue/PRO-226/provide-immediate-and-accessible-feedback-when-opening-sourcing)                        | [PRO-223](https://linear.app/provena-os/issue/PRO-223/stream-sourcing-panels-sooner-and-deduplicate-identical-request-reads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Refresh and payload |
| OPT-8   | [PRO-227 — Verify Sourcing performance, reliability and safe rollout end to end](https://linear.app/provena-os/issue/PRO-227/verify-sourcing-performance-reliability-and-safe-rollout-end-to-end)               | [PRO-221](https://linear.app/provena-os/issue/PRO-221/paginate-sourcing-results-before-constructing-full-candidate-details), [PRO-222](https://linear.app/provena-os/issue/PRO-222/remove-repeated-strategy-validation-and-projection-work-from-sourcing), [PRO-224](https://linear.app/provena-os/issue/PRO-224/add-a-compact-sourcing-list-read-while-preserving-full-review-queue), [PRO-225](https://linear.app/provena-os/issue/PRO-225/replace-whole-page-polling-with-scoped-refresh-and-safe-failure), [PRO-226](https://linear.app/provena-os/issue/PRO-226/provide-immediate-and-accessible-feedback-when-opening-sourcing) | Acceptance          |

<!-- /ticket-table -->

No owners, dates, estimates or branches have been invented. All tickets start
unassigned in Backlog. Slice owners record the exact Git base/PR when work
starts; the source-verification SHA above is not automatically every future
branch point. Prefer independently green PRs against then-current main after
prerequisites merge. If deliberately stacked, target the immediate predecessor
and record the base SHA.

### Coordination

| Shared resource                                        | Tickets              | Rule                                                                                                                                          |
| ------------------------------------------------------ | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Failure/result envelopes and diagnostics               | 1, 4, 5, 6           | Freeze diagnostic vocabulary first; preserve public outcomes; rebase adapters after shape changes                                             |
| SQL migrations and schema max/floor bookkeeping        | 2, 3, 5              | Work may proceed in parallel, but merge migrations serially; create migrations with repository tooling, rederive effective floor after rebase |
| Results query implementation                           | 2, 5                 | OPT-2 lands first; OPT-5 adds a compact API over the reviewed query structure                                                                 |
| Server loaders/component boundaries                    | 4, 5, 6, 7           | OPT-4 establishes ownership; OPT-5/7 can then run in parallel; OPT-6 follows the compact contract                                             |
| Auth core/GET refresh convention                       | 6                    | One owner covers resolver plus redirect/JSON adapters and updates the architecture/auth inventory                                             |
| English copy and browser tests                         | 4–8                  | Coordinate narrowly owned keys/specs; no blanket snapshot regeneration                                                                        |
| Docker/local database/fixed web-workflow-Inngest ports | all validation       | Serialize resets/integration/E2E; isolate independent unit work; stop only owned processes                                                    |
| Staging environment                                    | 1 evidence, 8 canary | Read-only aggregates are distinct from deployment/fixtures/load; no hosted mutation or soak without explicit later authority                  |

Independent development after OPT-1: OPT-2, OPT-3 and OPT-4. After OPT-4: OPT-7
may run alongside OPT-5 once OPT-2 is ready. OPT-8 is the integration owner’s
fan-in. Do not serialize unrelated work merely because migrations need
serialized merge bookkeeping.

## Refresh design decision

Use one new bounded Node.js GET facade, proposed
`/api/roles/[roleId]/sourcing/live`, with a discriminated query contract: run,
results, strategy or conversation. Only results takes an absent/explicit run,
page and sort. Reuse protected server projection factories with initial SSR. Do
not return action functions, React markup or arbitrary database records.

- Run reads progress/routes/conditional quote without repeatedly reading
  preparation.
- Results reads the compact selected page/current totals and safety/action
  bindings.
- Strategy/conversation read the necessary bounded current state while their
  jobs are pending.
- A page-scoped scheduler admits at most one poll request at a time, honors
  visibility/dialog/mutation guards, coalesces duplicate keys and fences delayed
  responses by render/selection epoch.
- Server Action responses remain authoritative; cancel old polls before
  mutations and resume under the new epoch. Preserve existing one-shot refreshes
  where commands intentionally do not revalidate.
- Poll replies must not rotate a pending dialog’s idempotency key or
  confirmation operands.
- On newly accepted durable transitions, refresh all affected sibling truth:
  history, readiness/preparation, enrichment, employer facts, expansion and
  feedback. A single coordinated full-route revalidation is acceptable for a
  documented transition while those facets remain server-composed; it is not a
  periodic fallback.
- Do not invent a universal change token from progressChecksum alone. Either
  poll the bounded relevant projection or prove that an explicit token covers
  every field that can change.
- Keep the recovery controller mounted when the initial panel is unavailable.

Current architecture guidance names Server Components/Actions for canonical
reads. OPT-6 explicitly documents this narrow authenticated GET convention, uses
the same final Member authorization and private/no-store response policy, and
avoids timer-driven Server Action POSTs contending with mutations.

## Measurements and acceptance budgets

OPT-1 freezes the workload before optimization and records the exact
build/schema, fixture checksum, hardware/resource limits, app mode,
instrumentation and memory limits. Use a production build, real protected
SQL/adapter paths, synthetic data, provider credentials/gates unavailable, and
zero mutation/provider effects during measured reads.

Primary fixture cells: 79 results/60 enriched (observed shape), 100, 300 and
500; representative 15–16 criteria/multiple routes; typical and separately
reported near-bound profiles; one tab, three same-Role tabs and three distinct
Roles. Cover active, partial, terminal and historical state; all sorts;
first/second/last pages; initial reload, client navigation, polling and
transition refresh. Near-bound stress is a separate reliability workload, not
conflated with typical latency SLOs.

Capture at least 30 warm observations per primary size/concurrency cell and
paired baseline/candidate repeats. Report p50/p95/max and all failures. A small
cold-process sample is reported separately, not presented as a reliable cold
p95. Measure Auth, acquisition, SQL, parsing/projection, serialization,
network/browser work and request/client counts. Use local nested
plans/components to avoid attributing all time to an outer function. Never reset
shared hosted statistics.

OPT-1 retains these latency targets unchanged for the matched local
production-build workload. The
[versioned baseline manifest](../performance/sourcing-baseline-v1/README.md#frozen-optimization-budgets)
freezes exact measurement semantics, policy-shaped fixture cells and memory
cap/headroom/recovery rules before downstream implementation. These are
acceptance targets, not measurements or hosted resource guarantees:

| Measurement                                              | Frozen local target                                                                           |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Warm first usable Results, 79/100, one tab               | p95 ≤2 s                                                                                      |
| Warm first usable Results, 500, one tab                  | p95 ≤3 s                                                                                      |
| Warm usable Results, three concurrent tabs               | p95 ≤5 s                                                                                      |
| Targeted status read                                     | p95 ≤1 s                                                                                      |
| Hot protected SQL, 79/100                                | p95 ≤500 ms                                                                                   |
| Hot protected SQL, 500                                   | p95 ≤1 s                                                                                      |
| Results-query improvement on larger matched workloads    | Aim ≥50% lower p95 with no material small-run regression                                      |
| Compact list payload on representative enriched fixtures | ≥60% smaller than the same detailed-list baseline                                             |
| Memory                                                   | RSS ≤2 GiB; heap ≤75% of recorded V8 limit; recovery/stability rules in the baseline manifest |

Deterministic CI requirements: ≤50 candidate-detail projections per page; one
identical read per authenticated request key; no recurring full-route refresh or
full-detail reads in compact polling; no unrelated readiness/preparation queries
on a Run tick; at most one poll request per page; no leaked clients, unsafe
stale controls or read-induced business effects. Missing budgets remain explicit
blockers/scope decisions; increasing timeouts, hiding errors or weakening
fixtures is not acceptance.

OPT-8 repeats the frozen workload and runs a 30-minute synthetic three-tab soak
plus at least 100 fixed-selection reads. Ordinary CI checks structural counts
and correctness; repeatable benchmark evidence measures wall-clock performance
without flaky universal millisecond assertions.

## Validation, compatibility and release

Every slice owns its regression tests. OPT-8 does not defer safety testing until
the end.

- Pure/web changes: closest unit/component tests, `pnpm check`, and
  `pnpm test:e2e` for changed user-visible behavior.
- SQL/contract changes: differential pgTAP and real SQL→mapper fixtures,
  `pnpm check:foundation`, then `pnpm local:setup` and `pnpm test:e2e`.
- Use Node 24.19.0/pnpm 11.24.0. Foundation resets only verified disposable
  local state; serialize it. Never substitute a hosted database.
- Existing relevant suites include `59_sourcing_run_results`,
  `77_candidate_signals`, `89_candidate_two_stage_enrichment`, Strategy
  validation/provenance/concurrency, sourcing repository/application/web tests,
  and production-mode sourcing-run/workflow/strategy/auth Playwright.
- Test returned unavailable AND rejected secondary reads; forbidden must never
  become a partial success. Include schema/cancellation/acquisition/lock
  failures, out-of-order poll/action responses, initial failure recovery, auth
  revocation and completion→enrichment reopening.
- OPT-2/3 preserve existing function signatures/JSON/ACLs. OPT-5 adds a compact
  contract without altering full readers. Strict schemas mean even adding an old
  response key can break a serving runtime.
- Every new migration retains the current effective floor for
  additive-compatible work, records the new head and reconciles compiled runtime
  revisions. Do not copy stale revision numbers from prose docs.
- Prove prior-web/new-DB and new-web/new-DB compatibility. Deploy schema before
  the new dependent web runtime through the existing reviewed release path.
- Rollback keeps the old full reader available. Revert compatible application
  code first; repair SQL via a reviewed forward migration. Never reset/drop
  product data as rollback.
- OPT-1 telemetry ingestion and OPT-8 staging canary require their own later
  release approval. No deployment, hosted fixture write, load test, prompt
  activation, paid call or outreach occurs as part of creating this plan.
- Final acceptance is not Done while authorized hosted verification remains
  pending. Record exact environment and CI/current-head evidence; do not claim
  staging fixed from local results alone.

## Decisions and unresolved evidence

| Decision/gap                                          | Resolution owner and deadline                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exact historical PRO-219 failure cause unavailable    | OPT-1 closes diagnostic gaps; OPT-8 reports attributed or explicitly unresolved historical cause. Require tested failure recovery/stable acceptance without inventing causality |
| Relative SQL/component costs and browser contribution | OPT-1 baseline; OPT-3 component timing; optimize measured components. No unmeasured claim that React is the main delay                                                          |
| Final latency/memory budget and workload              | Frozen in [OPT-1 baseline](../performance/sourcing-baseline-v1/README.md#frozen-optimization-budgets); revisions require written evidence and reviewer approval                 |
| Combined readiness/preparation API or global pooling  | Deferred; do not implement unless residual measurements justify a separate reviewed ticket                                                                                      |
| Auth GET convention and terminal invalidation matrix  | OPT-6 design checkpoint before implementation; preserve current security boundaries and enrichment reopen behavior                                                              |
| Hosted release/canary authority                       | Separate explicit approval and verified target before hosted changes; retain pending status if absent                                                                           |

## Ticket specifications

The following sections are the complete bounded scopes copied into Linear. Plan
IDs are stable; Linear identifiers/URLs are synchronized in the delivery table.
OPT-1 evidence is frozen; downstream implementation consumes the exact committed
baseline after its PR merges.

### OPT-1 / PRO-220 — Expose Sourcing read failures and establish a reproducible performance baseline

**Linear ticket:**
[PRO-220](https://linear.app/provena-os/issue/PRO-220/expose-sourcing-read-failures-and-establish-a-reproducible-performance)

**Outcome:** Classify the intermittent results failure and measure the complete
initial-load, tab-navigation and background-refresh paths before changing their
behavior.

**Depends on:** None. **Owner:** PRO-220 execution agent, Provena team.
**Status:** Implemented and validated; PR/CI/merge delivery is tracked in
Linear. Implementation base: `fa0029ecb43657ca1f09267a287453b001331615` on
`fix/pro-220-sourcing-read-diagnostics`. The
[versioned baseline record](../performance/sourcing-baseline-v1/README.md) owns
reproducibility and evidence; frozen source is
`e6c8e2c5bb0d39a16dbcf49684e79b2cf0dd99a5`. The record retains the September 16,
2026 capture, exact settings, budgets, explicit misses and validation commands.
Performance misses are successor work, not missing baseline evidence; historical
PRO-219 attribution remains unresolved.

**Scope and approach**

Instrument the database/repository, application and web boundaries before errors
are flattened into RuntimeDatabaseError or unavailable. Capture an allowlisted
failure category (connection/acquisition, statement timeout, permission, schema
validation, unexpected), safe SQLSTATE/code where available, stage/operation,
elapsed time and correlation ID. Validation diagnostics may contain only
allowlisted schema-path segments and issue codes, never rejected values or raw
error objects. Unknown causes remain unknown. Preserve current fail-closed
public outcomes. Keep correlation IDs usable in backend request/trace joins;
current UI/tests deliberately hide raw correlation IDs and Next digests, so do
not restore them casually. Any future user-facing support reference requires a
separately reviewed safe mapping.

Add sampled success timing and request-level read/client counts sufficient to
separate Auth, connection acquisition, SQL execution, mapping/validation,
projection/serialization and client rendering. Preserve framework-free
domain/application boundaries: safe diagnostic data or a narrow reporting port
crosses layers, logger/framework imports do not.

Build a provider-free synthetic benchmark fixture/harness on the existing
local/E2E infrastructure. Freeze pre-change measurements, dataset seed, exact
SHA, Node/Postgres/app mode, compute/memory, work_mem, warm/cold definitions and
concurrency. Include 79 candidates/60 enriched, 100, 300 and 500 candidates;
realistic V1/V2 profiles, 15–16 criteria, long bounded employment and education
evidence, exclusions/conflicts, and a partially-completed run. Use the real
SQL→repository→application→web path, not mock-only JSON. Do not copy staging
profiles.

Fault-inject a timed-out read, connection failure and malformed projection; run
repeated loads of a fixed selection. Record whether the production symptom is
reproduced/attributed, or remains unresolved with the observability gap closed.
The original historical correlation may remain untraceable; do not invent
retrospective attribution.

Treat SQLSTATE 57014 as query cancellation unless independent evidence
identifies statement timeout; do not infer timeout from that code alone. Keep
identifiers in bounded diagnostic logs, not high-cardinality metric labels.
Measure RSS/heap/external/high-water memory during synthetic tests; do not
mistake per-request start/end deltas for peak allocation or collect hosted heap
dumps.

**Acceptance criteria**

- [x] Every injected read/mapper failure yields one useful content-free
      diagnostic joined across request/trace/loader correlation;
      redirects/forbidden outcomes remain distinguishable from infrastructure
      failures. Preserve the current UI rule hiding raw IDs/digests.
- [x] Sensitive sentinel fixtures prove logs, traces, metrics and browser error
      payloads contain no profile/contact/strategy contents, credentials, raw
      SQL parameters or unfiltered error messages.
- [x] Baseline includes initial reload, Overview→Sourcing navigation, unchanged
      active-run polling, terminal transition, one tab and three same-role tabs;
      captures p50/p95, RSC/JSON bytes, SQL/handle counts, temp bytes and memory
      recovery. Capture at least 30 warm samples per primary size/concurrency
      cell, paired repeat runs, and a separate small cold-process sample without
      calling it a reliable cold p95. Include three distinct Roles as well as
      three same-Role tabs.
- [x] Freeze the comparison workload and provisional budgets before OPT-2/3/4/7
      begin implementation; publish the attribution status and the exact next
      diagnostic needed if unresolved.

**Source anchors / ownership**

- [packages/application/src/sourcing-surface.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/application/src/sourcing-surface.ts)
- [packages/database/src/sourcing-surface-repository.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/sourcing-surface-repository.ts)
- [packages/database/src/client.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/client.ts)
- [packages/observability/src/index.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/observability/src/index.ts)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-data.ts)
- [apps/web/src/features/roles/strategy/sourcing-boundaries.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/sourcing-boundaries.tsx)
- [apps/web/e2e/sourcing-run-fixture.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/e2e/sourcing-run-fixture.ts)
- [apps/web/e2e/sourcing-run.spec.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/e2e/sourcing-run.spec.ts)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Extend application/repository/web failure-path tests, observability redaction
tests, and real SQL→mapper integration coverage. Use existing production-mode
Playwright infrastructure for the benchmark and fault cases; baseline tooling
must refuse non-disposable targets and provider execution. Run pnpm check and
affected E2E; run the foundation lane when introducing/changing persisted
fixtures.

**Risk, rollout and permissions**

Instrumentation must not leak data, materially increase hot-path allocations or
mistake a cause erased upstream for a diagnosed timeout. Do not change
timeout/memory limits, query behavior, provider gates or hosted configuration.
Hosted profiling/release remains a separately approved operation.

**Handoff**

Versioned baseline artifact, diagnostic vocabulary and join fields, reusable
synthetic fixtures, workload/budget manifest, and an explicit
attributed/unresolved incident assessment.

### OPT-2 / PRO-221 — Paginate Sourcing results before constructing full candidate details

**Linear ticket:**
[PRO-221](https://linear.app/provena-os/issue/PRO-221/paginate-sourcing-results-before-constructing-full-candidate-details)

**Outcome:** Reduce database work and temporary-file spill for a 50-row results
page while preserving every existing reader and safety rule.

**Depends on:** OPT-1. **Owner:** PRO-221 ticket agent, Provena team. **Status:**
In Progress. Base: `8a18ef3e28182799f9d7d2eb704346cb432d9061` after PRO-220
PR #479. The [paired SQL evidence](../performance/sourcing-results-v1/README.md)
records the measured implementation, frozen workload checksums, completed local
validation and prior-runtime compatibility proof. Awaiting exact-head CI and
parent review before merge.

**Scope and approach**

Rewrite private.load_sourcing_run_results_page in a new authoritative migration.
Build narrow candidate/conflict identity rows and scalar ordering/summary
operands; compute whole-run counts and summaries from those rows; choose the
requested 50 identities before constructing full profile, accepted-evaluation,
signal and enrichment JSON.

Keep the existing function signature, strict JSON keys/schemaVersion, public
outcomes and page size. Preserve one database snapshot through the STABLE
function; if the design introduces multiple SQL statements outside it, use one
read-only repeatable-read snapshot rather than mixing states.

Retain fit/receptivity/quadrant null ordering and tie-breaks, all candidate and
identity-conflict rows, historical/latest selection, suppression distinct from
immutable eligibility, imported hard-exclusion truth, recent-contact
evidence/state tokens, stage-specific medians, enriched/GitHub states and
quotes, route-pool release/unknown evidence, and totals on empty/out-of-range
pages.

This ticket keeps payload contents unchanged; compact list transport is OPT-5.
Never remove or add keys to the old response merely because the new client can
parse them.

**Acceptance criteria**

- [x] Differential old/new JSON is identical for a deterministic fixture matrix
      covering all three sorts, every page boundary, latest/historical
      selection, empty/no-run/not-found/forbidden, and all supported
      eligibility/evaluation/enrichment states.
- [x] Expensive per-candidate detail composition is bounded by selected
      candidates (at most 50 per page), independent of total run size; whole-run
      summary/totals remain accurate.
- [x] Matched OPT-1 benchmarks demonstrate elimination of full-profile
      materialization/sort spill and meet the agreed results-query improvement
      budget without increasing timeouts or work_mem. Document any remaining
      scalar-query spill.
- [x] Existing full Review Queue and prior compatible web runtime continue
      reading the unchanged function successfully.

**Source anchors / ownership**

- [supabase/migrations/20260911172000_candidate_receptivity_signals.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260911172000_candidate_receptivity_signals.sql)
- [supabase/migrations/20260912161000_sourcing_top_k_enrichment.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260912161000_sourcing_top_k_enrichment.sql)
- [supabase/tests/59_sourcing_run_results.test.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/tests/59_sourcing_run_results.test.sql)
- [supabase/tests/77_candidate_signals.test.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/tests/77_candidate_signals.test.sql)
- [supabase/tests/89_candidate_two_stage_enrichment.test.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/tests/89_candidate_two_stage_enrichment.test.sql)
- [packages/database/test/sourcing-surface-repository.test.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/test/sourcing-surface-repository.test.ts)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Use new migration files, not edits to applied migrations. Extend pgTAP
pagination/sort/enrichment tests and real SQL→mapper fixtures; benchmark at the
frozen native local web settings (`work_mem=4MB`, `jit=on`) for matched
baseline/candidate runs. The dated staging observation of 2184 KB/JIT off
remains separate evidence; this local workload does not claim staging-equivalent
spill behavior. Run pnpm check:foundation, then pnpm local:setup and pnpm
test:e2e; verify old-runtime/new-database behavior.

**Risk, rollout and permissions**

A seemingly harmless CTE rewrite can alter ordering, exclusion totals or
snapshot consistency. Preserve ACLs/search_path and the effective compatibility
floor; reconcile revision bookkeeping with OPT-3. Application rollback must
still use the old contract; database rollback is a reviewed forward corrective
migration, not dropping history.

**Handoff**

Equivalent query implementation, plans/buffers/temp-byte comparison,
detail-composition bound, compatibility evidence and a stable query structure
for OPT-5.

### OPT-3 / PRO-222 — Remove repeated Strategy validation and projection work from Sourcing reads

**Linear ticket:**
[PRO-222](https://linear.app/provena-os/issue/PRO-222/remove-repeated-strategy-validation-and-projection-work-from-sourcing)

**Outcome:** Speed up strategy readiness and run preparation without weakening
the shared validators used by protected commands.

**Depends on:** OPT-1. **Owner:** unassigned, Provena team. **Status:** Backlog.
Implement on then-current main after dependencies merge; record exact base
SHA/PR before starting.

**Scope and approach**

Use OPT-1 fixtures to time snapshot validation, criteria projection,
grounding/source mapping and capability/exclusion reads separately in the
disposable environment. Staging currently has JIT off and top-level statement
tracking only, so cumulative query timings cannot attribute nested costs.

Refactor proven duplicated computation inside validator invocations: reuse
already-computed criteria, grounding and validated compatibility translations;
compute source-key rankings once per Brain version with the exact existing
section/ordinal/ID order. Readiness currently projects criteria/grounding before
validation rebuilds them; preparation reconstructs criteria after validation.

Preserve canonical content/grounding checksums and every valid/invalid decision
across supported historical V1/V2/V3 schemas and
generated/direct/agent/compatibility/expansion/feedback creation channels. Keep
public function signatures, JSON, ACLs and authoritative command-time actor,
approval, version, upstream, provider, budget and freshness checks.

Do not add persistent validated flags, trust browser validation, replace
canonical hashes with jsonb::text, or cache mutable readiness across requests. A
combined readiness/preparation API is not part of this ticket; propose it
separately only if measured residual cost justifies a larger contract change.

**Acceptance criteria**

- [ ] Component measurements identify the work being removed and demonstrate a
      meaningful improvement against the fixed baseline; if a suspected
      component is not material, omit its speculative rewrite and record that
      evidence.
- [ ] Valid/invalid differential tests preserve outcomes and canonical
      bytes/checksums for supported schemas and all creation channels, including
      malformed provenance, contradictions, route coverage errors and stale
      approval/upstream/capability state.
- [ ] Criteria/grounding reconstruction and filter translation/validation are
      reused only within an invocation; no new global or persisted safety cache
      and no privilege expansion.
- [ ] Readiness/preparation benchmarks meet the agreed strategy-query budget and
      command/concurrency suites remain green.

**Source anchors / ownership**

- [supabase/migrations/20260908094100_make_strategy_executable_on_crust.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260908094100_make_strategy_executable_on_crust.sql)
- [supabase/migrations/20260908180000_activate_sourcing_run_requests.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260908180000_activate_sourcing_run_requests.sql)
- [supabase/migrations/20260911160000_strategy_filters_v3_contract.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260911160000_strategy_filters_v3_contract.sql)
- [supabase/migrations/20260904070001_activate_strategy_agent.sql](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/supabase/migrations/20260904070001_activate_strategy_agent.sql)
- [packages/database/src/strategy-execution-repository.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/strategy-execution-repository.ts)
- [packages/database/src/sourcing-run-repository.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/sourcing-run-repository.ts)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Add new migrations with equivalence/performance fixtures; extend Strategy
generation/review/agent/grounding, Filters/routes/cohort, expansion/feedback and
provenance tests. Run pnpm check:foundation, including shared-validator
concurrency checks, then pnpm local:setup and pnpm test:e2e.

**Risk, rollout and permissions**

These helpers also enforce write-time invariants. Optimize repeated work, not
validation coverage. Reconcile migration order/revision floor with OPT-2;
preserve mixed-runtime compatibility. No prompts, policies or provider calls are
activated.

**Handoff**

Measured component attribution, differential valid/invalid corpus, benchmark
delta and unchanged public contracts.

### OPT-4 / PRO-223 — Stream Sourcing panels sooner and deduplicate identical request reads

**Linear ticket:**
[PRO-223](https://linear.app/provena-os/issue/PRO-223/stream-sourcing-panels-sooner-and-deduplicate-identical-request-reads)

**Outcome:** Show loaded Strategy content and Run progress without waiting for
unrelated checks, and avoid fetching the same exact state twice within a server
request.

**Depends on:** OPT-1. **Owner:** unassigned, Provena team. **Status:** Backlog.
Implement on then-current main after dependencies merge; record exact base
SHA/PR before starting.

**Scope and approach**

Split the Strategy display from its execution-readiness/compatibility/coverage
boundary so the valid workspace can render while those details load or fail.
Keep mutations that require unavailable operands closed. Parallelize only
independent reads; preserve redirects and explicit missing/forbidden states.

Start the Run summary→progress/routes branch as soon as the summary resolves,
independently of preparation. Keep the retry quote dependent on the exact
progress operands and preserve each facet's unavailable behavior.

Introduce request-scoped memoization of immutable read promises for identical
actor/Role/exact-run arguments: Strategy workspace for main card/chat, and
progress for Run/results when both resolve to the same run. Resolve 'latest'
once where a shared identity is required; never collapse historical selection
into latest.

Each underlying read still owns and closes its database handle. Do not memoize
open handles, share a connection across independently completing streaming
branches, create a process-global result/authorization cache, or replace
fail-closed command checks. Read results are request-bound, not reusable after a
Server Action changes state.

Document read ownership and safe extension points for the future refresh facade;
retain independent panel failures rather than introducing an all-or-nothing page
query.

Use React request cache only where RSC semantics apply; use explicit
request-owned memoization in Route Handlers. Independently thrown
progress/hard-exclusion failures must degrade the non-authoritative facet
without hiding a valid results page, while any forbidden result still denies the
request.

**Acceptance criteria**

- [ ] Deferred-promise tests prove Strategy text renders while execution detail
      is held, and progress/routes begin after summary even while preparation
      remains pending.
- [ ] Within one request, identical workspace/progress reads execute once;
      different actors, Roles, exact Runs and subsequent requests never share
      cached results.
- [ ] Partial failures, forbidden redirects, stale locks, historical-run
      selection, dialog state and mutation revalidation preserve existing
      behavior.
- [ ] Measured SQL/client counts decrease and critical-path timing improves on
      OPT-1 fixtures; no database handle closes while another consumer still
      uses it and no leaked handles remain.
- [ ] Tests cover rejected progress/hard-exclusion promises as well as returned
      unavailable outcomes, with forbidden never downgraded to a partial
      success.

**Source anchors / ownership**

- [apps/web/src/features/roles/strategy/strategy-slot.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-slot.tsx)
- [apps/web/src/features/roles/strategy/strategy-execution-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-execution-data.ts)
- [apps/web/src/features/roles/strategy/strategy-workspace-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-workspace-data.ts)
- [apps/web/src/features/roles/strategy/strategy-agent-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-agent-data.ts)
- [apps/web/src/features/roles/sourcing-run/sourcing-run-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-run/sourcing-run-data.ts)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-data.ts)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Extend data/slot tests with controlled deferred reads and failure isolation, not
sleep-based timing assertions. Cover actual streaming in production-mode
Playwright, active-member denial and mutation refresh. Run pnpm check and pnpm
test:e2e.

**Risk, rollout and permissions**

React request memoization is not a lifetime manager for database pools. Preserve
active-member authorization on every new request and full command-side checks.
Do not assume database query means add to wall-clock page time.

**Handoff**

Stable server read/projector factories, safe request-key rules, reduced read
counts, streaming evidence and documented contracts for OPT-5/6/7.

### OPT-5 / PRO-224 — Add a compact Sourcing list read while preserving full Review Queue evidence

**Linear ticket:**
[PRO-224](https://linear.app/provena-os/issue/PRO-224/add-a-compact-sourcing-list-read-while-preserving-full-review-queue)

**Outcome:** Stop fetching, parsing and serializing evidence that the Sourcing
list does not render, while keeping complete profile and criterion evidence in
the Review Queue.

**Depends on:** OPT-2, OPT-4. **Owner:** unassigned, Provena team. **Status:**
Backlog. Implement on then-current main after dependencies merge; record exact
base SHA/PR before starting.

**Scope and approach**

Audit list, dialog and review consumers before fixing the compact schema. Today
the list does not use full result.profile, evaluation.criteria or
rankingReasonEvidence; its enriched display uses summary, the first 20 skills
and aggregate developer-platform evidence, not employment/education histories.

Introduce an additive, explicitly versioned compact read from protected SQL
through contracts, repository, application and browser projection. Reuse OPT-2's
identity-first pagination. Include every field actually needed by visible list
content, summaries, sorting, current suppression/reviewability and exact
mutation bindings; omit unused detail at the SQL boundary rather than trimming
only after full payload transport/validation.

Retain the existing full-detail function and loader for the Review Queue and
older web runtimes. Do not silently weaken its strict schema or remove evidence.
Existing list-visible copy/evidence stays present; opening Review continues to
use the protected detailed path. A new lazy detail endpoint is only needed if
the consumer audit identifies an existing in-list interaction that requires
omitted detail.

Validate untrusted compact payloads at the boundary without repeated unnecessary
deep copies. Preserve actor/Role/run scope, stale-version/refusal behavior,
quoted prices, idempotency, and historical selection. No extra enrichment or
provider request is made.

**Acceptance criteria**

- [ ] Field-usage inventory and schema tests prove every existing visible list
      field/control binding is retained and full Review Queue evidence remains
      unchanged.
- [ ] Compact SQL→real mapper→browser contract passes for all result kinds,
      V1/V2 snapshots, partial/Stage-2 failures, suppression, imports, conflicts
      and historical runs.
- [ ] Compact serialized response is at least 60% smaller than the matched
      detailed-list baseline on the representative enriched fixtures, with
      recorded parse/serialization and peak-memory improvement; small/empty
      cases do not regress materially.
- [ ] Old/full reader remains callable by prior compatible runtime; new function
      is active-Member scoped, least-privileged, read-only and ready only once
      its additive migration is present.

**Source anchors / ownership**

- [packages/contracts/src/sourcing-surface.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/contracts/src/sourcing-surface.ts)
- [packages/database/src/sourcing-surface-repository.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/database/src/sourcing-surface-repository.ts)
- [packages/application/src/sourcing-surface.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/packages/application/src/sourcing-surface.ts)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-data.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-data.ts)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-state.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-state.ts)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-view.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-view.ts)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-panel.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-panel.tsx)
- [apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx](<https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx>)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Add compact/full contract separation tests, SQL→mapper integration, list/browser
parity and Review Queue regression coverage. Benchmark response bytes, parse
time and memory on the frozen fixtures. Run pnpm check:foundation, then pnpm
local:setup and pnpm test:e2e; verify old-web/new-DB and new-web/new-DB
compatibility.

**Risk, rollout and permissions**

The existing list and Review Queue share a loader and strict schemas; modifying
that response in place would break consumers. Use additive APIs and retain the
old path through application rollback. Coordinate shared contracts/loaders with
OPT-4 and OPT-6.

**Handoff**

Stable compact DTO/read facade and measured payload reduction for OPT-6;
complete retained full-review path and additive rollout/rollback contract.

### OPT-6 / PRO-225 — Replace whole-page polling with scoped refresh and safe failure recovery

**Linear ticket:**
[PRO-225](https://linear.app/provena-os/issue/PRO-225/replace-whole-page-polling-with-scoped-refresh-and-safe-failure)

**Outcome:** Keep active Sourcing state current without rerendering every panel,
and recover transient results-read failures without repeatedly blanking useful
content or enabling stale actions.

**Depends on:** OPT-4, OPT-5. **Owner:** unassigned, Provena team. **Status:**
Backlog. Implement on then-current main after dependencies merge; record exact
base SHA/PR before starting.

**Scope and approach**

Replace all three recurring router.refresh loops: Run (5s), Strategy generation
(2s, bounded 60 attempts), and Strategy agent (2s, bounded 60 attempts).
Preserve one-shot refreshes where existing actions deliberately do not
revalidate, and avoid duplicating automatic Server Action revalidation.

Add one thin authenticated Node.js read-only GET facade, proposed
/api/roles/[roleId]/sourcing/live, with closed run/results/strategy/conversation
scopes (only results accepts selected run/page/sort) with closed lane/selection
schemas, private no-store responses and server-derived actor identity, composed
from the same protected server read/projector factories as initial rendering. Do
not serialize Server Action functions/React nodes into JSON or accept
client-supplied actor authority. Document the narrow Route Handler read
convention in the architecture guide because current guidance primarily
describes Server Components/Actions.

Define a per-lane refresh/invalidation table before coding: changed
run/progress/selected compact results;
generation/approval/workspace/readiness/Run-preparation changes; agent
conversation/proposal completion; affected history, enrichment, employer facts,
expansion and feedback facets. Invalidate from exact versions/generation/status,
not a progress checksum that omits suppression/enrichment/signal changes. Do not
refetch all nine panels on every tick. If affected sibling facets still use
server-only composition, allow at most one coordinated full-route revalidation
per newly accepted durable job/generation/completion transition, deferred behind
dialog/mutation guards and deduplicated by transition identity. Document exactly
which transitions require it.

Coordinate polls: one page-scoped scheduler with at most one active poll
request, coalescing duplicate scope/selection work across lanes, bounded
retry/backoff with no amplification, existing cadence caps, visibility and
dialog/mutation guards for all lanes, AbortController and epoch/selection
fencing across navigation and actions. Keep explicit historical selection
separate from latest. New run/generation/base-version changes invalidate old
bindings and response epochs.

Recovery: first-load failure shows a localized retry/error state. A classified
transient background failure may retain the same authorized context's last
successful read-only display with an explicit stale/retrying label and all
affected mutation controls disabled. Authorization denial/session loss clears
protected state immediately. Schema/contract/unknown failures remain explicit
and are not silently retried as success. Retry only idempotent reads; never
automatically replay a mutation or provider request. Regenerate/preserve
idempotency keys according to command semantics and do not alter open-dialog
confirmation operands.

On terminal states, perform the bounded final affected-facet refresh and stop
the appropriate loop. Resuming visibility or a successful action obtains current
state before re-enabling stale controls.

Factor current verified-user→active-Member authorization into shared core with
redirecting RSC/action and JSON-route adapters; do not use proxy claims as final
authorization. Response outcomes: 400 invalid bounded selection before product
reads, 401/403 clear protected state and fixed auth navigation, 404 exact
missing scope without substituting latest, 503 content-free unavailable. The
controller must survive an initially unavailable panel so it can recover.
Intentional abort/visibility pause is not logged as a read failure.

Do not stop solely because run.status is completed: automatic enrichment can
reopen work/change completion revision. Define the stop/resume predicate from
durable pending enrichment/evaluation/job state; observe the bounded
handoff/reopen window and prove final enrichment remains visible.

**Acceptance criteria**

- [ ] Steady polling issues zero full-route RSC refreshes and zero full-detail
      result reads; run polling does not reload unrelated
      Strategy/readiness/preparation/chat. Any completion revalidation happens
      once per accepted durable transition, not once per timer.
- [ ] Fake-timer and deferred-network tests cover hidden tabs, open dialogs,
      pending mutations, overlapping lanes, timeout/backoff, abort, reversed
      response order, navigation/selection changes, generation replacement and
      terminal completion.
- [ ] Fault-injected background failures preserve clearly stale read-only
      display only when permitted; recovery replaces it with fresh truth;
      initial errors and unauthorized/schema failures remain explicit and fail
      closed.
- [ ] New current suppression, enrichment/evaluation, route/history,
      proposal/readiness and terminal expansion/feedback changes appear
      correctly; totals and selected historical results are never mixed with
      latest run data.
- [ ] Every refresh authenticates the current Member, validates role/run/query
      scope, returns uncached bounded JSON and creates zero business
      writes/outbox/provider effects; existing mutations still recheck all
      operands.
- [ ] Run completion→automatic enrichment reopening→final completion and an
      initially unavailable panel both recover correctly; intentional aborts
      generate no false failure event.

**Source anchors / ownership**

- [apps/web/src/features/roles/sourcing-run/sourcing-run-panel.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-run/sourcing-run-panel.tsx)
- [apps/web/src/features/roles/strategy/strategy-generation-controls.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-generation-controls.tsx)
- [apps/web/src/features/roles/strategy/strategy-agent-panel.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/strategy-agent-panel.tsx)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-slot.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-slot.tsx)
- [apps/web/src/features/roles/sourcing-results/sourcing-results-panel.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/sourcing-results/sourcing-results-panel.tsx)
- [apps/web/src/features/roles/strategy/sourcing-boundaries.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/strategy/sourcing-boundaries.tsx)
- [apps/web/src/app/api](https://github.com/provena-eng/provena-os/tree/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/app/api)
- [docs/TYPESCRIPT_ARCHITECTURE.md](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/docs/TYPESCRIPT_ARCHITECTURE.md)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Add authenticated Route Handler/schema tests, refresh coordinator state-machine
tests and production Playwright scenarios with controlled read failures and
concurrent lifecycle changes. Assert request counts and no unintended
database/provider effects. Extend sourcing-run/workflow/strategy/auth specs; run
pnpm check and pnpm test:e2e, plus affected integration checks.

**Risk, rollout and permissions**

A results cache must not become authorization or mutation authority. The highest
risks are stale scopes/controls, dropping terminal sibling updates, perpetual
polling and delayed GETs overwriting a newer action. Local deterministic tests
precede any explicitly approved bounded staging observation; no hosted load test
by default.

**Handoff**

Documented lane/facet invalidation matrix, authenticated refresh contract,
fault/recovery evidence, request-count reduction and zero-effect proof for
OPT-8.

### OPT-7 / PRO-226 — Provide immediate and accessible feedback when opening Sourcing

**Linear ticket:**
[PRO-226](https://linear.app/provena-os/issue/PRO-226/provide-immediate-and-accessible-feedback-when-opening-sourcing)

**Outcome:** A Sourcing tab click immediately acknowledges navigation and shows
an appropriate loading state while current authorization and data are resolved.

**Depends on:** OPT-4. **Owner:** unassigned, Provena team. **Status:** Backlog.
Implement on then-current main after dependencies merge; record exact base
SHA/PR before starting.

**Scope and approach**

Use the installed Next version's supported loading/Link pending mechanisms to
add a Sourcing-scoped fallback and tab pending feedback at the right boundary.
Current per-card skeletons are returned only after requireMember, and only
root/workspace filesystem loading boundaries exist.

Keep active-member/session checks intact and preserve already-loaded
shell/header context during sibling navigation. Do not enable unbounded/full
prefetch of the expensive dynamic page just to hide the wait.

Coordinate with OPT-4's independently streaming Strategy execution detail and
existing per-panel boundaries. Preserve exact headings, keyboard navigation,
focus behavior, scroll position on refresh, reduced motion and localized status
announcements. No misleading completion spinner while substantial selected
content is still unavailable; do not announce every poll.

Support direct reload, Overview→Sourcing click, keyboard navigation, slow/failed
authorization, slow individual cards, unavailable data and denied access at
mobile and desktop sizes.

**Acceptance criteria**

- [ ] With deliberately delayed authorization/data, a user receives pending
      feedback on the next interaction render and the appropriate shell/tab/card
      fallback; unauthorized users never see protected content.
- [ ] No duplicate page loads or full-page-prefetch request burst is introduced;
      scoped background polling does not trigger navigation spinners or move
      focus.
- [ ] Screen-reader busy/status messages, keyboard focus, reduced motion and
      responsive layouts pass; errors retain usable retry affordances.
- [ ] Actual content-load timings are reported separately from perceived
      responsiveness; this ticket cannot claim to fix slow SQL.

**Source anchors / ownership**

- [apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx](<https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx>)
- [apps/web/src/features/roles/components/role-workspace-header.tsx](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/features/roles/components/role-workspace-header.tsx)
- [apps/web/src/app/(workspace)/loading.tsx](<https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/src/app/(workspace)/loading.tsx>)
- [apps/web/messages/en.json](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/messages/en.json)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Add pending/navigation and accessibility tests using controlled delays; inspect
mobile/desktop affected states. Run pnpm check and pnpm test:e2e. Follow
installed Next guides and the repository design/localization contracts.

**Risk, rollout and permissions**

Loading feedback must not bypass authentication or mask failures, destabilize
layouts, or cause extra dynamic prefetch work. Coordinate shared message keys
and streaming boundary changes with OPT-4/6.

**Handoff**

Verified loading/pending behavior and navigation request-count evidence for
OPT-8.

### OPT-8 / PRO-227 — Verify Sourcing performance, reliability and safe rollout end to end

**Linear ticket:**
[PRO-227](https://linear.app/provena-os/issue/PRO-227/verify-sourcing-performance-reliability-and-safe-rollout-end-to-end)

**Outcome:** Demonstrate that both slow rendering and intermittent results
failure are addressed under realistic, provider-free load, and produce a
reversible release handoff.

**Depends on:** OPT-2, OPT-3, OPT-5, OPT-6, OPT-7. **Owner:** unassigned,
Provena team. **Status:** Backlog. Implement on then-current main after
dependencies merge; record exact base SHA/PR before starting.

**Scope and approach**

Integrate merged slices on a recorded exact main SHA and replay the frozen OPT-1
matrix through real protected SQL, adapters and a production-mode web build.
Compare before/after p50/p95, first meaningful content, complete selected
results, request counts, response bytes, temp writes, memory and error
classifications. Separate cold starts from warm loads and single-tab from
three-tab concurrency.

Cover exact-current/historical runs, every sort/page, 79/60-enriched,
100/300/500, Stage-1/Stage-2 transitions/failures,
conflicts/suppression/imports, new generation, terminal runs, action refusal,
auth revocation and injected transport/statement/schema failures. Run a
30-minute sustained synthetic three-tab active-state scenario, plus at least 100
repeated successful fixed-selection reads; preserve workload/sample methodology
from OPT-1 and state statistical limitations.

Require zero unexplained result-load failures/OOMs in the acceptance workload,
stable post-idle memory, no lost/out-of-order state, no unsafe stale controls,
no repeated full-route polling and no unintended provider/business effects. If a
defect remains, repair the responsible bounded slice or record a blocking
follow-up; do not declare the project complete because the page is merely
faster.

Report the original historical PRO-219 correlation as attributed only if
evidence actually supports it. A closed logging gap, reproduced failure-path
regression tests and stable acceptance can establish improved behavior without
retroactively proving that particular event's cause.

Prepare mixed-version migration/app order, current schema head/floor, explicit
abort criteria, content-free observability queries and
application/forward-migration rollback steps. Staging deployment, staging
fixture writes/load tests and production changes require separate explicit
approval; when approval is absent, finish the independent local/CI work and
leave the hosted acceptance item explicitly pending; do not mark this
ticket/project Done or claim staging is fixed before the authorized canary is
evidenced.

**Acceptance criteria**

- [ ] All slice functional/safety regressions and required CI lanes pass on the
      integrated head; no weakened validation, larger timeouts, skipped tests or
      synthetic-success fallbacks.
- [ ] Meet the budget manifest agreed in OPT-1 and record matched before/after
      results. If a target is missed, diagnose and revise scope through a
      documented decision rather than silently changing the target.
- [ ] Fault recovery and lifecycle/auth tests prove no stale mutation authority,
      no data cross-scope, no dropped terminal updates and no extra
      provider/outbox intent.
- [ ] Release handoff proves prior-web/new-database compatibility, compact/full
      reader preservation and bounded rollback; hosted measurements are labeled
      pending unless actually authorized and executed.
- [ ] Final incident report distinguishes proven fixes, historical-cause
      uncertainty, measurements and any remaining blockers, and links all
      evidence to PRO-219 and the Optimization plan.

**Source anchors / ownership**

- [apps/web/e2e/sourcing-run.spec.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/e2e/sourcing-run.spec.ts)
- [apps/web/e2e/sourcing-workflow.spec.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/e2e/sourcing-workflow.spec.ts)
- [apps/web/e2e/strategy.spec.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/e2e/strategy.spec.ts)
- [apps/web/e2e/auth.spec.ts](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/apps/web/e2e/auth.spec.ts)
- [scripts/local](https://github.com/provena-eng/provena-os/tree/4de9902aedcd7d17884984e78cea12d7fd7f1816/scripts/local)
- [docs/OPERATIONS_RUNBOOKS.md](https://github.com/provena-eng/provena-os/blob/4de9902aedcd7d17884984e78cea12d7fd7f1816/docs/OPERATIONS_RUNBOOKS.md)
- [Implementation plan](https://linear.app/provena-os/document/sourcing-performance-and-reliability-implementation-plan-4d34af625791)
  — local planning artifact:
  `docs/plans/sourcing-performance-and-reliability.md` (new in this task; not
  present at the source-verification SHA)

Source links identify current implementations and tests; historical migrations
are references, never edited in place. Add new migration/API files where this
scope requires them.

**Validation**

Run pnpm check:foundation (includes pnpm check), then pnpm local:setup and pnpm
test:e2e on a Docker-capable disposable environment. Serialize database
resets/services. Confirm current-head application and Database CI. Execute the
frozen benchmark outside ordinary flaky wall-clock unit assertions; report exact
commands and environment.

**Risk, rollout and permissions**

Performance improvements cannot substitute for safety or causal evidence. Do not
load-test hosted shared environments or release automatically; approvals and
target verification remain separate. Roll back an unsafe web change immediately
via the reviewed compatible release path, not by resetting or dropping stored
product data.

**Handoff**

Integrated validation report, current-head CI links, benchmark results, incident
assessment, approved-or-pending staging canary checklist, release and rollback
runbook.

## Progress

2026-09-15: completed read-only investigation, independent SQL/web planning and
adversarial review; created the plan and Backlog work only. No implementation,
performance improvements or hosted rollout are claimed.
