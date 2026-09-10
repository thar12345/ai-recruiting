# A5-14 local workflow evidence

Branch: `codex/a5-14-workflow-acceptance`. Immediate base:
`codex/a5-13-feedback-review` at `f8d6856c5de614c34b249d09e2dd1127ed93a66e`.
The evidence below was captured from the uncommitted A5-14 implementation before
this documentation was prepared. The final commit and exact-head CI links remain
pending; the [execution ledger](../../execution-status.md) records publication.

## Passed integrated journey

`pnpm --filter @provena/web exec playwright test sourcing-workflow.spec.ts`
passed one test in 4.2 minutes (browser run 19). Its preserved Playwright report
records one expected result, zero unexpected, flaky or skipped results, and a
233,172 ms test duration. The scenario uses real PostgreSQL, the protected web
commands and registered worker factories through `@inngest/test`, with injected
Search/scoring/proposal providers. It does not seed the Run, receipt, surfaced
results or evaluations.

The [original aggregate attachment](./durable-interruption.json) records one
Search call and receipt, 300 accepted evaluations, all 200 checkpoint evaluation
IDs retained, zero additional Search calls and exactly 100 additional scoring
calls after discarding worker connections and SDK engines. The generated results
show 19 qualified candidates and a completed 300-profile Run.

The same passing test continues through CSV identity deduplication, recent-contact
exclusion and explicit override, the actual stored 120-second recovery deadline,
zero repeat import lookups and one new accepted score. It then verifies the
explicitly blocked URL-only row, no-change feedback acceptance, expansion
confirmation and separate approval, changed feedback acceptance and approval,
and a second Crust Run request. It verifies that successful expansion confirmation
closes its dialog and that the new Strategy remains readable after reload.

## Supporting validation

- `pnpm db:test`: 72 files / 2,915 assertions passed, including expansion
  workspace usage metadata and missing usage retained as NULL rather than zero.
- Fresh local setup/health, Auth, worker, prompt, Strategy concurrency, Sourcing
  Run concurrency, all five surface-concurrency races and drift passed.
- The package unit suites passed; the web suite passed 127 files / 1,831 tests
  with `maxWorkers=2`. TypeScript, lint and both affected builds passed.
- `pnpm backup:recovery:smoke` passed after a clean local setup. Database CI now
  resets the disposable local topology before backup recovery and reprovisions
  it again before the browser-backed workflow check.
- The local `pnpm check`/foundation wrapper encounters the existing Google OAuth
  section in the user-maintained `skip-worktree` Supabase config: 1,210 of 1,211
  script tests passed, with that one config-contract assertion failing. The
  overlay is preserved and excluded from the PR. Individual checks and the
  integrated journey above remain distinct evidence.
- Full `pnpm test:e2e` passed all 180 tests: 167 production (12.6 minutes),
  one development (12.1 seconds) and 12 publish (17.7 seconds). The complete
  sourcing journey passed again in 3.8 minutes within the production suite.
- `pnpm test:integration` passed after fresh `pnpm local:setup`, including the
  actual Inngest dev-server registration/recovery phases and the complete sourcing
  browser journey (one test, 3.8 minutes). The first attempt failed with only the
  fixed runtime-smoke error after the full browser suite; its exact cause was not
  established. The clean rerun changed no source. Publication and CI/Database
  checks at the exact PR head remain pending.

## Initial CI failure

Database run `34432223393` at source `44c13f3a31afe2b41ed39fbf2c7ac7f964b852cd`
passed SQL, concurrency, drift, backup recovery and the actual Inngest runtime
phases, then failed during browser acceptance. The wrapper terminated Playwright
at its ten-minute outer deadline. That budget included browser build/startup but
could not cover the eight-minute test plus CI's two retries and cleanup. The
workflow retained no browser artifacts, so the underlying browser failure was
not established from that run.

The follow-up gives this long deterministic journey one attempt, preserves its
eight-minute test and three-minute private-child limits, and allows twelve
minutes for build/startup, the test and cleanup/reporting. Fixed phase names in
Playwright steps and failure-only HTML/raw-result artifacts retain diagnostics.
Fresh current-head CI is required; prior local passes are not relabelled as CI.

## Visual evidence

This screenshot is the synthetic, protected results panel captured by the passing
journey before its import continuation. Its counts, scores, exclusions and cost
values come from the persisted fixture execution. The private-evidence sentinel
is intentionally visible in this protected product view; it is separately checked
to remain absent from public worker results, events and diagnostic payloads.

![Completed 300-profile sourcing results](./generated-results-desktop.png)

The following desktop/mobile reservation screenshots were preserved from the
same journey in the passing 180-test full-suite rerun. They show the reviewed
300-profile reservation: up to 9 Crust credits and 52.80 USD maximum scoring
reservation. The 390-pixel viewport contains the description and both actions.

![Desktop Run reservation](./scoring-reservation-desktop.png)

![Mobile Run reservation](./scoring-reservation-mobile.png)

## Scope and remaining proof

No paid provider call or hosted activation occurred. Local SDK worker execution
and dev-server registration do not establish the hosted Inngest account's plan
allowance, selected Crust grants, actual billing, paid URL-enrichment bounds or
live ranking quality. Those remain A5-15/account acceptance. No live Sentry or
provider log account was inspected. See the
[requirement ownership matrix](../../acceptance-evidence.md) for complementary
SQL, application, concurrency and privacy coverage.
