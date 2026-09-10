# A5 execution status

This is the resumable ledger for the sequential A5 stack. A row is complete only
after its branch is published, the PR targets the immediate predecessor, and the
required `CI` and `Database` checks are green at the recorded head. The plan's
target architecture is not evidence that a product path is live.

| Ticket | State                           | Branch                               | Actual base / PR base                                                             | Head                                       | PR                                                         | Validation and blockers                                                                                                                                                                                                                                                                                                                                                                          |
| ------ | ------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A5-01  | Complete                        | `codex/a5-01-sourcing-contracts`     | `64edd0cd2b6bf1c853035ab7c96aa742b2de64ed` / `main`                               | `10962e9f660ddaa0fe57d4d3728c2b99a2207044` | [#325](https://github.com/provena-eng/provena-os/pull/325) | Contract-only. CI `34195916005` and Database `34195915995` passed at the exact rebased head. Free selected-workflows probe: `provider_not_configured`; zero HTTP/paid calls. URL lookup cardinality/cost unproved.                                                                                                                                                                               |
| A5-02  | Complete                        | `codex/a5-02-crust-capabilities`     | `10962e9f660ddaa0fe57d4d3728c2b99a2207044` / `codex/a5-01-sourcing-contracts`     | `4de5ba7b60c2dc4555455144dd89c4c117daf26d` | [#339](https://github.com/provena-eng/provena-os/pull/339) | CI `34201697584` and Database `34201697685` passed at the exact amended head. The ownership-scoped provider-free workflow cleanup fixed the isolated backup-smoke contamination exposed by initial failed Database run `34200246825`; zero HTTP/paid calls.                                                                                                                                      |
| A5-03  | Complete                        | `codex/a5-03-strategy-compiler`      | `4de5ba7b60c2dc4555455144dd89c4c117daf26d` / `codex/a5-02-crust-capabilities`     | `28ac5644b95c1bfc864ab90782953fb15574adaa` | [#340](https://github.com/provena-eng/provena-os/pull/340) | CI `34207822696` and Database `34207822718` passed at the exact amended head. Pure compiler/request builder; V1 description modes refuse pending A5-04's versioned semantic repair. Zero provider calls.                                                                                                                                                                                         |
| A5-04  | Complete                        | `codex/a5-04-strategy-compatibility` | `28ac5644b95c1bfc864ab90782953fb15574adaa` / `codex/a5-03-strategy-compiler`      | `3d3d87f5a228140b4830ee2ecc51ebb0a0cbe564` | [#346](https://github.com/provena-eng/provena-os/pull/346) | CI `34261678267` and Database `34261678255` passed at the exact amended head. The forward workspace-reader revision recognizes both supported Strategy pairs; repository checks and all 163 production browser cases passed. Zero provider HTTP/paid calls.                                                                                                                                      |
| A5-05  | Complete                        | `codex/a5-05-request-sourcing-run`   | `3d3d87f5a228140b4830ee2ecc51ebb0a0cbe564` / `codex/a5-04-strategy-compatibility` | `57cf398806cd79c0ae4ad259f0c8ad87c7586219` | [#352](https://github.com/provena-eng/provena-os/pull/352) | CI `34285852616` and Database `34285852706` passed at the exact final head. Activation, exact intent persistence, protected summary and the unavailable production executor remain provider-free; no HTTP/paid calls.                                                                                                                                                                            |
| A5-06  | Complete                        | `codex/a5-06-search-retrieval`       | `57cf398806cd79c0ae4ad259f0c8ad87c7586219` / `codex/a5-05-request-sourcing-run`   | `af1ed6fd0b34eec10713d75918f93b43dff00682` | [#355](https://github.com/provena-eng/provena-os/pull/355) | Database `34305047060` and CI `34305047070` passed at the exact final head. Bounded provider-disabled Search, durable receipt/paid-call evidence, deterministic ingestion, quarantine and explicit replacement authorization are implemented; zero provider HTTP/paid calls.                                                                                                                     |
| A5-07  | Complete                        | `codex/a5-07-safe-surfacing`         | `af1ed6fd0b34eec10713d75918f93b43dff00682` / `codex/a5-06-search-retrieval`       | `04d66d5011902a5fb11a13406c79dab903fd52b5` | [#357](https://github.com/provena-eng/provena-os/pull/357) | Database `34318289180` and CI `34318289133` passed at the exact final head. Safe canonical surfacing, five two-connection races, protected reads and isolated backup recovery are green; zero provider HTTP/paid calls.                                                                                                                                                                          |
| A5-08  | Complete                        | `codex/a5-08-candidate-scoring`      | `04d66d5011902a5fb11a13406c79dab903fd52b5` / `codex/a5-07-safe-surfacing`         | `977f3ad8cba377a5a6ad7eda3023f2b6a39d5110` | [#360](https://github.com/provena-eng/provena-os/pull/360) | ci.yml `34332744724` passed; database.yml `34332744695` passed at the current head, reverified 2026-09-09. Immutable scoring and one-call fence. No real provider call or hosted activation.                                                                                                                                                                                                     |
| A5-09  | Complete                        | `codex/a5-09-batch-recovery`         | `977f3ad8cba377a5a6ad7eda3023f2b6a39d5110` / `codex/a5-08-candidate-scoring`      | `4db13e6925b3b4ed2270a170b93a5338630ca51a` | [#362](https://github.com/provena-eng/provena-os/pull/362) | Database `34355871573` and CI `34355871520` passed at the exact final head. Batch fanout, bounded recovery, immutable completion revisions and explicit retry/close/cancel controls are green; recovery cannot authorize another paid request; zero provider HTTP/paid calls.                                                                                                                    |
| A5-10  | Complete                        | `codex/a5-10-run-results`            | `4db13e6925b3b4ed2270a170b93a5338630ca51a` / `codex/a5-09-batch-recovery`         | `bff89caa49e6a88944f725c02c5bb3ddb9f02338` | [#363](https://github.com/provena-eng/provena-os/pull/363) | Database `34376703252` and CI `34376703454` passed at the exact final head. Persisted run history, paged results, scoring evidence and read-only A6 review are green; no fixture mutation, provider URL, provider HTTP request or paid call.                                                                                                                                                     |
| A5-11  | Complete                        | `codex/a5-11-candidate-imports`      | `bff89caa49e6a88944f725c02c5bb3ddb9f02338` / `codex/a5-10-run-results`            | `e5f03d8c95d702d779a8bc544f72f45baffdf2a4` | [#364](https://github.com/provena-eng/provena-os/pull/364) | ci.yml `34400080548` passed; database.yml `34400080598` passed at the current head, reverified 2026-09-09. Bounded imports; URL-only lookup remains blocked until provider total-result/cost bounds are proven. No real provider call or hosted activation.                                                                                                                                      |
| A5-12  | Complete                        | `codex/a5-12-expansion`              | `e5f03d8c95d702d779a8bc544f72f45baffdf2a4` / `codex/a5-11-candidate-imports`      | `23fa7dc7f8fcb31b355347ffab28f9ee59faeac0` | [#365](https://github.com/provena-eng/provena-os/pull/365) | ci.yml `34409389910` passed; database.yml `34409390059` passed at the current head, reverified 2026-09-09. Persisted thin-Run expansion and explicit confirmation. No real provider call or hosted activation.                                                                                                                                                                                   |
| A5-13  | Complete                        | `codex/a5-13-feedback-review`        | `23fa7dc7f8fcb31b355347ffab28f9ee59faeac0` / `codex/a5-12-expansion`              | `f8d6856c5de614c34b249d09e2dd1127ed93a66e` | [#367](https://github.com/provena-eng/provena-os/pull/367) | Ready for review. Exact-head CI `34426190141` and Database `34426189974` passed after the evidence-only follow-up. Implementation source and synthetic screenshots are retained under `evidence/a5-13/`; proposal activation remains off pending A5-15 accounting.                                                                                                                               |
| A5-14  | Complete                        | `codex/a5-14-workflow-acceptance`    | `f8d6856c5de614c34b249d09e2dd1127ed93a66e` / `codex/a5-13-feedback-review`        | `8e4d5a4915e856f53d842608d7d3d885ed540f7a` | [#374](https://github.com/provena-eng/provena-os/pull/374) | CI `34433865771` and Database `34433865728` passed at the exact head. The one-attempt 300/200 journey passed in Database CI; prior timeout evidence remains retained.                                                                                                                                                                                                                            |
| A5-15  | Implemented; acceptance blocked | `codex/a5-15-account-acceptance`     | `8e4d5a4915e856f53d842608d7d3d885ed540f7a` / `codex/a5-14-workflow-acceptance`    | publication pending                        | publication pending                                        | Reviewed adapters/default-off gates, durable import/preflight repairs, purpose accounting and canary/activation packet implemented. Two free metadata calls only. Account isolation/aggregate rate, paid semantics, sparse quality, URL bounds and hosted allowance remain unproved. Local checks and all 180 browser tests passed; publication/GitHub checks pending. See A15 handoff/evidence. |

## Current evidence

- Repository base: remote `main` at
  `64edd0cd2b6bf1c853035ab7c96aa742b2de64ed`, reverified 2026-09-08. A5-01
  was rebased onto this commit before its exact-head checks passed.
- Required toolchain: Node `24.19.0`, pnpm `11.24.0`.
- A5-01 made no database mutation, hosted change, search, profile lookup,
  contact enrichment, scoring-model request or outreach action.
- A5-01 free discovery at `2026-09-07T23:08:00Z` returned
  `provider_not_configured` before HTTP. Selected-workflows Search/Profile
  grants and rates remain a release blocker, not inferred from MCP metadata.
- The connected MCP account's dated metadata and the workflows-selected
  credential are distinct evidence until explicitly reconciled.
- A5-02 exact-tree local validation passed `pnpm check:foundation` (61 pgTAP
  files and 2,592 assertions, 1,211 script tests, all package tests, both
  production builds and the provider-free workflow integration smoke),
  `pnpm test:e2e` (162 production, 1 development and 12 publish-harness
  scenarios), and `pnpm backup:recovery:smoke` after a clean local reset. The
  workflow smoke selected the unavailable Crust port and made zero HTTP or paid
  provider calls. The replay preserved main's `20260907221500` minimum runtime
  floor and added A5-02 at revision `20260908020500`. Exact amended head
  `4de5ba7b60c2dc4555455144dd89c4c117daf26d` passed remote CI `34201697584`
  and Database `34201697685`.
- PR #339's initial Database run `34200246825` passed migrations, access,
  pgTAP, drift and the workflow smoke, then found that the smoke's local fixture
  had retained its settled `crust_token_rate_gate` singleton before the isolated
  backup fixture. The cleanup now requires an initially empty gate, quiescent
  servers, settled discovery, no cooldown, no future pacing and no A/B attempt
  liabilities before deleting that test-owned row. `pnpm test:scripts`,
  `pnpm test:integration` followed immediately by
  `pnpm backup:recovery:smoke`, targeted lint and script typecheck all pass.
- A5-03 currently passes all contracts tests (132), all application tests
  (925), all testkit tests (216), and the three corresponding package
  typechecks, plus full `pnpm check` including 1,211 script tests, every package
  suite and both provider-free production builds. Its supported golden corpus
  compiles to committed exact hashes; description all-words, phrase and
  exclusion inputs are retained as explicit compatibility-review vectors for
  A5-04 rather than guessed V1 execution.
- A5-03 stacked PR #340 targets `codex/a5-02-crust-capabilities`. Exact amended
  head `28ac5644b95c1bfc864ab90782953fb15574adaa` passed CI `34207822696` and
  Database `34207822718`; both runs executed against that exact head.
- A5-04 supports exactly Filters V1 with
  `crust-person-search-2025-11-01.strategy-filters-v1` for history and in-flight
  work, and Filters V2 with
  `crust-person-search-2025-11-01.strategy-filters-v2` for new executable work.
  Mixed and unknown pairs return a visible repair state. The executable
  compiler is `strategy-crustdata-compiler-v2`.
- A5-04 adds inactive Strategy generation prompt V7
  (`a4000000-0000-4000-8000-00000000000b`, prompt hash
  `f9d62d9369a97224beb6d1962926f40ae3bfe4dc447b456de2b1435dd410bd3c`,
  schema hash
  `6d50489d07f315ec39d1ca933dc4828ca8e454d2b89d8bfac12fc2f77dca3df2`)
  and Strategy agent prompt V3
  (`a4000000-0000-4000-8000-00000000000c`, prompt hash
  `a962d79a4e473d017cc5fa6e605afb7ff22260378c34b58d60fdc4e43e2e8636`,
  schema hash
  `08c27672ae3edb980b29990ce3c49e1010d4c037638e13e4eb46e297b0030d20`).
  Neither prompt is activated.
- A5-04 advances the checked schema maximum and web minimum to
  `20260908170000`; the worker minimum remains `20260908111224` and the runtime
  compatibility floor remains `20260907221500`. All four migrations apply on a
  disposable baseline, prompt pgTAP passes 13/13 and
  compatibility/execution pgTAP includes the exact V1/V2 workspace-reader
  boundary. Package tests
  passed across all workspaces (6,333 assertions), all workspace typechecks,
  lint/architecture checks, deterministic Prisma generation and both
  provider-free production builds passed. The full script run passed 1,207 of
  1,211 assertions; the four local-only failures are caused by the preserved
  `supabase/config.toml` user overlay, sandboxed socket/listen behavior and a
  contended shared local Supabase lock. Local E2E correctly refused because the
  shared database has active Members and was not destructively reset. Exact
  clean-checkout CI and Database workflows remain authoritative. Zero provider
  HTTP or paid calls were made.
- A5-04 stacked PR #346 targets `codex/a5-03-strategy-compiler`. Initial exact
  head `e88028fb7928d9ebce3f5c17da6bf9ec5e2aad62` failed CI `34238031776` and
  Database `34238031835` during local-foundation health verification after all
  migrations applied: the prompt seed recorded `20260908094100` instead of the
  retained `20260907221500` runtime floor. The migration and its pgTAP
  assertion now agree with the runtime compatibility contract. The replacement
  Database run `34239548092` then passed setup/access and exposed stale
  full-suite prompt-fixture assumptions. The replacement CI run `34239548085`
  passed its earlier phases and then failed one of 163 production browser cases:
  the Filters V1 compatibility-repair fixture did not render the appended V2
  version after confirmation. A new additive migration retains strict prompt
  retirement for new work while allowing an exactly claimed in-flight result
  to settle; fixture-only identities remain outside production mapping. All 78
  revisions and 63 pgTAP files pass on a fresh isolated database. The browser
  failure was a database-adapter serialization defect: explicit JSON encoding
  now preserves the canonical after-state and empty warnings array at the SQL
  boundary, with focused adapter/schema tests passing. At corrective head
  `fe6b0aad816f1af368f522dc15714eb682dea1e5`, Database run `34247926088`
  passed setup, access and all 63 pgTAP files, then exposed that the standalone
  Strategy-review concurrency harness still used an unmapped local prompt
  fixture. The fixture now uses the canonical synthetic V1 testkit identity;
  at head `f51ddd680f5a1a1b9dc2f909b9c2a61a2a85ee90`, Database run
  `34249033368` then passed that concurrency gate and failed only Prisma drift
  because the six appended capability-context columns were declared out of
  physical order. CI run `34249033220` passed generation, formatting, lint and
  typechecking before its hosted-provisioning tests exposed the same new
  revision missing from their synthetic migration inventory. The Prisma field
  order and revision-78 fixture are corrected; replacement exact-head workflows
  reached head `e157580c254a073d8fee12a4ac20019387f5b920`. Database run
  `34250890024` passed every phase there. CI run `34250890003` passed repository
  checks and 162 browser cases, then proved the compatibility write succeeded
  while the pre-V2 workspace reader mislabeled the exact-current successor as
  stale. Revision `20260908170000` now replaces that protected reader so both
  exact supported pairs drive state and generation eligibility; the strict
  TypeScript adapter remains unchanged. Exact amended head
  `3d3d87f5a228140b4830ee2ecc51ebb0a0cbe564` passed CI `34261678267` and
  Database `34261678255`; both workflows ran against that exact head. The CI
  run passed all repository checks and 163 production browser cases. Zero
  provider HTTP or paid calls were made.
- A5-05 adds an explicit, replay-safe Draft-to-Active command, strict
  browser/application contracts, immutable Run/job/outbox/idempotency pins,
  a protected real Run summary, a disjoint A5 dispatcher and a registered
  unavailable executor. Activation remains visible without a Crust connection;
  request submission stays disabled until the later worker and acceptance
  tickets make the paid path consumable. Provider-free package suites pass
  5,135 tests across domain, contracts, application, database, web and
  workflows. A fresh isolated PostgreSQL 17 database applied the full migration
  chain, pgTAP 54 passed 28/28, and the two-session runtime harness proved
  activation/start atomicity, one-winner serialization, exact replay,
  changed-payload conflict and stale-snapshot refusal. The harness also found
  and A5-05 additively repairs the prior inactive V7 schema-dispatch defect plus
  two new deferred-trigger defects; published A5-04 migrations remain
  byte-identical. Exact final head
  `57cf398806cd79c0ae4ad259f0c8ad87c7586219` passed CI `34285852616` and
  Database `34285852706`, including 164 production browser cases and all
  database contract, concurrency, drift, workflow and backup checks. No
  provider HTTP or paid call was made.
- A5-12 is published as PR
  [#365](https://github.com/provena-eng/provena-os/pull/365) at exact head
  `23fa7dc7f8fcb31b355347ffab28f9ee59faeac0`, schema revision
  `20260909150000` (87 migrations). The migration derives exact Crust
  completion eligibility and evidence coverage, protected commands preserve
  immutable proposal/history and require explicit Member confirmation, and the
  registered expansion worker plus exact failure handler bring the checked
  Inngest registry to 32 functions. Concurrency is two total and one per Role;
  an expired processing claim fails closed without a second provider call. The
  `strategy_expansion` prompt and `A5_STRATEGY_EXPANSION_AI_ENABLED` gate remain
  inactive, no hosted configuration changed, and no provider request was made.
  Clean `pnpm db:reset` applied the complete chain and `pnpm db:test` passed all
  71 files / 2,864 pgTAP assertions. TypeScript, format, code/dependency/
  architecture/environment/pg-catalog checks, and 6,651 package tests passed.
  The final exact head passed CI run `34409389910` and Database run
  `34409390059`, including the full browser, database contract, concurrency,
  drift, workflow and backup checks. No provider request or hosted activation
  occurred.
- A5-13 is implemented in PR #367 at schema revision `20260909160000` (88
  migrations). It freezes the deterministic latest fifty eligible Feedback
  Event IDs at one cutoff, records empty input as an explicit zero-spend
  no-change, and registers the dedicated IDs-only worker/failure pair, bringing
  the checked registry to 34 functions. Acceptance requires exact base,
  completion and proposal checksums plus warning acknowledgement; a changed
  result appends one unapproved `feedback_confirmed` Strategy and its exact
  schema-v2 causal Feedback Event. Only that stored event is exempt from
  freshness. Newer eligible feedback and completion revisions stale the review,
  while the repeat-Run insert gate requires its exact approved result/base.
  Prompt and runtime gate remain inactive/off, and no provider request or hosted
  activation occurred. Implementation head
  `57bd79f84b4a6b688b458b604f892759919b9b4f` passed CI run `34423862961` and
  Database run `34423862960`, including 72 SQL files / 2,898 assertions,
  concurrency, drift, workflow/backup checks and the full browser suite. Local
  browsers passed 166 production, one development and 12 publish-harness tests.
  The local foundation wrapper stopped on the preserved user Google OAuth
  config overlay; the clean CI checkout passed. See
  [validation and screenshots](evidence/a5-13/README.md). Proposal cost
  reservation and unknown-cost accounting remain A5-15 work before activation.

- A5-14's complete local journey passed in browser run 19, with one retained
  Search receipt, 200 unchanged checkpoint evaluations and exactly 100 resumed
  scoring calls. The continuation passed CSV deduplication, real 120-second
  override recovery, blocked URL-only import, expansion confirmation/approval,
  no-change and changed feedback, and a second Run request. M14 also repairs the
  scoring reservation/evidence projection, import commit/reconciliation/identity
  and delivery seams, URL form preservation, Crust-only expansion basis and
  readable expansion usage metadata. The full SQL suite passed 72 files / 2,915
  assertions; the existing surface verifier is now called by foundation and CI
  and passed all five races. Supporting units, TypeScript, lint, builds, database
  checks and clean backup recovery passed. The full browser suite passed 180 tests
  (167 production, one development and 12 publish), including the complete journey
  again in 3.8 minutes. Integration passed after fresh local setup, including actual
  Inngest dev-server registration/recovery and the sourcing journey. The first
  attempt failed with only the fixed runtime-smoke error; its exact cause was not
  established, and the clean rerun changed no source. The local check wrapper
  retains its sole user OAuth config-contract mismatch.
  See [A14 evidence](evidence/a5-14/README.md) and the
  [requirement ownership matrix](acceptance-evidence.md). No external provider
  call or hosted activation occurred. Publication, exact-head CI and selected
  account/hosted Inngest plan proof are not inferred from this local pass.

Update this file on the stack tip after every published PR, rebase, retarget,
meaningful CI result, provider probe or newly discovered blocker.

## Final-stack audit and A15 acceptance boundary

The [2026-09-10 GitHub audit](evidence/a5-15/pr-stack-audit.md) records all 14 audited heads/bases and all 28 successful workflow links. The [A15 handoff](A5-15-HANDOFF.md) summarizes implementation publication and the evidence still needed for release; its [validation record](evidence/a5-15/README.md) owns the detailed local results. No merge, rebase onto concurrent Engineer B work, hosted deployment or conflict cleanup was performed. A15's [account observation](account-acceptance.md) and [concrete canary/activation packet](canary-and-activation.md) distinguish implemented source, provider-free evidence and the external evidence still required before marking the overall plan Done.
