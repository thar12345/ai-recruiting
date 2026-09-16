# Sourcing read baseline v1 (PRO-220)

The baseline measures the production web build against this worktree's
disposable Supabase stack. It performs no hosted operation. The historical
PRO-219 failure remains **unresolved**: injected failures verify diagnostic
coverage, not the cause of the earlier incident.

## Reproduce

Use Node 24.19.0 and pnpm 11.24.0. Acquire the repository's exclusive
local-stack lease, run `pnpm local:setup`, then run
`pnpm benchmark:sourcing smoke`, `pnpm benchmark:sourcing reliability`, and
`pnpm benchmark:sourcing warm`. Reset with `pnpm local:setup` before each lane:
synthetic business history remains after a completed lane. The runner checks
local health and absence of real Members before building. The browser fixture
holds the existing local lifecycle lock and verifies ownership. The benchmark is
explicitly excluded from ordinary production Playwright tests. All provider
credentials and execution gates are blank through the existing provider-free
wrapper. Benchmark-specific overrides also blank external Sentry and OTLP
endpoints/headers, including the browser DSN.

Outputs stay under `apps/web/test-results/sourcing-evidence`. Raw server logs,
HTML, screenshots, profiles and traces are not committed. Reviewed JSON evidence
contains numeric aggregates without regenerated actor, Role, Run, request or
trace identifiers. Untouched raw JSON is retained locally under
`/tmp/provena-optimization-execution/pro-220-evidence/`; each compact artifact
records its exact SHA-256, byte size and retention path. This local path is not
durable shared storage. Reproduce the harness if it is no longer available. The
old Results SQL definition is a schema-only differential oracle, not a
migration.

## Frozen workload

The fixture generator is `apps/web/e2e/sourcing-benchmark-fixture.ts`; its seed
is `provena-opt-1-2026-09-16-v1`. The exact source commit, environment and
logical fixture checksums are retained with measurement results. Regenerated
database identifiers and admission timestamps are intentionally fresh;
identities for the measured instance remain only in the local raw artifact for
same-database differential checks. Profile source dates, content, cardinalities,
ordering and expected business states are fixed. Capability observations are
local synthetic observations made during setup. Each size owns a fresh
capability-fixture scope. Its observation/expiry timestamps are retained, and
the harness refuses a size whose measurement outlives the unchanged 45-minute
proof lifetime; no runtime TTL is extended.

Primary terminal runs contain 79/60 enriched, 100/60, 300/60 and 500/60
candidate identities. This matches the automatic top-K policy. Manual enrichment
can create denser histories, but those are separate payload-stress workloads,
not primary latency cells. This policy-shaped choice was frozen before
measurement. V1/V2 search profiles and V2 enriched profiles contain two current
employments, eight past employments and three education entries, with bounded
long descriptions and summaries. Each valid approved V3 Strategy has 16
criteria, two filtered routes, 17 Role Brain items and 10 Company Brain items.
Three original Brain sources are cited; the additional compatibility-review
criteria are grounded in the human change reason. Brain cardinality must not be
mistaken for distinct cited-source cardinality. Strategy validation, readiness,
preparation, selected-run identity, totals and page cardinality are
preconditions.

Setup uses the established synthetic owner fixture lane; it does not invoke
providers. It expands the unapproved compatibility version before approval and
before the real Run request, so immutable request/routes, approval hashes and
criterion evidence profiles pin the final Strategy. The fake five-row evidence
seed is then expanded, including its original evaluations' full criteria sets.
As in that established seed, the synthetic owner lane uses replica mode and
opaque candidacy/AI/job references instead of running
candidate-creation/provider workflows. This benchmark validates read contracts
and Strategy/Run provenance; it is not evidence for Review Queue mutation or
provider admission.

The separately labelled reliability workload includes active scoring, unchanged
polls (observe two completed responses within a 30-second window and retain
their actual arrival times), a terminal transition, a historical selection, all
three sorts on both 79-row pages, one duplicate exclusion and one identity
conflict in a partial Run. One near-bound enriched profile has 50 current jobs,
100 past jobs and 50 education entries. It is not included in typical latency
percentiles.

## Measurement semantics

For every size, one tab, three tabs on one Role and three distinct Roles run two
repeats of 30 measured reloads and 30 measured Overview-to-Sourcing navigations.
The full 1,440-observation suite has a three-hour execution guard. Each page
readiness observation allows 15 seconds so it can observe the unchanged
10-second database deadline plus rendering; this does not change the latency
targets or runtime timeout. Each path/repeat has two discarded warmups; all
measured failures remain in the artifact. First meaningful content is the
visible current Strategy heading; the complete Results milestone requires the
selected page’s rows and totals. A concurrent observation ends when all three
tabs satisfy the complete first-page row count and durable totals. Navigation
measurements include the click-to-render path; reload starts at navigation
dispatch (`waitUntil: commit`). Primary response bytes sum Chromium
`Network.loadingFinished.encodedDataLength` for document/RSC requests initiated
in the measured Sourcing window. This is encoded resource transfer size,
including transport overhead, not decoded JSON size. Overview requests, earlier
prefetch and assets are excluded. Decoded body bytes are retained separately
when Chromium permits body capture; an unavailable capture remains explicit and
never becomes a zero-byte response. Transport completion, failed/cancelled
requests and body-capture availability remain distinct. `completeResponseMs`
includes completed response transport; rendered-page success is asserted
independently. Chromium task, script, layout and style CPU deltas are recorded
per tab, with response time-to-first-byte and download duration. These timings
overlap server serialization, transport and browser work; they do not claim
independent CPU attribution to React or server serialization.

Three separate fresh Node processes provide cold-process samples against warm
Postgres. Their individual times are reported without a cold p95. They are not
cold-database or hosted cold-start measurements.

Backend diagnostics distinguish Auth, pool acquisition, inclusive SQL duration,
strict mapping, application validation and web projection. SQL includes its pool
wait; do not add it to acquisition time. Request counts are progressive in logs.
The harness assigns one header marker per tab navigation, which may issue
several HTTP requests. Retained request totals take each HTTP trace's maximum
progressive SQL/handle count, then sum those request totals under the navigation
marker. Marker-level maxima and counts of actual SQL/handle diagnostic events
remain separate cross-checks; running counters are never summed across stage
events. Missing trace joins remain explicit. Success sampling is 100% for
local/test and server-selected 1/16 for hosted runtimes; failures are unsampled.
Request/loader/trace IDs are log join fields, never metric labels. The Results
loader ID is not serialized to its failure component.

SQL component probes run two warmups then 30 measured calls. Their elapsed times
are owner-client round trips, including result transfer/decoding; retained plan
execution times and web-role statement counters provide separate server
evidence. Nested plans are captured separately using `auto_explain` in one
session in the verified local container, with parameter logging disabled and
timing instrumentation disabled. Only node kinds, numeric row/loop/buffer/temp
counters and timing totals survive redaction. No global settings or shared
statistics are reset. The frozen local web connection uses native `work_mem=4MB`
and `jit=on`; this is not staging-equivalent spill/JIT evidence (the dated
staging observation was 2184 kB/JIT off). Every matched candidate comparison
must use the same recorded settings. Component probes use the owner fixture
connection under `provena_migrator`; protected nested plans use the web role and
its actual settings. `pg_stat_statements` deltas report web-role SQL
calls/time/temp writes across each measured cell, including its discarded
warmups and intervening Overview navigations. The request-ID-scoped diagnostic
totals separately describe only measured Sourcing requests; the aggregate cell
counters must not be divided into per-read costs.

The test-only Node preload samples RSS, heap, external and ArrayBuffer bytes
every 100 ms, together with process high-water RSS and V8 heap limit. Setup,
measured cells and a 30-second idle recovery window are separate. Sampled RSS
peaks are a lower bound between samples; process high-water RSS is cumulative.
Concurrent browser/test processes are not included in the web process memory
figures.

Every measured read window snapshots job, outbox, provider-attempt, provider-
campaign and message counts before and after. Fixture setup and deliberate
lifecycle transitions are outside those windows. The benchmark does not retry a
failed measured read as a successful sample.

## Diagnostic contract and fault evidence

The framework-free application reporter emits a closed category/code, operation,
stage, elapsed milliseconds and outcome. PostgreSQL `57014` alone means query
cancellation. Only the exact driver statement-timeout signal identifies a
statement timeout; an exact driver read-deadline signal is separately labelled
`read_timeout`. Intentional AbortError is `cancelled` in the reporting port and
is silent in backend logs. Returned Auth errors produce forbidden/failure
evidence, never a successful Auth timing.

Pool checkout catches socket failure before Prisma can erase its native code. A
safe error preserves the classification through subsequent application/web
boundaries without duplicate reporting. When no reporter is configured, existing
error behavior is preserved. Optional diagnostics cannot change read admission
or outcome. Strict mapper diagnostics contain only fixed schema-path segments.

Fault cases include a real refused loopback TCP connection through Prisma, a
protected PostgreSQL connection SQLSTATE injection, a timed-out real protected
read and malformed SQL JSON. Browser fault cases require exactly one joined
Results diagnostic and no sensitive sentinel in server logs or browser payload.
Span redaction unit tests remove raw DB attributes and exception text; no hosted
trace exporter is enabled. An injected connection SQLSTATE is labelled
separately from the real TCP refusal and is not presented as a network outage.

The next diagnostic needed for the historical incident is a contemporaneous
`load_sourcing_run_results_page` failure event joined by request, loader and
trace IDs to the deployed revision and runtime termination evidence. Deployment
and hosted telemetry ingestion require separate release approval.

## Frozen optimization budgets

These targets apply to the matched local production-build workload. Baseline
measurements may miss them; downstream acceptance must report every miss, not
change the workload or timeout to manufacture a pass. They are not hosted
resource guarantees. Timing thresholds remain evidence-based acceptance
criteria, not flaky wall-clock CI assertions.

| Measure                                                      | Frozen target                                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Warm complete first-page Results, 79/100, one tab            | p95 ≤2,000 ms                                                                                           |
| Warm complete first-page Results, 500, one tab               | p95 ≤3,000 ms                                                                                           |
| Warm complete first-page Results, three tabs                 | p95 ≤5,000 ms                                                                                           |
| Future targeted status read                                  | p95 ≤1,000 ms                                                                                           |
| Hot protected Results SQL, 79/100                            | p95 ≤500 ms                                                                                             |
| Hot protected Results SQL, 500                               | p95 ≤1,000 ms                                                                                           |
| Hot protected readiness/preparation SQL, all sizes           | p95 ≤500 ms                                                                                             |
| Results SQL improvement, matched 300/500 workloads           | Aim ≥50% lower p95; no material small-run regression                                                    |
| Compact list response bytes, representative enriched fixture | ≥60% below matching detailed-list response                                                              |
| Web process RSS, typical matrix                              | Peak ≤2 GiB                                                                                             |
| Web process heap, typical matrix                             | Peak ≤75% of recorded V8 heap limit (≥25% headroom)                                                     |
| Idle recovery, last 10 seconds of 30-second idle window      | Median RSS and heap ≤125% of corresponding idle anchor +128 MiB; external bytes ≤125% of anchor +32 MiB |
| Idle stability                                               | Last-10-second median RSS ≤first-10-second median RSS +max(5%,32 MiB)                                   |

Before reviewing component results, the generic plan target “Hot protected SQL”
was explicitly interpreted to cover Results, readiness and preparation. The
500-candidate Results relaxation does not apply to unchanged Strategy inputs.
Warm usability uses rendered rows (`elapsedMs`); completed response transport
remains separate. No absolute single-tab 300-candidate target was invented.

The idle anchor is captured after the first warm 79-candidate single-tab cell,
with the browser parked at `about:blank`. Recovery uses the same process after
the full matrix, also parked at `about:blank`; no forced GC is invoked. RSS is
resident process memory, not the heap limit. The local smoke observed V8's
4,496,293,888-byte heap limit; the baseline records and uses the actual value
again rather than overriding Node's memory configuration. The 2 GiB RSS target
is an application budget on this local host, not a claimed OS/container cap.
Near-bound reliability is separate: no unexplained failure/OOM and observed
recovery are required, but typical latency percentiles do not include it.

Deterministic gates remain: at most 50 detailed projections per page after
OPT-2, one identical read per authenticated request key after OPT-4, at most one
scoped poll per page after OPT-6, no recurring full-route/full-detail compact
polling, no leaked clients and zero read-induced business/provider effects. The
current baseline intentionally records the pre-optimization violations of these
targets.

## Reuse for differential SQL checks

`pnpm benchmark:sourcing smoke` seeds and reads the 79/60 fixture through the
full path. `pnpm benchmark:sourcing warm` seeds all four sizes. A downstream
Playwright check can import
`seedSourcingBenchmark(page, syntheticSession.ids, size)` from
`apps/web/e2e/sourcing-benchmark-seed.ts` inside the existing
`withSourcingRunCapabilityFixture` scope, then call `benchmarkProjection` from
`sourcing-benchmark-evidence.ts` before/after installing its candidate SQL in
that same disposable test. Reuse that live fixture and actor for differential
reads: Auth identities and the synthetic capability connection are deliberately
cleaned up at scope exit. The local raw fixture IDs describe the measured
instance but do not grant later authorization; committed aggregates omit them.
The schema-only Results oracle freezes the old query independently of later
implementations.

## Frozen capture and results

Captured on September 16, 2026, 03:52:57–06:05:25 UTC (132.46 minutes), from
clean source `e6c8e2c5bb0d39a16dbcf49684e79b2cf0dd99a5`, built on implementation
base `fa0029ecb43657ca1f09267a287453b001331615`. The empty source-diff SHA-256
is recorded in each artifact. This is the instrumentation/fixture baseline
before any optimization, not evidence that the performance targets are already
met. **Baseline misses are evidence for successor tickets, not a PRO-220
failure.**

- [Baseline aggregates](baseline.json): exact
  source/build/schema/settings/hardware, four logical fixture checksums, 48 warm
  groups, 56 component groups, browser transfer/CPU aggregates, 21 diagnostic
  stage groups, request counts, cold samples, all read-effect snapshots and 18
  memory windows.
- [Reliability evidence](reliability.json): three joined fault cases, real TCP
  refusal, unchanged active polls, terminal transition, historical selection,
  all sort/page combinations, partial results and separate near-bound stress.
- [Smoke evidence](smoke.json): valid fixture and full protected-render
  preconditions.
- [Numeric nested plans](nested-plans.json): each size's first tree with the
  largest node count, plus the total captured plan count and root-node
  distribution. This structural selection preserves the materializing Results
  plan without thousands of repeated helper plans; the raw artifact hash binds
  the complete capture.
- [Results query oracle](results-query-oracle.sql): effective pre-optimization
  `pg_get_functiondef`, retained as schema text for independent differential
  checks.

The web build used Node 24.19.0, pnpm 11.24.0 and Chromium 151.0.7922.34 on an
8-core Apple M1 Pro with 16 GiB host memory. PostgreSQL was 17.6; actual schema
head was `20260915070000`, compatibility floor `20260908022000`. Web sessions
used `provena_web_login`, `work_mem=4MB`, JIT on, 10-second statement and
2-second lock timeouts. Docker exposed 10 CPUs and 10,418,851,840 memory bytes.
These are local settings, not an assertion about staging capacity or query
plans.

All 1,440 warm observations completed; `baseline.json` records
`coverage.failures = 0`. None were retried or discarded as failures. Each cell
below has two repeats of 30 observations per path. The three-tab observation
ends at the slowest tab's asserted complete page. Numbers are rendered Results
p95 milliseconds, rounded only in this table; JSON retains full precision.

| Candidates/enriched | Concurrency           | Reload repeat 1 / 2 | Navigation repeat 1 / 2 |
| ------------------- | --------------------- | ------------------- | ----------------------- |
| 79/60               | One tab               | 2,276 / 1,901       | 2,841 / 2,432           |
| 79/60               | Three, same Role      | 6,239 / 6,088       | 7,208 / 5,605           |
| 79/60               | Three, distinct Roles | 6,069 / 5,953       | 6,084 / 5,737           |
| 100/60              | One tab               | 1,983 / 2,202       | 2,345 / 2,127           |
| 100/60              | Three, same Role      | 6,006 / 6,016       | 5,210 / 5,648           |
| 100/60              | Three, distinct Roles | 5,903 / 6,207       | 5,250 / 5,298           |
| 300/60              | One tab               | 2,336 / 2,394       | 2,383 / 2,419           |
| 300/60              | Three, same Role      | 6,223 / 6,173       | 5,146 / 5,178           |
| 300/60              | Three, distinct Roles | 6,884 / 6,335       | 5,130 / 5,151           |
| 500/60              | One tab               | 2,406 / 2,460       | 2,466 / 2,456           |
| 500/60              | Three, same Role      | 6,609 / 6,402       | 5,252 / 5,807           |
| 500/60              | Three, distinct Roles | 6,405 / 6,318       | 5,542 / 5,591           |

Six of eight 79/100 one-tab groups missed 2 seconds. All four 500 one-tab groups
met 3 seconds. All 32 three-tab groups missed 5 seconds (range 5,130–7,208 ms).
The 300 one-tab values are recorded without an invented absolute budget. The
three separate cold-process observations were 2,997, 2,365 and 2,928 ms against
warm PostgreSQL; three samples do not establish a cold p95.

| Owner-client component p95, ms | 79     | 100    | 300    | 500    |
| ------------------------------ | ------ | ------ | ------ | ------ |
| Results                        | 327.01 | 311.39 | 456.24 | 622.73 |
| Readiness                      | 22.47  | 21.93  | 24.16  | 20.74  |
| Preparation                    | 23.21  | 19.79  | 19.54  | 21.23  |

All applicable absolute protected-component targets passed. The Results response
was 5,184,009 bytes at 79 and 3,268,095 bytes at 500; first-page enrichment mix
changes with size, so compare each candidate against its matching fixture rather
than treating cross-size bytes as an optimization. The fixture's 101,562-byte
`representativeBasePlusEnrichedProfileBytes` is the sum of two representative
profile documents, not total stored Run payload. Mixed-matrix web Results SQL
p95 was 3,327.61 ms and acquisition p95 was 2,278.59 ms; inclusive SQL timing
already includes acquisition. These pooled stages cannot establish an isolated
React/serialization bottleneck or be added into page duration.

There were 3,360 measured tab-navigation markers and 3,360 joined HTTP
diagnostic traces, with zero unjoined events or progressive-counter/event
mismatches. Reload used 21 SQL calls/12 handles per tab; navigation used 19/11.
Per-trace maxima sum to 67,200 SQL events and 38,640 handle events. Network
evidence records 3,446 completed and 3,575 cancelled streams, zero failed
streams; cancelled streams have unavailable bodies and are never counted as
completed reads. The logical rendered assertions, transport completion and
body-capture availability remain distinct. All 16 component/browser read-effect
windows were unchanged; provider attempts, provider campaigns and messages
stayed zero. All four size windows remained within their unchanged capability
lifetime.

Typical web-process peak RSS was **2,471,182,336 bytes (2.30 GiB)**, exceeding
the 2 GiB target. Peak heap was 2,962,447,176 bytes against the
4,496,293,888-byte V8 limit, leaving **34.11% headroom**, which passed. After 30
seconds idle, last-ten- second median RSS was 323,895,296 bytes and heap was
2,271,242,008 bytes, both within their anchor-relative recovery budgets.
External memory was **241,626,115 bytes**, exceeding its **196,863,947-byte**
recovery limit. Idle RSS stability passed. Falling resident memory does not
prove heap was released: the final heap remained about 2.12 GiB. On macOS
resident RSS can fall below V8 heap-used accounting after compression or paging.
Both readings are retained directly; heap-used is not necessarily a subset of
current resident RSS. Neither this capture nor its recovery rules prove absence
of a leak. Sampling counts and setup windows are retained separately; no forced
GC was used.

The reliability lane observed two completed unchanged polls plus four cancelled
streams before its deliberate terminal transition, then two completed transition
responses and no additional response during the final seven-second observation.
The near-bound profile was 2,271,817 bytes and rendered in 1,880 ms without
failure; it remains excluded from primary percentiles. Its separate post-idle
window retains the measured stress recovery rather than implying a typical
budget pass. Faults produced exactly one joined Results failure each: injected
SQLSTATE 08006, malformed projection, and a real read deadline at 10,088.93 ms.
A separate real loopback refusal retained `ECONNREFUSED`. Historical PRO-219
attribution remains unresolved.

## Validation record

All commands used the pinned runtime and the verified disposable local stack.

| Command                                                                          | Result                                                                                                                 |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `pnpm check:foundation`                                                          | Passed, including `pnpm check`, 133 pgTAP files / 5,524 assertions, concurrency/recovery and integration browser lanes |
| `pnpm local:setup` then `pnpm test:e2e`                                          | Passed: 198 production tests plus 4 existing skips, 1 development, 12 Publish and 1 sending-release test               |
| Focused diagnostics/repository/Auth/redaction unit suites                        | Passed: application 11, database 55, web 26 tests                                                                      |
| Focused benchmark request-aggregation unit test; web type/lint/dependency checks | Passed after the final harness-only counting correction                                                                |
| `pnpm local:setup` then `pnpm benchmark:sourcing smoke`                          | Passed on frozen source, 38.7 seconds total                                                                            |
| `pnpm local:setup` then `pnpm benchmark:sourcing reliability`                    | Passed on frozen source, 1.9 minutes total                                                                             |
| `pnpm local:setup` then `pnpm benchmark:sourcing warm`                           | Passed on frozen source, 2.2 hours total                                                                               |

The first PR CI run on `fa2cf718` passed all 198 production, one development and
12 Publish tests, then timed out before the sending-release test started. Its
unchanged configuration ran a fresh production build inside Playwright's
120-second server-start budget. The sending-release package command now
completes its provider-free build before starting Playwright, matching the
existing production suite. The shared startup timeout, runtime-only admission
flag and browser assertions are unchanged. This test-lifecycle repair does not
change the frozen benchmark workload or measurements.

The repaired `pnpm --filter @provena/web test:e2e:sending-release` passed after
a fresh provider-free build (one test, 9.8-second browser phase).
`node --import tsx --test scripts/test/provider-free-environment.test.ts` passed
all four contract/isolation tests; targeted ESLint, script/web typechecks,
dependency checks and repository formatting passed.

A subsequent CI run exposed two stale command expectations in the existing
sending-release browser contract. Both now assert the reviewed build-before-
Playwright sequence, and the contract also pins the unchanged 120-second startup
budget. The sending-release/Publish contract files passed all five tests, and
the provider-free script file passed all four. A repository search found no
remaining old sending-release command expectations; web lint/typechecks and
formatting passed after the correction.

An earlier foundation attempt stopped on formatting and passed after correction.
Pre-freeze harness failures during fixture/configuration development were
repaired before these clean-source captures; they are not suppressed measured
samples. Full correctness gates preceded the final harness-only request-count
correction; its focused test and web checks passed afterward. The retained lanes
all used the same final source SHA. Exact final-PR CI and Database results are
linked from the PR and Linear delivery record.

Reviewed artifacts contain no regenerated UUIDs, raw request/trace identifiers,
sensitive sentinel, profile content, contact values, Strategy text, SQL
parameters or unfiltered error objects. The reliability test asserts sentinel
absence in backend logs and browser error HTML and absence of loader IDs from
the HTML; span-redaction unit tests cover trace attributes. Metrics acquire no
new identifier labels. External exporters remain disabled, so this is local
coverage, not proof of hosted ingestion. Raw JSON hashes preserve auditability
without committing raw logs, profiles, screenshots or the complete
19,792,941-byte sample file.
