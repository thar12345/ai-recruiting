# Sourcing read baseline v1 (PRO-220)

The baseline measures the production web build against this worktree's disposable
Supabase stack. It performs no hosted operation. The historical PRO-219 failure
remains **unresolved**: injected failures verify diagnostic coverage, not the cause
of the earlier incident.

## Reproduce

Use Node 24.19.0 and pnpm 11.24.0. Acquire the repository's exclusive local-stack
lease, run `pnpm local:setup`, then run `pnpm benchmark:sourcing smoke`,
`pnpm benchmark:sourcing reliability`, and `pnpm benchmark:sourcing warm`.
Reset with `pnpm local:setup` before each lane: synthetic business history remains after a completed lane. The runner checks local health and absence of real Members before building. The
browser fixture holds the existing local lifecycle lock and verifies ownership.
The benchmark is explicitly excluded from ordinary production Playwright tests.
All provider credentials and execution gates are blank through the existing
provider-free wrapper. Benchmark-specific overrides also blank external Sentry
and OTLP endpoints/headers, including the browser DSN.

Outputs stay under `apps/web/test-results/sourcing-evidence`. Raw server logs,
HTML, screenshots, profiles and traces are not committed. Reviewed JSON evidence
contains numeric observations and synthetic opaque identifiers only. The old
Results SQL definition is a schema-only differential oracle, not a migration.

## Frozen workload

The fixture generator is `apps/web/e2e/sourcing-benchmark-fixture.ts`; its seed is
`provena-opt-1-2026-09-16-v1`. The exact source commit, environment and logical
fixture checksums are retained with measurement results. Regenerated database
identifiers and admission timestamps are intentionally fresh; identities for the
measured instance are retained for same-database differential checks. Profile
source dates, content, cardinalities, ordering and expected business states are
fixed. Capability observations are local synthetic observations made during setup.
Each size owns a fresh capability-fixture scope. Its observation/expiry timestamps
are retained, and the harness refuses a size whose measurement outlives the
unchanged 45-minute proof lifetime; no runtime TTL is extended.

Primary terminal runs contain 79/60 enriched, 100/60, 300/60 and 500/60
candidate identities. This matches the automatic top-K policy. Manual enrichment
can create denser histories, but those are separate payload-stress workloads,
not primary latency cells. This policy-shaped choice was frozen before measurement. V1/V2 search profiles and V2 enriched profiles contain two
current employments, eight past employments and three education entries, with
bounded long descriptions and summaries. Each valid approved V3 Strategy has 16
criteria, two filtered routes, 17 Role Brain items and 10 Company Brain items.
Three original Brain sources are cited; the additional compatibility-review
criteria are grounded in the human change reason. Brain cardinality must not be
mistaken for distinct cited-source cardinality. Strategy validation, readiness,
preparation, selected-run identity, totals and page cardinality are preconditions.

Setup uses the established synthetic owner fixture lane; it does not invoke
providers. It expands the unapproved compatibility version before approval and
before the real Run request, so immutable request/routes, approval hashes and
criterion evidence profiles pin the final Strategy. The fake five-row evidence
seed is then expanded, including its original evaluations' full criteria sets.
As in that established seed, the synthetic owner lane uses replica mode and
opaque candidacy/AI/job references instead of running candidate-creation/provider
workflows. This benchmark validates read contracts and Strategy/Run provenance;
it is not evidence for Review Queue mutation or provider admission.

The separately labelled reliability workload includes active scoring, unchanged
polls (observe two completed responses within a 30-second window and retain their actual arrival times), a terminal transition, a historical selection, all three sorts on both
79-row pages, one duplicate exclusion and one identity conflict in a partial
Run. One near-bound enriched profile has 50 current jobs, 100 past jobs and 50
education entries. It is not included in typical latency percentiles.

## Measurement semantics

For every size, one tab, three tabs on one Role and three distinct Roles run two
repeats of 30 measured reloads and 30 measured Overview-to-Sourcing navigations.
The full 1,440-observation suite has a three-hour execution guard. Each page readiness observation allows 15 seconds so it can observe the unchanged 10-second database deadline plus rendering; this does not change the latency targets or runtime timeout. Each path/repeat has two discarded warmups; all measured failures remain in the
artifact. First meaningful content is the visible current Strategy heading; the complete Results milestone requires the selected page’s rows and totals. A concurrent observation ends when all three tabs satisfy the complete
first-page row count and durable totals. Navigation measurements include the
click-to-render path; reload starts at navigation dispatch (`waitUntil: commit`).
Primary response bytes sum Chromium `Network.loadingFinished.encodedDataLength`
for document/RSC requests initiated in the measured Sourcing window. This is
encoded resource transfer size, including transport overhead, not decoded JSON
size. Overview requests, earlier prefetch and assets are excluded. Decoded body
bytes are retained separately when Chromium permits body capture; an unavailable
capture remains explicit and never becomes a zero-byte response. Transport
completion, failed/cancelled requests and body-capture availability remain distinct.
`completeResponseMs` includes completed response transport; rendered-page success
is asserted independently.
Chromium task, script, layout and style CPU deltas are recorded per tab, with
response time-to-first-byte and download duration. These timings overlap server
serialization, transport and browser work; they do not claim independent CPU
attribution to React or server serialization.

Three separate fresh Node processes provide cold-process samples against warm
Postgres. Their individual times are reported without a cold p95. They are not
cold-database or hosted cold-start measurements.

Backend diagnostics distinguish Auth, pool acquisition, inclusive SQL duration,
strict mapping, application validation and web projection. SQL includes its pool
wait; do not add it to acquisition time. Request counts are progressive in logs.
The harness assigns one header marker per tab navigation, which may issue several
HTTP requests. Retained request totals take each HTTP trace's maximum progressive
SQL/handle count, then sum those request totals under the navigation marker.
Marker-level maxima and counts of actual SQL/handle diagnostic events remain
separate cross-checks; running counters are never summed across stage events.
Missing trace joins remain explicit. Success
sampling is 100% for local/test and server-selected 1/16 for hosted runtimes;
failures are unsampled. Request/loader/trace IDs are log join fields, never metric
labels. The Results loader ID is not serialized to its failure component.

SQL component probes run two warmups then 30 measured calls. Their elapsed times
are owner-client round trips, including result transfer/decoding; retained plan
execution times and web-role statement counters provide separate server evidence.
Nested plans are
captured separately using `auto_explain` in one session in the verified local
container, with parameter logging disabled and timing instrumentation disabled.
Only node kinds, numeric row/loop/buffer/temp counters and timing totals survive
redaction. No global settings or shared statistics are reset. The frozen local web connection uses native `work_mem=4MB` and `jit=on`; this is not staging-equivalent spill/JIT evidence (the dated staging observation was 2184 kB/JIT off). Every matched candidate comparison must use the same recorded settings. Component probes use the owner fixture connection under `provena_migrator`; protected nested plans use the web role and its actual settings. `pg_stat_statements`
deltas report web-role SQL calls/time/temp writes across each measured cell,
including its discarded warmups and intervening Overview navigations. The
request-ID-scoped diagnostic totals separately describe only measured Sourcing
requests; the aggregate cell counters must not be divided into per-read costs.

The test-only Node preload samples RSS, heap, external and ArrayBuffer bytes every
100 ms, together with process high-water RSS and V8 heap limit. Setup, measured
cells and a 30-second idle recovery window are separate. Sampled RSS peaks are a
lower bound between samples; process high-water RSS is cumulative. Concurrent
browser/test processes are not included in the web process memory figures.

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
is silent in backend logs. Returned Auth errors produce forbidden/failure evidence,
never a successful Auth timing.

Pool checkout catches socket failure before Prisma can erase its native code.
A safe error preserves the classification through subsequent application/web
boundaries without duplicate reporting. When no reporter is configured, existing
error behavior is preserved. Optional diagnostics cannot change read admission
or outcome. Strict mapper diagnostics contain only fixed schema-path segments.

Fault cases include a real refused loopback TCP connection through Prisma, a
protected PostgreSQL connection SQLSTATE injection, a timed-out real protected
read and malformed SQL JSON. Browser fault cases require exactly one joined
Results diagnostic and no sensitive sentinel in server logs or browser payload.
Span redaction unit tests remove raw DB attributes and exception text; no hosted
trace exporter is enabled. An injected connection SQLSTATE is labelled separately
from the real TCP refusal and is not presented as a network outage.

The next diagnostic needed for the historical incident is a contemporaneous
`load_sourcing_run_results_page` failure event joined by request, loader and trace
IDs to the deployed revision and runtime termination evidence. Deployment and
hosted telemetry ingestion require separate release approval.

## Frozen optimization budgets

These targets apply to the matched local production-build workload. Baseline
measurements may miss them; downstream acceptance must report every miss, not
change the workload or timeout to manufacture a pass. They are not hosted
resource guarantees. Timing thresholds remain evidence-based acceptance criteria,
not flaky wall-clock CI assertions.

| Measure                                                      | Frozen target                                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Warm complete first-page Results, 79/100, one tab            | p95 ≤2,000 ms                                                                                           |
| Warm complete first-page Results, 500, one tab               | p95 ≤3,000 ms                                                                                           |
| Warm complete first-page Results, three tabs                 | p95 ≤5,000 ms                                                                                           |
| Future targeted status read                                  | p95 ≤1,000 ms                                                                                           |
| Hot protected Results SQL, 79/100                            | p95 ≤500 ms                                                                                             |
| Hot protected Results SQL, 500                               | p95 ≤1,000 ms                                                                                           |
| Results SQL improvement, matched 300/500 workloads           | Aim ≥50% lower p95; no material small-run regression                                                    |
| Compact list response bytes, representative enriched fixture | ≥60% below matching detailed-list response                                                              |
| Web process RSS, typical matrix                              | Peak ≤2 GiB                                                                                             |
| Web process heap, typical matrix                             | Peak ≤75% of recorded V8 heap limit (≥25% headroom)                                                     |
| Idle recovery, last 10 seconds of 30-second idle window      | Median RSS and heap ≤125% of corresponding idle anchor +128 MiB; external bytes ≤125% of anchor +32 MiB |
| Idle stability                                               | Last-10-second median RSS ≤first-10-second median RSS +max(5%,32 MiB)                                   |

The idle anchor is captured after the first warm 79-candidate single-tab cell,
with the browser parked at `about:blank`. Recovery uses the same process after
the full matrix, also parked at `about:blank`; no forced GC is invoked. RSS is
resident process memory, not the heap limit. The local smoke observed V8's
4,496,293,888-byte heap limit; the baseline records and uses the actual value
again rather than overriding Node's memory configuration. The 2 GiB RSS target
is an application budget on this local host, not a claimed OS/container cap.
Near-bound reliability is separate: no unexplained failure/OOM and observed
recovery are required, but typical latency percentiles do not include it.

Deterministic gates remain: at most 50 detailed projections per page after OPT-2,
one identical read per authenticated request key after OPT-4, at most one scoped
poll per page after OPT-6, no recurring full-route/full-detail compact polling,
no leaked clients and zero read-induced business/provider effects. The current
baseline intentionally records the pre-optimization violations of these targets.

## Reuse for differential SQL checks

`pnpm benchmark:sourcing smoke` seeds and reads the 79/60 fixture through the full
path. `pnpm benchmark:sourcing warm` seeds all four sizes. A downstream Playwright
check can import `seedSourcingBenchmark(page, syntheticSession.ids, size)` from
`apps/web/e2e/sourcing-benchmark-seed.ts` inside the existing
`withSourcingRunCapabilityFixture` scope, then call `benchmarkProjection` from
`sourcing-benchmark-evidence.ts` before/after installing its candidate SQL in that
same disposable test. Reuse that live fixture and actor for differential reads:
Auth identities and the synthetic capability connection are deliberately cleaned
up at scope exit. The retained fixture IDs describe the measured instance but do
not grant later authorization. The schema-only Results oracle freezes the old
query independently of later implementations.
