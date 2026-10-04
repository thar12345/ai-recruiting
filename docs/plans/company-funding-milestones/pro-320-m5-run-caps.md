# PRO-320 (M5): checklist run caps of 250 credits and 40 pages

| Field                    | Value                                                                                                                 |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                              |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                                                    |
| Tracking                 | [PRO-320](https://linear.app/provena-os/issue/PRO-320), project P-PRO-16                                              |
| Target                   | [Company funding milestones](./plan.md), slice M5 (owner decision of 2026-10-04, recorded as M-D6)                    |
| Branch                   | `feat/pro-320-m5-run-caps-250-credits-40-pages`, cut from `main`                                                      |
| Pull request base        | `main`                                                                                                                |
| Verified repository base | `4831ca2169fd478f3d8a5aea4a24f58a9ca1df8a` for every line reference                                                   |
| Last verified            | 2026-10-04                                                                                                            |
| Review cadence           | Re-verify sections 2 and 3 if `main` moves the schema head, `deploy-staging.yml`, the scan worker or the results read |

This is [PRO-315 (M0)](./pro-315-m0-run-caps.md) one step further: 100 → 250
credits and 20 → 40 pages. M0's plan is the model; this plan repeats its
structure, re-verifies every reference on this branch, and adds the scale
review M0 did not need (section 3).

## 1. Outcome

A checklist sourcing run and a Find N more continuation stop at 250 credits or
40 pages (4,000 scanned people), whichever comes first. Forty pages of people
search cost about 120 credits, so a run with no company requirement now stops
on the page cap and can reach 200 matches at a 5% match rate.

### Acceptance criteria

1. `sourcingRunDefaultCreditCapMilli` is `250_000` and both web actions pass it
   to `private.request_sourcing_run`.
2. `sourcingScanPageCap` is `40`; `private.claim_sourcing_run_page` claims pages
   21 through 40 and answers `stop` / `page_cap` at ordinal 41.
3. The over-cap dialog (Run and Find N more) opens only when the re-projection
   is above 250 credits, and its text names a 250-credit cap.
4. A run asked for 200 matches at a 5% sample rate with no company spend
   projects 40 pages and 120 credits and starts without the dialog.
5. The results table loads a run that keeps more than 500 people or more than
   500 distinct current companies (section 3, item R1).
6. The schema head, the three runtime floors and the staging bridge's target
   are `20261006000000` at every pin listed in section 4.3.
7. The local canary's credit cap, per-case bounds, reservation and recorded
   evidence are unchanged.
8. `pnpm check` is green at every commit; `CI` and `Database` are green on the
   pull request head.

### Brief statements that were wrong or incomplete, and how each is settled

| Brief statement                                                                                  | Finding                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (not in the brief) the results read for a large run                                              | `packages/database/src/sourcing-run-repository.ts:855` refuses a results page whose filtered total is above 500 and `:881` refuses more than 500 company-filter options. Both are the legacy batch maximum. A 250-credit run with a company requirement is expected to keep 600 to 950 people, so the results table would read "Results aren't available right now". **Must change in this slice** (section 3 R1, D4). |
| "The scan worker's loop ceiling (M0 derived it as page cap + 5)"                                 | Correct, and it needs no code change: it becomes 45. But a worker built **before** M5 ends its loop at ordinal 25. On the new database it would throw after page 25 and the run would be dead-lettered `workflow_retries_exhausted`. M0 had no such exposure (25 was above its stop, 21). The floor move is therefore needed for safety here, not only by convention (section 4.9, D1).                                |
| "the canary's in-memory claim stand-in (keeps following the product ...)"                        | The stand-in's cap already reads the constant. But its driver loop has a literal guard of 40 iterations (`scripts/local/sourcing-canary-scan.ts:514`). A forty-page scan needs 41 claims, so the guard must rise or the stand-in reports `failed` where the product stops on `page_cap` (D9).                                                                                                                          |
| "an over-cap case that projects just above 250 credits under a 40-page cap"                      | M0's fixture (2% rate, 50 matches) projects 25 pages, which the new cap no longer truncates. The over-cap fixture moves to a 1% rate so the projection is page-capped at 40 (D6).                                                                                                                                                                                                                                      |
| "the page-1 history reserve becomes ... 117 credits, leaving about 130 credits"                  | Correct (250 − 3 − 117 = 130). New: 130 credits is 65 history fetches, more than the 25-per-page limit, so the surplus is spent over pages 1 to 3 (25, 25, 15), not once on page 1 as M0 recorded. The 100-per-run limit still never binds (section 3 R3).                                                                                                                                                             |
| "the 2026-10-04 live run spent 82 of 100 credits on snapshots for 600 people"                    | `AGENTS.md:3074` records 82 credits of **company facts**. 2,197 snapshot lookups at 0.03 credits are about 66 credits, so about 16 of the 82 were history fetches. This is an inference from the recorded totals, not a measured split.                                                                                                                                                                                |
| "follow exactly what M0's and M4's commits did" for the pins                                     | Done, with one addition: `deploy-staging.yml:27` says "reviewed October 5 head" and `provision-hosted-database.test.ts:2600` says "October 5 head". M4 left both because its head was also dated October 5. M5's head is dated October 6, so both sentences change.                                                                                                                                                    |
| "the live spec's cap assertion"                                                                  | It already reads the constant (M0, D7), so the assertion needs no edit. The file's doc comment (`:31`) prices a scan at 100 credits and its scan deadlines were sized for 100 credits; both change (D15).                                                                                                                                                                                                              |
| "the integration testkit" among tests built around 100 credits                                   | Its checklist scenarios use the default cap and pass unchanged. Only one doc comment states the old arithmetic (`verify-sourcing-run-integration.ts:2692-2694`).                                                                                                                                                                                                                                                       |
| (not in the brief) `supabase/migrations/20260929000000_sourcing_run_lineage.sql:700-703` comment | It says "a scan page never ranks past 10 x 100". Stale since M0 and in an applied migration, so it is not edited. The offset it explains (1,000,000) still holds at 4,000 (section 3 R8).                                                                                                                                                                                                                              |
| (not in the brief) commit order                                                                  | M0 committed the database first. Here that order would put a forty-page database beside a worker loop that ends at 25 for one commit. The order is reversed (D3).                                                                                                                                                                                                                                                      |

## 2. Current state (verified at `4831ca216`)

### 2.1 Where the two caps live

| Claim                                                                                                                                                                    | Source                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `sourcingRunDefaultCreditCapMilli = 100_000`; the allowed range is 1,000 to 1,000,000.                                                                                   | `packages/contracts/src/sourcing-run.ts:94-100`                                                                |
| SQL accepts 1,000 to 1,000,000 milli-credits, so 250,000 needs no SQL change.                                                                                            | `supabase/migrations/20260929000000_sourcing_run_lineage.sql:292-293`, `:870`                                  |
| Run compares its re-projection with the constant and passes the constant as the cap; Find N more does the same.                                                          | `apps/web/src/features/roles/sourcing-actions.ts:1041`, `:1059`, `:1246`, `:1264`                              |
| The Run card compares both re-projections with the constant and passes `cap` to the dialog copy. A doc comment says "the cap stays at 100 credits".                      | `apps/web/src/features/roles/components/sourcing/sourcing-controls.tsx:731`, `:754`, `:1114`, `:1168`, `:680`  |
| The dialog copy takes `{cap, number}`; no message holds a literal cap. `en.json` does not change.                                                                        | `apps/web/messages/en.json:1096-1098`                                                                          |
| `sourcingScanPageCap = 20`. `companyHistoryReserveMilli` defaults its `pageCap` to it.                                                                                   | `packages/application/src/sourcing-company-facts.ts:1466-1484`                                                 |
| `sourcingChecklistScanPageCap` re-exports it; `projectSourcingChecklistScan` caps `pages` at it. Only this alias is exported from the package index.                     | `packages/application/src/sourcing-chat-estimate.ts:50-54`, `:86-88`; `packages/application/src/index.ts:1610` |
| The scan worker passes `companyHistoryReserveMilli(claim)` with the default cap.                                                                                         | `packages/application/src/sourcing-run-scan.ts:544`                                                            |
| SQL: `if computed_stop_reason is null and p_page_ordinal > 20 then … 'page_cap'`. This is the newest body of the function.                                               | `supabase/migrations/20261005000000_sourcing_scan_page_cap.sql:286-292` (function `:20-369`, comment `:371`)   |
| The canary's claim stand-in reads `sourcingChecklistScanPageCap`. Its driver loop is bounded by a literal 40 iterations.                                                 | `scripts/local/sourcing-canary-scan.ts:305`, `:514`                                                            |
| The canary's scan cap is its own constant, `sourcingCanaryScanCreditCap = 30`.                                                                                           | `scripts/local/sourcing-canary-core.ts:157-161`                                                                |
| Chat prompt v18 and the tool descriptions state neither cap. The estimate tool returns `projection.pages` and `exceedsPageCap`, which follow the constant.               | Searched `20261005030000_sourcing_chat_prompt_v18.sql` and `packages/contracts/src/sourcing-chat-tools.ts`     |
| The integration testkit requests checklist runs at the default cap; the continuation scenario uses 3,000. One doc comment prices page one at "100,000 − … − 57,000".     | `apps/workflows/testkit/verify-sourcing-run-integration.ts:383`, `:2375`, `:2692-2694`                         |
| The live attribute spec asserts `credits <= sourcingRunDefaultCreditCapMilli / 1000`; its doc comment says "four scans of 100 credits each"; scan deadlines 12 / 25 min. | `apps/web/e2e/sourcing-attributes.live.spec.ts:597-599`, `:30-31`, `:42`, `:621`, `:639`, `:716`               |

### 2.2 The scan worker's runtime budget

| Claim                                                                                                                                                                                   | Source                                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| One Inngest step per page; the loop runs to `maximumPageOrdinal = sourcingChecklistScanPageCap + 5` and throws `sourcing_scan_page_ordinal_exceeded` after it. Its comment says "(21)". | `apps/workflows/src/inngest/execute-sourcing-scan.ts:22-25`, `:110`, `:173`                                                     |
| The rate-gate wait is bounded per page (five waits, ten minutes), not per run.                                                                                                          | `execute-sourcing-scan.ts:17-21`, `:123-147`                                                                                    |
| A page step is at most a 30 s search plus a 120 s company-facts phase, inside a 180 s lease re-issued at every claim and a 300 s route ceiling. None depends on the page count.         | `sourcing-run-scan.ts:431`, `:104`; `20261005000000…sql:236`, `:304`, `:351`; `apps/workflows/src/app/api/inngest/route.ts:131` |
| `retries: 3`; concurrency is 2 scans in total and 1 per Role; no function-level timeout.                                                                                                | `execute-sourcing-scan.ts:84`, `:104`                                                                                           |
| The worker test proves the loop to twenty pages and a stop at 21.                                                                                                                       | `apps/workflows/src/inngest/execute-sourcing-scan.test.ts:239-277`                                                              |
| Schema compatibility is checked only when readiness asks; an Inngest handler does not check it per call. A running old worker is therefore not stopped by a floor move.                 | `packages/database/src/client.ts:2240-2265` (the only caller of `evaluateSchemaCompatibility`); `AGENTS.md:772`                 |
| The web runtime's statement timeout is 10 s and the worker's is 60 s.                                                                                                                   | `packages/database/src/client.ts:472-489`                                                                                       |

### 2.3 Schema head and floor pins

M0 (`135a1a322`) and M4 (`de5279490`) each moved exactly these pins. All hold
`20261005030000` today.

| Pin                                                     | Location at `4831ca216`                                                                                  | Kind                         |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `MAX_`, `MINIMUM_RUNTIME_`, `WEB_MIN_`, `WORKER_MIN_`   | `packages/database/src/schema-compatibility.ts:2-5`                                                      | Head and three floors        |
| The four `expect(...)` lines and the comment above them | `packages/database/test/schema-compatibility.test.ts:169-175`                                            | Head and three floors        |
| Migration inventory, last entry `select 285`            | `scripts/database/provision-hosted-database.test.ts:2000-2005`                                           | Inventory (one entry a file) |
| Revision count 285, current and minimum revision        | `supabase/tests/01_foundations_structure.test.sql:230-232`                                               | Head and floor               |
| Eight revision literals                                 | `supabase/tests/02_foundations_privileges.test.sql:401`, `407`, `413`, `435`, `441`, `447`, `462`, `468` | Head and floor               |
| Newest revision and its description                     | `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9`                                       | Head                         |
| Bridge target in the release check                      | `scripts/database/provision-hosted-database.ts:373-374`, `:445`; boundary list `:382-400`                | Bridge target                |
| Bridge boundaries the test accepts and refuses          | `scripts/database/provision-hosted-database.test.ts:2599-2600`, `:2636-2654`, `:2666-2676`               | Bridge target                |
| Bridge target in the workflow                           | `.github/workflows/deploy-staging.yml:27`, `:526-527`, `:626-627`, `:629`                                | Bridge target                |
| Bridge target the workflow test requires                | `scripts/infrastructure/staging-deployment-workflow.test.ts:824-825`                                     | Bridge target                |
| Head, floors, revision count and bridge boundary        | `docs/SUPABASE_IMPLEMENTATION.md:1733-1746`                                                              | Documentation                |

Not a pin and not changed: `scripts/database/sourcing-chat-prompt-schema-drift.test.ts:70`,
`:196` (they name the prompt v18 migration file, which stays the newest prompt
migration); `AGENTS.md:3040-3042` (M4's own history); every older bridge's
source and target literal that M0's plan section 2.3 lists.

### 2.4 Tests built on the old caps

| Test                                                                                                                  | What it pins today                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `supabase/tests/176_sourcing_scan_pages.test.sql:560-667` (`plan(57)` at `:9`)                                        | Revision `20261005000000`; ten seeded pages, claim 11 → `page:11`; seed 12-20; claim 21 → `stop:page_cap`.            |
| `packages/contracts/test/sourcing-run.test.ts:240-249`                                                                | Default cap `100_000`.                                                                                                |
| `packages/application/test/sourcing-company-facts.test.ts:3054-3083`                                                  | Reserve 57,000 / 48,000 / 30,000 at pages 1, 4, 10; 0 at pages 20 and 22.                                             |
| `packages/application/test/sourcing-chat-estimate.test.ts:241-268`                                                    | `sourcingChecklistScanPageCap` is 20; 5% for 100 matches is 20 pages and 60,000.                                      |
| `packages/application/test/sourcing-run-scan.test.ts:947-980`, `:1049-1072`, `:1118-1142`, `:1226-1300`, `:1378-1402` | History bought at ordinals 19 and 20 with the 30,000 fixture headroom (`:69`); "about 40 credits" at the default cap. |
| `apps/workflows/src/inngest/execute-sourcing-scan.test.ts:239-277`                                                    | Twenty pages, stop at claim 21.                                                                                       |
| `apps/web/src/features/roles/components/sourcing/sourcing-controls.test.tsx:495-526`, `:1132-1233`, `:1319-1350`      | Over-cap fixture 2% / 2,100 → 102 credits against "the 100-credit cap"; exact boundary at 2,000.                      |
| `apps/web/src/features/roles/sourcing-actions.test.ts:1094-1210`, `:1406-1548`                                        | `creditCapMilli: 100_000`; over-cap 200 matches at 2% / 2,100 → 102,000.                                              |
| `apps/web/e2e/sourcing-scan.spec.ts:152-182`, `:386-460`                                                              | Same fixture and sentence; "about 90 credits for 100 matches" starts without the dialog.                              |
| `scripts/local/sourcing-canary-scan.test.ts:343-361`                                                                  | "stops on page_cap after twenty pages" (22 pages built, 20 requests).                                                 |
| `scripts/local/sourcing-canary-invoker.test.ts:684-686`                                                               | Comment "before the twenty-page cap could apply"; the assertions do not depend on the cap.                            |
| `packages/database/test/sourcing-run-repository.test.ts:293-530`                                                      | Results page fixtures with `totalCount: 26` and one company option; nothing pins the 500 limits.                      |

`apps/web/e2e/sourcing-scan.spec.ts` is not in the blocking browser smoke
(`scripts/ci-browser-smoke.sh:26` selects one sourcing case), and
`pnpm test:integration` runs only in the nightly `Regression` workflow
(`.github/workflows/regression.yml:115`). Both are run locally by the
orchestrator for this slice.

## 3. Scale review: what a 40-page, 250-credit run touches

Each row says **holds** or **must change**, with the evidence. "Unmeasured"
means the reasoning is from the code; no test in this repository runs 4,000
rows through that path.

| ID  | Area                                                                                        | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Verdict                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| R1  | Results reader adapter: total rows and company-filter options                               | `packages/database/src/sourcing-run-repository.ts:855` throws on `totalCount > 500`; `:881` throws on more than 500 company options. `private.load_sourcing_run_results_filtered_page` counts every non-`filtered` row of the run for the chosen band and builds one option per distinct current company over **all** non-`filtered` rows, whatever the band (`20260930000000…sql:2891-2959`). 500 was the legacy batch maximum (`requested_batch_size between 100 and 500`). | **Must change.** Raise both to one named bound of 100,000 and test it (section 4.6, D4).                                      |
| R2  | Results reader SQL and pagination                                                           | No upper bound on `p_page` beyond ≥ 1; page sizes 25/50/100 (`20260930000000…sql:2829`). It materialises every non-`filtered` row per read, with one `sourcing_run_result_evaluation_complete` call per eligible row (`:2920-2924`), inside the web's 10 s statement timeout.                                                                                                                                                                                                 | Holds. Cost is linear in kept rows; unmeasured at 4,000 (risk, section 10).                                                   |
| R3  | History limits: 25 a page (`defaultHistoryPageCap`) and 100 a run                           | `sourcing-company-facts.ts:1488`, `:1686-1697`; `20260927120000_company_facts.sql:347`, `:368`. Surplus at a full cap is 250 − 3 − 117 = 130 credits = 65 fetches. Page 1 buys at most 25 (50 credits), page 2 at most 25, page 3 at most 15, less 1 fetch per 2 credits of snapshot spend.                                                                                                                                                                                   | Holds. The surplus can be spent, over pages 1 to 3. At most 65 a run, so the per-run 100 never binds. Keep both limits (D11). |
| R4  | `private.sourcing_scan_credit_projection` and the unknown-page price                        | `20261001000000_sourcing_scan_company_budget.sql:33-76`: `bigint` arithmetic, price = largest reported page cost floored at `page_size × 30`, one price per unreported page. Forty unreported pages are charged 120,000, under the cap. `remaining_credit_milli` clamps at 2,147,483,647 (`:81-96`).                                                                                                                                                                          | Holds.                                                                                                                        |
| R5  | Inngest step count, runtime, leases, wait horizon                                           | Worst case 11 steps a page (one run, five sleeps, five retries) × 40 + the stop claim = 441, under Inngest's 1,000-step limit (the figure M0's plan used; not re-verified with the vendor). A normal run is 41 steps. Each step is ≤ 150 s of provider time under a 180 s lease and a 300 s route ceiling; the wait horizon is per page. Worst-case wall time is 40 × 150 s = 100 minutes (50 at M0).                                                                         | Holds. A scan holds one of the two global scan slots up to twice as long (risk).                                              |
| R6  | Worker loop ceiling                                                                         | `execute-sourcing-scan.ts:25` derives 45 from the constant.                                                                                                                                                                                                                                                                                                                                                                                                                   | Holds for the new build; comment "(21)" → "(41)". An **old** worker (ceiling 25) is unsafe on the new database (section 4.9). |
| R7  | `projectSourcingChecklistScan` and the over-cap dialog                                      | `sourcing-chat-estimate.ts:76-96`; `sourcing-controls.tsx:727-754`; `sourcing-actions.ts:1028-1052`, `:1233-1257`. All read the two constants. Dialog when `pages × (3,000 + company) > 250,000`.                                                                                                                                                                                                                                                                             | Holds. Worked numbers in section 4.8.                                                                                         |
| R8  | Rank offsets: carry `+1,000,000` / `+2,000,000`, re-rank `+1,000,000`, rescore `+3,000,000` | `20260929000000…sql:704-712`, `:3043`; `20260930000000…sql:335-345` (`rank_checklist_run_results`), `:918`, `:2546-2548`. A run's own page ranks are at most 40 × 100 = 4,000. Every offset stays collision-free while one run holds fewer than 1,000,000 rows; a lineage adds at most 4,000 a continuation.                                                                                                                                                                  | Holds.                                                                                                                        |
| R9  | `persist_sourcing_run_chunk`                                                                | At most 100 rows a call (`20260930000000…sql:454-456`), one call a page (`sourcing-run-scan.ts:617`); `provider_rank` and `match_rank` are checked only as `> 0` (`:544`, `20260917042941…sql:947-949`, `20260925120000…sql:589-592`).                                                                                                                                                                                                                                        | Holds.                                                                                                                        |
| R10 | Continuation carrying the parent's rows                                                     | Two set-based `insert … select` statements inside `request_sourcing_run` (`20260929000000…sql:689-734`), called by the web role (10 s statement timeout). No insert trigger on either table. Up to 4,000 result rows and their evidence per generation; a second continuation carries 8,000.                                                                                                                                                                                  | Holds for a first continuation; unmeasured; the margin shrinks each generation (risk, follow-up).                             |
| R11 | Rescore batches of 100                                                                      | `rescore-sourcing-run.ts:127-147` loops `claim.batchCount` with no ceiling; `load_sourcing_rescore_batch` pages by `offset … limit 100` (`20260929000000…sql:2583-2594`). 4,000 parent rows are 40 batches, 42 steps.                                                                                                                                                                                                                                                         | Holds.                                                                                                                        |
| R12 | Judgement cohorts and token cost                                                            | Cohorts of 25 by `provider_rank`, no cohort ceiling (`20260930000000…sql:1653-1667`); waves of four (`evaluate-sourcing-run.ts:17`, `:116-151`). Worst case every scanned person survives: 4,000 → 160 cohorts, 40 waves, 162 steps. Cost in section 4.8.                                                                                                                                                                                                                     | Holds structurally. Worst-case spend doubles against M0 (risk; no guard added, D22).                                          |
| R13 | Judgement fallback admission                                                                | `finalize_sourcing_run_evaluation_unchecked` admits every still-awaiting row in a per-row loop inside one worker statement (60 s) (`20260930000000…sql:2422-2483`). Only reached in full when the judge fails for every cohort.                                                                                                                                                                                                                                               | Holds by estimate; unmeasured at 4,000 (risk, follow-up).                                                                     |
| R14 | Column bounds and check constraints on run size                                             | `sourcing_runs`: `returned_count >= 0`, counts `>= 0`, `requested_batch_size between 100 and 500` (a checklist run stores 100), `page_size = 100`, `requested_match_count in (25, 50, 100, 200)` (`20260917042941…sql:895-903`; `20260926120000…sql:52-67`). `sourcing_run_pages.page_ordinal > 0` (`:108`). No constraint caps scanned or returned rows.                                                                                                                     | Holds.                                                                                                                        |
| R15 | Workspace adapter                                                                           | `packages/database/src/sourcing-workspace-repository.ts:111-113`, `:411-475`: `batchSize` ≤ 500 (a checklist run is 100); every count is bounded at 2,147,483,647.                                                                                                                                                                                                                                                                                                            | Holds.                                                                                                                        |
| R16 | UI text and pagination                                                                      | Scan lines format counts with `{…, number}` (`en.json:1103-1105`, `:1116`); results pagination reads `totalPages` from the server (`sourcing-results.tsx:768`). No message or component assumes at most 1,000 or 2,000 people.                                                                                                                                                                                                                                                | Holds. The company filter renders one `Select` item per option, which gets long (D5, follow-up).                              |
| R17 | Requirement pass counts                                                                     | Bounded by requirements (at most twelve), not pages: 16 KB check (`20260926120000…sql:131-135`; `20260929000000…sql:88-91`).                                                                                                                                                                                                                                                                                                                                                  | Holds.                                                                                                                        |
| R18 | Canary driver loop                                                                          | `scripts/local/sourcing-canary-scan.ts:514`: `iteration < 40`. Forty pages plus the stop claim are 41 iterations.                                                                                                                                                                                                                                                                                                                                                             | **Must change** (section 4.5, D9).                                                                                            |
| R19 | Live spec scan deadlines                                                                    | `sourcing-attributes.live.spec.ts:42` (12 min), `:621` (25 min), `:639` (40 min), `:716` (25 min). Sized by M4 for a 100-credit scan.                                                                                                                                                                                                                                                                                                                                         | **Must change** with the cap (D15). Not run in M5.                                                                            |
| R20 | Publish selection bound                                                                     | `publish_campaign_members` accepts 1 to 500 candidacy ids (`20260923073824…sql:2236`). A selection bound, independent of run size.                                                                                                                                                                                                                                                                                                                                            | Holds.                                                                                                                        |

## 4. Design

### 4.1 Constants

- `packages/contracts/src/sourcing-run.ts:94-97`:
  `sourcingRunDefaultCreditCapMilli = 250_000 as const`. Comment: "The default
  credit cap for a checklist scan, in milli-credits: 250 credits (PRO-320; 100
  from PRO-315, 30 before). Forty pages of people search cost about 120 of it
  at 0.03 credits a result; the rest is for company facts."
- `packages/application/src/sourcing-company-facts.ts:1466-1468`:
  `sourcingScanPageCap = 40 as const`. Comment: "most forty pages". No change
  to `companyHistoryReserveMilli`, `defaultHistoryPageCap` or any other
  constant.
- `packages/application/src/sourcing-chat-estimate.ts:50-53`: comment only
  ("forty pages of one hundred profiles each").

No new export and no contract shape change.

### 4.2 Migration `supabase/migrations/20261006000000_sourcing_scan_page_cap_40.sql`

The same shape as `20261005000000_sourcing_scan_page_cap.sql`: its header
(lines 1-6), a comment block, the function, the function comment, the revision
row, its footer (lines 377-380).

Rules:

1. Copy `20261005000000_sourcing_scan_page_cap.sql` lines 20-369 (the whole
   `create or replace function … $function$;` statement) verbatim. Change
   exactly four lines:
   - lines 286-288, the first three comment lines, to:

     ```sql
       -- The page cap: forty pages of one hundred profiles each is 4,000
       -- profiles, about 120 of the 250-credit default cap at the observed
       -- 0.03 credits/result rate (PRO-320; twenty pages before). The backstop
     ```

     (line 289, `-- when x-credits-used is missing.`, is unchanged);

   - line 290: `p_page_ordinal > 20` → `p_page_ordinal > 40`.

2. Keep `language plpgsql`, `volatile`, `security definer` and
   `set search_path = ''` exactly as lines 42-45 have them: `create or replace`
   resets any attribute that is not restated.
3. Do not drop the function and do not issue `grant` or `revoke`. The signature
   and return shape are unchanged, so the owner and the worker-only execute
   grant survive. pgTAP proves it (section 6).
4. Re-issue `comment on function` with the text of lines 371-372, replacing its
   last sentence ("PRO-315 (M0): the page cap is twenty pages, so ordinal 21
   stops on page_cap (ten before).") with: `PRO-320 (M5): the page cap is forty pages, so ordinal 41 stops on page_cap (twenty from PRO-315, ten before).`
5. Header comment: "M5 (PRO-320): raise a checklist scan's page cap from twenty
   pages to forty. Only the page-cap literal in
   private.claim_sourcing_run_page and its comment change; the rest of the
   function is the body 20261005000000 defined. The signature and return shape
   are unchanged, so this is a CREATE OR REPLACE and the owner and the
   worker-only execute grant survive. The credit cap needs no SQL change:
   private.request_sourcing_run already accepts 1,000 to 1,000,000
   milli-credits, so the new 250,000 default is a web constant. A run stored
   with a 100,000 cap keeps it and can now claim past page 20 until that cap is
   spent."
6. Revision row: `values ('20261006000000', '20261006000000', null);`
7. No table, column, constraint, policy, index, grant or Prisma change.
   `private.sourcing_scan_credit_projection` and
   `private.sourcing_scan_remaining_credit_milli` are not touched.

Mechanical check before committing. The planner ran this `diff` against a
scratch copy; it must print exactly two hunks, `267,269c267,269` (the three
comment lines) and `271c271` (the `> 20` line), and nothing else:

```sh
diff <(sed -n '20,369p' supabase/migrations/20261005000000_sourcing_scan_page_cap.sql) \
     <(awk '/^create or replace function private.claim_sourcing_run_page/,/^\$function\$;/' \
         supabase/migrations/20261006000000_sourcing_scan_page_cap_40.sql)
```

### 4.3 Head, floors and the staging bridge: the exact pin list

Every `20261005030000` below becomes `20261006000000` unless stated.

| File                                                           | Edit                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/database/src/schema-compatibility.ts`                | Lines 2-5: all four constants.                                                                                                                                                                                                                       |
| `packages/database/test/schema-compatibility.test.ts`          | Lines 172-175: the four expectations. Append the comment in section 7 after line 171.                                                                                                                                                                |
| `scripts/database/provision-hosted-database.test.ts`           | After line 2005 append the inventory entry: filename `20261006000000_sourcing_scan_page_cap_40.sql`, name `sourcing_scan_page_cap_40`, `select 286`, version `20261006000000`.                                                                       |
| `supabase/tests/01_foundations_structure.test.sql`             | Lines 230-232: count `286`, both revisions.                                                                                                                                                                                                          |
| `supabase/tests/02_foundations_privileges.test.sql`            | The eight literals at 401, 407, 413, 435, 441, 447, 462, 468.                                                                                                                                                                                        |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql` | Line 8, and append ", and the forty-page checklist scan cap migration" to the description on line 9.                                                                                                                                                 |
| `scripts/database/provision-hosted-database.ts`                | Lines 373-374 and both literals on 445. Add `["20261006000000", "20261006000000"],` after line 399.                                                                                                                                                  |
| `scripts/database/provision-hosted-database.test.ts`           | Line 2600: "October 5 head" → "October 6 head". Add `["20261006000000", "20261006000000"],` after line 2653 (accepted). Add `["20261006000000", "20261005030000"],` after line 2675 (refused: the new head on the previous floor is not a boundary). |
| `.github/workflows/deploy-staging.yml`                         | Line 27: "reviewed October 5 head" → "reviewed October 6 head". Lines 526, 527, 626, 627, 629.                                                                                                                                                       |
| `scripts/infrastructure/staging-deployment-workflow.test.ts`   | Lines 824-825.                                                                                                                                                                                                                                       |
| `docs/SUPABASE_IMPLEMENTATION.md`                              | Section 9.                                                                                                                                                                                                                                           |

Nothing else in the four bridge files changes. After the edit,
`grep -rn 20261005030000` outside `docs/plans/` must print only: the v18
migration's own revision row, its inventory entry and the two drift-test
lines, the bridge boundary rows that name it (one in the script, two accepted
or refused rows in its test, and the new refused row), the comment in
`schema-compatibility.test.ts`, `AGENTS.md:3040-3042`, and
`docs/SUPABASE_IMPLEMENTATION.md`'s PRO-319 sentence.

### 4.4 Scan worker (`apps/workflows/src/inngest/execute-sourcing-scan.ts`)

Comment only, lines 22-24: "(21)" → "(41)". The ceiling is already
`sourcingChecklistScanPageCap + 5` and becomes 45 (D10). Retries, concurrency,
the wait horizon and the failure handler are per page or per run.

### 4.5 Local canary

- `scripts/local/sourcing-canary-scan.ts:514` (D9): replace the literal with a
  module constant placed above `runInMemoryScan`:

  ```ts
  /** Twice the claims a full scan makes (one per page and the stop claim), so
   * every claim may wait on the rate gate once. A backstop, not a product
   * limit. */
  const maximumScanIterations = (sourcingChecklistScanPageCap + 1) * 2;
  ```

  and loop `iteration < maximumScanIterations` (82). The doc comment at
  494-501 stays true.

- `scripts/local/sourcing-canary-scan.ts:29-30`: "page cap, twenty" → "page
  cap, forty".
- `scripts/local/sourcing-canary-core.ts:157-160`: comment only. "The per-run
  credit cap the canary's scans are requested with. It was the Run card's cap
  when the cohort was recorded; the product's default is 250 credits since
  PRO-320 (100 from PRO-315), and the canary keeps 30 so its reservation,
  bounds and recorded evidence stay valid." The value stays `30`.
- Nothing else in `sourcing-canary-core.ts`, `sourcing-canary.ts`, the
  reservation (185 credits, US$15), any `acceptance`, or any
  `docs/LOCAL_SOURCING_CANARY_*EVIDENCE.json` changes. The canary is not run.

Effect on the canary at its 30-credit cap: none. A scan still claims at most
ten 3-credit pages and stops on `credit_cap`; history was not affordable under
a 57-credit reserve and is not under a 117-credit one.

### 4.6 Results read (`packages/database/src/sourcing-run-repository.ts`) (D4)

Add one module constant near the results-page mapper (above `mapResultsPage`,
`:755`):

```ts
/** A paged checklist run has no fixed row ceiling: forty pages of one hundred
 * rows a run, plus every row a continuation carries. This is a sanity bound
 * on what the database returns, not a product limit (PRO-320; 500, the legacy
 * batch maximum, before). */
const maximumResultsRowCount = 100_000;
```

- `:855`: `totalCount > 500` → `totalCount > maximumResultsRowCount`.
- `:881`: `envelope.companyOptionsJson.length > 500` →
  `envelope.companyOptionsJson.length > maximumResultsRowCount`.

Every other check in the mapper stays: the pagination arithmetic, row order,
option shape and uniqueness. No SQL, contract or UI change. The company filter
keeps rendering one item per option (D5).

### 4.7 Web and the live spec

- `sourcing-controls.tsx:680-681`: "the cap stays at 250 credits".
- No other web source change: the comparison, the cap passed to the door and
  the dialog's `cap` all read the constant.
- `apps/web/e2e/sourcing-attributes.live.spec.ts` (D15, not run in M5):
  - `:31`: "scans of 100 credits each" → "scans of 250 credits each";
  - `:42`: `scanDeadlineMs = 30 * 60_000`;
  - `:621`: `milestoneScanDeadlineMs = 60 * 60_000`;
  - `:639`: `test.setTimeout(75 * 60_000)`;
  - `:716`: `test.setTimeout(45 * 60_000)`.

  The four durations are the old ones scaled by the cap ratio (2.5). The
  assertion at 597-599 already reads the constant.

### 4.8 What the new numbers do (worked)

Run-card projection: `pages = min(ceil(N / matchesPer100), 40)`,
`credits = pages × (3,000 + companyCreditsMilli)`, dialog when
`credits > 250,000`.

| Sample rate | Matches asked | Company milli a page | Pages           | Projected milli | Dialog                                               |
| ----------- | ------------- | -------------------- | --------------- | --------------- | ---------------------------------------------------- |
| 50%         | 50            | 0                    | 1               | 3,000           | No                                                   |
| 5%          | 200           | 0                    | 40              | 120,000         | No (acceptance 4; 20 pages and page-capped under M0) |
| 5%          | 100           | 1,500                | 20              | 90,000          | No                                                   |
| 2%          | 50            | 2,100                | 25              | 127,500         | No (M0: 20 pages, 102,000, yes)                      |
| 2%          | 200           | 2,100                | 40 (100 capped) | 204,000         | No (M0: 102,000, yes)                                |
| 1%          | 50            | 3,250                | 40 (50 capped)  | 250,000         | No (equal is not above)                              |
| 1%          | 50            | 3,300                | 40              | 252,000         | **Yes**, "about 252 credits"                         |
| 2%          | 200           | 3,300                | 40              | 252,000         | **Yes**                                              |

The dialog needs more than 3,250 milli of company spend a page at forty pages,
or at least 21 pages at the estimate's largest possible company spend (9,000:
its 12-credit ceiling less the 3-credit sample, `sourcing-chat-tools.ts:522`,
`:527`).

History reserve, `(40 − ordinal) × pageSize × 30` at page size 100:

| Page ordinal | 1       | 4       | 10     | 20     | 39    | 40  | 42  |
| ------------ | ------- | ------- | ------ | ------ | ----- | --- | --- |
| Reserve      | 117,000 | 108,000 | 90,000 | 60,000 | 3,000 | 0   | 0   |

History at a full 250-credit cap. The history budget on page `k` is the cap
less everything spent so far (this page's search and snapshots included) less
the reserve. With no snapshot cost: page 1 has 130,000 (65 fetches, limited to
25 by the per-page limit, 50 credits), page 2 has 80,000 (25 more, 50
credits), page 3 has 30,000 (15, 30 credits), page 4 has none. So at most 65
history fetches a run, on pages 1 to 3. Each 2 credits of snapshot spend
removes one.

A run with a company requirement, estimated from the one live run
(`AGENTS.md:3071-3077`: 600 people, 18 credits of people search, 82 of company
facts, so about 11 credits of snapshots a page). This is arithmetic, not a
measurement:

- If history is planned as heavily as the limits allow: pages 1 and 2 each
  spend 3 + 11 + 50 = 64 credits; from page 3 a page costs about 14. The run
  stops on `credit_cap` after about 11 pages (1,100 people).
- If history demand stays near the live run's (about 8 fetches in all): about
  14 credits a page, so about 17 pages (1,700 people).

Either way such a run stops on the credit cap well before page 40, against 6
pages at 100 credits. That is the known limit the ticket accepts until
follow-up M2 F4. With about 56% of scanned people kept (334 of 600 in the live
run), 1,100 to 1,700 scanned people are 600 to 950 kept people, which is why
R1 must change in this slice.

Judgement cost (R12). Measured on 2026-09-29: 100 profiles cost 62,136 input
and 7,594 output tokens, about US$0.20 on `gpt-6-sol` at US$2 / US$10 a million
(`docs/plans/smart-sourcing-search.md:1125`), so about US$0.002 a survivor.

| Survivors judged                                      | Cohorts | At the measured rate | Every cohort using its three attempts | At the canary's per-request bound (40,000 in, 16,000 out), three attempts |
| ----------------------------------------------------- | ------- | -------------------- | ------------------------------------- | ------------------------------------------------------------------------- |
| 950 (company-requirement run, estimate above)         | 38      | about US$1.90        | about US$5.70                         | US$27.36                                                                  |
| 4,000 (every scanned person survives; the worst case) | 160     | about US$8           | about US$24                           | US$115.20                                                                 |
| 2,000 (M0's worst case, for comparison)               | 80      | about US$4           | about US$12                           | US$57.60                                                                  |

A tuning rescore of a version with a judgement criterion judges its survivors
again, so each such edit costs the same again.

### 4.9 Compatibility

| Mix                                                | Behaviour                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New database, **old worker** (any web)             | **Unsafe for a run that needs more than 25 pages.** The database now lets a 100,000 or 250,000 cap claim page 21 and beyond; the old worker's loop ends after ordinal 25 and throws, three retries replay the same throw, and `onFailure` dead-letters the run `workflow_retries_exhausted` after 2,500 scanned people. A run that stops within 25 pages is unaffected. |
| New database, old web, new worker                  | Runs are requested at 100,000. The new worker reserves for forty pages, so such a run buys no history (forty pages of search alone are 120 credits) and stops on `credit_cap` by page 33. The old Run card projects twenty pages. Safe.                                                                                                                                 |
| Old database, new builds                           | Refused at readiness: the new builds' floors are above the old head. If forced, the database stops at page 21 and the new builds over-reserve and over-project. Safe.                                                                                                                                                                                                   |
| A run stored before M5 (cap 100,000), still active | It keeps its stored cap. Under the forty-page cap it can claim past page 20 until 100 credits are spent (at most 33 pages of people search).                                                                                                                                                                                                                            |
| An estimate stored before M5                       | Its stored `projection` was computed for twenty pages. The Run card re-projects from the sample, so the dialog is right; the old chat bubble keeps its old line.                                                                                                                                                                                                        |

What keeps an old worker off the new database (D1): the floors move with the
head, and a floor move is released through the maintenance cutover that
retires and drains workers before the migration runs (the staging bridge's own
input says "after snapshot and worker retirement", `deploy-staging.yml:27`).
Readiness alone does not stop a handler that is already running
(section 2.2), so the cutover is the control and the pull request must say so.
Locally there is one stack and one checkout at a time, so stop any
`pnpm dev:workflows` started from an older checkout before migrating. No
hosted environment runs Sourcing against a provider today.

## 5. Implementation steps

Run each narrow command before moving on. Line numbers are at `4831ca216`;
re-check them if `main` moved.

0. **Baseline.** `git status --short` is clean; `pnpm install --frozen-lockfile`
   if `node_modules` is missing. Run the narrow commands below once to see them
   green.
1. **Results read.** Section 4.6 and its tests (section 6).
   `pnpm --filter @provena/database exec vitest run test/sourcing-run-repository.test.ts`.
   `pnpm check`. Commit 1.
2. **Constants, worker comment.** Sections 4.1 and 4.4, with the tests of
   section 6 for `packages/contracts`, `packages/application` and
   `apps/workflows`.
   `pnpm --filter @provena/contracts exec vitest run test/sourcing-run.test.ts`,
   `pnpm --filter @provena/application exec vitest run test/sourcing-company-facts.test.ts test/sourcing-run-scan.test.ts test/sourcing-chat-estimate.test.ts`,
   `pnpm --filter @provena/workflows exec vitest run src/inngest/execute-sourcing-scan.test.ts`
3. **Integration testkit.** Section 6, comment only (typecheck here; the
   orchestrator runs it).
4. **Canary.** Section 4.5 and its two tests.
   `pnpm exec tsx --test scripts/local/sourcing-canary-scan.test.ts scripts/local/sourcing-canary-invoker.test.ts scripts/local/sourcing-canary-core.test.ts`
5. **Web and the live spec.** Section 4.7 and the web tests of section 6.
   `pnpm --filter @provena/web exec vitest run src/features/roles/components/sourcing/sourcing-controls.test.tsx src/features/roles/sourcing-actions.test.ts`
6. **Corpus replay unaffected.**
   `pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts`
   passes with the fixture untouched. `pnpm check`. Commit 2.
7. **Migration.** Section 4.2, then its `diff` check.
8. **Pins.** Section 4.3, all rows, plus the `schema-compatibility.test.ts`
   comment (section 7).
   `pnpm --filter @provena/database exec vitest run test/schema-compatibility.test.ts`
   and
   `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts`
9. **pgTAP.** Section 6, `176`. (Run by the orchestrator, section 8.)
   `pnpm check`. Commit 3.
10. **Docs.** Section 9. `pnpm check`. Commit 4.

## 6. Test plan

**`packages/database/test/sourcing-run-repository.test.ts`** (in
`describe("loadSourcingRunResultsPage")`, new cases; commit 1):

- "loads the last page of a run that keeps more than 500 people":
  `paginationJson: { page: 124, pageSize: 25, totalCount: 3_076, totalPages: 124, rangeStart: 3_076, rangeEnd: 3_076, hasPrevious: true, hasNext: false }`
  with the existing one-row `rowsJson`; expect `outcome: "loaded"` and
  `pagination: { page: 124, totalCount: 3_076 }`. This throws today.
- "loads more than 500 company filter options": override `companyOptionsJson`
  with the 501 options below and expect 501 `companyOptions`. This throws
  today.

  ```ts
  Array.from({ length: 501 }, (_, index) => ({
    value: `name:company ${index}`,
    label: `Company ${index}`,
  }));
  ```

- "refuses a row total above the sanity bound": the first fixture with
  `totalCount: 100_001`, `totalPages: 4_001`, `page: 4_001`,
  `rangeStart: 100_001`, `rangeEnd: 100_001` → rejects with `safeDatabaseError`.

**`supabase/tests/176_sourcing_scan_pages.test.sql`** (`plan(57)` unchanged:
three assertions are rewritten, none added; D13). Rewrite the block at 560-657:

- Section comment: "page_cap: page 21 is claimable; forty persisted pages force
  ordinal 41 to stop."
- The revision assertion names `20261006000000` for both columns; description
  "the forty-page cap revision raises the runtime floor to itself".
- The attribute assertion (security definer, volatile, empty search path,
  worker-only execute) is unchanged.
- Keep the request and the two status updates. Seed persisted pages with
  `generate_series(1, 20)`.
- Keep the gate reset, claim ordinal 21 into `page21_`, and assert
  `:'page21_outcome' || ':' || :'page21_page_ordinal'` is `page:21` ("the
  twenty-first page is claimable under a forty-page cap").
- Settle that row directly, as today: the `update` at 635-639 with
  `cursor_out = 'cursor-21'` and `page_ordinal = 21`; then insert pages 22-40
  with `generate_series(22, 40)`.
- Claim ordinal 41 into `page_cap_`; description "the forty-first page claim
  stops on page_cap". The completion assertion that follows is unchanged.

**`packages/contracts/test/sourcing-run.test.ts`**, 240-249: title "defaults
the credit cap to 250 credits, inside the stored range"; `toBe(250_000)`.

**`packages/application/test/sourcing-company-facts.test.ts`**, 3054-3083:

- page 1 → `117_000`, page 4 → `108_000`, page 10 → `90_000` (comment: "Forty
  pages … page 1 leaves thirty-nine");
- add ordinal 20 → `60_000` to the first case (the old last page now reserves
  twenty more);
- "holds nothing on the last claimable page or beyond it": ordinals 40 and 42
  → 0;
- the explicit-cap case is unchanged.

**`packages/application/test/sourcing-chat-estimate.test.ts`**:

- `:248`: `expect(sourcingChecklistScanPageCap).toBe(40)` (the case's inputs,
  1% for 200 matches, still exceed the cap);
- keep the 5% / 100 matches case as it is (20 pages, 60,000, not capped) and
  retitle it "projects a 5% rate for 100 matches at twenty pages";
- add "projects a 5% rate for 200 matches at forty pages without exceeding the
  page cap":
  `{ companyCreditsPerPageMilli: 0, matchesPer100: 5, pageCreditsMilli: 3_000, requestedMatchCount: 200 }`
  → `{ creditsMilli: 120_000, exceedsPageCap: false, pages: 40, requestedMatchCount: 200 }`.

**`packages/application/test/sourcing-run-scan.test.ts`** (the fixture headroom
at line 69 stays 30,000; D12):

- 947-949: keep the assertions; comment becomes "30,000 headroom − 3,000 search
  = 27,000, less than the 117,000 held back for the thirty-nine further pages at
  3,000 each."
- 959-969: retitle "keeps about 130 credits for history on the first page at
  the default cap"; comment "250,000 − 3,000 search − 30 snapshot − 117,000
  reserve = 129,970." Assertions unchanged.
- 971-974: `runAtOrdinal(19)` → `runAtOrdinal(39)`; comment "On page 39 only
  one more page (3,000) must stay funded, leaving 27,000 − 30 − 3,000 for
  history." (At ordinal 19 the reserve is now 63,000 and the case would fail.)
- 1067: `runStage("today", 19)` → `runStage("today", 39)`, so the budget would
  allow history and the case still proves a today-measured definition buys
  none.
- 1121 and 1142: `pageOrdinal: 20` and the call's `20` → `40`, so the reserve
  is 0 and exactly two histories fit as before.
- 1228 / 1234 and 1288 / 1294: `claimAt(20)` and the call's `20` → `40` (at 20
  the first passes for the wrong reason and the second fails).
- 1381 and 1402: `pageOrdinal: 20` and the call's `20` → `40`.
- 1050 (`runStage("while_there", 1)`) and 1312 (`claimAt(1)`) are unchanged.

**`apps/workflows/src/inngest/execute-sourcing-scan.test.ts`**, 239-277:
retitle "scans past twenty pages and stops on the forty-first claim";
`pageOrdinal <= 40`; `remainingCreditMilli: 250_000`; expect
`search.requests` of length 40 and the last claim called with `(ids.job, 41)`.
If the forty-step run nears the default test timeout, give this case an
explicit timeout of 20 s rather than shortening it.

**`apps/workflows/testkit/verify-sourcing-run-integration.ts`**, 2692-2694:
comment only. "At the default 250-credit cap page one keeps about 131 credits
after reserving thirty-nine further pages (250,000 − 1,500 − 30 − 117,000),
enough for this scenario's history lookup." No behaviour change: the scenario
still expects one snapshot call and one history call.

**`scripts/local/sourcing-canary-scan.test.ts`**, 343-361: "stops on page_cap
after forty pages"; build 42 pages (`length: 42`); expect 40 requests. The
default 30,000 cap in `scanRun` is enough: each two-person page is priced at
60 milli, so forty cost 2,400. This case fails against the old 40-iteration
guard, which is what proves D9.

**`scripts/local/sourcing-canary-invoker.test.ts`**, 684-686: comment only,
"before the forty-page cap could apply". Every assertion holds.

**`apps/web/src/features/roles/components/sourcing/sourcing-controls.test.tsx`**
(D6, D7):

- 495-500: `overCapEstimate` becomes `companyCreditsMilli: 3300`,
  `matchCount: 1`. Comment: "matchCount 1 / sampleSize 100 -> a 1% rate;
  projected for the default 50 "Matches to find": pages = ceil(50 / 1) = 50,
  capped at the page cap of 40 -> creditsMilli = 40 \* (3,000 + 3,300) =
  252,000 (252 credits), over the fixed 250-credit cap."
  `underCapEstimate` is unchanged.
- 1151 and 1340: "…would use about 252 credits — more than the 250-credit cap.
  The search will likely stop early once it reaches the cap."
- 1191-1211: retitle "submits directly at exactly 250 credits";
  `companyCreditsMilli: 3250`.
- 1213-1233: retitle "submits directly for a projection the 100-credit cap used
  to stop"; `latestEstimate: { ...overCapEstimate, companyCreditsMilli: 2100, matchCount: 2 }`
  (25 pages × 5,100 = 127,500; under M0's caps 102,000 against 100,000).
- The `creditCapMilli: 30000` values on stored-run fixtures (903, 958, 1014,
  1070, 1268) are a stored run's own cap and stay.

**`apps/web/src/features/roles/sourcing-actions.test.ts`**:

- `creditCapMilli: 100_000` → `250_000` at 1110, 1178, 1420 and 1526 (literals,
  so a wrong constant fails here);
- the three over-cap fixtures (1138, 1188, 1490) and the Find N more
  acknowledged case (1535): `companyCreditsMilli: 3_300`; comment at 1134-1136:
  "200 requested matches project 100 pages, capped at 40: 40 \* (3,000 + 3,300)
  = 252,000 milli-credits, over the 250,000 cap";
- 1157-1163 and 1507-1514: retitle "… for a projection the 100-credit cap used
  to stop"; `companyCreditsMilli: 2_100`; comment "200 matches at 2% -> 40 pages
  \* (3,000 + 2,100) = 204,000 milli-credits (102,000 over twenty pages
  before)";
- **new**, Run: "requests 200 matches at a 5% rate with no company spend
  without an acknowledgement": `estimateFixture({ companyCreditsMilli: 0, matchCount: 5, sampleSize: 100 })`,
  `checklistRunForm({ requestedMatchCount: "200" })` → `{ status: "queued" }`
  and `requestSourcingRun` called with
  `objectContaining({ creditCapMilli: 250_000, requestedMatchCount: 200 })`;
- **new**, Run: "requests the run at exactly 250 credits":
  `companyCreditsMilli: 3_250`, `matchCount: 2`, 200 matches → queued without
  an acknowledgement;
- the stored-run fixture at 1354 (`creditCapMilli: 30_000`) stays.

**`apps/web/e2e/sourcing-scan.spec.ts`** (D8):

- 152-154: "well under the 250-credit cap";
- 174-182: `companyCreditsMilli: 3_300`, `matchCount: 1`; comment "matchCount 1
  / sampleSize 100 -> a 1% rate; projected for 50 matches: pages = ceil(50 / 1)
  = 50, capped at the page cap of 40 -> creditsMilli = 40 \* (3,000 + 3,300) =
  252,000 (252 credits), over the fixed 250-credit cap";
- 443: the 252 / 250 sentence;
- 386-422, **replaced**: "starts a 200-match run at a 5% rate without the
  confirmation": seed
  `{ ...underCapEstimate, matchCount: 5, nearMissCount: 2 }` (company spend 0),
  choose 200 in "Matches to find", expect the line
  "~18,500 in pool · 5% of a 100-person sample passed · about 120 credits for 200 matches",
  click Run, expect no dialog title and the queued feedback. Comment:
  "matchCount 5 / sampleSize 100 -> a 5% rate; for 200 matches pages = ceil(200
  / 5) = 40, exactly the page cap -> 40 \* 3,000 = 120,000 (120 credits), under
  the 250-credit cap."

Not changed: `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`
(three recorded projections hold `pages: 10`, `exceedsPageCap: true`; recorded
tool output, never recomputed), `sourcing-chat.spec.ts` and
`sourcing-chat.test.tsx` (stored projections are data),
`sourcing-checklist.test.tsx` and `sourcing-lineage.spec.ts` (no cap value),
every canary acceptance and evidence file.

## 7. Migration, schema floor and compatibility

One migration, `20261006000000_sourcing_scan_page_cap_40.sql` (section 4.2):
the 286th revision. Head and all three floors move to it (D1). Comment to
append in `packages/database/test/schema-compatibility.test.ts` after line 171:

```ts
//
// M5 (PRO-320, 20261006000000) replaces `claim_sourcing_run_page` again on
// its unchanged signature so a checklist scan stops at forty pages, not
// twenty. The credit cap is still enforced in SQL, but a worker built before
// this revision ends its page loop at ordinal 25 and would dead-letter a
// scan the new database lets run past it, so the head and every floor raise
// to it.
```

No Prisma projection, backup classification, grant, RLS or prompt row changes.
`scripts/database/sourcing-chat-prompt-schema-drift.test.ts` is untouched: it
names the prompt v18 migration, not the head.

## 8. Validation

| Scope                | Command                                                                                                                                                                             | Run by       | Local Supabase stack |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------- |
| Narrow               | The commands in section 5, in order                                                                                                                                                 | Implementer  | No                   |
| Migration copy       | The `diff` in section 4.2                                                                                                                                                           | Implementer  | No                   |
| Pin sweep            | The `grep` in section 4.3                                                                                                                                                           | Implementer  | No                   |
| Docs                 | `pnpm exec prettier --check AGENTS.md README.md docs` and `git diff --check`                                                                                                        | Implementer  | No                   |
| Repository           | `pnpm check` at each of the four commits                                                                                                                                            | Implementer  | No                   |
| Database             | `pnpm check:database:core` (pgTAP `01`, `02`, `63`, `176`; resets local data)                                                                                                       | Orchestrator | **Yes**              |
| Workflow integration | `pnpm local:setup`, then `pnpm test:integration` (not in the pull request's CI)                                                                                                     | Orchestrator | **Yes**              |
| Browser              | `pnpm local:setup`, `pnpm build:test`, then `pnpm --filter @provena/web exec playwright test e2e/sourcing-scan.spec.ts e2e/sourcing-lineage.spec.ts` (neither is in the smoke lane) | Orchestrator | **Yes**              |
| Remote               | `CI` and `Database` on the pull request head (`bash scripts/codex/ci-status.sh <PR>`)                                                                                               | Orchestrator | No                   |

Order for the orchestrator: `pnpm check:database:core`, `pnpm local:setup`,
`pnpm test:integration`, `pnpm local:setup`, the Playwright command. One slice
holds the stack at a time.

Use Node 24.19.0: prefix commands with
`PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"` when the shell's default
Node differs.

Not run: the canary, the eval recorder, the live attribute spec, any provider
call, any hosted command. No test in this slice runs 4,000 rows through the
results read, a continuation carry or the judgement fallback (D21).

## 9. Documentation

Edit current-behaviour statements in place, turn M0's `AGENTS.md` paragraph
into history, and add one M5 paragraph (D16). Recorded evidence is not edited.

**`AGENTS.md`**, in place:

| Line (at `4831ca216`) | Old                                                            | New                                                                                                                   |
| --------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 2152                  | `(default 100,000, ~100 credits; 30,000 before PRO-315)`       | `(default 250,000, ~250 credits; 100,000 from PRO-315 to PRO-320, 30,000 before)`                                     |
| 2160                  | `because twenty pages at up to 30 seconds each`                | `because forty pages at up to 30 seconds each`                                                                        |
| 2166                  | `` `page_cap` (twenty pages, ``                                | `` `page_cap` (forty pages, ``                                                                                        |
| 2345                  | `up to the twenty-page cap`                                    | `up to the forty-page cap`                                                                                            |
| 2474                  | `the run's fixed 100-credit cap`                               | `the run's fixed 250-credit cap`                                                                                      |
| 2896                  | `the 100-credit cap (PRO-315, below) leaves about 40 credits.` | `the 100-credit cap (PRO-315, below) left about 40 credits and the 250-credit cap (PRO-320, below) leaves about 130.` |

Left as they are: 1896, 1951 and 1991 (the canary, which keeps 30) and
3071-3077 (the recorded 2026-10-04 live results, which name the 100-credit cap
of that day).

Replace M0's paragraph (2936-2956, "A checklist run and a Find N more
continuation now stop at 100 credits …" through "No hosted run has exercised
the new caps.") with:

> M0 (PRO-315; migration `20261005000000`) raised the caps from 30 credits and
> ten pages to 100 credits and twenty pages: `private.claim_sourcing_run_page`
> answered `page_cap` at ordinal 21 (`create or replace` on the unchanged
> signature, so its grants were untouched) and the head and all three floors
> moved to `20261005000000`. With that cap the first page's history reserve
> was nineteen further pages at 3 credits (57 credits), which left about 40
> credits for the 2-credit headcount and funding history fetch where the
> 30-credit cap left none. M5 (PRO-320, below) replaced both values. What M0
> settled still holds: the cap is fixed, not chosen by the Member; a run keeps
> the cap stored on its row; the local canary keeps its own 30-credit scan cap,
> bounds and recorded evidence while its in-memory claim stand-in follows the
> product's page stop; and ADR 0010 names the backstop as ten pages, its value
> when the decision was accepted.

New paragraph, directly after M4's paragraph (ends "No hosted environment has
run v18. Rollback is a forward migration (Operations runbook).") and before
"Verify this boundary…":

> A checklist run and a Find N more continuation now stop at 250 credits or
> forty pages (4,000 scanned people), whichever comes first (M5, PRO-320;
> migration `20261006000000`). `sourcingRunDefaultCreditCapMilli` is 250,000 and
> `sourcingScanPageCap` is 40; `private.claim_sourcing_run_page` answers
> `page_cap` at ordinal 41 (`create or replace` on the unchanged signature
> again), and the head, all three floors and the staging bridge's target move
> to `20261006000000`. Forty pages of people search cost about 120 credits, so
> a run with no company requirement stops on the page cap, and a request for
> 200 matches at a 5% sample rate projects forty pages and about 120 credits
> and starts without the over-cap dialog. The dialog opens only when the Run
> card's re-projection is above 250 credits, which at forty pages needs an
> estimate with more than 3.25 credits of company-facts spend a page. On page 1
> the history reserve is thirty-nine further pages at 3 credits (117 credits),
> which leaves about 130 credits of a full cap for the 2-credit history fetch.
> The 25-per-page limit now binds, so that surplus is spent over the first
> three pages (at most 65 companies a run, under the unchanged 100-per-run
> limit); once it is spent, later pages' snapshots come out of the
> people-search reserve. A checklist with a company requirement therefore
> still stops on `credit_cap` well before page 40: the 2026-10-04 live run
> spent 82 of its 100 credits on company facts for 600 people, and fetching
> snapshots only for the employers a requirement reads is a recorded
> follow-up. The results reader's adapter
> (`packages/database/src/sourcing-run-repository.ts`) no longer refuses a run
> that keeps more than 500 people or 500 distinct current companies; that
> limit was the legacy batch maximum, and a sanity bound of 100,000 replaces
> it. Unlike M0, the floor move is needed for safety: a worker built before
> this change ends its page loop at ordinal 25 and would dead-letter a scan
> the new database lets run past it, so workers are retired before the
> migration, as the release cutover already requires. A run requested before
> this change keeps the cap stored on its row and can now claim past page 20
> until that cap is spent. The local canary keeps its own 30-credit scan cap;
> its claim stand-in follows the forty-page stop. No hosted run and no live
> provider run has exercised the new caps.

**`README.md`**, in place: 1484-1485 "a twenty-page cap, or a milli-credit cap
(default 100,000)" → "a forty-page cap, or a milli-credit cap (default
250,000)"; 1522 "the fixed 100-credit cap" → "the fixed 250-credit cap".
Replace the PRO-315 paragraph (1621-1627) with:

> A checklist run and a Find N more continuation now stop at 250 credits or
> forty pages (4,000 people), whichever comes first (PRO-320, migration
> `20261006000000`); the caps were 100 credits and twenty pages from PRO-315
> (`20261005000000`) and 30 credits and ten pages before. The Run card's
> over-cap confirmation opens only for a projection above 250 credits. A run's
> first three pages can afford the 2-credit company history fetch for up to
> about 65 companies. A run with a company requirement still stops early on
> company-lookup cost. The results table now loads a run that keeps more than
> 500 people. The local canary keeps its own 30-credit scan cap.

**`docs/PRD.md`**: line 98 "hits a page cap of twenty or a milli-credit cap
(default 100,000, ~100 credits)" → "hits a page cap of forty or a milli-credit
cap (default 250,000, ~250 credits)"; line 134 "(default about 100 credits)" →
"(default about 250 credits)"; line 135 "exceed the fixed 100-credit run cap" →
"exceed the fixed 250-credit run cap".

**`docs/SUPABASE_IMPLEMENTATION.md`**, after the PRO-319 paragraph (1733-1735),
add:

> PRO-320 then adds `20261006000000`, which replaces
> `private.claim_sourcing_run_page` on its unchanged signature again so a
> checklist scan stops at forty pages instead of twenty. Grants are untouched.
> The head and every floor follow it; here the floor also keeps a worker whose
> page loop ends at ordinal 25 off a database that claims past it.

and in the paragraph at 1737-1746: head and three minimums `20261006000000`;
"286 revisions"; the bridge sentence's last boundary `20261006000000`.

**`docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:685`**: "Because twenty pages" →
"Because forty pages".

**`docs/OPERATIONS_RUNBOOKS.md`**: line 1139 "four scans of 100 credits each" →
"four scans of 250 credits each"; lines 1140-1141 "each scan of at most 100
credits, the run cap since PRO-315" → "each scan of at most 250 credits, the
run cap since PRO-320". Lines 903-909, 945 and 1004 describe the canary and
stay.

**`docs/plans/smart-sourcing-search.md`** (current-behaviour statements only):
line 588 "twenty-page cap, ten before PRO-315" → "forty-page cap; twenty from
PRO-315, ten before"; line 1005 "a fixed 100-credit cap (30 until PRO-315,
2026-10-03)" → "a fixed 250-credit cap (100 from PRO-315 to PRO-320, 30
before)". Section 19 and the progress log are recorded evidence and stay.

**`docs/plans/company-funding-milestones/plan.md`**:

- header: Tracking ends "to PRO-320"; Target "run caps of 250 credits/40
  pages";
- Outcome: "One run can scan up to 4,000 people inside a 250-credit cap.";
- decisions table: add "M-D6 | The checklist run's credit cap goes from 100 to
  250 and its page cap from 20 to 40 pages (owner, 2026-10-04), so a run with
  no company requirement can reach 200 matches at a 5% match rate. Accepted: a
  run with a company requirement still stops early on company-lookup cost
  until M2 F4.";
- delivery table: add row M5 (this branch, base `main`, depends on M0,
  status, pull request). Leave the M0 to M4 rows as they are;
- a short "M5" slice section pointing at this file;
- follow-ups: add the four of section 10;
- progress log and validation table: one row each when implemented and when
  validated.

No edit: `docs/DATABASE_ARCHITECTURE.md`, `docs/adr/0010-checklist-sourcing-engine.md`
(D17), `apps/web/messages/en.json`, `pro-315-m0-run-caps.md`.

## 10. Risks, follow-ups and rollback

| Risk                                                                                                                  | Mitigation                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A run can spend up to 250 Crustdata credits where it spent 100, and a Find N more another 250                         | Owner decision M-D6. The cap is enforced in SQL before every page and bounds company facts.                                                                                      |
| An old worker on the new database dead-letters a scan after page 25                                                   | Floors move with the head; workers are retired before the migration (section 4.9). Stated in the pull request.                                                                   |
| A run with a company requirement still stops on `credit_cap` after about 11 to 17 pages                               | Accepted (ticket). The Run card names the stop reason and the people and company split. Follow-up M2 F4.                                                                         |
| Up to 65 history fetches a run (20 at M0) on a path that has run in one live scan                                     | Unchanged code, bounded by the page budget, the per-page and per-run limits, the 120 s phase deadline and the shared gate. Follow-up M2 F2 orders history by how decisive it is. |
| The results read, the continuation carry and the judgement fallback are linear in kept rows and unmeasured at 4,000   | R2, R10, R13: set-based or bounded per row, inside 10 s (web) and 60 s (worker). Not tested at scale in this slice (D21). Follow-ups below.                                      |
| Judgement spend for a judged version doubles in the worst case (about US$8 at the measured rate, US$115 at the bound) | Stated in section 4.8 and the pull request. No guard added (D22).                                                                                                                |
| A scan holds one of the two global scan slots up to 100 minutes in the worst case, and the shared 30 rpm gate with it | Per-Role concurrency is 1; a third Role's scan queues; chat tools wait on the gate as they do today.                                                                             |
| The company filter lists one item per distinct company and can pass 1,000 items                                       | Works; long. Follow-up below (D5).                                                                                                                                               |
| `create or replace` drops `security definer` or the search path if an attribute is not restated                       | Rule 2 of section 4.2, the `diff` check, and the pgTAP attribute assertion.                                                                                                      |
| The staging lane edits the same bridge lines before M5 merges                                                         | Rebase, keep the lane's version of everything except the target literals, re-run the two infrastructure tests.                                                                   |
| The live attribute spec, if re-run, can spend up to 250 credits a scan                                                | Spec comment and runbook sentence updated; the spec still needs the owner's separate go-ahead.                                                                                   |

Follow-ups to record in `plan.md`:

| Source | Follow-up                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M5     | Measure the results read, a Find N more carry and the judgement fallback on a run of 4,000 rows; batch the fallback admission if it nears the worker's 60 s statement timeout. |
| M5     | Make the results company filter searchable or cap its options server-side; it now lists every distinct current company of a run.                                               |
| M5     | Run one live scan at the new caps and record scanned people, the credit split and the wall time (needs the owner's go-ahead; Crustdata was out of credit on 2026-10-04).       |
| M5     | The carry comment in `20260929000000_sourcing_run_lineage.sql` still says "10 x 100"; correct it the next time that function is replaced.                                      |

Rollback:

1. Revert commit 2's TypeScript (constants 100,000 and 20, the canary guard,
   comments, tests). Keep commit 1: the results read fix stands on its own.
2. Never edit the applied migration. Add a forward migration that is this
   one's copy with `> 20` and the old comment, with its own revision row, and
   move the head, floors and bridge pins to it.
3. Runs stored with a 250,000 cap keep it; under a twenty-page cap they stop
   on `page_cap` at claim 21. Nothing needs repair.

## 11. Decisions

Each is taken as recommended; none is open.

| ID  | Decision                                                     | Options                                                                                                                                                                                                                     | Taken and why                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Do the floors move, and what keeps an old worker out?        | (a) **Recommended:** head and all three floors in this migration, relying on the release cutover that retires workers first. (b) Two releases: code with unchanged floors first, the migration later. (c) Head only.        | (a). The ticket says so. (c) is unsafe here (an old worker dead-letters past page 25). (b) is safe but needs two hosted releases for one constant, and the cutover already retires workers before a floor move.     |
| D2  | The staging bridge's pinned target                           | (a) **Recommended:** re-pin to `20261006000000`, add the accepted and refused boundary rows, and move both "October 5" sentences. (b) Leave it, so the bridge refuses.                                                      | (a). M0, M1 and M4 each did this; (b) breaks the path from the October 1 source to `main`.                                                                                                                          |
| D3  | Commit order                                                 | (a) **Recommended:** results fix, then TypeScript caps, then the database, then docs. (b) M0's order (database first).                                                                                                      | (a). With (b) one commit pairs a forty-page database with a worker loop that ends at 25. With (a) the middle state is a build that over-reserves against a twenty-page database, which is safe.                     |
| D4  | The results adapter's 500 limits                             | (a) **Recommended:** one named bound of 100,000 for the row total and the option count, with tests. (b) 4,000. (c) Remove the bounds. (d) Leave them.                                                                       | (a). (d) breaks the results table for the runs this ticket enables. (b) is wrong for a continued lineage, which carries its parent's rows. (c) drops a check on database output the adapter otherwise always makes. |
| D5  | The company filter with many options                         | (a) **Recommended:** leave the `Select` as it is; record a follow-up. (b) Cap or search the options in this slice.                                                                                                          | (a). (b) needs a change to the reader's SQL and its contract, which is a feature of its own.                                                                                                                        |
| D6  | Over-cap fixture                                             | (a) **Recommended:** 1% rate, 3,300 milli company spend, 50 matches (40 pages, 252 credits); 3,250 for the exact boundary. (b) Keep 2% and select 100 matches in each test. (c) Keep 2% / 50 matches with 7,100 (25 pages). | (a). Two fields change in each fixture and the projection is page-capped, as the ticket asks. (c) is not capped and rounds from 252.5. (b) adds a select interaction to every case.                                 |
| D7  | The "old cap used to stop it" case                           | (a) **Recommended:** reuse M0's over-cap fixture (2%, 2,100). (b) Delete the case.                                                                                                                                          | (a). It pins that 102 credits no longer opens the dialog.                                                                                                                                                           |
| D8  | The browser acceptance case                                  | (a) **Recommended:** replace M0's 100-match case with 200 matches at 5% and no company spend ("about 120 credits for 200 matches"). (b) Keep both.                                                                          | (a). The 100-match case (90 credits) is trivially under 250 and each browser case seeds a Role and a chat turn.                                                                                                     |
| D9  | The canary driver's iteration guard                          | (a) **Recommended:** `(sourcingChecklistScanPageCap + 1) * 2`. (b) A larger literal.                                                                                                                                        | (a). A later cap change cannot put the guard under the claim count again.                                                                                                                                           |
| D10 | The worker's loop ceiling                                    | (a) **Recommended:** keep `sourcingChecklistScanPageCap + 5` (45); fix the comment. (b) Widen the margin.                                                                                                                   | (a). The database stops at 41; five spare ordinals are a backstop that is never reached.                                                                                                                            |
| D11 | History limits (25 a page, 100 a run)                        | (a) **Recommended:** keep both. (b) Raise the per-page limit so the surplus is spent on page 1. (c) Lower the per-run limit to cap history spend.                                                                           | (a). The plan's constraint is that these limits keep their rules. The per-page limit spreads spend over three pages; the per-run limit does not bind (65 < 100). (c) belongs with follow-up M2 F2.                  |
| D12 | History cases in `sourcing-run-scan.test.ts`                 | (a) **Recommended:** keep the 30,000 fixture and move ordinals 19 → 39 and 20 → 40. (b) Raise the fixture headroom.                                                                                                         | (a). Same shape as M0's edit; the default-cap case already pins the surplus.                                                                                                                                        |
| D13 | pgTAP shape and count                                        | (a) **Recommended:** seed 1-20, claim 21 through the door, seed 22-40, claim 41; replace the revision assertion; `plan(57)` unchanged. (b) Also keep the page-11 claim and the old revision assertion (`plan(59)`).         | (a). Page 21 is the first ordinal the old function refused. A second door claim in one transaction would need a second gate reset for no new proof.                                                                 |
| D14 | A test tying the SQL literal to the TypeScript constant      | (a) **Recommended:** none. (b) A script test that parses the migration.                                                                                                                                                     | (a). pgTAP pins 40 and 41; the estimate test pins 40. Either drifting fails. M0 chose the same.                                                                                                                     |
| D15 | Live spec deadlines                                          | (a) **Recommended:** scale by 2.5 (12 → 30, 25 → 60 minutes; timeouts 25 → 45, 40 → 75). (b) Leave them.                                                                                                                    | (a). M4 sized them for a 100-credit scan; a 250-credit scan with company facts is expected to run about 2.5 times as long. Not run in M5; the next paid run corrects them if needed.                                |
| D16 | Docs shape                                                   | (a) **Recommended:** fix current-behaviour sentences in place, turn M0's `AGENTS.md` paragraph into history, add one M5 paragraph; replace the README paragraph. (b) Append only.                                           | (a). (b) leaves two paragraphs that each say "now" with different caps.                                                                                                                                             |
| D17 | ADR 0010's "ten-page backstop"                               | (a) **Recommended:** leave the accepted ADR. (b) Edit the number.                                                                                                                                                           | (a). The decision stands; only a parameter moved. M0 chose the same.                                                                                                                                                |
| D18 | A runbook rollback entry                                     | (a) **Recommended:** none; section 10 and the pull request carry it. (b) Add one.                                                                                                                                           | (a). A revert plus a forward migration, with no procedure of its own.                                                                                                                                               |
| D19 | The evaluation fixture's recorded projections                | (a) **Recommended:** leave. (b) Re-record.                                                                                                                                                                                  | (a). Recorded tool output; the v18 recording is already owed and will record under the new caps.                                                                                                                    |
| D20 | `creditCapMilli: 30000` on stored-run fixtures               | (a) **Recommended:** leave. (b) Change to 250000.                                                                                                                                                                           | (a). They model a stored run's own cap; nothing reads them against the default.                                                                                                                                     |
| D21 | A test at 4,000 rows                                         | (a) **Recommended:** none in this slice; state the three unmeasured paths and record a follow-up. (b) Add a database scenario that persists 4,000 results.                                                                  | (a). (b) needs 4,000 people, snapshots and evaluations in a fixture and would slow the blocking Database workflow; the paths are set-based or bounded per row.                                                      |
| D22 | A guard on judgement spend                                   | (a) **Recommended:** none; state the worst case. (b) Cap the survivors judged in one run.                                                                                                                                   | (a). (b) changes which people are judged, a product decision outside this ticket.                                                                                                                                   |
| D23 | The function comment                                         | (a) **Recommended:** replace the PRO-315 sentence with the PRO-320 one. (b) Append a second sentence.                                                                                                                       | (a). The comment describes the function as it is.                                                                                                                                                                   |
| D24 | Other rows of `plan.md`'s delivery table (M0 to M4 statuses) | (a) **Recommended:** leave them. (b) Mark them merged.                                                                                                                                                                      | (a). Not this ticket's to settle.                                                                                                                                                                                   |

## 12. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. No AI attribution of any
kind, in commits or the pull request. Stage explicit paths. `pnpm check` is
green after each.

1. `fix(sourcing): load results for a run that keeps more than 500 people`

   Body: the results page adapter refused a filtered total above 500 and more
   than 500 company options, the legacy batch maximum; a paged checklist run
   and a continued lineage have no such ceiling, so a large run read as
   unavailable. Both checks now use one sanity bound of 100,000.
   Files: `packages/database/src/sourcing-run-repository.ts`,
   `packages/database/test/sourcing-run-repository.test.ts`.
   Footer: `Refs: PRO-320`

2. `feat(sourcing): raise checklist run caps to 250 credits and forty pages`

   Body: the default credit cap and the page cap constants; a run with no
   company requirement now stops on the page cap at 4,000 people; the first
   three pages keep about 130 credits for history; the canary stand-in follows
   the product and its driver guard is derived from the cap, while the
   canary's own cap stays 30.
   Files: `packages/contracts`, `packages/application`, `apps/workflows`
   (worker comment, test, testkit comment), `scripts/local` (canary scan, core
   comment, two tests), `apps/web` (comment, two test files, two e2e specs).
   Footer: `Refs: PRO-320`

3. `feat(database): stop a checklist scan at forty pages`

   Body: the migration replaces `claim_sourcing_run_page` on its unchanged
   signature; ordinal 41 stops on `page_cap`; the head and the three floors
   move to `20261006000000` and the staging bridge's target follows; the floor
   keeps a worker whose loop ends at ordinal 25 off this database.
   Files: the migration; `schema-compatibility.ts` and its test; the
   provisioning script and test; `deploy-staging.yml` and its test; pgTAP `01`,
   `02`, `63`, `176`; `docs/SUPABASE_IMPLEMENTATION.md`.
   Footer: `Refs: PRO-320`

4. `docs(sourcing): record the 250-credit and forty-page run caps`

   Files: `AGENTS.md`, `README.md`, `docs/PRD.md`,
   `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/plans/smart-sourcing-search.md`,
   `docs/plans/company-funding-milestones/` (this file and `plan.md`).
   Footer: `Refs: PRO-320`

Between commits 2 and 3 TypeScript reserves and projects for forty pages while
the database stops at twenty. That is the safe direction (section 4.9) and no
test compares the two.

## 13. Handoff

The implementer reports: the four commit SHAs; the output of every command in
section 5 and of `pnpm check` at each commit; the two-hunk `diff` of section
4.2; the `grep` of section 4.3; any line reference that had moved; and any
conflict with the staging lane in the four bridge files. The orchestrator adds
the results of `pnpm check:database:core`, `pnpm test:integration`, the two
Playwright specs, and the pull request's `CI` and `Database` runs, naming which
evidence came from GitHub.

The pull request states: the spend change (100 → 250 credits a run); that web
and workflows deploy together and workers are retired before the migration,
with the reason (section 4.9); the results read fix and why it is in this
slice; the history numbers of section 4.8; that a run with a company
requirement still stops early; the three unmeasured paths; that the staging
bridge's target moved with the head; and the rollback of section 10.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                  | Next step                       |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 2026-10-04 | `4831ca216` | Plan written. Every line reference read at this SHA. The planner ran one command against a scratch copy outside the repository (the `diff` of section 4.2) and no test, database command, install or provider call. | Implementer: section 5, step 0. |
| 2026-10-04 | `200fff5e7` | Commit 1: the results reader's 500-row and 500-option limits replaced by a 100,000 sanity bound, with three tests. `pnpm check` green.                                                                              | Constants and tests.            |
| 2026-10-04 | `3d8fbd1b7` | Commit 2: constants 250,000 and 40, worker comment, canary iteration guard derived from the cap, web, workflow, canary and e2e tests, live spec deadlines. `pnpm check` green.                                      | Migration and pins.             |
| 2026-10-04 | `90a556124` | Commit 3: migration `20261006000000` (the two-hunk `diff` held), head, floors, staging bridge and pgTAP `01`, `02`, `63`, `176`. `pnpm check` green. pgTAP, integration and browser runs are the orchestrator's.    | Docs commit.                    |
