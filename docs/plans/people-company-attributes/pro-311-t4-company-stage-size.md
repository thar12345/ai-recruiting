# PRO-311 (T4): company stage and size in company facts, measured while the person worked there

| Field                    | Value                                                                    |
| ------------------------ | ------------------------------------------------------------------------ |
| Status                   | `Done`                                                                   |
| Owner                    | Shivam Suri (implementer: one sub-agent in its own worktree)             |
| Tracking                 | [PRO-311](https://linear.app/provena-os/issue/PRO-311), project P-PRO-15 |
| Target                   | Sourcing Search: People & Company Attributes                             |
| Target branch            | `main`                                                                   |
| Verified repository base | `099980aa7335940483eb0fe81f15852c7ef727af`                               |
| Last verified            | 2026-10-03                                                               |
| Review cadence           | Re-verify when T2, T3 or T6 merges first                                 |

This is a planning document. Nothing in it is live. Every `path:line` reference was read at the
verified base; re-check after a rebase.

## 1. Outcome

A `company_class` definition can require a funding stage and a headcount range, and an
`employer_definition` requirement can require a minimum stint length. Stage and size are measured
while the person worked at the employer when the data allows (owner decision D3). When size cannot
be, it uses today's headcount, labelled `today`. When stage cannot be, it uses today's stage,
labelled `today`, only if nothing dates that stage against the stint; otherwise the requirement is
"not known" (the owner's 2026-10-03 refinement of D3, decision R1). Nothing goes to the AI judge.

Example the ticket names: "at a Series C startup for 3 years".

### Acceptance criteria, reconciled with what T1 shipped

| #   | Criterion                                                                                                                                                                                                                                                         | Note                                                                                                                                         |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Someone who left a company at Series C that is now Series E passes "Series C while there" when the company's dated rounds are cached.                                                                                                                             | Ticket wording kept. Needs the round history; see finding F9 for how rarely a default run can buy it.                                        |
| A2  | For a stint with no end date, or when today's stage is undated (no dated round is known), the result uses today's stage and the evidence says `today`. When dated rounds are known and the stint's own stage still cannot be read, the requirement is unverified. | The ticket's "with no round history the result uses today's stage" now holds only for those two cases: owner-approved refinement of D3 (R1). |
| A3  | A spec with no `employer_definition` requirement and no `employer_growth` preference makes zero company-facts calls.                                                                                                                                              | Restated: the ticket says "no stage/size/growth definition", but the trigger is the predicate, not the fields.                               |
| A4  | A definition with no while-there operand (no stage, no size, growth floor 0, or `measured: "today"`) makes zero history calls.                                                                                                                                    | New, makes A3's intent precise.                                                                                                              |
| A5  | A scan never exceeds its credit cap because of the new history trigger.                                                                                                                                                                                           | Ticket wording kept. Proven by the unchanged `ensureCompanyFacts` budget plus two new tests (section 6).                                     |
| A6  | `employer_definition.minMonths` is evaluated against the whole-company stint length.                                                                                                                                                                              | T1 added the field and a guard that reads it as undecided; T4 removes the guard.                                                             |
| A7  | The snapshot adapter keeps `headcount.total`, `funding.last_round_type`, `funding.last_fundraise_date`, `basic_info.name`, and the repository stores and reads them.                                                                                              | Ticket wording kept.                                                                                                                         |
| A8  | Evidence v4 carries `companyStage`, `companyHeadcount`, `stageMeasured` (and `months` when `minMonths` is set) for the stint that decided the requirement.                                                                                                        | T1 shipped the keys as always-null.                                                                                                          |
| A9  | A zero-cost rescore and `estimate_checklist` read the same extended facts with no new provider path.                                                                                                                                                              | Both already call `loadCompanyFacts`; the estimate still never fetches history.                                                              |

### Stale or imprecise ticket statements

1. "`categoricalOutcome` / `employerDefinitionCloseness`: handle `fundingStages`, `minHeadcount`,
   `maxHeadcount`". Stage and size depend on the stint's dates, and `categoricalOutcome` takes the
   predicate and the facts but no stint. They become per-stint operands inside
   `employerDefinitionCloseness`; `categoricalOutcome` keeps its four today-only checks and loses
   the T1 guard.
2. "`stageWhileThere`: the latest round with `announced_on <= stint end`". That is the stage at the
   end of the stint. "Held for some part of the stint" needs the stage at the start plus every round
   announced during the stint. Section 4.3 defines it that way.
3. "Migration ... write `headcountTotal`". `app.company_facts.headcount_total`, `last_round_type`,
   `last_fundraise_on` and `name` already exist, and `private.record_company_fact_snapshots` already
   reads all four JSON keys. No column and no write-door change is needed; only
   `private.load_company_facts` changes.
4. "pgTAP". No pgTAP file covers the company-facts doors today (only incidental lines in 176 and
   177 and the table inventory in 03). T4 adds the first one.
5. The ticket's Validation list omits `pnpm test:integration`. T4 edits that check's company-facts
   scenario, and the scenario is already broken by T1 (finding F10), so it must be run.
6. T7's title says "Chat prompt v15". T1 shipped v15; T7 ships v16. T4 ships no prompt.
7. "No round history -> snapshot `last_round_type`, labelled `today`" and the matching acceptance
   line. The owner narrowed this on 2026-10-03 (R1): today's stage decides only when the stint has
   no end date or today's stage is undated.

## 2. Current-state findings

All references are at `099980aa7`.

| #   | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Source                                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | The snapshot request already asks for `basic_info.name`, `headcount.total`, `funding.last_round_type`, `funding.last_fundraise_date`. `observation()` keeps six fields and drops these four.                                                                                                                                                                                                                                                                                                                                                                                                                | `packages/integrations/src/crust/company-search-by-ids.ts:227-238`, `:91-117`                                                                                                                                                                               |
| F2  | The repository hard-codes `lastFundraiseOn`, `lastRoundType`, `name` to null and never sends `headcountTotal`. Its read selects ten named columns.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `packages/database/src/company-facts-repository.ts:118-134`, `:181-191`                                                                                                                                                                                     |
| F3  | `app.company_facts` already has `name`, `headcount_total`, `last_round_type` (`^[a-z0-9][a-z0-9_]{0,79}$`), `last_fundraise_on`. `record_company_fact_snapshots` already reads `name`, `headcountTotal`, `lastRoundType`, `lastFundraiseOn`. `name` must be 1-500 chars, trimmed, no control characters, or the whole insert fails the check.                                                                                                                                                                                                                                                               | `supabase/migrations/20260927120000_company_facts.sql:72-126`, `:461-502`                                                                                                                                                                                   |
| F4  | `app.company_funding_rounds (provider_company_id, announced_on date, round_type text, amount_usd bigint)`, PK on the first three, append-only by trigger. `record_company_history` inserts `announcedOn`, `roundType`, `amountUsd` with `on conflict do nothing`. Its table comment says "Not yet read by any checklist predicate".                                                                                                                                                                                                                                                                         | same file `:155-181`, `:555-564`                                                                                                                                                                                                                            |
| F5  | `private.load_company_facts(bigint[])` returns ten columns and no rounds. `language sql stable security definer`, granted to `provena_worker` only.                                                                                                                                                                                                                                                                                                                                                                                                                                                         | same file `:596-640`, `:684-700`                                                                                                                                                                                                                            |
| F6  | The history adapter keeps a round only when it is not `is_fund` and has a token and a date (`funding_date`, else `date`). It keeps the newest 20. `roundType` is `token()`: lower-case, runs of non-alphanumerics become `_`.                                                                                                                                                                                                                                                                                                                                                                               | `packages/integrations/src/crust/company-enrich.ts:96-117`, `:49-58`                                                                                                                                                                                        |
| F7  | T1 guards: `categoricalOutcome` returns undecided when any of `fundingStages`, `minHeadcount`, `maxHeadcount` is set; `evaluateEmployerDefinitionRule` returns undecided when `minMonths` is set. Pinned by the "no-behaviour guard" block.                                                                                                                                                                                                                                                                                                                                                                 | `packages/application/src/sourcing-company-facts.ts:226-242`, `packages/application/src/sourcing-checklist-evaluator.ts:212-220`, `packages/application/test/sourcing-checklist-evaluator-v4.test.ts:200-245`                                               |
| F8  | `planCompanyHistoryNeeds` plans history only for a `while_there` definition, a stint of six months or more with a start date, a company id, a snapshot, and `categoricalOutcome === 1`. It does not skip a company whose history is already `complete`.                                                                                                                                                                                                                                                                                                                                                     | `packages/application/src/sourcing-company-facts.ts:339-417`                                                                                                                                                                                                |
| F9  | **History is effectively never affordable in a default run.** The run cap is 30,000 milli-credits, the page size is fixed at 100 (`page_size = 100` check), a people-search page is billed 30 milli per result, and the history reserve holds `(10 - pageOrdinal) x 100 x 30`. On page k the history budget is `cap - 3,000k - company spend so far - 30,000 + 3,000k`, which is zero or negative. Surplus exists only on a short final page. The integration scenario uses a 60,000 cap for this reason. The 2026-09-29 canary's 17.34 company credits over two pages are consistent with snapshots alone. | `packages/application/src/sourcing-company-facts.ts:595-601`, `:807-816`; `packages/application/test/sourcing-run-scan.test.ts:931-952`; `apps/workflows/testkit/verify-sourcing-run-integration.ts:2692`; `docs/plans/smart-sourcing-search.md` section 19 |
| F10 | **T1 left a stale pin.** The workflow integration check fails when a checklist result's evidence is not `schemaVersion 3`; the evaluator now writes 4. Found by reading; not run (needs the local stack). `pnpm check` and `pnpm check:database:core` do not run this check, `pnpm check:foundation` and the nightly regression do.                                                                                                                                                                                                                                                                         | `apps/workflows/testkit/verify-sourcing-run-integration.ts:2849`                                                                                                                                                                                            |
| F11 | A growth floor of 0 is not "no growth condition" today: `employerDefinitionCloseness` still needs a growth figure and scores a shrinking company below 1. A stage-only definition would inherit that.                                                                                                                                                                                                                                                                                                                                                                                                       | `packages/application/src/sourcing-company-facts.ts:295-311`                                                                                                                                                                                                |
| F12 | A stint is the whole-company merge of every entry at one employer: earliest start to latest end, `knownSpanMonths` the minimum-bound month count, `latestEnd` null when ongoing. A boomerang is one stint including the gap.                                                                                                                                                                                                                                                                                                                                                                                | `packages/application/src/sourcing-profile-facts.ts:244-339`                                                                                                                                                                                                |
| F13 | The scan calls `ensureCompanyFacts` only when `sourcingChecklistSpecNeedsCompanyFacts` is true (any `employer_definition` predicate or an `employer_growth` ranking), with `budgetMilli = remainingCreditMilli - this page's search price`, `historyReserveMilli = companyHistoryReserveMilli(claim)`, a 120 s deadline, snapshots for `selection.snapshotRows`, history planned from `selection.decidingRows`.                                                                                                                                                                                             | `packages/application/src/sourcing-run-scan.ts:104-126`, `:515-582`                                                                                                                                                                                         |
| F14 | `ensureCompanyFacts` trims the planned history list to 25 per page, then to `floor((budget - charged - reserve) / 2000)` before reserving, then admits each provider batch at its worst-case price. The SQL reservation caps a run at 100 history companies. A history status of `unavailable` is reserved again on the next request.                                                                                                                                                                                                                                                                       | `packages/application/src/sourcing-company-facts.ts:802-865`, `:657-674`; migration `20260927120000` `:364-427`                                                                                                                                             |
| F15 | The estimate passes `planHistory: () => []`. A chat job can only reserve the snapshot kind. The rescore reads the cache through `loadCompanyFacts` and makes no provider call.                                                                                                                                                                                                                                                                                                                                                                                                                              | `packages/application/src/sourcing-chat-estimate.ts:262-275`; `packages/application/src/sourcing-checklist-rescore.ts:198-211`                                                                                                                              |
| F16 | Floors are pinned in nine places (section 7.3). The effective floor is `max(minimum_runtime_revision)` over the ledger, the head is `max(revision)`, so two migrations merged in either order agree.                                                                                                                                                                                                                                                                                                                                                                                                        | `supabase/migrations/20260828111059_add_staged_schema_compatibility.sql:43-61`; `supabase/tests/01_foundations_structure.test.sql:219-235`                                                                                                                  |
| F17 | Baseline: `test/sourcing-company-facts.test.ts`, `test/sourcing-company-facts-selection.test.ts`, `test/sourcing-checklist-evaluator-v4.test.ts` pass (52 tests) on Node 24.19.0 at the base.                                                                                                                                                                                                                                                                                                                                                                                                               | run 2026-10-03                                                                                                                                                                                                                                              |

### Provider shapes, from checked fixtures and tests only

No live call was made for this plan.

- Snapshot (`POST /company/search` by id): `companies[]` with `crustdata_company_id`,
  `basic_info.{name, year_founded}`, `headcount.{total, growth_percent["12m"]}`,
  `funding.{last_round_type, last_fundraise_date, total_investment_usd}`,
  `revenue.{acquisition_status, public_markets.ipo_date}`. Synthetic fixture shaped after the
  2026-09-26 probe: `packages/integrations/test/fixtures/crust/company-search-by-ids.ts`.
- History (`POST /company/enrich`): an array of `{matched_on, matches: [{company_data}]}`, with
  weekly `headcount.timeseries[]` points of `{date, employee_count}` and `funding.milestones[]`
  entries of `{round_type, is_fund, date, funding_date, amount_usd, ...}`. Fixture:
  `packages/integrations/test/fixtures/crust/company-enrich.ts`. The 2026-09-25 research recorded
  that one company returned only its 10 most recent rounds, so a round list can be incomplete at the
  old end (`docs/plans/smart-sourcing-search.md` section 6).
- Round-type tokens seen in checked files:

  | Token                                                                    | Where                                                                                | Evidence strength                     |
  | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------- |
  | `series_a`                                                               | F11 probe note, `fixtures/crust/find-companies.ts:35`                                | Observed live (2026-09-19)            |
  | `seed`, `series_a`, `series_b`                                           | `fixtures/sourcing-chat-evaluation.json` (recorded live 2026-09-29, after `token()`) | Observed live                         |
  | `post_ipo_debt`, `secondary_market`, `debt_financing`, `corporate_round` | same recording, lines 3595-3804                                                      | Observed live                         |
  | `series_c`, `seed`                                                       | synthetic fixtures                                                                   | Synthetic                             |
  | `series_unknown`, `fund`                                                 | synthetic fixtures, on `is_fund` rows the adapter drops                              | Synthetic                             |
  | `Series B`, `Series C` (display form)                                    | `test/crust/company-facts.test.ts`, `company-cohort-search.test.ts`                  | Synthetic; `token()` gives `series_b` |

  Evidence is thin for everything past Series C, for `pre_seed`, `growth` and `ipo` as literal
  tokens, and for any other non-equity type. The normaliser therefore maps by exact token only and
  leaves every other token unknown.

## 3. Scope

### In scope

- Keep the four snapshot fields in the Crust adapter and store them.
- Migration `20261004000000`: `private.load_company_facts` returns stage, headcount, last round date
  and the funding rounds; schema head and floors move.
- `CompanyFactsView` extension, stage normaliser, `stageWhileThere`, `headcountWhileThere`,
  `minMonths`, evidence v4 fields, history planning for stage and size.
- Removal of both T1 guards and of the tests that pin them.
- Every consumer of the view or the snapshot write shape (section 5).
- Fix the stale integration pin from F10.
- Docs for the current boundary.

### Non-goals

- UI, copy, Why chips, definition form (T6). Teaching prompt, corpus, plan document (T7).
- Pool narrowing (T5). Stage and size derive no pool filter.
- Changing the S7 history reserve or the 30-credit cap (decision R2; follow-up FU1 in section 14).
- Making `notAcquired` / `notPublic` date-aware. They stay today-only.
- Writing the employer name into `evidence.employer` for a definition requirement.
- Pricing history in `estimate_checklist`.
- A live provider check.

### Constraints

- Pure functions stay pure: no clock, fetch or database outside `ensureCompanyFacts`.
- No change to `packages/contracts` (so no prompt-schema drift and no new prompt migration).
- No new table, column, event, gate or flag.
- Tests use synthetic values only.

## 4. Design

### 4.1 Types (`packages/application/src/sourcing-company-facts.ts`)

```ts
export type CompanyFactsView = Readonly<{
  acquisitionStatus: string | null;
  /** Dated rounds from the history fetch, ascending by `announcedOn`. Empty
   * until history is cached. */
  fundingRounds: readonly CompanyFundingRound[];
  growthPctTwelveMonthToday: number | null;
  /** Today's headcount from the snapshot. */
  headcountTotal: number | null;
  history: readonly CompanyHeadcountPoint[];
  historyStatus: "none" | "pending" | "complete" | "unavailable";
  ipoOn: string | null;
  /** Date of the snapshot's last round; null when the provider gave none. */
  lastFundraiseOn: string | null;
  /** The snapshot's last round, as the provider's normalised token. */
  lastRoundType: string | null;
  providerCompanyId: number;
  snapshotObservedAt: string | null;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

export type CompanySnapshotWrite = Readonly<{
  acquisitionStatus: string | null;
  growthPctTwelveMonthToday: number | null;
  headcountTotal: number | null;
  ipoOn: string | null;
  lastFundraiseOn: string | null;
  lastRoundType: string | null;
  name: string | null;
  providerCompanyId: number;
  totalInvestmentUsd: number | null;
  yearFounded: number | null;
}>;

export type EmployerDefinitionOutcome = Readonly<{
  closeness: number | null;
  companyHeadcount: number | null;
  companyStage: SourcingChecklistFundingStage | null;
  definitionId: string;
  growthMeasured: "today" | "while_there" | null;
  growthPctPerYear: number | null;
  /** The stint's whole-company months, set only when the rule has `minMonths`. */
  months: number | null;
  /** The provenance of whichever of `companyStage` and `companyHeadcount` is
   * written. A figure with a different provenance is left null (4.10). */
  stageMeasured: "today" | "while_there" | null;
}>;
```

All new view fields are required, not optional, so the compiler lists every construction site
(section 5.3). `lastFundraiseOn` is in the view because section 4.3 uses it. `name` is stored but
not put in the view: nothing reads it.

`CompanyFundingRound` already exists (`:426-430`). Move it above `CompanyFactsView`.

### 4.2 Stage normaliser

```ts
/** Exact provider token -> closed stage. Anything absent is unknown. */
export function normalizeFundingStage(
  roundType: string | null,
): SourcingChecklistFundingStage | null;
```

| Provider token (after `token()`)                                                                            | Result                             | Basis                                                                        |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------- |
| any of the twelve `sourcingChecklistFundingStages`                                                          | itself                             | Identity. `seed`, `series_a`, `series_b` observed; the rest by construction  |
| `post_ipo_debt`, `post_ipo_equity`, `post_ipo_secondary`                                                    | `ipo`                              | `post_ipo_debt` observed; a post-IPO round means the company is public       |
| `debt_financing`, `secondary_market`                                                                        | neutral: the stage does not change | Both observed; neither is an equity stage                                    |
| `grant`, `convertible_note`, `non_equity_assistance`                                                        | neutral                            | Not observed. Same reasoning; harmless if the token never appears            |
| everything else (`series_unknown`, `corporate_round`, `private_equity`, `angel`, `series_i`, unseen tokens) | unknown round                      | Not a guess. The stage is unknown from that date until the next mapped round |

Implementation: one `ReadonlyMap<string, SourcingChecklistFundingStage>` built from
`sourcingChecklistFundingStages` plus the three `post_ipo_*` aliases, one `ReadonlySet<string>` of
neutral tokens, and an internal `classifyRound(token): "neutral" | "unknown" | stage`.
`normalizeFundingStage` returns the stage or null. Input is matched exactly; the adapters already
normalise case and separators.

### 4.3 Stage while there

Day arithmetic reuses `daysSinceEpoch` / `isoDateToDays` (`:85-101`). Add
`partialDateLatestDays(date)` beside `partialDateToDays` (`:103-106`), using
`partialDateDayBounds(date).latest`.

**Timeline.** `stageEvents(facts)` returns `{day, stage | null}` ascending by day, `stage: null`
meaning a round of unknown type:

1. every `facts.fundingRounds` entry, classified; neutral rounds are skipped;
2. the snapshot's last round when both `lastFundraiseOn` and `lastRoundType` are present and the
   round is not neutral (covers a round raised after the permanent history cache was written, and is
   the only dated round when history is not cached);
3. `{ipoOn, "ipo"}` when `ipoOn` is present.

Entries equal in day and stage collapse. Same-day ties order unknown first, then by position in
`sourcingChecklistFundingStages`, so the latest stage wins.

`stateAt(day)` is the stage of the last event on or before `day`: a stage, `unknown` (the event is
an unknown round), or `unknown` when no event precedes `day`. "No earlier round" is never read as
"unfunded", because the provider can return only the newest rounds (section 2).

**Window.** Start = earliest day of `stint.earliestStart`. End = latest day of the as-of date for a
current stint, else latest day of `stint.latestEnd`. The widest window the dates allow is used, so a
round announced in the month someone left counts as held; the error is bounded by the date precision
(month, in practice).

```ts
export type StageReading = Readonly<{
  /** The known stage at the window's end, or null. */
  atEnd: SourcingChecklistFundingStage | null;
  /** True when a known stage covers every part of the window. */
  complete: boolean;
  /** Known stages held inside the window, in order. */
  held: readonly SourcingChecklistFundingStage[];
}>;

/** Null when the window has no end date. */
export function stageWhileThere(
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "latestEnd"
  >,
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): StageReading | null;

/** Today's stage: the timeline's state at the as-of date, or, when the
 * timeline has no dated event at all, the snapshot's undated last round. */
export function stageToday(
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): SourcingChecklistFundingStage | null;
```

- With a start: the states are `stateAt(start)` followed by each event with `start < day <= end`.
  `held` = the known ones; `complete` = none is unknown.
- Without a start: the only state is `stateAt(end)`; `complete` is false.

**Operand** for a definition with `fundingStages = W` (not null):

| Step | Condition                                                                                                                                                                     | Result                                                                 |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 1    | `measured === "while_there"`, reading not null, some `held` stage is in W                                                                                                     | pass; `companyStage` = the last held stage in W; label `while_there`   |
| 2    | `measured === "while_there"`, reading `complete`, none in W                                                                                                                   | fail; `companyStage` = `atEnd`; label `while_there`                    |
| 3    | `measured === "today"` and `stageToday` is known                                                                                                                              | pass if in W, else fail; `companyStage` = today's stage; label `today` |
| 4    | `measured === "while_there"`, `stageToday` is known, and either the reading is null (the stint has no end date) or the timeline has no dated event (today's stage is undated) | pass if in W, else fail; `companyStage` = today's stage; label `today` |
| 5    | otherwise                                                                                                                                                                     | undecided; no figure; no label                                         |

The operand also reports `pendingWhileThere`, which the planner reads (section 4.7). It is true when
the definition is measured `while_there`, the label is not `while_there`, the window has an end
date, and either the stint has a start date or the state at the window's end is still unknown. A
stint with no start date whose end state is already known cannot gain anything from the round
history.

Step 4 is decision R1, the owner-approved refinement of D3. Once any dated round is known and the
stint has an end date, today's stage never stands in for the stint's own: a `while_there` reading
that steps 1 and 2 cannot settle is undecided, and the requirement reads "not known" unless another
stint or operand decides it.

Step 1 and step 2 can succeed from the snapshot alone, with no history:

- the last round is dated on or before the stint's start: the stage for the whole stint is known;
- the last round is dated inside the stint and its stage is in W: pass.

This matters because of F9. For "currently at a Series B company" the snapshot decides almost every
stint for free.

### 4.4 Headcount while there

```ts
/** The cached weekly point nearest the stint's midpoint, within 90 days. */
export function headcountWhileThere(
  history: readonly CompanyHeadcountPoint[],
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "latestEnd"
  >,
  asOf: PartialCalendarDate,
): number | null;
```

Start and end anchors are the ones `growthWhileThere` uses (earliest day of the start; the as-of
date for a current stint, else earliest day of `latestEnd`). Midpoint = `floor((start + end) / 2)`
in days. Refactor `nearestHistoryPoint` (`:110-129`) to take the anchor as a day number so both
callers share it; `growthWhileThere` converts its partial dates first and behaves as before. Null
when either anchor is missing or no point is within 90 days.

**Operand** for a definition with `minHeadcount` or `maxHeadcount`:

| Step | Condition                                                         | Result                                                          |
| ---- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| 1    | `measured === "while_there"` and `headcountWhileThere` is a value | pass when inside the set bounds, else fail; label `while_there` |
| 2    | otherwise, `facts.headcountTotal` is a value                      | pass or fail on it; label `today`                               |
| 3    | otherwise                                                         | undecided                                                       |

Categorical: inside the range is 1, outside is 0. The requirement's single allowance is already
growth points and the schema refuses a `max` on it, so there is no tolerance (decision R4). R1 does
not apply to size: today's headcount still decides when the stint's own cannot be read, because
nothing dates a headcount against the stint the way a round date does.
`pendingWhileThere`: `measured === "while_there"`, label not `while_there`, both anchors known.

### 4.5 Minimum stint length

`rule.minMonths` is compared with `stint.knownSpanMonths` (F12): whole-company tenure, minimum
bound, to the as-of date for a current stint.

- `minMonths` null: 1, `months` evidence null.
- span null (no start date, or a past stint with no end date): undecided.
- otherwise `numericClosenessAtLeast(span, minMonths, 3)`. Three months is the tenure predicates'
  default floor tolerance. It is a constant here, not the requirement's allowance, which is in
  growth points (decision R3).

Concurrent stints at different employers each count in full. A boomerang counts its gap, the same as
`company_tenure_months`. The length is the stint's, not the months spent at the named stage.

### 4.6 Combining the operands

```ts
export function employerDefinitionCloseness(
  definition: SourcingChecklistDefinition,
  facts: CompanyFactsView | undefined,
  stint: Pick<
    SourcingEmployerStint,
    "earliestStart" | "isCurrent" | "knownSpanMonths" | "latestEnd"
  >,
  allowanceMin: number | null,
  asOf: PartialCalendarDate,
  minMonths: number | null,
): EmployerDefinitionOutcome;
```

It delegates to an internal `assessEmployerDefinitionStint(...)` that returns
`{ outcome, needsHistory }`; `employerDefinitionCloseness` returns `outcome`.

1. No facts or no snapshot: undecided, no evidence (unchanged).
2. `categoricalOutcome` (not acquired, not public, founded after, minimum raised; T1's
   `stageAndSize` operand deleted): a 0 returns closeness 0 with no further evidence (unchanged).
3. Compute stage (4.3), headcount (4.4), duration (4.5) and growth.
   - Growth: when `minHeadcountGrowthPctPerYear` is 0 the operand is 1 with no growth evidence and
     never needs history (decision R5). Otherwise unchanged: while-there CAGR for a stint of six months or
     more, else today's figure, else undecided; closeness by `allowanceMin`.
4. Closeness: 0 if any operand is 0; else undecided if the categorical or any operand is undecided;
   else `min(duration, growth)`.
5. Evidence is filled from whatever was measured, whenever step 3 ran: `growthPctPerYear`,
   `growthMeasured`, `months`, and the stage and size figures under the rule in 4.10.

Add one exported helper so the evaluator's edit stays small:

```ts
export function employerDefinitionEvidence(
  outcome: EmployerDefinitionOutcome,
): Pick<
  SourcingChecklistEvidenceDetail,
  | "companyHeadcount"
  | "companyStage"
  | "definitionId"
  | "growthMeasured"
  | "growthPctPerYear"
  | "months"
  | "stageMeasured"
>;
```

### 4.7 History planning

`planCompanyHistoryNeeds` keeps its signature and its ordering (most recent stint start first). The
per-stint test becomes `assessEmployerDefinitionStint(...).needsHistory`, which is true when all of:

- the definition is `measured: "while_there"`;
- the company has a snapshot and `historyStatus !== "complete"` (new: cached history is permanent,
  so re-planning it only wastes one of the 25 slots);
- `categoricalOutcome === 1` (unchanged);
- the duration operand is decided and at least 0.5 (a stint too short for `minMonths` cannot reach
  Near-miss);
- no stage or headcount operand is a while-there fail;
- at least one operand is `pendingWhileThere`: stage (4.3), headcount (4.4), or growth (floor above
  0, stint of six months or more with a start and an end anchor: the existing rule).

`relevantPredicates` gains `minMonths`. The early return for "no while-there definition" stays. The
six-month rule now applies to the growth operand only, so a three-month stint under a stage
definition can be planned.

### 4.8 Evaluator (`packages/application/src/sourcing-checklist-evaluator.ts`)

Only `evaluateEmployerDefinitionRule` (`:203-272`) changes:

- delete the `minMonths` guard (`:212-220`);
- pass `rule.minMonths` as the sixth argument (`:229-237`);
- replace the two growth-evidence literals (`:240-249`, `:263-271`) with
  `{ ...emptyEvidenceDetail, ...employerDefinitionEvidence(outcome) }`;
- add `employerDefinitionEvidence` to the import at `:43-46`.

The unresolved branch (`:251-261`) is unchanged.

### 4.9 Edge cases

Stage, definition `fundingStages: ["series_c"]`, `measured: "while_there"` unless stated.
"History" means the dated rounds are cached.

| #   | Situation                                                                              | Outcome             | `companyStage` | `stageMeasured` | History planned               |
| --- | -------------------------------------------------------------------------------------- | ------------------- | -------------- | --------------- | ----------------------------- |
| 1   | History A 2018-01, B 2019-03, C 2021-05, D 2023-02, E 2025-02; stint 2020 to 2022 (A1) | pass                | `series_c`     | `while_there`   | no (cached)                   |
| 2   | Same history; stint 2016 to 2017, before the first known round                         | undecided (R1)      | null           | null            | no (cached)                   |
| 3   | Same history; stint 2023-06 to 2024                                                    | fail                | `series_d`     | `while_there`   | no                            |
| 4   | Same history; current stint from 2020                                                  | pass                | `series_c`     | `while_there`   | no                            |
| 5   | No history; snapshot last round C on 2021-03; current stint from 2022                  | pass                | `series_c`     | `while_there`   | no (snapshot decides)         |
| 6   | No history; snapshot last round E on 2025-02; current stint from 2022                  | undecided (R1)      | null           | null            | yes                           |
| 7   | No history; snapshot last round E on 2025-02; past stint 2020 to 2022                  | undecided (R1)      | null           | null            | yes                           |
| 8   | No history; snapshot last round C on 2024-05; past stint 2022 to 2024-12               | pass                | `series_c`     | `while_there`   | no                            |
| 9   | No history; snapshot last round `debt_financing`                                       | undecided           | null           | null            | yes                           |
| 10  | History B 2019, `series_unknown` 2021, D 2024; stint 2020 to 2022                      | undecided (R1)      | null           | null            | no (cached)                   |
| 11  | History B 2019, `debt_financing` 2021, C 2022; stint 2020 to 2023                      | pass                | `series_c`     | `while_there`   | no                            |
| 12  | Past stint with no end date; today's stage known (A2)                                  | today: pass or fail | today's stage  | `today`         | no (cannot be measured)       |
| 13  | Stint with no start date; stage at the end is C                                        | pass                | `series_c`     | `while_there`   | no                            |
| 14  | Stint with no start date; stage at the end is known to be D                            | undecided (R1)      | null           | null            | no (history cannot add to it) |
| 14a | No history; snapshot last round C with no date; any stint (A2)                         | today: pass         | `series_c`     | `today`         | yes                           |
| 15  | IPO 2021-07; `fundingStages: ["ipo"]`; stint 2020 to 2022                              | pass                | `ipo`          | `while_there`   | no                            |
| 16  | `measured: "today"`; snapshot last round C                                             | pass                | `series_c`     | `today`         | never                         |
| 17  | Snapshot never fetched (budget, deadline, provider failure)                            | undecided           | null           | null            | no                            |
| 18  | Snapshot cached before T4 (stage fields null), no history                              | undecided           | null           | null            | yes; see 7.4                  |

Rows 2, 6, 7, 10 and 14 are decision R1: a dated round is known, the stint has an end date, and the
stint's own stage cannot be read, so the stint is undecided. If no other stint decides the
requirement it is unverified and its evidence is `definitionId` only.

Other operands:

| #   | Situation                                                                               | Outcome                                                          |
| --- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| 19  | `minHeadcount: 50, maxHeadcount: 200`; history point 120 within 90 days of the midpoint | pass, `companyHeadcount: 120`, `while_there`                     |
| 20  | Same bounds; nearest point 400                                                          | fail, `companyHeadcount: 400`, `while_there`                     |
| 21  | Same bounds; no point within 90 days; snapshot total 150                                | pass, `companyHeadcount: 150`, `today`                           |
| 22  | Same bounds; no history, snapshot total null                                            | undecided                                                        |
| 23  | Stage read while there, headcount from today's snapshot                                 | one figure is written, under the rule in 4.10                    |
| 24  | `minMonths: 36`; span 36 / 35 / 34 / unknown                                            | 1 / 0.67 (near) / 0.33 (fail) / undecided; `months` = the span   |
| 25  | Stage passes, growth floor 20, growth 15 with allowance 10                              | closeness 0.5 (near), both evidence groups filled                |
| 26  | Stage fails while there, growth unknown                                                 | closeness 0: a definite fail decides                             |
| 27  | Acquired company, `notAcquired: true`, stage set                                        | closeness 0, no stage evidence (unchanged short-circuit)         |
| 28  | Growth floor 0, no growth figure, stage passes                                          | pass; no growth evidence                                         |
| 29  | `quantifier: "any"`, two stints, one passes                                             | requirement passes with the passing stint's evidence             |
| 30  | `quantifier: "past"`, the only passing stint is current                                 | that stint is out of scope; result from past stints only         |
| 31  | No stint passes, one stint undecided, or employment truncated                           | requirement unverified, evidence `definitionId` only (unchanged) |
| 32  | No stint passes, all decided, employment history not truncated                          | best stint's closeness and evidence (unchanged rule)             |

### 4.10 Evidence semantics for T6

Contracts are fixed by T1: one `stageMeasured` key labels both `companyStage` and
`companyHeadcount`. The rule that keeps it truthful:

- `stageMeasured` is the provenance of the stage and size figures that are written.
- A figure is written only when its own provenance equals `stageMeasured`. The other is null. Two
  figures with different provenance are never written together.
- When stage and headcount were both measured with different provenance, the kept provenance is the
  failing operand's when exactly one of the two failed, and `while_there` otherwise.
- When neither was measured, all three keys are null.

The evidence always comes from a stint that decided the requirement (the passing stint, else the
best failing one). An unverified requirement carries `definitionId` only.

| Stage operand                                               | Headcount operand          | `companyStage` | `companyHeadcount` | `stageMeasured` |
| ----------------------------------------------------------- | -------------------------- | -------------- | ------------------ | --------------- |
| not required, or undecided                                  | not required, or undecided | null           | null               | null            |
| while there                                                 | not required, or undecided | stage          | null               | `while_there`   |
| today                                                       | not required, or undecided | today's stage  | null               | `today`         |
| not required, or undecided                                  | while there                | null           | headcount          | `while_there`   |
| not required, or undecided                                  | today                      | null           | today's headcount  | `today`         |
| while there                                                 | while there                | stage          | headcount          | `while_there`   |
| today                                                       | today                      | today's stage  | today's headcount  | `today`         |
| while there, pass                                           | today, pass                | stage          | null               | `while_there`   |
| while there, pass                                           | today, fail                | null           | today's headcount  | `today`         |
| while there, fail                                           | today, pass or fail        | stage          | null               | `while_there`   |
| today, pass                                                 | while there, pass          | null           | headcount          | `while_there`   |
| today, fail                                                 | while there, pass          | today's stage  | null               | `today`         |
| today, pass or fail                                         | while there, fail          | null           | headcount          | `while_there`   |
| requirement unverified (R1, no snapshot, truncated history) | any                        | null           | null               | null            |

What each figure holds:

- `companyStage`, `while_there`: on a pass, the last stage held in the stint that the definition
  names; on a fail, the stage at the stint's end.
- `companyStage`, `today`: today's stage. Only possible for a `measured: "today"` definition, a
  stint with no end date, or an undated last round (R1).
- `companyHeadcount`, `while_there`: the cached weekly headcount nearest the stint's midpoint.
- `companyHeadcount`, `today`: the snapshot's current headcount.

Notes for the UI:

- The requirement's status (`pass`, `near`, `fail`, `unverified`) is the whole requirement's. In a
  mixed-provenance row one figure is null even though that operand was checked; render the figure
  that is present and do not infer the other.
- `near` comes only from growth or `minMonths`; stage and size are in or out.
- `growthMeasured` labels `growthPctPerYear` independently and can differ from `stageMeasured`.
- `months` is set only when the rule has `minMonths`, and is the whole-company stint length.
- Unverified reads "Not known" with no stage or size figure.

## 5. Consumers and required edits

### 5.1 Adapters and storage

| File                                                       | Edit                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/integrations/src/crust/company-search-by-ids.ts` | `CompanySearchByIdsObservation` gains `headcountTotal`, `lastFundraiseOn`, `lastRoundType`, `name`. `observation()` reads `headcount.total` (`nonnegativeInteger`), `funding.last_fundraise_date` (`isoDate`), `funding.last_round_type` (`token`), `basic_info.name` through a duplicated `text(value, 500)` helper (control characters to spaces, whitespace collapsed, trimmed, 500 code points; see `company-facts.ts:207-214`). Update the header comment. No request change. |
| `packages/database/src/company-facts-repository.ts`        | `snapshotToWireRow` sends `headcountTotal`, `lastFundraiseOn`, `lastRoundType`, `name` from the write. `loadCompanyFacts` also selects `headcount_total`, `last_round_type`, `last_fundraise_on`, `funding_rounds`. `rowToFactsView` maps them: headcount through the same number / bigint / string handling as `totalInvestmentUsd`; rounds keep an entry only when `announcedOn` is a date string and `roundType` a non-empty string, `amountUsd` number or null.                |
| `apps/workflows/src/lib/sourcing-company-facts.ts`         | No code change. The adapter observation and `CompanySnapshotWrite` stay structurally identical, which the compiler checks here. Update the comment if it lists fields.                                                                                                                                                                                                                                                                                                             |
| `packages/database/src/client.ts`                          | No change (pass-through).                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### 5.2 Other readers

| Consumer                                                       | Behaviour after T4                                                                                                                                                                                                                                        | Edit                                                                                                                                                                                       |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `estimate_checklist` (`sourcing-chat-estimate.ts`)             | Snapshots only. Stage is read while there when the last round's date proves it, from today's stage when that stage is undated, and is otherwise not known (R1); size is today's unless history happens to be cached. The estimate does not price history. | None. Add one sentence to the comment at `:264-268`.                                                                                                                                       |
| Zero-cost rescore (`sourcing-checklist-rescore.ts`)            | Reads the cache; uses cached rounds and headcount when present. Never fetches, so a company cached before T4 reads "not known" until a later scan refreshes it.                                                                                           | None.                                                                                                                                                                                      |
| `employer_growth` signal (`sourcing-signal-scorer.ts:379-397`) | Unchanged.                                                                                                                                                                                                                                                | None.                                                                                                                                                                                      |
| `scripts/local/sourcing-local-company-facts.ts`                | In-memory store used by the canary and recorder.                                                                                                                                                                                                          | `blank()` gains the four view fields; `recordSnapshots` copies `headcountTotal`, `lastFundraiseOn`, `lastRoundType`; `recordHistory` stores `write.rounds` as `fundingRounds` (ascending). |
| `apps/workflows/testkit/verify-sourcing-run-integration.ts`    | Provider-free integration scenario.                                                                                                                                                                                                                       | Snapshot fakes gain the four fields; one history fake gains a round; assert the stored columns and rounds; change the `schemaVersion !== 3` pin at `:2849` to 4.                           |
| `apps/web/e2e/sourcing-checklist.spec.ts` (`:320-347`)         | Type-only: the facts literal passed to the fixture scorer.                                                                                                                                                                                                | Add the four view fields with null / empty values. `sourcing-fixture.ts` itself needs no edit.                                                                                             |

### 5.3 Literal sites the compiler will list

`CompanyFactsView` literals: `packages/application/test/sourcing-company-facts.test.ts` (3),
`sourcing-checklist-evaluator.test.ts` (1), `sourcing-checklist-evaluator-v4.test.ts` (1),
`sourcing-chat-estimate.test.ts` (2), `sourcing-run-scan.test.ts` (1),
`sourcing-checklist-rescore.test.ts` (1), `packages/integrations/test/sourcing-chat-evaluation.test.ts`
(1), `apps/web/e2e/sourcing-checklist.spec.ts` (1), `scripts/local/sourcing-local-company-facts.ts`
(1).

`CompanySnapshotWrite` literals (fake providers): `packages/application/test/sourcing-company-facts.test.ts`,
`sourcing-chat-estimate.test.ts`, `sourcing-run-scan.test.ts`,
`packages/integrations/test/sourcing-chat-evaluation.test.ts`,
`apps/workflows/testkit/verify-sourcing-run-integration.ts`,
`apps/workflows/testkit/verify-sourcing-chat-integration.ts`,
`scripts/local/sourcing-local-company-facts.test.ts`, `sourcing-canary-scan.test.ts`,
`sourcing-canary-invoker.test.ts`, `sourcing-chat-eval-capture.test.ts`.

Each is a three- or four-line insertion with null or empty values. Run `pnpm typecheck` to find any
this list misses.

## 6. Budget path and the credit-cap proof

1. `runSourcingScanPage` calls `ensureCompanyFacts` only when
   `sourcingChecklistSpecNeedsCompanyFacts(spec)` is true (`sourcing-run-scan.ts:112-126`,
   `:521-524`). T4 does not change that function, so A3 holds as it does today
   (`sourcing-run-scan.test.ts:954`).
2. `selectRowsNeedingCompanyFacts` evaluates with no facts and keeps rows whose
   `employer_definition` requirement is not already `pass` and could still leave the row above
   Hidden. With the T1 guards gone, a stage or size definition reads "unverified" without facts,
   exactly like a growth definition, so the selection logic is unchanged.
3. `budgetMilli = max(0, claim.remainingCreditMilli - (reported search cost, else pageSize x 30))`
   (`sourcing-run-scan.ts:515-520`).
4. Snapshots: each batch is admitted at 30 milli per company against `budgetMilli`, trimmed to what
   fits (`sourcing-company-facts.ts:662-674`).
5. History: the planned list is cut to 25, then to what the history budget affords, then each batch
   is admitted again at 2,000 milli per company (`:803-857`). The SQL reservation caps a run at 100
   history companies.

   ```text
   planned       = planHistory(facts).slice(0, 25)
   historyBudget = max(0, budgetMilli - charged - historyReserveMilli)
   needed        = planned.slice(0, floor(historyBudget / 2000))
   ```

6. The whole phase stops at the 120 s deadline (`sourcing-run-scan.ts:104`, `:543`).

**Proof for A5.** T4 changes only what `planHistory` returns. Steps 4 and 5 bound the charge by
`budgetMilli` whatever the length or content of that list, and `budgetMilli` is the cap's headroom
after this page's own search. So company-facts spend on a page cannot exceed the headroom, with or
without the new trigger. The assumption is unchanged from S7: the provider charges at most 2 credits
per history company and 0.03 per snapshot; an unreported batch is charged at that worst case.

Tests that pin it (new):

- `sourcing-company-facts.test.ts`, "with a credit budget": `planHistory` bound to
  `planCompanyHistoryNeeds` over a stage-only `while_there` spec and 30 deciding companies, budget
  for three histories: exactly three are reserved and fetched, `budgetExhausted` is true, and
  `companyCreditsUsedMilli <= budgetMilli`. A second case with `historyReserveMilli` equal to the
  remaining budget: zero history calls.
- `sourcing-run-scan.test.ts`, "history budget": a stage-only `while_there` definition on page 1
  with 30,000 headroom fetches snapshots and no history; with a last round dated after the stint
  started the requirement is unverified (R1) and the row bands Near-miss, and
  `recordCompanyCreditsUsed` reports only the snapshot spend. A second case at a low `remainingCreditMilli` with several deciding companies: `enrich` is
  called with no more ids than fit and the recorded company credits plus the search cost do not
  exceed `remainingCreditMilli`.

**What the budget means for the feature (F9).** In a default run the history budget is zero on
every full page, so while-there stage and size come from cached history or from the snapshot's dated
last round. Otherwise size falls back to today's headcount and stage reads "not known" (R1). T4
keeps that budget untouched (decision R2); follow-up FU1 in section 14 would relax it.

## 7. Migration `20261004000000_company_facts_stage_size.sql`

### 7.1 Content

Standard header, as in `20261001000000` (`begin`, the 5 s lock timeout, the 120 s statement
timeout, `set role provena_migrator`, an empty `search_path`), then:

```sql
-- A CREATE OR REPLACE cannot widen a RETURNS TABLE shape; drop first.
drop function private.load_company_facts(bigint[]);

create function private.load_company_facts(p_company_ids bigint[])
returns table (
  provider_company_id bigint,
  name text,
  year_founded integer,
  acquisition_status text,
  ipo_on date,
  total_investment_usd bigint,
  headcount_growth_12m_bp integer,
  snapshot_observed_at timestamptz,
  history_status text,
  history_points jsonb,
  headcount_total bigint,
  last_round_type text,
  last_fundraise_on date,
  funding_rounds jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    f.provider_company_id, f.name, f.year_founded, f.acquisition_status,
    f.ipo_on, f.total_investment_usd, f.headcount_growth_12m_bp,
    f.snapshot_observed_at, f.history_status,
    coalesce(
      (select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('observedOn', h.observed_on, 'headcount', h.headcount)
        order by h.observed_on)
      from app.company_headcount_history h
      where h.provider_company_id = f.provider_company_id),
      '[]'::jsonb) as history_points,
    f.headcount_total, f.last_round_type, f.last_fundraise_on,
    coalesce(
      (select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'announcedOn', r.announced_on, 'roundType', r.round_type, 'amountUsd', r.amount_usd)
        order by r.announced_on, r.round_type)
      from app.company_funding_rounds r
      where r.provider_company_id = f.provider_company_id),
      '[]'::jsonb) as funding_rounds
  from app.company_facts f
  where f.provider_company_id = any (p_company_ids)
$function$;
```

The first ten columns keep their names, types and order; the four new ones are appended. Then:

- `comment on function` naming PRO-311 and the cache-only rule;
- `comment on table app.company_funding_rounds` replacing "Not yet read by any checklist predicate";
- the same `revoke all privileges` from the nine roles and `grant execute` to `provena_worker` the
  original used (`20260927120000` `:684-700`), restated because the drop removed them;
- the one-off statement in 7.4;
- the `app.schema_revisions` row with revision and minimum runtime revision both `20261004000000`
  and a null `release_sha`;
- `reset search_path; reset role; commit;`

### 7.2 What does not change

- No table, column, index, constraint, policy or trigger. RLS and the backup classification of the
  three company tables are untouched; no backup-manifest entry is needed.
- No Prisma projection change and nothing for `db:drift` to notice; it still runs inside
  `pnpm check:database:core`.
- `record_company_fact_snapshots`, `record_company_history`, `reserve_company_fact_fetches`,
  `admit_company_fact_fetch`, `company_facts_claim_job` are untouched.
- No prompt row and no change to `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`.

### 7.3 Head, floors and rolling compatibility

A build from before T4 selects ten named columns from the function, which the wider return type
still serves. A T4 worker against an older database fails the select, so the worker floor must be
the new revision. An older worker also writes snapshots with null stage and headcount, which would
overwrite fresh values for 30 days if it ran beside a new one. Following every sourcing revision
since S1 (see the comment block in `packages/database/test/schema-compatibility.test.ts:100-140`),
the head and all three floors move to `20261004000000` (decision R7). The
hosted release already needs a maintenance cutover for T1's floor; this adds no new step.

Files that pin the head or a floor:

| File                                                               | Change                                                                                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/database/src/schema-compatibility.ts:2-5`                | four constants to `20261004000000`                                                                                                                            |
| `packages/database/test/schema-compatibility.test.ts:136-144`      | append a T4 comment paragraph; four expectations                                                                                                              |
| `supabase/tests/01_foundations_structure.test.sql:229-233`         | count 280, head and floor                                                                                                                                     |
| `supabase/tests/02_foundations_privileges.test.sql:401-468`        | eight values                                                                                                                                                  |
| `supabase/tests/63_sending_day_authorization_runtime.test.sql:8-9` | head and the description sentence                                                                                                                             |
| `scripts/database/provision-hosted-database.test.ts:1964-1970`     | append `{ filename: "20261004000000_company_facts_stage_size.sql", name: "company_facts_stage_size", statements: ["select 280"], version: "20261004000000" }` |
| `docs/SUPABASE_IMPLEMENTATION.md:1700-1716`                        | one paragraph and the head / floor / "280 revisions" sentence                                                                                                 |

T4 has the only migration in this project (T5 needs none), so the head and floors move once. If an
unrelated migration reaches `main` first, set the constants and pgTAP pins to the larger revision,
the count to the new total, and number the inventory entries in timestamp order; the ledger
arithmetic (F16) is order-independent.

### 7.4 Snapshots cached before T4

Rows written before T4 have `name`, `headcount_total`, `last_round_type`, `last_fundraise_on` all
null and stay "fresh" for 30 days. Left alone they would read stage and size as "not known" for up
to 30 days, and each could pull a 2-credit history plan for a stint a 0.03-credit snapshot would
have decided. Decision R6: the migration ages them so the next scan re-fetches them.

```sql
update app.company_facts
set snapshot_observed_at = least(
      snapshot_observed_at,
      pg_catalog.transaction_timestamp() - interval '31 days'),
    updated_at = pg_catalog.transaction_timestamp()
where snapshot_observed_at is not null
  and name is null and headcount_total is null
  and last_round_type is null and last_fundraise_on is null;
```

The old values stay readable; the next scan or estimate that needs the company reserves it as stale
and pays 0.03 credits. Worst case is 0.03 credits per affected company, only when it is needed
again, inside that run's cap. 1,000 rows would cost at most 30 credits spread over many runs. The
statement backdates an observation time, which its comment must say. No checklist scan with a
definition has run against a hosted database according to `AGENTS.md`, so the row count is expected
to be near zero. A rescore never fetches, so it reads an aged row's old values until a scan
refreshes it.

## 8. Ordered implementation steps

Use Node 24.19.0 and pnpm 11.24.0. Commands marked **[stack]** need the one local Supabase stack.

| #   | Step                                                                                                                                                                                         | Files                                                                                                                                                                               | Narrow check                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Types, normaliser, `stageWhileThere`, `stageToday`, `headcountWhileThere`, day helpers, `nearestHistoryPoint` refactor. Exports in `index.ts`. Unit tests first.                             | `packages/application/src/sourcing-company-facts.ts`, `src/index.ts` (`:1616-1638`), `test/sourcing-company-facts.test.ts`                                                          | `pnpm --filter @provena/application exec vitest run test/sourcing-company-facts.test.ts`                                                                                                   |
| 2   | `assessEmployerDefinitionStint`, new `employerDefinitionCloseness` signature, `employerDefinitionEvidence`, delete the T1 `stageAndSize` operand, growth floor 0, `planCompanyHistoryNeeds`. | same source and test file                                                                                                                                                           | same command                                                                                                                                                                               |
| 3   | Evaluator edit (4.8). Replace the T1 guard tests. Selection tests.                                                                                                                           | `src/sourcing-checklist-evaluator.ts`, `test/sourcing-checklist-evaluator-v4.test.ts`, `test/sourcing-checklist-evaluator.test.ts`, `test/sourcing-company-facts-selection.test.ts` | `pnpm --filter @provena/application exec vitest run test/sourcing-checklist-evaluator-v4.test.ts test/sourcing-checklist-evaluator.test.ts test/sourcing-company-facts-selection.test.ts`  |
| 4   | Scan budget tests and the remaining application literal sites.                                                                                                                               | `test/sourcing-run-scan.test.ts`, `test/sourcing-chat-estimate.test.ts`, `test/sourcing-checklist-rescore.test.ts`; comment in `src/sourcing-chat-estimate.ts`                      | `pnpm --filter @provena/application test`                                                                                                                                                  |
| 5   | Snapshot adapter keeps the four fields; fixture test.                                                                                                                                        | `packages/integrations/src/crust/company-search-by-ids.ts`, `test/crust/company-search-by-ids.test.ts`, `test/sourcing-chat-evaluation.test.ts` (literal only)                      | `pnpm --filter @provena/integrations exec vitest run test/crust/company-search-by-ids.test.ts test/sourcing-chat-evaluation.test.ts`                                                       |
| 6   | Repository write and read; new repository test.                                                                                                                                              | `packages/database/src/company-facts-repository.ts`, `packages/database/test/company-facts-repository.test.ts` (new)                                                                | `pnpm --filter @provena/database exec vitest run test/company-facts-repository.test.ts`                                                                                                    |
| 7   | Migration, pgTAP 181, head and floor pins (7.3).                                                                                                                                             | `supabase/migrations/20261004000000_company_facts_stage_size.sql`, `supabase/tests/181_company_facts_stage_size.test.sql`, the seven files in 7.3                                   | `pnpm --filter @provena/database exec vitest run test/schema-compatibility.test.ts`; `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts`; **[stack]** `pnpm db:test` |
| 8   | Local store, script tests, workflow testkit (including the F10 pin), e2e literal.                                                                                                            | `scripts/local/sourcing-local-company-facts.ts` and the four script tests in 5.3, the two `apps/workflows/testkit` files, `apps/web/e2e/sourcing-checklist.spec.ts`                 | `pnpm exec tsx --test scripts/local/sourcing-local-company-facts.test.ts scripts/local/sourcing-canary-scan.test.ts`; `pnpm typecheck`                                                     |
| 9   | Docs (section 9).                                                                                                                                                                            | `AGENTS.md`, `README.md`, `docs/DATABASE_ARCHITECTURE.md`, `docs/SUPABASE_IMPLEMENTATION.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`                                           | `pnpm exec prettier --check <touched docs>`; `git diff --check`                                                                                                                            |
| 10  | Gates (section 10).                                                                                                                                                                          |                                                                                                                                                                                     |                                                                                                                                                                                            |

Steps 1 and 2 leave other packages failing to type-check until steps 5, 6 and 8 add the new fields.
Commit when `pnpm typecheck` is green, not per step.

## 9. Test plan

### `packages/application/test/sourcing-company-facts.test.ts`

- `normalizeFundingStage`: each of the twelve stages maps to itself; `post_ipo_debt`,
  `post_ipo_equity`, `post_ipo_secondary` map to `ipo`; `debt_financing`, `secondary_market`,
  `series_unknown`, `corporate_round`, `private_equity`, `Series C` (not normalised), empty string
  and null map to null.
- `stageWhileThere`: edge cases 1, 3, 4, 5, 8, 10, 11, 13, 14, 15; a past stint with no end returns
  null; a snapshot last round dated after the history's last round extends the timeline; a neutral
  snapshot last round adds no event; a same-day tie resolves to the later stage.
- `stageToday`: latest known stage; null after an unknown round; the snapshot's undated last round
  when there is no dated event; null when that is unmapped too.
- `headcountWhileThere`: nearest point within 90 days of the midpoint; null at 91 days; null with
  no start; a current stint uses the as-of date as its end.
- `growthWhileThere`: existing cases unchanged after the `nearestHistoryPoint` refactor.
- `employerDefinitionCloseness`:
  - A1 (edge case 1) and A2 (edge cases 12 and 14a: today's stage decides, labelled `today`);
  - R1: edge cases 2, 6, 7, 10 and 14 are undecided with no stage figure and no label, including
    when today's stage would have matched;
  - edge cases 9, 16, 17, 18;
  - headcount cases 19 to 22, with only `minHeadcount` and only `maxHeadcount`; a past stint with
    no history still decides on today's headcount;
  - the evidence rule in 4.10, one case per mixed-provenance row of its table, plus both figures
    written when their provenance agrees;
  - `minMonths` 24; combinations 25, 26, 27;
  - growth floor 0 (28): passes with no growth figure, and a shrinking company still passes;
  - a growth-only definition returns the same closeness and growth evidence as before T4.
- `planCompanyHistoryNeeds`:
  - a stage definition whose snapshot cannot measure while there is planned (edge case 6);
  - not planned when the snapshot decides (5, 8), when `measured` is `today`, when history is
    `complete`, when the categorical part fails, when the stint is shorter than `minMonths` minus
    the tolerance;
  - a headcount definition with both anchors is planned; without a start it is not;
  - a stage definition on a stint with no start date is planned only while the end state is unknown
    (edge case 14 is not planned);
  - a three-month stint is planned for a stage definition and not for a growth-only one;
  - growth floor 0 with no stage or size plans nothing;
  - ordering by most recent start is unchanged.
- `ensureCompanyFacts`, "with a credit budget": the two cases in section 6.

### `packages/application/test/sourcing-company-facts-selection.test.ts`

- A row whose only undecided requirement is a stage definition is deciding.
- A row whose only undecided requirement is a size definition with `minMonths` is deciding.
- A row that two other requirements already fail is skipped under a stage definition.
- `or[employer(named), employer_definition(stage)]` with the named employer passing needs no lookup.

### `packages/application/test/sourcing-checklist-evaluator-v4.test.ts`

Replace the "no-behaviour guard" block (`:200-245`) with "company stage, size and minimum stint
(PRO-311)":

- passes on the old fields when no new field is set (kept);
- `minMonths: 12` with a 24-month stint passes and writes `months: 24`;
- `minMonths: 36` with a 24-month stint fails;
- `fundingStages: ["series_a"]` with a snapshot whose last round is `series_a` dated before the
  stint start passes with `companyStage: "series_a"`, `stageMeasured: "while_there"`;
- the same with a null `lastRoundType` is unverified;
- `minHeadcount: 10` with `headcountTotal: 50` passes with `companyHeadcount: 50`,
  `stageMeasured: "today"`; `maxHeadcount: 500` with a null total is unverified;
- "still fails outright on a definite miss" (kept);
- the evidence parses under `sourcingChecklistEvidenceV4Schema`.

`facts()` (`:130-142`) gains the four fields as null / empty. With those values the last block's
fourth status (`:276-278`) stays `unverified`, so T4 does not touch that line, which T2 and T3 edit.

### `packages/application/test/sourcing-checklist-evaluator.test.ts`

`companyFacts()` (`:787-800`) gains the fields. Add one case: the best failing stint's evidence
carries `companyStage` and `stageMeasured`.

### `packages/application/test/sourcing-run-scan.test.ts`

The two "history budget" cases in section 6, plus: a `measured: "today"` stage definition calls
`searchByIds` and never `reserveHistory` (A4). The existing zero-call case (`:954`) is unchanged.

### `packages/integrations/test/crust/company-search-by-ids.test.ts`

- The fixture maps to `name: "Synthetic Anrok"`, `headcountTotal: 180`,
  `lastRoundType: "series_c"`, `lastFundraiseOn: "2024-06-01"`.
- `last_round_type: "Series C"` becomes `series_c`.
- A name with control characters, only whitespace, or more than 500 characters is cleaned, null, or
  cut to 500; a non-string is null.
- A negative or fractional `headcount.total` and a malformed date are null and do not drop the row.

### `packages/database/test/company-facts-repository.test.ts` (new)

With a fake `execute` that records the SQL text and values (the pattern in
`sourcing-run-repository.test.ts`):

- `recordSnapshots` sends `name`, `headcountTotal`, `lastRoundType`, `lastFundraiseOn` in the wire
  rows, and growth still as basis points;
- `loadCompanyFacts` selects the four new columns; maps a `Date`, a string and a null
  `last_fundraise_on`; maps `headcount_total` given as number, string and bigint; keeps valid rounds
  in order and drops a round with no date or no type; returns empty arrays when the columns are
  absent or not arrays;
- an empty id list makes no query; a thrown query becomes the injected error.

### `supabase/tests/181_company_facts_stage_size.test.sql` (new) **[stack]**

Seed `app.company_facts`, `app.company_headcount_history`, `app.company_funding_rounds` directly as
`provena_migrator`.

1. The revision row `20261004000000` exists with `minimum_runtime_revision` `20261004000000`.
2. `pg_catalog.pg_get_function_result` of `private.load_company_facts(bigint[])` lists the fourteen
   columns in order.
3. `provena_worker` may execute it; `provena_web`, `provena_backup`, `anon`, `authenticated` may not
   (`has_function_privilege`).
4. As `provena_worker`: a seeded company returns `headcount_total`, `last_round_type`,
   `last_fundraise_on`.
5. `funding_rounds` is ordered by `announced_on` then `round_type`, with `amountUsd` null preserved.
6. A company with no history and no rounds returns `'[]'` for both arrays.
7. An id with no row returns no row.
8. Selecting only the ten original column names still works (an older worker's query).
9. The comment on `app.company_funding_rounds` no longer says it is unread.
10. Write side, using a minimal processing `execute-sourcing-scan-v1` job (the direct
    `insert into app.job_runs` pattern in `178_sourcing_run_lineage.test.sql:399-410`, with a claim
    token and a future lease): `record_company_fact_snapshots` stores `name`, `headcount_total`,
    `last_round_type`, `last_fundraise_on`, and `record_company_history` stores a round that
    `load_company_facts` then returns. If `app.job_runs` constraints make the minimal job
    impractical, keep 1 to 9 here and rely on the integration scenario for the write side.

Also repoint the pins in `01`, `02` and `63` (7.3).

### Scripts and testkit

- `scripts/local/sourcing-local-company-facts.test.ts`: the in-memory store returns the snapshot's
  stage, date and headcount, and the recorded rounds as `fundingRounds`.
- `apps/workflows/testkit/verify-sourcing-run-integration.ts` **[stack]**: the Ramp snapshot fake
  carries a name, headcount, `series_b` and a date; its history fake carries one round; after the
  first run assert `app.company_facts` has those four columns set and
  `app.company_funding_rounds` has one row; the evidence pin reads 4.

## 10. Files touched and conflict hot spots

| File                                                                                                                                                             | Region                                                            | Siblings likely to touch it                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `packages/application/src/sourcing-company-facts.ts`                                                                                                             | most of the pure half; `ensureCompanyFacts` untouched             | none                                                                         |
| `packages/application/src/sourcing-checklist-evaluator.ts`                                                                                                       | import `:43-46`; `evaluateEmployerDefinitionRule` `:203-272` only | **T2, T3** (other arms of `evaluateRule` `:495-501`, new functions, imports) |
| `packages/application/src/index.ts`                                                                                                                              | export block `:1616-1638`                                         | T2, T3, T5 (other export blocks)                                             |
| `packages/application/src/sourcing-chat-estimate.ts`                                                                                                             | one comment                                                       | none                                                                         |
| `packages/application/test/sourcing-checklist-evaluator-v4.test.ts`                                                                                              | `facts()` `:130-142`; guard block `:200-245`                      | **T2, T3** (blocks `:154-183`, `:247-281`)                                   |
| `packages/application/test/sourcing-checklist-evaluator.test.ts`                                                                                                 | `companyFacts()` helper; one new case                             | T2, T3                                                                       |
| `packages/application/test/sourcing-company-facts*.test.ts`, `sourcing-run-scan.test.ts`, `sourcing-chat-estimate.test.ts`, `sourcing-checklist-rescore.test.ts` | literals and new cases                                            | none expected                                                                |
| `packages/integrations/src/crust/company-search-by-ids.ts` and its test                                                                                          | observation                                                       | none                                                                         |
| `packages/integrations/test/sourcing-chat-evaluation.test.ts`                                                                                                    | one facts literal `:895-905`, one snapshot literal                | T7 (corpus), possibly T5                                                     |
| `packages/database/src/company-facts-repository.ts`, new test                                                                                                    | read and write mapping                                            | none                                                                         |
| `packages/database/src/schema-compatibility.ts` and its test                                                                                                     | four constants, one comment paragraph                             | none (T4 has the only migration)                                             |
| `supabase/migrations/20261004000000_company_facts_stage_size.sql`                                                                                                | new                                                               | none                                                                         |
| `supabase/tests/181_company_facts_stage_size.test.sql`                                                                                                           | new (a second `181_*` file is fine)                               | none                                                                         |
| `supabase/tests/01_*`, `02_*`, `63_*`                                                                                                                            | head, floor and count pins                                        | none                                                                         |
| `scripts/database/provision-hosted-database.test.ts`                                                                                                             | one inventory entry                                               | none                                                                         |
| `scripts/local/sourcing-local-company-facts.ts` and four script tests                                                                                            | store fields, literals                                            | T7 (canary cases)                                                            |
| `apps/workflows/testkit/verify-sourcing-run-integration.ts`, `verify-sourcing-chat-integration.ts`                                                               | company-facts scenario, literals                                  | T2 or T3 if they notice the F10 pin                                          |
| `apps/web/e2e/sourcing-checklist.spec.ts`                                                                                                                        | four lines in one literal `:320-347`                              | **T6**                                                                       |
| `AGENTS.md`, `README.md`, `docs/SUPABASE_IMPLEMENTATION.md`                                                                                                      | one standalone paragraph each                                     | **all siblings**                                                             |
| `docs/DATABASE_ARCHITECTURE.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`                                                                                     | company-facts section, one table cell                             | none expected                                                                |

T4 does not touch `sourcing-profile-facts.ts`, `packages/contracts`, `apps/web/src`, or
`apps/web/e2e/sourcing-fixture.ts`.

### Resolution rules for the shared files

- `sourcing-checklist-evaluator.ts`: T4 owns `evaluateEmployerDefinitionRule` and nothing else in
  the file. T2 and T3 own the `estimated_age`, `years_since_graduation` and `inferred_gender` arms
  of `evaluateRule` and their own functions. On an import-block conflict keep every side's names.
- `sourcing-checklist-evaluator-v4.test.ts`: T4 owns `facts()` and the block at `:200-245`, which
  it replaces. T2 and T3 own the blocks at `:154-183` and `:247-281`. T4 does not edit the status
  array at `:276-278`; its fourth entry stays `unverified` because `facts()` carries no stage or
  headcount.
- `apps/web/e2e/sourcing-checklist.spec.ts`: T4 adds four keys to the one facts literal; T6 owns
  everything else.
- `AGENTS.md`, `README.md`: each ticket adds its own paragraph; nobody edits T1's sentence.
- The stale `schemaVersion !== 3` pin (F10) is T4's. If a sibling already changed it to 4, keep
  that.

### Dependencies on siblings

None is required. T4 builds and tests from `main` alone.

- T6 renders `companyStage`, `companyHeadcount`, `stageMeasured`, `months` under the rule in 4.10,
  and can build against fixture evidence. A growth floor of 0 now means "no growth condition", so
  its definition text should omit the growth part at 0.
- T5 derives nothing from stage or size and adds no migration.
- T7 teaches the model the fields and should extend the normaliser table from live tokens.

## 11. Documentation changes

**`AGENTS.md`**: add as its own paragraph immediately before "Verify this boundary in the code and
`README.md`", leaving T1's sentence as it is:

> Company stage and size are evaluated now (T4, PRO-311; migration `20261004000000`). The snapshot
> adapter keeps the company's name, headcount, last round type and last round date it was already
> paying for, `private.load_company_facts` returns them with the company's dated funding rounds
> (dropped and recreated; the head and all three floors move to `20261004000000`), and a
> `company_class` definition's `fundingStages`, `minHeadcount` and `maxHeadcount` and an
> `employer_definition`'s `minMonths` are code-checked per stint instead of leaving the requirement
> undecided. A provider round type maps to the closed stage set by exact token; any other token is
> an unknown round, never a guessed stage. For a `while_there` definition the stage passes when a
> named stage was held at some point in the stint, read from the cached rounds, the IPO date, or the
> snapshot's own dated last round when that date alone proves it; size is the cached weekly
> headcount nearest the stint's midpoint, within 90 days. When size cannot be measured that way the
> requirement uses today's headcount and the evidence says `today`. Today's stage stands in only for
> a stint with no end date or when no dated round is known; once a dated round is known and the
> stint's own stage still cannot be read, the requirement is unverified (an owner-approved
> refinement of D3). `stageMeasured` labels whichever of the stage and size figures is written, and
> a figure with a different provenance is left null. `minMonths` is the whole-company stint length
> with a fixed three-month tolerance,
> and a growth floor of 0 no longer requires a growth figure. A while-there stage or size the
> snapshot cannot decide also plans the 2-credit history fetch, inside the same page budget, history
> reserve, 25-per-page and 100-per-run limits; with the default 30-credit cap that reserve leaves no
> history budget on a full page, so most while-there readings come from the snapshot or an earlier
> cache. Snapshots cached before this change are aged once so the next scan re-fetches them. `estimate_checklist` still fetches no history and the rescore still reads the cache only.
> Nothing here calls the AI judge, and no hosted run or live provider call has exercised it.

**`README.md`**: add after the S3 company-definition paragraph (the one beginning "A checklist
requirement can also name an editable, plain-English company definition", around line 1492):

> A definition can also require a funding stage and a headcount range, and a requirement a minimum
> stint length at a qualifying company (PRO-311). Both are checked in code per employer stint, while
> the person worked there when the cached rounds, headcount history or the snapshot's dated last
> round allow it. Otherwise size uses today's headcount, labelled as such, and stage uses today's
> only when nothing dates it; a stage that cannot be read for the stint is "not known". See
> `AGENTS.md`.

**`docs/DATABASE_ARCHITECTURE.md`** section 11: `load_company_facts` now returns headcount, last
round and the rounds; the funding-rounds table is read by the stage check; the snapshot writes
`name`, `headcount_total`, `last_round_type`, `last_fundraise_on`.

**`docs/SUPABASE_IMPLEMENTATION.md`** (`:1700-1716`): one paragraph for `20261004000000` and the
head / floors / "280 revisions" sentence.

**`docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`** (`:1273`): the "Crust (company facts)" row says the
snapshot's stage, last round date and headcount are kept and that a `while_there` stage or size can
plan the history fetch.

The project plan document and `docs/plans/smart-sourcing-search.md` are T7's.

## 12. Validation commands

No stack needed:

- the narrow commands in section 8;
- `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts scripts/database/sourcing-chat-prompt-schema-drift.test.ts`;
- `pnpm check`.

**[stack]** (serialize across worktrees; each resets or mutates the one local database):

- `pnpm local:setup` then `pnpm db:test` while iterating on pgTAP (it refuses a database that has
  active Members and misreads rows the browser fixtures leave behind);
- `pnpm check:database:core` (resets local data);
- `pnpm local:setup` then `pnpm test:integration` (T4 edits the company-facts scenario and fixes
  F10; expect the company-facts scenario to pass and report any unrelated failure separately);
- `pnpm local:setup` again before anyone runs `pnpm test:e2e`. T4 has no user-visible web change, so
  the browser suite is not required; the e2e literal is covered by `pnpm typecheck`.

Not run for this plan: every **[stack]** command, `pnpm check`, any provider call.

## 13. Risks, cost and rollback

### Cost

| Item                                  | Price                                  | Bound                                                                                          |
| ------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Keeping the four snapshot fields      | 0 extra (already requested and billed) | n/a                                                                                            |
| Stage / size from the snapshot        | 0.03 credits per company, as today     | the page budget                                                                                |
| While-there stage / size from history | 2 credits per deciding company         | page budget minus history reserve; 25 per page; 100 per run; in a default run, about zero (F9) |
| Re-fetching pre-T4 snapshots (7.4)    | 0.03 credits per company, once         | only when needed again, inside the run cap                                                     |
| `estimate_checklist`                  | unchanged                              | its 12-credit ceiling                                                                          |
| Rescore                               | 0                                      | cache read only                                                                                |

T4 widens what can be planned: a stage or size definition has no six-month minimum, so more
companies qualify for history than under a growth definition. The spend bound is unchanged (section
6). With a larger cap (the integration scenario's 60 credits, or a future policy change) history
spend would rise up to the reserve-adjusted budget.

### Risks

| Risk                                                                                                                                                                                          | Mitigation                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Under the default cap the round history is almost never bought (F9), so a past stint at a company that has raised since reads "not known" on a stage requirement and bands Near-miss at best. | By decision (R1, R2). The snapshot's dated last round settles the cases the date proves; FU1 would free history budget on an exhausted pool. |
| Unseen provider tokens (later letters, `pre_seed`, `growth`, `ipo` spellings)                                                                                                                 | Exact-token map; unknown is unverified, not a wrong stage. T7's live check extends the table (FU2).                                          |
| Provider returns only the newest rounds                                                                                                                                                       | "No earlier round" is unknown, never "unfunded".                                                                                             |
| History cache is permanent, so later rounds are missing from it                                                                                                                               | The snapshot's dated last round is merged into the timeline. Two rounds since the cache was written would lose the middle one.               |
| A company whose history fetch settles `unavailable` is retried on later pages at 2 credits each                                                                                               | Pre-existing; the wider trigger makes it slightly more likely. Bounded by the budget. Note in the PR; no change in T4.                       |
| Growth floor 0 changes behaviour for existing definitions                                                                                                                                     | Decision R5. No checked test or corpus case depends on the old reading.                                                                      |
| Shared-file conflicts with T2, T3, T6                                                                                                                                                         | Section 10 names the regions and the resolution rules.                                                                                       |
| One label for stage and size                                                                                                                                                                  | 4.10: a figure is written only under its own provenance, so the label is never wrong; in a mixed case one figure is omitted.                 |

### Rollback

Revert the application, integration and repository changes in a new build that keeps the
`20261004000000` schema-compatibility constants. The ledger's floor is a maximum over its rows, so
it cannot be lowered, and a build with the older constants would fail readiness. The migration
stays: the recreated `load_company_facts` serves the older ten-column query, and the stored stage
and headcount values are harmless. Snapshots aged by 7.4 cost one 0.03-credit re-fetch each when
next needed. Evidence rows written with stage fields stay valid v4.

## 14. Resolved decisions and follow-ups

Owner rulings, 2026-10-03. Nothing in this plan is left to the implementer's judgement.

| #   | Decision                                                                                                                                                                                                                                                                        | Where it applies            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| R1  | Stage fallback is "not known". Today's stage decides only for a `measured: "today"` definition, a stint with no end date, or an undated today's stage (no dated round known). Otherwise a stage the stint's rounds cannot settle is undecided. Owner-approved refinement of D3. | 4.3 steps 3 to 5, 4.9, 4.10 |
| R2  | The S7 history reserve and the 30-credit cap are unchanged, although they leave no history budget on a full page of a default run. Budget code is untouched.                                                                                                                    | Section 6                   |
| R3  | `minMonths` has a fixed three-month shortfall tolerance on the whole-company stint length.                                                                                                                                                                                      | 4.5                         |
| R4  | Headcount is one reading at the stint's midpoint, in or out of range with no tolerance. Today's headcount is the fallback.                                                                                                                                                      | 4.4                         |
| R5  | A growth floor of 0 means no growth condition: no growth figure is needed and none is planned.                                                                                                                                                                                  | 4.6, 4.7                    |
| R6  | Snapshots cached before T4 are aged in the migration so the next scan re-fetches them.                                                                                                                                                                                          | 7.4                         |
| R7  | The head and the web, worker and runtime floors all move to `20261004000000`.                                                                                                                                                                                                   | 7.3                         |
| R8  | One `stageMeasured` label, no new evidence key: a stage or size figure is written only under its own provenance.                                                                                                                                                                | 4.10                        |

### Follow-ups (not in T4)

| #   | Follow-up                                                                                                                                                                                                                                                | Why it is separate                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| FU1 | Release the history reserve on a page whose cursor says the pool is exhausted. No further page can be claimed, so the unspent cap could buy history without starving a search. One conditional where `runSourcingScanPage` passes `historyReserveMilli`. | Changes the S7 budget policy; T4 inherits the cap proof unchanged (R2). |
| FU2 | Extend the stage normaliser from tokens seen in T7's live check (later letters, `pre_seed`, `growth`, other non-equity types).                                                                                                                           | Needs provider evidence this plan may not gather.                       |
| FU3 | A history fetch that settles `unavailable` is retried on later pages at 2 credits each.                                                                                                                                                                  | Pre-existing S3 behaviour, bounded by the budget.                       |
| FU4 | `estimate_checklist` does not price history.                                                                                                                                                                                                             | Pre-existing; moot while R2 holds.                                      |

## 15. Handoff

Report in the PR: the exact commands run and their results; which **[stack]** commands ran and
when; whether F10 was fixed here or had already been fixed by a sibling; any place the
implementation departs from decisions R1 to R8; and the final head and floor values if an unrelated
migration merged first.
