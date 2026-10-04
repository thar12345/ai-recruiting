# PRO-315 (M0): checklist run caps of 100 credits and 20 pages

| Field                    | Value                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Status                   | `Active`                                                                                                     |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                                           |
| Tracking                 | [PRO-315](https://linear.app/provena-os/issue/PRO-315), project P-PRO-16                                     |
| Target                   | [Company funding milestones](./plan.md), slice M0 (decision M-D5)                                            |
| Branch                   | `feat/pro-315-m0-run-caps`, cut from the plan branch on top of `main`                                        |
| Pull request base        | `main`                                                                                                       |
| Verified repository base | `5e73c7bdacf47c5fae60786c72d7e2083559a8fb` for every line reference                                          |
| Last verified            | 2026-10-03                                                                                                   |
| Review cadence           | Re-verify section 2 if `main` moves the schema head, `deploy-staging.yml` or the scan worker before M0 lands |

## 1. Outcome

A checklist sourcing run and a Find N more continuation stop at 100 credits or
20 pages (2,000 scanned people), whichever comes first. Today both caps stop a
run near 50 matches at a 5% match rate: 30 credits and ten pages are each
1,000 people.

### Acceptance criteria

1. `sourcingRunDefaultCreditCapMilli` is `100_000` and both web actions pass it
   to `private.request_sourcing_run`.
2. `sourcingScanPageCap` is `20`; `private.claim_sourcing_run_page` claims page
   11 through 20 and answers `stop` / `page_cap` at ordinal 21.
3. The over-cap dialog (Run and Find N more) opens only when the re-projection
   is above 100 credits, and its text names a 100-credit cap.
4. Plan success measure A5: a run asked for 100 matches at a 5% sample rate
   starts without the dialog, and an eleventh page is claimable.
5. The schema head and the three runtime floors are `20261005000000` at every
   pin listed in section 3.3.
6. The local canary's credit cap, per-case bounds, reservation and recorded
   evidence are unchanged.
7. `pnpm check` is green at every commit; `CI` and `Database` are green on the
   pull request head.

### Brief statements that were wrong or incomplete, and how each is settled

| Brief statement                                                                                                   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "head and three floors move … at every pin (… `provision-hosted-database.ts` …, `deploy-staging.yml` …)"          | The last ordinary floor move (T7, `757b8af90`) did **not** touch `provision-hosted-database.ts`, `deploy-staging.yml` or `staging-deployment-workflow.test.ts`. Those hold the staging bridge's reviewed target, re-pinned by #645 (`8161f0b5b`). Moving them is a decision (D2), not a mechanical pin move. Taken: re-pin.                                                                                                                          |
| "any ten-page loop bound, step limit, or wait horizon tied to ten pages" in the scan worker                       | None exists. The worker's defensive ceiling is 25 (`execute-sourcing-scan.ts:24`), above the new stop ordinal 21; the wait horizon is per page. Only a comment is stale.                                                                                                                                                                                                                                                                             |
| "the 2-credit history fetch becomes affordable (25 companies a page, 100 a run)"                                  | Those two limits stay but no longer bind. The surplus is 100 − 20 × 3 = 40 credits for the whole run, so about 20 history fetches a run, bought on the first page. Section 3.7.                                                                                                                                                                                                                                                                      |
| Tests "built around 30 credits / ten pages" (listed files)                                                        | The list is right, but two entries need more than new numbers. `sourcing-run-scan.test.ts` has three history cases pinned to ordinals 9 and 10 that fail or pass for the wrong reason. `verify-sourcing-run-integration.ts`'s company-facts scenario fails outright (its 60-credit cap leaves 1.47 credits of surplus under a 20-page reserve), and only `pnpm test:integration` runs it, which neither `pnpm check` nor the pull request's CI does. |
| "the canary's own pinned bounds … must not change"                                                                | Kept. But the canary's in-memory claim stand-in has its own literal `maximumPageOrdinal = 10`, which is a mirror of the SQL door, not a bound. It follows the product (D3); one canary unit test's stop reason changes from `page_cap` to `credit_cap`.                                                                                                                                                                                              |
| Docs list                                                                                                         | `docs/DATABASE_ARCHITECTURE.md` states no cap value (no edit). `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:685` and `docs/OPERATIONS_RUNBOOKS.md:1110-1111` do and are not in the list. ADR 0010 says "ten-page backstop" and is left alone (D9).                                                                                                                                                                                                     |
| (not in the brief) `docs/SUPABASE_IMPLEMENTATION.md:1724-1726` says the staging bridge "now refuses by design"    | Stale since #645. Corrected in M0's edit of that paragraph.                                                                                                                                                                                                                                                                                                                                                                                          |
| (not in the brief) `apps/web/e2e/sourcing-attributes.live.spec.ts:412` asserts a live scan spends at most 30      | After M0 a live scan may spend up to 100 credits. The assertion and the runbook sentence that prices that check are updated (D7).                                                                                                                                                                                                                                                                                                                    |
| (not in the brief) the evaluation fixture holds recorded projections computed under ten pages (`pages: 10`, etc.) | Recorded tool output, not asserted against a recomputation. Left untouched.                                                                                                                                                                                                                                                                                                                                                                          |

## 2. Current state (verified at `5e73c7bda`)

### 2.1 Where the two caps live

| Claim                                                                                                                                                                                                                | Source                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `sourcingRunDefaultCreditCapMilli = 30_000`; the allowed range is 1,000 to 1,000,000.                                                                                                                                | `packages/contracts/src/sourcing-run.ts:94-99`                                                                                |
| SQL accepts 1,000 to 1,000,000 milli-credits, so 100,000 needs no SQL change.                                                                                                                                        | `supabase/migrations/20260929000000_sourcing_run_lineage.sql:292-293`, `:870`                                                 |
| Run compares its re-projection with the constant and passes the constant as the cap; Find N more does the same.                                                                                                      | `apps/web/src/features/roles/sourcing-actions.ts:1024`, `:1042`, `:1229`, `:1247`                                             |
| The Run card compares both re-projections with the constant and passes `cap` to the dialog copy. A doc comment says "the cap stays at 30 credits".                                                                   | `apps/web/src/features/roles/components/sourcing/sourcing-controls.tsx:731`, `:754`, `:1114`, `:1168`, `:680`                 |
| The dialog copy takes `{cap, number}`; no message holds a literal 30. `en.json` does not change.                                                                                                                     | `apps/web/messages/en.json:1087-1090`                                                                                         |
| `sourcingScanPageCap = 10`, "mirrors `claim_sourcing_run_page`'s own SQL page cap". `companyHistoryReserveMilli` defaults its `pageCap` to it.                                                                       | `packages/application/src/sourcing-company-facts.ts:1153-1171`                                                                |
| `sourcingChecklistScanPageCap` re-exports it; `projectSourcingChecklistScan` caps `pages` at it. Only this alias is exported from the package index.                                                                 | `packages/application/src/sourcing-chat-estimate.ts:50-54`, `:86-88`; `packages/application/src/index.ts:1610`                |
| The scan worker passes `companyHistoryReserveMilli(claim)` with the default cap.                                                                                                                                     | `packages/application/src/sourcing-run-scan.ts:544`                                                                           |
| SQL: `if computed_stop_reason is null and p_page_ordinal > 10 then … 'page_cap'`. This is the newest body of the function (five migrations define it; none is later).                                                | `supabase/migrations/20261001000000_sourcing_scan_company_budget.sql:376-382` (function at `:110-459`, comment at `:461-462`) |
| That migration dropped and recreated the function, then granted execute to `provena_worker` only. A `create or replace` on the same signature keeps owner and grants (precedent: `20260927140000`, lines 20-21, 24). | `20261001000000…sql:108`, `:464-466`; `20260927140000_sourcing_scan_company_credit_visibility.sql:20-24`                      |
| The canary's in-memory claim stand-in has its own `maximumPageOrdinal = 10` and documents itself as reproducing the door "rather than approximating".                                                                | `scripts/local/sourcing-canary-scan.ts:24-34`, `:49`, `:305`                                                                  |
| The canary's scan cap is its own constant, `sourcingCanaryScanCreditCap = 30`; no script reads `sourcingRunDefaultCreditCapMilli`.                                                                                   | `scripts/local/sourcing-canary-core.ts:157-164`; `scripts/local/sourcing-canary.ts:1200`                                      |
| The chat prompt (v16) and the tool descriptions never state either cap. The estimate tool returns `projection.pages` and `exceedsPageCap`, which follow the constant.                                                | Searched every `*sourcing_chat_prompt*` migration and `packages/contracts/src/sourcing-chat-tools.ts:586-596`                 |
| The integration testkit requests checklist runs at the default cap, except the company-facts scenario (60,000, "enough headroom for its two employers") and the continuation scenario (3,000).                       | `apps/workflows/testkit/verify-sourcing-run-integration.ts:383`, `:2685-2692`, `:2812`, `:2928`, `:2375`                      |
| The live attribute spec asserts `credits <= 30` and titles two cases "inside 30 credits".                                                                                                                            | `apps/web/e2e/sourcing-attributes.live.spec.ts:412`, `:521`, `:555`                                                           |

### 2.2 The scan worker's runtime budget

| Claim                                                                                                                                                                                           | Source                                                                                                          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| One Inngest step per page; the loop runs to `maximumPageOrdinal = 25`, whose comment says the door "always stops by ordinal 11". 25 is above the new stop ordinal, 21.                          | `apps/workflows/src/inngest/execute-sourcing-scan.ts:21-24`, `:106`                                             |
| The rate-gate wait is bounded per page (five waits, ten minutes), not per run.                                                                                                                  | `execute-sourcing-scan.ts:16-20`, `:120-147`                                                                    |
| A page step is at most a 30 s search plus a 120 s company-facts phase, inside a 180 s lease re-issued at every claim and a 300 s route ceiling. None depends on the page count.                 | `sourcing-run-scan.ts:431`, `:104`; `20261001000000…sql:441`; `apps/workflows/src/app/api/inngest/route.ts:131` |
| Worst-case steps: 11 per page (one run, five sleeps, five retries) × 20 + the stop claim = 221, inside Inngest's 1,000-step limit. A normal run is 21 steps. Step outputs are identifiers only. | `execute-sourcing-scan.ts:106-147`                                                                              |
| No function-level timeout is configured. Concurrency is 2 scans in total and 1 per Role, so a run that scans twice as many pages holds a slot about twice as long.                              | `execute-sourcing-scan.ts:84-104`                                                                               |
| The existing worker tests cover one and two pages; nothing proves the loop past ten.                                                                                                            | `apps/workflows/src/inngest/execute-sourcing-scan.test.ts:139-237`                                              |

### 2.3 Schema head and floor pins

The last ordinary floor move was T7 (`757b8af90`, `git show --stat`). It
touched exactly: the migration, `packages/database/src/schema-compatibility.ts`
and its test, the inventory in `scripts/database/provision-hosted-database.test.ts`,
pgTAP `01`, `02` and `63`, and `docs/SUPABASE_IMPLEMENTATION.md`.

#645 (`8161f0b5b`) then re-pinned the staging bridge (`slack_contract_bridge`)
from the October 2 head to `20261004050000`. The bridge takes staging from the
exact October 1 source to the head `main` carries; it refuses unless the checked
head equals its pinned target (`provision-hosted-database.ts:439-443`). #646 and
#647 only changed preflight reporting. Whether staging has been bridged is
hosted state this plan does not read.

| Pin                                                     | Location at `5e73c7bda`                                                                                  | Kind                         |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `MAX_`, `MINIMUM_RUNTIME_`, `WEB_MIN_`, `WORKER_MIN_`   | `packages/database/src/schema-compatibility.ts:2-5`                                                      | Head and three floors        |
| The four `expect(...)` lines and the comment above them | `packages/database/test/schema-compatibility.test.ts:148-153`                                            | Head and three floors        |
| Migration inventory, last entry `select 281`            | `scripts/database/provision-hosted-database.test.ts:1976-1981`                                           | Inventory (one entry a file) |
| Revision count 281, current and minimum revision        | `supabase/tests/01_foundations_structure.test.sql:230-232`                                               | Head and floor               |
| Eight revision literals                                 | `supabase/tests/02_foundations_privileges.test.sql:401`, `407`, `413`, `435`, `441`, `447`, `462`, `468` | Head and floor               |
| Newest revision and its description                     | `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9`                                       | Head                         |
| Bridge target in the release check                      | `scripts/database/provision-hosted-database.ts:373-374`, `:441`; boundary list `:382-396`                | Bridge target (D2)           |
| Bridge boundaries the test accepts and refuses          | `scripts/database/provision-hosted-database.test.ts:2575-2576`, `:2612-2626`, `:2637-2644`               | Bridge target (D2)           |
| Bridge target in the workflow                           | `.github/workflows/deploy-staging.yml:27`, `:526-527`, `:626-627`, `:629`                                | Bridge target (D2)           |
| Bridge target the workflow test requires                | `scripts/infrastructure/staging-deployment-workflow.test.ts:824-825`                                     | Bridge target (D2)           |

Revision literals in those files that are **not** the head or a floor and must
not change:

- `deploy-staging.yml:544-545` (the retired scoped-sending bridge's target
  `20261001020000`), `:560-561` (the historical bridge), `:607` (the source
  deployment's commit SHA), `:614-617` (the October 1 **source**:
  `20261001030000` / `20261001020000`), `:653-697` and `:726-749` (older
  bridges' sources and targets).
- `provision-hosted-database.ts:182-287`, `:332-333`, `:342-356` (older bridges),
  `:376` (`fromCurrent < "20261001030000"`, the source), and the thirteen
  existing rows of the boundary list at `:383-395`.
- `staging-deployment-workflow.test.ts:828-829` (the source) and `:1355-1360`.
- `scripts/infrastructure/prepare-staging-maintenance.ts` and its test (source
  revisions only).

### 2.4 Tests built on the old caps

| Test                                                                                            | What it pins today                                                                                                               |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `supabase/tests/176_sourcing_scan_pages.test.sql:560-609` (`plan(54)` at `:9`)                  | Ten persisted pages, claim 11 → `stop:page_cap`.                                                                                 |
| `packages/application/test/sourcing-company-facts.test.ts:2016-2041`                            | Reserve 27,000 at page 1, 18,000 at page 4, 0 at pages 10 and 12.                                                                |
| `packages/application/test/sourcing-run-scan.test.ts:897-960`, `:1029-1142`                     | History is bought at ordinal 9 and at ordinal 10 with exact headroom; fixture headroom is 30,000 (`:67`).                        |
| `packages/application/test/sourcing-chat-estimate.test.ts:241-251`                              | Uses the constant, so it passes unchanged; nothing pins the value 20.                                                            |
| `apps/web/src/features/roles/components/sourcing/sourcing-controls.test.tsx:1080-1096`, `:1151` | Over-cap fixture: 2% rate, 100 milli company spend → 10 × 3,100 = 31,000; text "about 31 credits — more than the 30-credit cap". |
| `apps/web/src/features/roles/sourcing-actions.test.ts:1128-1150`, `:1154-1176`, `:1454-1493`    | Same fixture at 200 matches (31,000 > 30,000) for Run and Find N more.                                                           |
| `apps/web/e2e/sourcing-scan.spec.ts:152-181`, `:404`                                            | Same fixture and the same dialog sentence.                                                                                       |
| `apps/workflows/testkit/verify-sourcing-run-integration.ts:2685-2692`, `:2819-2822`             | 60,000 cap so page 1 can buy one history; fails if `enrichCalls !== 1`.                                                          |
| `scripts/local/sourcing-canary-scan.test.ts:343-361`                                            | "stops on page_cap after ten pages".                                                                                             |
| `scripts/local/sourcing-canary-invoker.test.ts:665-702`                                         | A ten-page scan at the canary's 30-credit cap stops `page_cap`.                                                                  |

`apps/web/e2e/sourcing-scan.spec.ts` is not in the blocking browser smoke
(`scripts/ci-browser-smoke.sh` selects one sourcing case), and
`pnpm test:integration` runs only in the nightly `Regression` workflow
(`.github/workflows/regression.yml:115`). Both must be run locally for this
slice.

## 3. Design

### 3.1 Constants

- `packages/contracts/src/sourcing-run.ts`: `sourcingRunDefaultCreditCapMilli = 100_000 as const`.
  Comment: "The default credit cap for a checklist scan, in milli-credits: 100
  credits (PRO-315; 30 before). Twenty pages of people search cost about 60 of
  it at 0.03 credits a result; the rest is for company facts."
- `packages/application/src/sourcing-company-facts.ts`: `sourcingScanPageCap = 20 as const`.
  Comment: "most twenty pages". No change to `companyHistoryReserveMilli`.
- `packages/application/src/sourcing-chat-estimate.ts:50-53`: comment only
  ("twenty pages of one hundred profiles each").

No new constant, no new export, no contract shape change.

### 3.2 Migration `supabase/migrations/20261005000000_sourcing_scan_page_cap.sql`

Shape (the header and footer are the ones every recent migration uses, for
example `20261001000000…sql:1-6` and `:468-474`):

```sql
begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- (header comment, below)

create or replace function private.claim_sourcing_run_page(
  p_job_id uuid,
  p_page_ordinal integer
)
returns table ( … the same sixteen columns … )
language plpgsql
volatile
security definer
set search_path = ''
as $function$
… body …
$function$;

comment on function private.claim_sourcing_run_page(uuid, integer) is '…';

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261005000000', '20261005000000', null);

reset search_path;
reset role;

commit;
```

Rules:

1. Copy `20261001000000_sourcing_scan_company_budget.sql` lines 110-459 (the
   whole `create function … $function$;` statement) verbatim. Change exactly
   three things:
   - line 110: `create function` → `create or replace function`;
   - lines 376-379, the comment, to:

     ```sql
       -- The page cap: twenty pages of one hundred profiles each is 2,000
       -- profiles, about 60 of the 100-credit default cap at the observed
       -- 0.03 credits/result rate (PRO-315; ten pages before). The backstop
       -- when x-credits-used is missing.
     ```

   - line 380: `p_page_ordinal > 10` → `p_page_ordinal > 20`.

2. `create or replace` resets every attribute that is not restated. Keep
   `language plpgsql`, `volatile`, `security definer` and
   `set search_path = ''` exactly as lines 132-135 have them.
3. Do not drop the function and do not issue `grant` or `revoke`: the signature
   and return shape are unchanged, so the owner and the worker-only execute
   grant survive (precedent `20260927140000`). pgTAP proves it (section 5).
4. Re-issue `comment on function` with the text of lines 461-462 plus one
   sentence: `PRO-315 (M0): the page cap is twenty pages, so ordinal 21 stops on page_cap (ten before).`
5. Header comment: the ticket, that only the page-cap literal and its comment
   change, that the credit cap needs no SQL change because
   `request_sourcing_run` already accepts 1,000 to 1,000,000, and that a run
   stored with a 30,000 cap is unaffected because it cannot reach page 11.
6. No table, column, constraint, policy, index, grant or Prisma change.
   `private.sourcing_scan_credit_projection` and
   `private.sourcing_scan_remaining_credit_milli` are not touched.

Mechanical check before committing. It must print exactly two hunks: line 1
(`create function` → `create or replace function`), and one five-line hunk
holding the four comment lines and the `> 10` line, which are adjacent:

```sh
diff <(sed -n '110,459p' supabase/migrations/20261001000000_sourcing_scan_company_budget.sql) \
     <(awk '/^create or replace function private.claim_sourcing_run_page/,/^\$function\$;/' \
         supabase/migrations/20261005000000_sourcing_scan_page_cap.sql)
```

### 3.3 Head, floors and the staging bridge: the exact pin list

Every `20261004050000` below becomes `20261005000000` unless stated.

| File                                                              | Edit                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/database/src/schema-compatibility.ts`                   | Lines 2-5: all four constants.                                                                                                                                                                                                                                |
| `packages/database/test/schema-compatibility.test.ts`             | Lines 150-153: the four expectations. Append the comment in section 6 after line 149.                                                                                                                                                                         |
| `scripts/database/provision-hosted-database.test.ts`              | After line 1981 append the inventory entry `20261005000000_sourcing_scan_page_cap.sql`, name `sourcing_scan_page_cap`, `select 282`, version `20261005000000`.                                                                                                |
| `supabase/tests/01_foundations_structure.test.sql`                | Lines 230-232: count `282`, both revisions.                                                                                                                                                                                                                   |
| `supabase/tests/02_foundations_privileges.test.sql`               | The eight literals at 401, 407, 413, 435, 441, 447, 462, 468.                                                                                                                                                                                                 |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql`    | Line 8, and append ", and the checklist scan page cap migration" to the description on line 9.                                                                                                                                                                |
| `scripts/database/provision-hosted-database.ts` (D2)              | Lines 373-374 and both literals on 441. Add `["20261005000000", "20261005000000"],` after line 395.                                                                                                                                                           |
| `scripts/database/provision-hosted-database.test.ts` (D2)         | Line 2576: "October 4 head" → "October 5 head". Add `["20261005000000", "20261005000000"]` after line 2625 (accepted). Add `["20261005000000", "20261004050000"]` to the refused list after line 2643 (the new head on the previous floor is not a boundary). |
| `.github/workflows/deploy-staging.yml` (D2)                       | Line 27: "reviewed October 4 head" → "reviewed October 5 head". Lines 526, 527, 626, 627, 629.                                                                                                                                                                |
| `scripts/infrastructure/staging-deployment-workflow.test.ts` (D2) | Lines 824-825.                                                                                                                                                                                                                                                |

Nothing else in those four bridge files changes; section 2.3 lists the
literals that stay.

### 3.4 Scan worker (`apps/workflows/src/inngest/execute-sourcing-scan.ts`)

Replace lines 21-24 with a ceiling derived from the cap, same value as today
(D4):

```ts
/** `claim_sourcing_run_page` stops by the ordinal after the page cap (21).
 * This is only a defensive ceiling on the worker's own loop, a few pages
 * above that stop, and should never be reached. */
const maximumPageOrdinal = sourcingChecklistScanPageCap + 5;
```

Import `sourcingChecklistScanPageCap` from `@provena/application` beside
`runSourcingScanPage`. No other worker change: retries, concurrency, the wait
horizon and the failure handler are per page or per run, not per page count
(section 2.2).

### 3.5 Local canary

- `scripts/local/sourcing-canary-scan.ts`: delete the literal at line 49, import
  `sourcingChecklistScanPageCap` from `@provena/application` (the module the
  file already imports from) and use it at line 305. Line 28:
  "`page_cap` (ordinal above the product's page cap, twenty)".
- `scripts/local/sourcing-canary-core.ts:157-159`: comment only. "The per-run
  credit cap the canary's scans are requested with. It was the Run card's cap
  when the cohort was recorded; the product's default is 100 credits since
  PRO-315, and the canary keeps 30 so its reservation, bounds and recorded
  evidence stay valid." The value stays `30`.
- Nothing else in `sourcing-canary-core.ts`, `sourcing-canary.ts`, the
  reservation (185 credits, US$15), any `acceptance`, or any
  `docs/LOCAL_SOURCING_CANARY_*EVIDENCE.json` changes. The canary is not run.

Effect on the canary at its 30-credit cap: a scan can still claim at most ten
3-credit pages, so the claim for page 11 now answers `credit_cap` where it
answered `page_cap`. Both are continuation-eligible
(`sourcing-canary-scan.ts:98-109`). History was never affordable at 30 credits
(the reserve already equalled the budget) and still is not.

### 3.6 Web

- `sourcing-controls.tsx:680-681`: "the cap stays at 100 credits".
- No other source change: the comparison, the cap passed to the door and the
  dialog's `cap` all read the constant.
- `apps/web/e2e/sourcing-attributes.live.spec.ts` (D7): line 412 becomes
  `expect(credits).toBeLessThanOrEqual(sourcingRunDefaultCreditCapMilli / 1000)`
  with the import from `@provena/contracts`; the two titles at 521 and 555 end
  "then a scan inside the run cap". This spec is not run in M0.

### 3.7 What the new numbers do (worked)

Run-card projection: `pages = min(ceil(N / matchesPer100), 20)`,
`credits = pages × (3,000 + companyCreditsMilli)`, dialog when
`credits > 100,000`.

| Sample rate | Matches asked | Company milli a page | Pages          | Projected milli | Dialog                       |
| ----------- | ------------- | -------------------- | -------------- | --------------- | ---------------------------- |
| 50%         | 50            | 0                    | 1              | 3,000           | No                           |
| 5%          | 100           | 0                    | 20             | 60,000          | No (A5)                      |
| 5%          | 100           | 1,500                | 20             | 90,000          | No (old caps: 45,000, yes)   |
| 2%          | 50            | 100                  | 20 (25 capped) | 62,000          | No (old caps: 31,000, yes)   |
| 2%          | 50            | 2,000                | 20             | 100,000         | No (equal is not above)      |
| 2%          | 50            | 2,100                | 20             | 102,000         | **Yes**, "about 102 credits" |

The dialog needs more than 2,000 milli of company spend a page at twenty
pages, or at least nine pages at the estimate's largest possible company spend
(9,000: its 12-credit ceiling less the 3-credit sample).

History reserve, `(20 − ordinal) × pageSize × 30` at page size 100:

| Page ordinal | 1      | 4      | 10     | 19    | 20  | 22  |
| ------------ | ------ | ------ | ------ | ----- | --- | --- |
| Reserve      | 57,000 | 48,000 | 30,000 | 3,000 | 0   | 0   |

Accepted side effect (documented, not prevented). At a full 100-credit cap,
page 1 has `100,000 − 3,000` (its search) `− 57,000` (reserve) = 40,000 less
its snapshot charges for history, so at most 20 of the 2-credit history
fetches. At 30 credits the same sum was zero. Two consequences to state in the
docs and the pull request:

- The surplus is spent once. After page 1 uses it, each later page's budget
  equals its reserve, so history is in practice bought on the first page and
  totals about 20 companies a run. The 25-a-page and 100-a-run limits remain
  and do not bind.
- Snapshots keep the page's whole budget, so on later pages they come out of
  the people-search reserve. A run that spent the surplus on history and then
  pays 1 credit of snapshots a page stops on `credit_cap` near page 15, not at
  page 20. "Whichever comes first" covers it; M4's live check will measure it.

### 3.8 Compatibility

| Mix                                              | Behaviour                                                                                                                                                                                                                               |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New database, old web, old worker                | Runs are requested at 30,000 and cannot reach page 11 (ten pages cost 30,000 at the claim's price). Unchanged behaviour.                                                                                                                |
| New database, new web, old worker                | The run has a 100,000 cap; the old worker reserves for ten pages, so it buys up to 25 histories on page 1 and more on page 2, and the run stops on `credit_cap` after fewer pages. The cap is never exceeded (SQL and the budget hold). |
| Old database, new builds                         | Refused at readiness: the new builds' floors are above the old head.                                                                                                                                                                    |
| A run stored before M0 (cap 30,000) still active | It keeps its stored cap; the page cap of 20 is unreachable for it.                                                                                                                                                                      |
| An estimate stored before M0                     | Its stored `projection` was computed for ten pages. The Run card re-projects from the sample, so the dialog is right; the old chat bubble keeps its old line.                                                                           |

Deploy web and workflows together, as for every floor move. Readiness does not
stop Inngest handlers already running; the middle row is the exposure, and it
is safe.

## 4. Implementation steps

Run each narrow command before moving on. Line numbers are at `5e73c7bda`;
re-check them if `main` moved.

0. **Baseline.** `git status --short` is clean; `pnpm install --frozen-lockfile`
   if `node_modules` is missing. Run the narrow commands of step 3 once to see
   them green.
1. **Migration.** Section 3.2, then its `diff` check.
2. **Pins.** Section 3.3, all rows, plus the `schema-compatibility.test.ts`
   comment (section 6).
   `pnpm --filter @provena/database exec vitest run test/schema-compatibility.test.ts`
   and
   `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts`
3. **pgTAP.** Section 5, `176`. (Run by the orchestrator, section 7.)
4. **Constants and worker.** Sections 3.1 and 3.4, with the tests of section 5
   for `packages/contracts`, `packages/application` and `apps/workflows`.
   `pnpm --filter @provena/contracts exec vitest run test/sourcing-run.test.ts`,
   `pnpm --filter @provena/application exec vitest run test/sourcing-company-facts.test.ts test/sourcing-run-scan.test.ts test/sourcing-chat-estimate.test.ts`,
   `pnpm --filter @provena/workflows exec vitest run src/inngest/execute-sourcing-scan.test.ts`
5. **Integration testkit.** Section 5, `verify-sourcing-run-integration.ts`
   (typecheck only here; the orchestrator runs it).
6. **Canary stand-in.** Section 3.5 and its two tests.
   `pnpm exec tsx --test scripts/local/sourcing-canary-scan.test.ts scripts/local/sourcing-canary-invoker.test.ts scripts/local/sourcing-canary-core.test.ts`
7. **Web.** Section 3.6 and the web tests of section 5.
   `pnpm --filter @provena/web exec vitest run src/features/roles/components/sourcing/sourcing-controls.test.tsx src/features/roles/sourcing-actions.test.ts`
8. **Corpus replay unaffected.**
   `pnpm --filter @provena/integrations exec vitest run test/sourcing-chat-evaluation.test.ts`
   passes with the fixture untouched.
9. **Docs.** Section 8.
10. **Gates.** Section 7. Commit as section 11 says.

## 5. Test plan

**`supabase/tests/176_sourcing_scan_pages.test.sql`** (`plan(54)` → `plan(57)`).
Rewrite the block at 560-609:

- Section comment: "page_cap: page 11 is claimable; twenty persisted pages
  force ordinal 21 to stop."
- Before the request, two new assertions:
  - the revision row `20261005000000` exists with
    `minimum_runtime_revision = '20261005000000'` and a null `release_sha`
    ("the page cap revision raises the runtime floor to itself");
  - one `ok(...)` that `private.claim_sourcing_run_page(uuid, integer)` has
    `prosecdef`, `provolatile = 'v'`, `proconfig = array['search_path=""']`,
    that `provena_worker` has execute and `provena_web` does not ("the replaced
    claim door is still a volatile security-definer function with an empty
    search path that only the worker may execute").
- Keep the request, the two status updates and the insert of persisted pages
  1-10 as they are.
- Reset the gate (the block the file already uses,
  `update app.crust_token_rate_gate set next_allowed_at = '-infinity', cooldown_until = null where singleton;`),
  claim ordinal 11 into `page11_`, and assert
  `:'page11_outcome' || ':' || :'page11_page_ordinal'` is `page:11` ("the
  eleventh page is claimable under a twenty-page cap").
- Settle that row directly, in the shape of the seeded rows:
  `update app.sourcing_run_pages set status = 'persisted', settled_at = pg_catalog.transaction_timestamp(), returned_count = 100, credits_used_milli = 3000, cursor_out = 'cursor-11', cursor_state = 'more_available' where sourcing_run_id = :'cap_request_run_id'::uuid and page_ordinal = 11;`
  then insert pages 12-20 with `generate_series(12, 20)`.
- Claim ordinal 21 into `page_cap_` and keep the existing assertion with the
  description "the twenty-first page claim stops on page_cap". The completion
  assertion that follows is unchanged.

**`packages/contracts/test/sourcing-run.test.ts`** (new `describe("checklist scan caps")`):
`sourcingRunDefaultCreditCapMilli` is `100_000` and lies between the minimum
and maximum constants.

**`packages/application/test/sourcing-company-facts.test.ts`**, 2016-2041:

- page 1 → `57_000`, page 4 → `48_000` (comment: "Twenty pages … page 1 leaves
  nineteen");
- "holds nothing on the last claimable page or beyond it": ordinals 20 and 22
  → 0;
- add ordinal 10 → `30_000` to the first case (the old last page now reserves
  ten more);
- the explicit-cap case is unchanged.

**`packages/application/test/sourcing-chat-estimate.test.ts`**:

- add `expect(sourcingChecklistScanPageCap).toBe(20)` to the cap case at 241;
- add "projects a 5% rate for 100 matches at twenty pages without exceeding the
  page cap": `{ companyCreditsPerPageMilli: 0, matchesPer100: 5, pageCreditsMilli: 3_000, requestedMatchCount: 100 }`
  → `{ creditsMilli: 60_000, exceedsPageCap: false, pages: 20, requestedMatchCount: 100 }`.

**`packages/application/test/sourcing-run-scan.test.ts`** (the fixture headroom
at line 67 stays 30,000; D10):

- 939-949: keep the assertions; comment becomes "30,000 headroom − 3,000 search
  = 27,000, less than the 57,000 held back for the nineteen further pages."
- **New**, directly after it: "keeps about 40 credits for history on the first
  page at the default cap". Same helper with the claim's
  `remainingCreditMilli: sourcingRunDefaultCreditCapMilli` (give `runAtOrdinal`
  an optional second argument for it). 100,000 − 3,000 − 30 − 57,000 = 39,970:
  expect `reserveHistory` called with `companyIds: [1]`.
- 951-959: ordinal 9 → 19; comment "On page 19 only one more page (3,000) must
  stay funded, leaving 27,000 − 30 − 3,000 for history."
- 1029-1044: assertions unchanged; retitle "buys snapshots but no history when
  the reserve leaves no surplus, leaving the stage not known".
- 1046-1052: `runStage("today", 9)` → `runStage("today", 19)`, so the budget
  would allow history and the case still proves a today-measured definition
  buys none.
- 1054-1142: `pageOrdinal: 10` → `20` in the claim (1101) and in the
  `runSourcingScanPage` call (1122), so the reserve is 0 and exactly two
  histories fit as before.

**`apps/workflows/src/inngest/execute-sourcing-scan.test.ts`** (new case after
184-237): "scans past ten pages and stops on the twenty-first claim".
`claimSourcingScanPage` is a `mockImplementation` that returns a `page` claim
for ordinals 1-20 (the existing claim object with that `pageOrdinal`) and
`{ outcome: "stop", stopReason: "page_cap", claimToken, jobId, runId }` for 21.
Expect no error, the result `{ outcome: "completed", stopReason: "page_cap" }`,
`search.requests` of length 20, and the last claim called with `(ids.job, 21)`.

**`apps/workflows/testkit/verify-sourcing-run-integration.ts`** (D6): delete
`companyFactsScenarioCreditCapMilli` and its comment (2685-2692) and the two
`{ creditCapMilli: … }` arguments (2812, 2928), so both runs use the default.
Add one sentence to `exerciseCompanyFacts`'s doc comment: "At the default
100-credit cap page one keeps about 41 credits after reserving nineteen further
pages (100,000 − 1,500 − 30 − 57,000), enough for this scenario's history
lookup." The continuation scenario's 3,000 cap (2375) is unchanged.

**`scripts/local/sourcing-canary-scan.test.ts`**, 343-361: "stops on page_cap
after twenty pages"; build 22 pages (`length: 22`); expect 20 requests. The
default 30,000 cap in `scanRun` is enough: each two-person page is priced at
60 milli.

**`scripts/local/sourcing-canary-invoker.test.ts`**, 665-702: the scan
assertion at 686 becomes `"credit_cap"` (ten 3-credit pages spend the canary's
30 credits; page 11 is refused on credits before the twenty-page cap).
Comments at 685 and 701-702 say "stopped on its credit cap". Every other
assertion in the case holds: page count 10, eleven searches, the continuation's
own figures.

**`apps/web/src/features/roles/components/sourcing/sourcing-controls.test.tsx`**:

- hoist `overCapEstimate` and `underCapEstimate` (1080-1113) to module scope
  above `describe("SourcingControls Run")` so the Find N more describe can use
  them;
- `overCapEstimate.companyCreditsMilli: 2100`; comment per the last row of the
  table in 3.7;
- line 1151: "…would use about 102 credits — more than the 100-credit cap. …";
- **new** "submits directly at exactly 100 credits": `companyCreditsMilli: 2000`,
  no dialog, action called once without `acknowledgeCreditCap`;
- **new** "submits directly for a projection the 30-credit cap used to stop":
  `companyCreditsMilli: 100`, no dialog;
- **new**, in the Find N more describe: with `checklistCompletedLatestRun()` and
  `overCapEstimate`, clicking "Find more" opens the dialog with the same
  102 / 100 sentence, does not call the action, and "Run anyway" posts
  `acknowledgeCreditCap = "1"`.
- The `creditCapMilli: 30000` values on run fixtures (870, 925, 981, 1037, 1224) are a stored run's own cap and stay (D11).

**`apps/web/src/features/roles/sourcing-actions.test.ts`**:

- the four over-cap fixtures (1135, 1158, 1459, 1481): `companyCreditsMilli: 2_100`;
  comment at 1131-1133: "200 requested matches project 100 pages, capped at 20:
  20 × (3,000 + 2,100) = 102,000 milli-credits, over the 100,000 cap";
- the under-cap Run case (1094): also expect
  `requestSourcingRun` called with `creditCapMilli: 100_000` (a literal, so a
  wrong constant fails here);
- the Find N more happy path (1376): add `creditCapMilli: 100_000` to its
  `objectContaining`;
- **new**, Run and Find N more, one each: the old fixture
  (`companyCreditsMilli: 100`, `matchCount: 2`, 200 matches → 62,000) is
  requested without an acknowledgement.

**`apps/web/e2e/sourcing-scan.spec.ts`**:

- 152-154: "well under the 100-credit cap";
- 174-181: `companyCreditsMilli: 2_100`; comment "pages = ceil(50 / 2) = 25,
  capped at the page cap of 20 → 20 × (3,000 + 2,100) = 102,000 (102 credits),
  over the fixed 100-credit cap";
- 404: the 102 / 100 sentence;
- **new** (A5), in the same describe: seed
  `{ ...underCapEstimate, companyCreditsMilli: 1_500, matchCount: 5, nearMissCount: 2 }`,
  choose 100 in "Matches to find", expect the line
  "~18,500 in pool · 5% of a 100-person sample passed · about 90 credits for 100 matches",
  click Run, expect no dialog title and the queued feedback. (20 × 4,500 =
  90,000. Under the old caps this was 45,000 against 30,000 and opened the
  dialog.)

Not changed: `packages/integrations/test/fixtures/sourcing-chat-evaluation.json`,
`sourcing-chat.spec.ts` and `sourcing-chat.test.tsx` (stored projections are
data), `sourcing-checklist.test.tsx` (stored run caps), every canary
acceptance and evidence file.

## 6. Migration, schema floor and compatibility

One migration, `20261005000000_sourcing_scan_page_cap.sql` (section 3.2): the
282nd revision. Head and all three floors move to it (D1). Comment to append in
`packages/database/test/schema-compatibility.test.ts` after line 149:

```ts
//
// M0 (PRO-315, 20261005000000) replaces `claim_sourcing_run_page` on an
// unchanged signature so a checklist scan stops at twenty pages, not ten.
// Either build is safe against either database, because the credit cap is
// enforced in SQL, but a build that reserves history and projects the Run
// card for twenty pages must not run against a database that stops at
// ten, so the head and the floors raise to it, as every sourcing revision
// has.
```

No Prisma projection, backup classification, grant, RLS or prompt row changes.
`scripts/database/sourcing-chat-prompt-schema-drift.test.ts` is untouched and
still names `20261004050000_sourcing_chat_prompt_v16.sql`, which is correct:
that is the prompt migration, not the head.

## 7. Validation

| Scope                | Command                                                                                                                                                                             | Run by       | Local Supabase stack |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------- |
| Narrow               | The commands in section 4, in order                                                                                                                                                 | Implementer  | No                   |
| Migration copy       | The `diff` in section 3.2                                                                                                                                                           | Implementer  | No                   |
| Docs                 | `pnpm exec prettier --check AGENTS.md README.md docs` and `git diff --check`                                                                                                        | Implementer  | No                   |
| Repository           | `pnpm check`                                                                                                                                                                        | Implementer  | No                   |
| Database             | `pnpm check:database:core` (pgTAP `01`, `02`, `63`, `176`; resets local data)                                                                                                       | Orchestrator | **Yes**              |
| Workflow integration | `pnpm local:setup`, then `pnpm test:integration` (the company-facts scenario of section 5; not in the pull request's CI)                                                            | Orchestrator | **Yes**              |
| Browser              | `pnpm local:setup`, `pnpm build:test`, then `pnpm --filter @provena/web exec playwright test e2e/sourcing-scan.spec.ts e2e/sourcing-lineage.spec.ts` (neither is in the smoke lane) | Orchestrator | **Yes**              |
| Remote               | `CI` and `Database` on the pull request head (`bash scripts/codex/ci-status.sh <PR>`)                                                                                               | Orchestrator | No                   |

Order for the orchestrator: `pnpm check:database:core`, `pnpm local:setup`,
`pnpm test:integration`, `pnpm local:setup`, the Playwright command. One slice
holds the stack at a time.

Not run: the canary, the eval recorder, the live attribute spec, any provider
call, any hosted command.

## 8. Documentation

Edit current-behaviour statements in place and add one paragraph each to
`AGENTS.md` and `README.md` (D8). Recorded evidence is not edited.

**`AGENTS.md`**, in place:

| Line (at `5e73c7bda`) | Old                                                                                                                                                             | New                                                                                                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2152                  | `(default 30,000, ~30 credits)`                                                                                                                                 | `(default 100,000, ~100 credits; 30,000 before PRO-315)`                                                                                                                                                                       |
| 2160                  | `because ten pages at up to 30 seconds each`                                                                                                                    | `because twenty pages at up to 30 seconds each`                                                                                                                                                                                |
| 2166                  | `` `page_cap` (ten pages, ``                                                                                                                                    | `` `page_cap` (twenty pages, ``                                                                                                                                                                                                |
| 2345                  | `up to the ten-page cap`                                                                                                                                        | `up to the twenty-page cap`                                                                                                                                                                                                    |
| 2474                  | `the run's fixed 30-credit cap`                                                                                                                                 | `the run's fixed 100-credit cap`                                                                                                                                                                                               |
| 2894-2896             | `with the default 30-credit cap that reserve leaves no history budget on a full page, so most while-there readings come from the snapshot or an earlier cache.` | `with the 30-credit cap of the time that reserve left no history budget on a full page, so most while-there readings came from the snapshot or an earlier cache; the 100-credit cap (PRO-315, below) leaves about 40 credits.` |

Left as they are: 1896, 1951 and 1991 (the canary, which keeps 30) and 2928
(the recorded 2026-10-03 live check).

New paragraph, directly after the T7 paragraph (ends "Rollback is a forward
migration (Operations runbook).") and before "Verify this boundary…":

> A checklist run and a Find N more continuation now stop at 100 credits or
> twenty pages (2,000 scanned people), whichever comes first (M0, PRO-315;
> migration `20261005000000`). `sourcingRunDefaultCreditCapMilli` is 100,000 and
> `sourcingScanPageCap` is 20; `private.claim_sourcing_run_page` answers
> `page_cap` at ordinal 21 (`create or replace` on the unchanged signature, so
> its grants are untouched), and the head and all three floors move to
> `20261005000000`. The cap is still fixed, not chosen by the Member: the
> over-cap dialog opens only when the Run card's re-projection is above 100
> credits, which at twenty pages needs an estimate with more than 2 credits of
> company-facts spend a page. One accepted side effect: on page 1 the history
> reserve is nineteen further pages at 3 credits (57 credits), which leaves
> about 40 credits of a full cap for the 2-credit headcount and funding history
> fetch, so a `while_there` definition now buys history for up to about twenty
> companies where the 30-credit cap bought none. That surplus is spent once:
> later pages' snapshots come out of the people-search reserve, so such a run
> can stop on `credit_cap` before page 20. The 25-per-page and 100-per-run
> history limits are unchanged. A run requested before this change keeps the
> cap stored on its row. The local canary keeps its own 30-credit scan cap,
> bounds and recorded evidence; its in-memory claim stand-in follows the
> twenty-page stop. ADR 0010 names the backstop as ten pages, its value when
> the decision was accepted. No hosted run has exercised the new caps.

**`README.md`**, in place: 1484-1485 "a ten-page cap, or a milli-credit cap
(default 30,000)" → "a twenty-page cap, or a milli-credit cap (default
100,000)"; 1522 "the fixed 30-credit cap" → "the fixed 100-credit cap". New
paragraph after the PRO-314 paragraph (ends "to run named cases to a scratch
file."):

> A checklist run and a Find N more continuation now stop at 100 credits or
> twenty pages (2,000 people), whichever comes first (PRO-315, migration
> `20261005000000`); the caps were 30 credits and ten pages. The Run card's
> over-cap confirmation opens only for a projection above 100 credits. With the
> larger cap a run's first page can afford the 2-credit company history fetch
> for about twenty companies. The local canary keeps its own 30-credit scan
> cap.

**`docs/PRD.md`**: line 98 "hits a page cap of ten or a milli-credit cap
(default 30,000, ~30 credits)" → "hits a page cap of twenty or a milli-credit
cap (default 100,000, ~100 credits)"; line 118 "(default about 30 credits)" →
"(default about 100 credits)"; line 119 "exceed the fixed 30-credit run cap" →
"exceed the fixed 100-credit run cap".

**`docs/SUPABASE_IMPLEMENTATION.md`**, after the PRO-314 paragraph (1717-1719),
add:

> PRO-315 then adds `20261005000000`, which replaces
> `private.claim_sourcing_run_page` on its unchanged signature so a checklist
> scan stops at twenty pages instead of ten. Grants are untouched. The head and
> every floor follow it.

and rewrite the paragraph at 1721-1728: head and floors `20261005000000`; "282
revisions"; replace the bridge sentence with "The current staging bridge is
pinned to this head: it accepts the exact October 1 source
(`20261001030000` / `20261001020000`) and the reviewed forward-recovery
boundaries up to `20261005000000`;" and keep the rest ("the hosted release
still requires a maintenance cutover …").

**`docs/INNGEST_AND_INTEGRATION_CONTRACTS.md:685`**: "Because ten pages" →
"Because twenty pages".

**`docs/OPERATIONS_RUNBOOKS.md:1110-1111`**: "two scans of at most 30 credits" →
"two scans of at most 100 credits each, the run cap since PRO-315". Lines
902-910, 945 and 1005 describe the canary and stay.

**`docs/plans/smart-sourcing-search.md`** (current-behaviour statements only):
line 588 "ten-page cap" → "twenty-page cap (ten before PRO-315)"; line 1005 "a
fixed 30-credit cap" → "a fixed 100-credit cap (30 until PRO-315, 2026-10-03)".
Section 19, the progress log and lines 1076-1136 are recorded evidence and
stay.

**`docs/plans/company-funding-milestones/plan.md`**: M0's row in the delivery
table (status and pull request), a progress-log row, and the validation table.
Set this file's status to `Done` when M0 merges.

No edit: `docs/DATABASE_ARCHITECTURE.md` (names the column and the stop reasons,
no value), `docs/adr/0010-checklist-sourcing-engine.md`, `apps/web/messages/en.json`.

## 9. Risks and rollback

| Risk                                                                                            | Mitigation                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A run can now spend up to 100 Crustdata credits where it spent 30                               | Owner decision M-D5. The cap is still enforced in SQL before every page and bounds company facts.                                                                                                                     |
| History fetches now happen (about 20 a run), exercising a path that almost never ran            | Unchanged code, already bounded by the page budget, the 120 s phase deadline and the shared gate. Stated in the docs; M4's live check measures it.                                                                    |
| A run with company-facts requirements stops on `credit_cap` before page 20                      | Accepted (section 3.7). The Run card names the stop reason and the people and company split.                                                                                                                          |
| A scan holds one of the two global scan slots about twice as long                               | Per-Role concurrency is already 1; a third Role's scan queues. No change in M0.                                                                                                                                       |
| `create or replace` drops `security definer` or the search path if an attribute is not restated | Rule 2 of section 3.2, the `diff` check, and the new pgTAP assertion.                                                                                                                                                 |
| The staging lane edits the same bridge lines before M0 merges                                   | Rebase, keep the lane's version of everything except the target literals, re-run the two infrastructure tests. If the lane has retired the bridge, drop the D2 rows of section 3.3.                                   |
| Staging was already bridged to `20261004050000`                                                 | Then the bridge cannot be used for M0 either way (its serving-deployment check accepts only the October 1 source or a rerun at the same commit). Deploying M0 to staging needs its own reviewed path; not M0's scope. |
| The live attribute spec, if re-run, can now spend up to 200 credits on its two scans            | Runbook sentence updated; the spec still needs the owner's separate go-ahead.                                                                                                                                         |
| Mixed deploy (new web, old worker)                                                              | Safe (section 3.8). Deploy both apps together.                                                                                                                                                                        |

Rollback:

1. Revert the feature commit's TypeScript (constants 30,000 and 10, the worker
   and canary lines, tests).
2. Never edit the applied migration. Add a forward migration that is this
   one's copy with `> 10` and the old comment, with its own revision row, and
   move the head and floors to it (and the bridge pins, if still in use).
3. Runs stored with a 100,000 cap keep it; under a ten-page cap they stop on
   `page_cap` at page 11. Nothing needs repair.

## 10. Decisions

Each is taken as recommended; none is open.

| ID  | Decision                                                | Options                                                                                                                                                                          | Taken and why                                                                                                                                                                                                         |
| --- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Do the floors move, or only the head?                   | (a) **Recommended:** head and all three floors. (b) Head only (precedent `20261001030000`): mixed builds are safe, and a floor move forces a hosted maintenance cutover.         | (a). The project plan says so, every sourcing revision has, a new build on an old database would promise twenty pages the database refuses, and M1 moves the floors one migration later anyway, so (b) saves nothing. |
| D2  | The staging bridge's pinned target                      | (a) **Recommended:** re-pin to `20261005000000` and add the boundary. (b) Leave it at `20261004050000`, so it refuses, and flip its test to the "retired" form (T1's precedent). | (a). #645 had to repair exactly what (b) causes, on the day this plan was written, and the staging release is in flight. (a) keeps the path from the October 1 source to `main` open. M1 and M4 repeat it.            |
| D3  | The canary stand-in's page cap                          | (a) **Recommended:** follow the product, importing `sourcingChecklistScanPageCap`. (b) Keep 10 as a canary cap.                                                                  | (a). The file's contract is to reproduce the door; the real `runSourcingScanPage` it drives already reserves for twenty. The pinned 30-credit cap, bounds and evidence do not move.                                   |
| D4  | The worker's defensive loop ceiling                     | (a) **Recommended:** `sourcingChecklistScanPageCap + 5` (25, unchanged value). (b) Keep the literal 25 and fix the comment.                                                      | (a). Same behaviour, and a later cap change cannot put the ceiling under the stop ordinal.                                                                                                                            |
| D5  | Over-cap fixture                                        | (a) **Recommended:** 2% rate, 2,100 milli company spend (102 credits). (b) A different rate.                                                                                     | (a). One field changes in each fixture, and 2,000 gives the exact boundary case.                                                                                                                                      |
| D6  | The integration testkit's 60,000 override               | (a) **Recommended:** delete it and use the default. (b) Raise it to a literal 100,000.                                                                                           | (a). The override existed only because the default could not fund history; now it can.                                                                                                                                |
| D7  | The live attribute spec's `<= 30`                       | (a) **Recommended:** read the constant, retitle, update the runbook's spend sentence. (b) Leave it.                                                                              | (a). (b) fails or misprices the next paid run.                                                                                                                                                                        |
| D8  | Docs shape                                              | (a) **Recommended:** fix current-behaviour sentences in place and add one paragraph. (b) Append a paragraph only.                                                                | (a). (b) leaves `AGENTS.md` stating two different caps as current.                                                                                                                                                    |
| D9  | ADR 0010's "ten-page backstop"                          | (a) **Recommended:** leave the accepted ADR; state the current value in `AGENTS.md`. (b) Edit the number. (c) New ADR.                                                           | (a). The decision (a page backstop checked before the credit cap) stands; only a parameter moved. `DOCUMENTATION_MAINTENANCE.md` says not to rewrite an accepted ADR.                                                 |
| D10 | History cases in `sourcing-run-scan.test.ts`            | (a) **Recommended:** keep the 30,000 fixture, move ordinals to 19 and 20, add one default-cap case. (b) Raise the fixture headroom.                                              | (a). Smaller diff, and the new case pins the documented side effect.                                                                                                                                                  |
| D11 | `creditCapMilli: 30000` on stored-run fixtures          | (a) **Recommended:** leave. (b) Change to 100000.                                                                                                                                | (a). They model a stored run's own cap; nothing reads them against the default.                                                                                                                                       |
| D12 | pgTAP: how page 11 becomes persisted                    | (a) **Recommended:** claim it through the door, then update the row directly like the seeded rows. (b) Drive it through dispatch and settle.                                     | (a). The claim is what is under test; no trigger guards the table.                                                                                                                                                    |
| D13 | Where the revision and attribute assertions live        | (a) **Recommended:** in `176`. (b) A new pgTAP file.                                                                                                                             | (a). The function's tests are there.                                                                                                                                                                                  |
| D14 | A test tying the SQL literal to the TypeScript constant | (a) **Recommended:** none. (b) A script test that parses the migration.                                                                                                          | (a). pgTAP pins 20 and 21; the estimate test pins 20. Either drifting fails.                                                                                                                                          |
| D15 | A runbook rollback entry                                | (a) **Recommended:** none; section 9 and the pull request carry it. (b) Add one.                                                                                                 | (a). Runbook entries exist for prompt rollbacks, which need a procedure. This is a revert plus a forward migration.                                                                                                   |
| D16 | The evaluation fixture's recorded ten-page projections  | (a) **Recommended:** leave. (b) Re-record.                                                                                                                                       | (a). Recorded tool output; nothing asserts it against a recomputation, and M4 re-records.                                                                                                                             |

## 11. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. No AI attribution of any
kind, in commits or the pull request. Stage explicit paths.

1. `feat(database): stop a checklist scan at twenty pages`

   Body: the migration replaces `claim_sourcing_run_page` on its unchanged
   signature; ordinal 21 stops on `page_cap`; the head and the three floors
   move to `20261005000000`; the staging bridge's target follows.
   Files: the migration; `schema-compatibility.ts` and its test; the
   provisioning script and test; `deploy-staging.yml` and its test; pgTAP `01`,
   `02`, `63`, `176`; `docs/SUPABASE_IMPLEMENTATION.md`.
   Footer: `Refs: PRO-315`

2. `feat(sourcing): raise checklist run caps to 100 credits and twenty pages`

   Body: the default credit cap and the page cap constants; what the larger
   cap does to the history reserve; the canary stand-in follows the product
   while its own cap stays 30.
   Files: `packages/contracts`, `packages/application`, `apps/workflows`
   (worker, test, testkit), `scripts/local` (canary stand-in, core comment, two
   tests), `apps/web` (comment, three test files, two e2e specs).
   Footer: `Refs: PRO-315`

3. `docs(sourcing): record the 100-credit and twenty-page run caps`

   Files: `AGENTS.md`, `README.md`, `docs/PRD.md`,
   `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`, `docs/OPERATIONS_RUNBOOKS.md`,
   `docs/plans/smart-sourcing-search.md`, `docs/plans/company-funding-milestones/`.
   Footer: `Refs: PRO-315`

`pnpm check` is green after each. Between commits 1 and 2 the database stops
at twenty pages while TypeScript still reserves for ten; that is the safe
direction (section 3.8) and no test compares the two.

## 12. Handoff

The implementer reports: the three commit SHAs; the output of every command in
section 4 and of `pnpm check`; the two-hunk `diff` of section 3.2; any line
reference that had moved; and any conflict with the staging lane in the four
bridge files. The orchestrator adds the results of `pnpm check:database:core`,
`pnpm test:integration`, the two Playwright specs, and the pull request's `CI`
and `Database` runs, naming which evidence came from GitHub.

The pull request states: the spend change (30 → 100 credits a run), the
history side effect with its numbers, that web and workflows deploy together,
that the staging bridge's target moved with the head, and the rollback of
section 9.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                        | Next step                       |
| ---------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 2026-10-03 | `5e73c7bda` | Plan written. Every line reference read at this SHA. No test, database command or provider call was run by the planner.                                                                   | Implementer: section 4, step 0. |
| 2026-10-03 | `7592cced7` | Implemented in three commits (database, sourcing, docs). Narrow tests and `pnpm check` green locally; pgTAP, `pnpm test:integration` and the Playwright specs not run by the implementer. | Orchestrator: section 7.        |
