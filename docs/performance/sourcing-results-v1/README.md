# Sourcing Results pagination evidence v1 (PRO-221)

The protected full Results reader now selects at most 50 identities before
constructing profile, evaluation, enrichment, signal and contact-safety JSON.
Whole-run summaries and the public response remain unchanged. At the frozen
300/500-row workloads, paired p95 improved by 65–75% and the candidate used no
temporary blocks. This is local SQL evidence; the complete browser concurrency
matrix and soak remain OPT-8, and no hosted operation was performed.

## Reproduce and provenance

From the repository's exclusive disposable local-stack lease, use Node 24.19.0
and pnpm 11.24.0, run `pnpm local:setup`, then
`pnpm benchmark:sourcing results`. The runner verifies local ownership and an
empty Member roster, builds production web with provider credentials/execution
gates and external telemetry disabled, and seeds the unchanged OPT-1 fixtures.
Each completed size is retained before the next starts. A failed run has
`completed: false` and is not complete acceptance evidence.

The measured source is `ddd2965882c75d754c70f811b704f460dc8e614b`, based on
`8a18ef3e28182799f9d7d2eb704346cb432d9061` (PRO-220, PR #479). Its working-tree
diff was empty and its production build ID was `IcYOY52VuuwT4uVLmD_LY`.
Schema head is `20260916082924`; the effective floor remains `20260908022000`.
The old definition is the retained
[effective SQL oracle](../sourcing-baseline-v1/results-query-oracle.sql), including
its historical wrapper patches. Its SHA-256 is recorded in every cell.

[Results](results.json) retains all 480 measured samples, percentiles, 609
comparison records, state scenario names, fixture checksums and before/after
business-effect counters. [Nested plans](nested-plans.json) retains each
reader's largest nested statement by node count and its outer total. Plans keep
only node kinds and numeric width, row, loop, buffer and sort-space fields.
They contain no expressions, profiles, parameters or regenerated identities.
Both artifacts identify the untouched 18,007,149-byte raw artifact by SHA-256
and local retention path. That local path is not durable shared storage;
rerun the harness if it is unavailable.

All four logical fixture checksums exactly match the frozen
[OPT-1 baseline](../sourcing-baseline-v1/README.md). No baseline file, fixture,
latency target, schema floor or timeout was changed.

## Matched measurements

Both functions run as native `provena_web_login`, with `work_mem=4MB`, `jit=on`,
statement timeout 10 seconds, lock timeout 2 seconds and idle-in-transaction
timeout 10 seconds. The temporary oracle is owned by the same migrator role as
the live function. Session-local `track_functions=all` is additional, symmetric
measurement instrumentation for both readers: it proves actual helper-call
bounds and its overhead is included in the paired samples. It is distinct from
the captured native web settings. Each size has two repeats of 30 samples per
reader, two discarded warmups per repeat, and alternating reader order. Timing covers the
protected SQL round trip and driver JSON decoding, excluding byte-count
serialization. Every timed request is first-page/fit; all sorts and page
boundaries are checked separately. State variations run after timing and are
rolled back. Nested plans are captured separately with timing instrumentation
disabled; their buffer counters are not added to latency samples.

| Run rows | Oracle p95, repeats 1 / 2 | Candidate p95, repeats 1 / 2 | Improvement, repeats 1 / 2 | Identical page JSON bytes |
| -------- | ------------------------- | ---------------------------- | -------------------------- | ------------------------- |
| 79       | 298.3 / 301.7 ms          | 227.3 / 221.1 ms             | 23.8% / 26.7%              | 5,184,009                 |
| 100      | 303.6 / 318.4 ms          | 201.5 / 229.8 ms             | 33.6% / 27.8%              | 3,936,107                 |
| 300      | 482.7 / 466.5 ms          | 167.1 / 158.5 ms             | 65.4% / 66.0%              | 3,268,146                 |
| 500      | 606.5 / 642.5 ms          | 168.8 / 164.0 ms             | 72.2% / 74.5%              | 3,268,147                 |

The scalar whole-run sort has planned width 160 and uses 31/33/50/68 KB at the
four sizes, with no temporary blocks. Detail helper call deltas equal the
selected candidate count and never exceed 50. Whole-run profile materialization
is absent. Payload contents and byte counts are identical to the oracle; this
change does not claim the compact transport reduction assigned to OPT-5.

| Run rows | Oracle temp blocks read / written | Candidate temp blocks read / written |
| -------- | --------------------------------- | ------------------------------------ |
| 79       | 3,843 / 4,049                     | 683 / 684                            |
| 100      | 3,911 / 4,426                     | 518 / 518                            |
| 300      | 6,971 / 9,131                     | 0 / 0                                |
| 500      | 10,434 / 14,349                   | 0 / 0                                |

A block is 8,192 bytes. The remaining 79/100 spill belongs to the final
**50-row page JSON ordering**, whose enriched first-page payload is larger than
at 300/500. It is bounded by the selected page; there is no scalar or whole-run
profile spill. The 300/500 no-spill target passes, but this is not a claim that
every possible full-detail page fits in 4 MB.

A separate temporary, rolled-back experiment moved detail construction above a
sorted base-field subquery, leaving only the aggregate at the outer level. It
removed the smaller-page spill and preserved JSON in its exploratory matrix,
but required replacing the separate candidate/conflict branches with guarded
left joins and about forty field aliases. Its one 30-pair repeat had slightly
higher p95 at 300/500 (6.9%/1.8%). It was not adopted; none of those exploratory
samples replace the clean committed four-size evidence above.

## Equivalence and the frozen tail-rank limitation

The harness compares complete JSONB, then passes both actual SQL readers
through the unchanged strict repository mapper. It covers all three sorts,
every page boundary, out-of-range pages, explicit/latest/historical selection,
empty/no-run/not-found/forbidden outcomes, revoked membership, all supported
profile and GitHub states, both evaluation stages, suppression independent of
eligibility, recent-contact tokens, imports, identity conflicts and route
release evidence. The 53 rolled-back state scenarios include stage fallback and
replacement exhaustion; whole-run medians remain independently calculated.
For each successful candidate projection, transaction-local function counters
prove evaluation/enrichment helper calls equal the selected candidate count.
The ordinary pgTAP suite also checks this bound across all sorts and partial or
empty pages independently of the benchmark.

The unchanged frozen 500-row generator assigns nineteen tail ranks 501–519,
although the strict public mapper accepts at most 500. OPT-1 only rendered its
first page. Three frozen tail-page comparisons therefore prove identical raw
JSON and identical strict-mapper rejection (`mapping/schema_validation`), rather
than claiming valid mapped rows. The fixture and its timed workload are kept
unchanged. A separate untimed savepoint normalizes ranks to 1–500, preserving
rank order, and proves valid mapper equality and the detail bound for all
three sorts on pages 1–11 and the maximum out-of-range page. That variation is
rolled back before plan capture and browser rendering.

Before/after job, outbox, provider-attempt, campaign and message counts match in
every size. Synthetic fixture setup is outside the measured read footprint.
No provider execution was enabled.

## Compatibility and validation

The forward migration preserves the signature, schemaVersion, strict keys,
authorization, ACLs, empty search path and STABLE snapshot. The old full reader
contract remains available to prior runtimes and the Review Queue.

`pnpm check:foundation` completed its stages across the initial invocation and
an unchanged failed-gate retry plus the exact remaining chain. The initial
invocation passed `pnpm check`, all 134 pgTAP files (5,615 assertions) and the
preceding concurrency gates, then stopped at the Sourcing surface topology
preflight before its SQL scenarios. Read-only diagnostics confirmed the owned
local target was ready; `pnpm test:sourcing-surface-foundation` passed unchanged.
The exact remaining drift, setup, Sending observation concurrency, backup smoke,
setup, integration and enrollment-control concurrency sequence passed. The
original transient preflight subcause was not retained; no guard or timeout was
changed.

[New-web/new-schema browser evidence](browser-validation.json) distinguishes the
first production lane from its rerun. The initial production lane had 196 passes,
four existing campaign-release skips and two Strategy failures. Retained step
timestamps align with host maintenance sleeps of 965 and 969 seconds; each
failed immediately after waking. The exact unchanged cases passed separately
in 11.0 and 3.7 seconds with command-scoped sleep prevention. The original lane
is not described as wholly green. Development (1 test), Publish (12) and
provider-free Sending admission (1) then passed. The real 300-profile Sourcing
workflow and full Results/Review Queue journey passed in the initial lane.

[Prior-web/new-schema evidence](prior-runtime.json) records an isolated archive
of exact source `f949a67ebaac32027704f9301802a3b0843ea38e`, with all 2,578
tracked files verified against Git before and after its production build.
`pnpm install --offline --frozen-lockfile` and `pnpm build:test` produced build
`M93tX3rTwxLvXyp_3hlE7` under Node 24.19.0/pnpm 11.24.0 and explicit synthetic
local, provider-free configuration. Its compiled maximum remains
`20260915070000`; the existing compatibility evaluator accepts current schema
`20260916082924` with floor `20260908022000`.

The unchanged `sourcing-run.spec.ts` Results/full Review Queue journey passed
against that old production server in 26.8 seconds (36.0-second suite). The
server used only the PRO-221 disposable database and Auth endpoints, with its
working directory and Next executable fixed to the isolated copy. The retained
PRO-220 worktree, build and stack were untouched. Reproduction requires an
isolated archive of that exact old SHA, the recorded build environment, and the
current browser suite configured to start that prior build against the newly
migrated owned stack. No provider credentials or execution gates were enabled.

The second commit retains this evidence; the third repairs an unrelated expired
Sending webhook integration fixture found by Database CI. Its fixed receipt time
of `2026-09-09T12:00:01Z` yielded a dedupe expiry of September 16 at 12:00:01 UTC,
while `created_at` defaults to the database clock. CI after that boundary failed
the existing expiry constraint and surfaced HTTP 503 instead of 202. One current
clock anchor now preserves every event/lease offset in that test. The existing
202 acceptance assertion remains unchanged and guards the real integration path.
[Fixture repair evidence](webhook-fixture-validation.json) records the exact
rolled-back SQL failure (`23514`, `webhook_dedupe_keys_expiry_check`), current-clock
acceptance, the unchanged old fixture's HTTP 503 reproduction, and the repaired
real integration passing under the same 60-second guard. The guarded runner
restored and hash-verified the repair in `finally`. Fresh `pnpm check`, clean
`pnpm local:setup`, full `pnpm test:integration` (including the 3.9-minute
300-profile browser journey) and `pnpm test:enrollment-control-concurrency` all
passed after the repair. The original-head CI workflow passed; the Database
workflow failed at the diagnosed fixture before the repair. Both workflows are
required again on the new head. Production SQL, frozen benchmark fixtures and
the measurement harness remain exactly the measured `ddd29658` source.
