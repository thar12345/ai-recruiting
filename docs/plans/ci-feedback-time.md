# Ten-minute CI feedback implementation plan

| Field                    | Value                                                            |
| ------------------------ | ---------------------------------------------------------------- |
| Status                   | `Active` — implementation prepared; runner validation pending    |
| Owner                    | Provena engineering; implementation owner to be assigned         |
| Tracking                 | This CI performance investigation; no issue or PR created        |
| Target                   | Approximately ten-minute PR and main validation                  |
| Target branch            | `main`                                                           |
| Verified repository base | `c35f656c30e200a4b7bd23663708c72c88fe53dd`                       |
| Last verified            | 2026-09-25                                                       |
| Review cadence           | After each implementation slice and after 20 representative runs |

## Outcome

Replace exhaustive validation on every change with a small, explicit blocking
suite, while retaining the full regression suite on a nightly schedule and for
manual runs. The user explicitly accepts reduced pre-merge coverage to shorten
feedback. Implementation in the isolated `ci/fast-feedback` branch changes CI and release
workflow ordering; no hosted settings or runtime gates have been changed.

The primary target is **8–10 minutes for PR and main validation**. With the
current sequential release workflow, that implies approximately **15–18 minutes
from merge to staging**, excluding operator delays and retries. A separate
release-preparation slice targets **10–13 minutes from merge to staging** by
overlapping build preparation with validation. Ten minutes end to end is a
stretch target, not a measured result. Production timing is unverified: the
production workflow query returned no runs.

### Success measures

- Across 20 representative successful runs, median PR/main validation is at most
  ten minutes; report p90, cold-cache performance, queue time, and retries
  separately. Aim for p90 below twelve minutes.
- Documentation-only changes finish in about one to two minutes.
- The required `Verify` check reflects every selected blocking job and fails
  for a failed, canceled, or unexpectedly missing job.
- Nightly regression covers the suites removed from the blocking path. Failures
  remain visible and have a named engineering owner; they are not converted to
  success with `continue-on-error`.
- A reduction in timing must come from reduced scope, deduplication, or isolation,
  not weaker assertions or silently omitted selected tests.

## Current evidence

Read-only GitHub Actions API inspection covered the latest 45 runs, detailed
steps for five successful CI runs, three Database runs, and the latest successful
staging run. Two CI job logs supplied internal command and browser-suite timing.
These are recent samples, not a long-term percentile study.

| Observed measurement                   | Result                                                                                  | Evidence                                                                                                            |
| -------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Successful PR CI, six runs             | Median 61m43s; range 46m54s–69m18s                                                      | Recent Actions run list, September 24–25                                                                            |
| Successful main CI, six runs           | Median 66m07s; range 57m12s–70m26s                                                      | Recent Actions run list, September 24–25                                                                            |
| Successful Database runs               | PR median 17m43s, eight runs; main median 17m42s, six runs                              | Same run list                                                                                                       |
| Latest PR CI                           | 65m17s overall; repository checks 14m32s; browser step 42m51s                           | [PR run 36106020956](https://github.com/provena-eng/provena-os/actions/runs/36106020956)                            |
| Latest main CI                         | 57m12s overall; repository checks 12m27s; browser step 37m35s                           | [Main run 36111895628](https://github.com/provena-eng/provena-os/actions/runs/36111895628)                          |
| Browser step across five detailed runs | 33m21s–45m30s                                                                           | Runs 36111895628, 36106020956, 36089869929, 36085099464, 36074312002                                                |
| Database core test cost                | pgTAP 44–52s; most named concurrency steps 1–8s                                         | [Latest Database run](https://github.com/provena-eng/provena-os/actions/runs/36111895704) and two preceding samples |
| Database infrastructure overhead       | Initial setup 2m50s–3m21s; three subsequent setups 56–66s each; integration 5m55s–6m24s | Same three Database jobs                                                                                            |
| Latest successful staging attempt      | Job 7m28s; web/workflow builds 83s + 62s                                                | [Staging run 36095001922, attempt 4](https://github.com/provena-eng/provena-os/actions/runs/36095001922/attempts/4) |
| Staging retries                        | Four attempts; about 29m52s from original dispatch to final completion                  | Same run; earlier failures at configuration preflight, registry synchronization, and contract bridge                |
| Merge rule                             | Active `protect-main` ruleset requires `Verify`, with strict up-to-date checking        | [Ruleset 21722262](https://github.com/provena-eng/provena-os/rules/21722262)                                        |

Run-list durations use the latest attempt's `startedAt` to `updatedAt`. They
include small orchestration/cleanup overhead and do not count earlier failed
attempts. In particular, staging's 22-minute gap before its successful attempt
was retry history, not evidence of a runner queue or approval wait.

### Why it is slow

1. **One large serial CI job.** [ci.yml](../../.github/workflows/ci.yml) runs a
   release-shaped build, local infrastructure setup, all of `pnpm check`, and
   the entire browser suite in sequence. Database runs alongside this job, so
   its duration does not add to the one-hour CI duration.
2. **300 browser tests, seven sequential suites, one worker.**
   [The web scripts](../../apps/web/package.json) chain production, development,
   Publish harness, Sending, Slack, Triage, and Triage reply-gate-off suites.
   [The shared configuration](../../apps/web/playwright.shared.ts) has
   `workers: 1` and `fullyParallel: false`. The latest PR's production suite
   alone was 236 tests / 25.1 minutes, Sending 6.8 minutes, and Triage 5.7 minutes.
   Successful sampled logs report all 300 passed; retries do not explain that
   successful-run baseline.
3. **Repository checks are serial too.** Inside the latest main `pnpm check`,
   formatting cost about 47s, lint 87s, typechecking 115s, tests 388s, and the
   two builds about 96s. In the latest PR, tests took 466s. The web unit suite
   alone took 233–276s; preserve it, but run it independently of the other work.
4. **Repeated builds.** The CI job builds web four times: release-shaped build,
   `pnpm check`, production browser entry point, and Sending browser entry point.
   The first build has different public configuration and is not automatically
   interchangeable with a local browser build. The development suite also runs
   between production suites; isolate its generated output before reuse.
5. **The Database lane is an acceptance harness.** It has four full provisioning
   passes, recovery, and a 6-minute workflow integration suite in addition to the
   cheap database tests. That becomes the next bottleneck after browser cuts.
6. **Every change gets all of this twice:** on the PR and again after merge.
   Neither CI nor Database has change classification. Staging explicitly
   requires successful push-triggered `CI` and `Database` for the exact main SHA.
7. **Caching is not the primary problem.** Dependency installation is already
   15–17s with a restored pnpm store. Removing `pnpm audit` saves roughly one
   second; removing pgTAP sacrifices substantial coverage for under a minute.

## Proposed required checks

Jobs start independently after lightweight change classification. Each database
or browser job owns its disposable infrastructure. Budgets below include setup
but are estimates requiring measurement on GitHub runners.

| Required job  | Coverage                                                                                             | Estimated budget |
| ------------- | ---------------------------------------------------------------------------------------------------- | ---------------- |
| Static checks | Formatting, lint, architecture/environment checks, typechecking                                      | 4–6m             |
| Unit tests    | All unit/component/script tests; separate web from other packages, shard web if needed               | 4–7m             |
| Build checks  | One release-shaped web build and one workflows build, without runtime secrets                        | 2–4m             |
| Database core | Clean replay, runtime health/auth/worker checks, all pgTAP, existing cheap concurrency checks, drift | 7–9m             |
| Browser smoke | One local production build and 8–12 selected real-browser checks                                     | 6–9m             |
| Secret scan   | Retain current full-history scan initially; audit remains enabled                                    | 1–2m             |
| Verify        | Aggregate all required outcomes; no test work                                                        | Seconds          |

Use two browser jobs if the smoke's gate variants exceed budget. Never replace
an actual failing smoke with a successful empty selection. Record collected
test counts in the job summary. Keep browser retries at zero in the fast lane
to return a failure promptly; full-suite retries may retain diagnostic value.
The existing `failOnFlakyTests` already rejects a flaky result, so reducing
retries does not explain or reduce today's all-green baseline.

Suggested smoke coverage: authenticated access and revoked access; a persisted
Role action/reload; a candidate review decision; Publish eligibility; campaign
control admission with provider execution disabled; one Triage action; and one
representative accessibility/keyboard check. Select exact tests within their
correct gate configurations, rather than importing entire expensive files.
Benchmark the selections before making the check authoritative.

### Move off every PR and every main push

| Coverage                                                        | New execution policy                                         | Accepted tradeoff                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------- |
| Full 300-test browser suite                                     | Nightly and manual regression                                | Some route/UI defects are found after merge                 |
| Full copy conformance exercised through the editor              | Keep domain/unit cases every time; browser matrix nightly    | A browser-only paste/selection edge case can escape smoke   |
| Theme, viewport, text-scale, repeated accessibility matrices    | Representative smoke every time; matrix nightly              | Less immediate visual/accessibility coverage                |
| Development design-system browser suite                         | Nightly/manual; run on relevant UI/tooling changes as needed | Development-only breakages need not block ordinary delivery |
| Detailed Sending recovery and Triage/Slack browser permutations | Nightly/manual; focused checks for relevant feature work     | Rare integration combinations may be detected later         |
| Full `test:integration` workflow harness                        | Nightly/manual; focused feature validation where useful      | Less end-to-end worker wiring coverage before merge         |
| Local backup recovery rehearsal                                 | Nightly and required for backup/recovery tooling changes     | Unrelated feature PRs do not re-prove recovery              |

Preserve the full suite commands for deliberate local/manual regression. Do not
run the full regression on every main push as a release dependency: that would
leave the user's main/deployment bottleneck intact. Actual production backups
and operator recovery workflows are separate and unchanged.

### Remove outright or stop repeating

- Remove redundant provider-free web builds from suite orchestration. Keep
  standalone commands convenient by giving CI an explicit build-once path.
- Remove repeated Prisma generation within a job after proving generated output
  remains valid. Retain one generation step per isolated job.
- Stop running database/browser/build jobs for confirmed prose-only changes.
- Do not invest first in replacing pnpm, buying larger runners, deleting cheap
  contracts, or adding a monorepo orchestration framework.
- Do not delete broad test files on timing evidence alone. The logs establish
  suite costs, not which individual assertions are redundant. Move coverage
  first; delete duplicates only after identifying the surviving check.

## Implementation sequence

### P1 — Replace the blocking pipeline (highest impact)

Base: verified `main` SHA above. Implementation prepared on `ci/fast-feedback`;
GitHub runner validation remains.

- Split CI into the jobs above, retaining `Verify` as the required aggregate and
  `CI` as the workflow name. Preserve the `Database` workflow name with a reduced
  core job, so existing release checks still resolve exact-main evidence.
- Add nightly/manual regression with the coverage removed from both workflows.
- Keep full migration replay and pgTAP every code change initially. Move recovery
  and integration out; reorder remaining checks only after verifying fixture
  cleanup. Retain the reset after candidate-review concurrency when required.
  Do not simply delete resets from the existing stateful sequence.
- No Supabase stack in static/unit/build jobs unless a concrete dependency is
  found. Browser and database stacks remain separate; do not switch to generic
  Postgres because tests exercise Supabase Auth, roles, and managed services.
- Add conservative change classification inside always-triggered workflows.
  Use a prose-only allowlist first; source, shared packages, lockfile, test
  infrastructure, migrations, and CI changes all select their required checks.
  Treat inability to determine changes as a full fast run. Evaluate PR changes
  against the base and main pushes across the push range, not just the last file.
- Avoid workflow-level path filters for required checks; GitHub documents that
  these can leave checks pending. The aggregate must distinguish intentional
  inapplicability from missing, canceled, or failed work.
- Retain cancellation of superseded CI. Keep deployment mutation serialized and
  non-cancelable; cancellation during migration is a different concern.

Update [package.json](../../package.json), both CI workflows, browser entry
points, and the tests that encode the old sequence:
[database-workflow.test.ts](../../scripts/infrastructure/database-workflow.test.ts),
[production-backup-workflow.test.ts](../../scripts/infrastructure/production-backup-workflow.test.ts),
and applicable deployment/status tests. `check:foundation` currently asserts
exact parity with the Database workflow: replace that contract with explicit
core/full coverage, rather than deleting the assertion without a replacement.
Update root/nested instructions and CI/deployment/testing documentation so
contributors and agents do not still wait for the obsolete exhaustive gates.

Acceptance: an injected failure in each required job blocks `Verify`; empty
smoke selection fails; docs-only checks complete; changed shared/test files run
the proper lanes; nightly still includes every relocated suite; exact-main
release checks reject stale, PR-only, failed, and absent results.

### P2 — Reduce duplicate work and tune the ten-minute budget

Implementation prepared in the same `ci/fast-feedback` branch. Runtime and cache
behavior still need representative GitHub measurements.

- Build once per configuration, then run smoke suites against that build.
  Runtime gate variants can reuse it only when public/build-time inputs match.
  Run development-server coverage in a separate job/output tree.
- Persist each app's `.next/cache`, keyed by runner/toolchain, lockfile, app,
  relevant source, and public build configuration. This is a compilation cache,
  not proof that a previous artifact is the current tested release.
- Generate machine-readable timing reports on success as well as failure;
  current browser logs summarize suites but not individual test duration.
- Split web unit tests or a slow smoke across runners if required. Start with
  small job groups to avoid trading the current delay for runner queueing.
- If sharding full browser regression, use separate runners and isolated local
  databases. Several suites share port 3102, database global state, and an Auth
  lifecycle that requires no active Members. Increasing workers on the current
  shared setup is not a safe one-line optimization. Default Playwright sharding
  is file-based with `fullyParallel: false`; large files may need explicit splits.

Acceptance: cold and warm runs pass with identical test selection; no cached
credentials or mutable database state; measure total wall time and runner-minutes
for 20 representative runs. Stop optimizing cheap checks once the target is met.

### P3 — Shorten main-to-staging delivery

Early preflights and exact-main candidate preparation during CI are prepared in
`ci/fast-feedback`. Separate parallel artifacts are not implemented; the existing
one-job Vercel workspace remains serialized. Measure release timing before
further refactoring.

- First move read-only release configuration/API preflights before expensive
  builds. The latest deployment failed its first attempt at a preflight after
  nearly four minutes of work. This reduces retry cost without removing checks.
- Separate environment-specific candidate preparation from migration/cutover.
  Prepare web and workflows concurrently in isolated workspaces, so their
  `.vercel` state cannot overwrite each other.
- Prepare candidates for the exact main commit while fast CI runs. Consume only
  artifacts bound to that SHA, app, environment, toolchain, and public config;
  synthetic CI builds cannot be deployed as staging or production artifacts.
- Keep release execution manually authorized unless auto-deploy is separately
  requested. If dispatch happens before CI completes, make the release gate wait
  for exact-main success rather than fail immediately. No migration or deployment
  effect may run before the required results and existing environment admission.
- Retain compatibility/readiness, worker registry, provider gates, and canary
  checks; they are quick and relevant to whether the release actually works.
- Keep historical one-off staging bridge paths separate from the ordinary
  additive release. The latest successful run used a bridge; do not infer that
  every future deployment requires maintenance backup/restore.

Acceptance: stale artifacts fail; failed CI never migrates/cuts over; credential
boundaries remain intact; existing rollback/recovery behavior still works;
measure preparation, post-gate release time, and retries separately. Expect
roughly 10–13 minutes merge-to-staging if preparation overlaps a 7–9 minute gate;
do not promise production timing without a successful production sample.

## Risks, rollout, and rollback

The deliberate coverage reduction is that exhaustive UI/integration failures can
land before nightly regression. Preserve cheap authorization, suppression,
idempotency, and database checks because they offer high value for little time.
Nightly failures require triage before the next release of the affected area;
turn a discovered escaping defect into a focused fast regression.

Validate orchestration with targeted script/config tests, representative browser
and database runs, and the applicable repository checks. During P1, run the old
full suite once to verify the split; do not make every future PR pay that cost.
Use an isolated checkout for implementation because this checkout already has
unrelated candidate-review edits. Stateful tests must not reset that shared
development database.

Preserve the current workflow/scripts in version history for rollback. Reverting
the CI-only slices restores exhaustive blocking validation without a database
rollback. Release refactoring must preserve its existing recovery path. No
ruleset modification is needed if the final check keeps the name `Verify`.

## Validation evidence and remaining uncertainty

- Completed: workflow/package/config inspection, Actions run/job/step queries,
  two CI logs, staging attempt history, and active ruleset inspection.
- The diagnosis phase performed no tests, builds, deployments, reruns, hosted
  data operations, or settings changes. This implementation has run local
  repository checks and workflow tests; no hosted operation was dispatched.
- All proposed durations are estimates. Runner concurrency capacity, full
  per-test browser timings, and cold-cache behavior remain to be measured.
- Production has no returned run evidence. Staging retry causes were located by
  failing step, not fully root-caused in this performance investigation.

Supporting platform documentation: [GitHub skipped required workflows](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs),
[Playwright sharding](https://playwright.dev/docs/test-sharding), and
[Next.js CI build caching](https://nextjs.org/docs/app/guides/ci-build-caching).

## Completion

- [ ] P1 implementation prepared; GitHub runner validation and twenty-run timing study pending.
- [ ] P2 timing target demonstrated on representative GitHub runs.
- [ ] Nightly regression has run successfully and has an operational owner.
- [ ] P3 measured separately if main-to-staging speed is required.
- [ ] Lasting policy moved into repository instructions and operational docs.

## Implementation on `ci/fast-feedback` (2026-09-25)

The blocking CI workflow now runs static, web unit, other unit/script, build and
two focused browser lanes in parallel. Its required `Verify` check requires the
selected job results and polls the independent `Database` workflow for the exact
commit and event; pull requests also bind the PR number. Both workflows use a
prose-only allowlist and run code checks when the diff cannot be determined.
Database core keeps migrations, pgTAP, drift and the cheap concurrency checks,
with the necessary resets. Backup/recovery changes trigger a separate blocking
recovery smoke. Full database and browser suites run nightly and by manual
`Regression` dispatch. Browser smoke uses the real page and persisted database,
zero retries and JSON timings; both build configurations have separate caches.

Staging and production configuration/Inngest preflights now run before expensive
candidate builds. A manually dispatched staging release may prepare exact-main
candidates while CI runs; its success gate waits for both exact-main results
before any deployment or migration. Vercel project state remains serialized in
the same job, and the provider, readiness and rollback gates are unchanged.
No automatic release is added.

The duration budgets remain estimates until GitHub runs on the branch and twenty
representative merged runs can be measured. A successful nightly run is also
still required before claiming full relocation complete.
