# PRO-317 (M2): evaluate "raised a round within N months" from company facts

| Field                    | Value                                                                                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                                                                                        |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                                                                                                                                              |
| Tracking                 | [PRO-317](https://linear.app/provena-os/issue/PRO-317), project P-PRO-16                                                                                                                                        |
| Target                   | [Company funding milestones](./plan.md), slice M2                                                                                                                                                               |
| Branch                   | `feat/pro-317-m2-milestone-evaluation`, cut from M1's branch tip (`feat/pro-316-m1-contracts-evidence-v5`)                                                                                                      |
| Pull request base        | M1's pull request (stacked). Retarget as the stack merges                                                                                                                                                       |
| Verified repository base | `5e73c7bdacf47c5fae60786c72d7e2083559a8fb` for every `path:line`. M0 and M1 are planned, not landed ([M0](./pro-315-m0-run-caps.md), [M1](./pro-316-m1-contracts-evidence-v5.md)); their plans are the contract |
| Last verified            | 2026-10-03                                                                                                                                                                                                      |
| Review cadence           | Re-read sections 2 and 4 against M1's branch tip when this branch is cut, and after any M1 force-update                                                                                                         |

This is a planning document. Nothing in it is live.

## 1. Outcome

A `company_class` definition whose predicate sets `raisedWithinMonths` is decided per employer, in
code, from the company facts a scan already caches: mostly the 0.03-credit snapshot, and the
2-credit round history only when the snapshot records a last round that cannot settle it. The
window is calendar time before the run's as-of date and does not depend on the stint's dates. No
migration, no prompt, no provider endpoint, no flag, no web change.

### 1.1 Evidence contract (for cross-checking with M3)

What the stored evidence of an `employer_definition` requirement holds when its definition sets
`raisedWithinMonths`. Keys not listed keep their T4 meaning (`definitionId` always; `months` when the
rule has `minMonths`; `growthPctPerYear` and `growthMeasured` when the growth floor is above 0).

| #   | Requirement status       | Cause                                                                                                                          | `companyStage`                                                       | `companyRoundOn` | `stageMeasured`            | `companyHeadcount` |
| --- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------- | ---------------- | -------------------------- | ------------------ |
| E1  | `pass`                   | A wanted round inside the window; every other operand passes                                                                   | That round's stage; null when untyped or a post-IPO equity round     | Its date         | null                       | null               |
| E2  | `near`                   | A wanted round in the 3-month grace band, or a wanted round in the window or band with growth or `minMonths` near              | The wanted round's stage, or null                                    | Its date         | null                       | null               |
| E3  | `fail`                   | The milestone failed: newest round too old, below every wanted stage, already public, or the full record shows no wanted round | The newest known round's stage; null when untyped, neutral, post-IPO | Its date         | null                       | null               |
| E4  | `fail`                   | Another operand failed (headcount, growth, `minMonths`) and the round did not                                                  | null                                                                 | null             | Headcount's label, or null | Headcount, or null |
| E5  | `fail`                   | A categorical field failed (acquired, public, founded after, total raised)                                                     | null                                                                 | null             | null                       | null               |
| E6  | `unverified` (Not known) | No snapshot, no funding record, a record the cache cannot settle, another operand undecided, or truncated employment history   | null                                                                 | null             | null                       | null               |

Guarantees M3 may rely on:

1. `companyRoundOn` is non-null exactly when the evidence is a round. Then `stageMeasured` and
   `companyHeadcount` are null, and `companyStage` is that round's own stage (it is not "the stage
   held while there" and carries no `today` / `while_there` label).
2. A round with status `pass` or `near` is a wanted round inside the window or grace band
   ("Raised Series C · Mar 2026"; "Raised · Mar 2026" when `companyStage` is null).
3. A round with status `fail` is the company's newest round on record
   ("Last raised Jun 2023"). Its date can be inside the window (a Series B last month under a
   Series C requirement).
4. `unverified` carries no round and no figure.
5. Inside a `not` group the status is inverted and the evidence is not: a `pass` can carry an E3
   round and a `fail` an E1 round. Inside `and` / `or` the evidence is the deciding child's, as today.
6. `companyRoundOn` is a provider-given ISO day. It can be later than the run's as-of date (R1).

### 1.2 Acceptance criteria

1. One unit case per row of the project plan's evaluation table and per edge in section 4.5.
2. An employer with no funding record reads Not known, never "not met", and plans no history fetch
   (project plan A3), proven in `sourcing-company-facts.test.ts` and `sourcing-run-scan.test.ts`.
3. A spec whose definitions leave `raisedWithinMonths` null evaluates and plans exactly as before
   (A4): every existing test in the touched files passes unchanged except the M1 guard tests.
4. A scan never exceeds its credit cap because of a milestone's history need.
5. M1's fail-closed guard and its tests are gone.
6. `describeChecklistDefinition` names the condition.
7. `pnpm check` is green at every commit; `CI` and `Database` are green on the pull request head.

### 1.3 Brief and plan statements refined here

| Statement                                                                                       | Finding                                                                                                                                                                                                        | Settled as                                                                                                    |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| "Round list … classified by the existing `classifyRound`"                                       | `classifyRound` maps the three `post_ipo_*` tokens to `ipo` (`sourcing-company-facts.ts:236-242`). Read literally, a company public since 2015 that sold shares last year "went public in the last 18 months". | The three tokens are not the IPO; only `post_ipo_equity` is an equity raise (R5).                             |
| "`stageMeasured` null"                                                                          | One key labels both `companyStage` and `companyHeadcount` (T4). A definition can set a headcount range beside the milestone.                                                                                   | True whenever a round is written; a round and a headcount figure are never written together (R13).            |
| "decided once `historyStatus` is `complete` and no untyped round sits in the window"            | Round history is cached permanently (`20260927120000_company_facts.sql:401-404`), so a `complete` cache can predate the snapshot's last round.                                                                 | The cache must also reach the snapshot's last round (R11). The untyped check covers the grace band too.       |
| Project plan: "Round history … cached permanently; … so this does not bite"                     | True for the 20-round limit, not for staleness.                                                                                                                                                                | Same rule (R11); a stale cache leaves Not known and is a recorded follow-up.                                  |
| "The snapshot's last round, of any type, dated before `graceStart`: Fail"                       | Cached rounds or the IPO date can be newer than a stale snapshot.                                                                                                                                              | Fail when the newest round on record is that old and the snapshot's last round is known (R10).                |
| "No funding record at all"                                                                      | A company can have an IPO date and no last-round fields.                                                                                                                                                       | No history is planned without a last-round type or date; an old IPO date still fails a staged milestone (R6). |
| Scope pointer `numericClosenessAtLeast`                                                         | It scales 1 to 0 across its tolerance, so only the first half of a 3-month band would be `near` (`:471-479`, `statusFromCloseness` at `sourcing-checklist-evaluator.ts:582-589`).                              | Not used for the grace band; closeness runs 1 to 0.5 (R3).                                                    |
| "`sourcing-chat-estimate.ts` and `sourcing-checklist-rescore.ts` … confirm no change is needed" | Confirmed: both pass `asOfDateUtc` and a cache-only facts map to `evaluateSourcingChecklist`; the estimate pins `planHistory: () => []` (`sourcing-chat-estimate.ts:276`).                                     | One comment sentence in the estimate; one test each.                                                          |

## 2. Current state (verified at `5e73c7bda`)

M0 changes one constant in `sourcing-company-facts.ts` (`sourcingScanPageCap`, `:1155`) and M1 adds
about seven lines to `categoricalOutcome`, so lines after `:469` sit a few lines lower on M1's tip.

`packages/application/src/sourcing-company-facts.ts`:

- `CompanyFactsView` (`:53-72`): `fundingRounds` (cached, ascending, `announcedOn` + `roundType`),
  `lastFundraiseOn`, `lastRoundType`, `ipoOn`, `historyStatus`, `snapshotObservedAt`. The enrich
  adapter keeps only rounds with a type and a date, the 20 newest
  (`packages/integrations/src/crust/company-enrich.ts:101-115`).
- `isoDateToDays` (`:118-126`), `partialDateLatestDays` (`:133-136`), `daysSinceEpoch` (`:110-114`).
- `classifyRound` (`:255-260`), `stageRank` (`:281-283`), `stageEvents` (`:287-314`): drops neutral
  rounds, skips an untyped dated snapshot round (`:300`), and de-duplicates. Nothing else lists rounds.
- `categoricalOutcome` (`:438-469`): four today-only checks. M1 adds a fifth operand,
  `raisedWithin`, null when the field is set ([M1 plan](./pro-316-m1-contracts-evidence-v5.md), 3.5).
- `numericClosenessAtLeast` (`:471-479`), `unresolvedOutcome` (`:481-491`), `notRequiredStage`
  (`:503-509`), `stageOperand` (`:511-566`), `stageAndSizeEvidence` (`:706-734`).
- `assessEmployerDefinitionStint` (`:741-815`): returns early with `needsHistory: false` when there
  is no snapshot or the categorical part is 0 or null (`:752-774`); closeness is 0 if any operand is
  0, else null if any is null, else `min(duration, growth)` (`:781-791`); `needsHistory` starts with
  `predicate.measured === "while_there"` (`:793-802`).
- `EmployerDefinitionOutcome` (`:416-428`) and `employerDefinitionEvidence` (`:850-871`) carry no
  round date.
- `planCompanyHistoryNeeds` (`:894-989`) returns `[]` unless some definition is `while_there`
  (`:900-905`) and skips predicates naming any other definition (`:921`).
- `ensureCompanyFacts` cuts the planned list to 25, then to
  `floor(max(0, budget - charged - historyReserve) / 2000)` (`:1373-1386`). Unchanged here.

Elsewhere:

- `evaluateEmployerDefinitionRule` (`sourcing-checklist-evaluator.ts:211-274`): the first stint with
  closeness 1 decides a pass with its evidence; otherwise any undecided stint, truncated or unknown
  employment collection, or an empty scope gives `unverified` with `definitionId` only; otherwise
  the highest-closeness stint's evidence. `not` returns `1 - closeness` with the child's evidence
  (`:521-527`). The as-of date is `{ precision: "day", value: options.asOfDateUtc }` (`:685-688`).
- `selectRowsNeedingCompanyFacts` (`sourcing-company-facts-selection.ts:74-116`) evaluates with no
  facts and never reads `measured`.
- `runSourcingScanPage` passes the claim's `poolAsOfDate` (or today) as `asOfDateUtc` and binds
  `planHistory` to `planCompanyHistoryNeeds` over the deciding rows (`sourcing-run-scan.ts:374-377`,
  `:528-552`). The rescore worker passes `claim.poolAsOfDate ?? todayUtc()`
  (`apps/workflows/src/inngest/rescore-sourcing-run.ts:125`) and reads the cache only
  (`sourcing-checklist-rescore.ts:198-229`).
- `describeChecklistDefinition` (`sourcing-workspace.ts:1138-1166`) writes
  `funding stage in (…)` for `fundingStages` and nothing for the new field.
- `packages/domain/src/partial-date-months.ts` has `CalendarDay`, `daysInMonth` (private, `:24-26`)
  and `wholeMonthsBetweenDays` (`:67-76`), and no month subtraction. The only one in the repository
  is display code in the web app (`sourcing-checklist.tsx:143-147`, `setUTCMonth`, which overflows
  past a short month).
- Web, before M3: `whyDetails` renders `companyStage` with the `stageMeasured` label, or the bare
  stage name when that is null (`sourcing-results.tsx:216-222`). An M2 round therefore shows as
  "Series C" until M3 adds the date.

## 3. Scope

In scope: the round operand, history planning for it, its evidence, the audit text, tests, docs.

Non-goals: the form field and chips (M3); the prompt and corpus (M4); refreshing stale cached round
history; widening the stage normaliser (T4 FU2); "was employed there when the round happened";
changing the truncated-employment rule.

Constraints: the page budget, the history reserve, the 25-per-page and 100-per-run history limits
and `ensureCompanyFacts` are not edited. A round is counted only on a date the provider gave.

## 4. Design

### 4.1 Month arithmetic (`packages/domain/src/partial-date-months.ts`)

```ts
/**
 * The calendar day `months` whole months before `day`. A day the target month
 * does not have is clamped to that month's last day: 31 May less three months
 * is 28 (or 29) February.
 */
export function calendarDayMonthsBefore(
  day: CalendarDay,
  months: number,
): CalendarDay {
  const monthIndex = day.year * 12 + (day.month - 1) - months;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12 + 1;
  return Object.freeze({
    day: Math.min(day.day, daysInMonth(year, month)),
    month,
    year,
  });
}
```

Export it from `packages/domain/src/index.ts` beside `wholeMonthsBetweenDays` (`:50-56`).

### 4.2 Round events (`sourcing-company-facts.ts`, new section after "Funding stage")

```ts
/** M-D3: a wanted round up to this many months before the window is a Near-miss. */
const raisedWithinGraceMonths = 3;

/** A post-IPO round proves the company was already public, so it is never
 * the IPO, and only the equity one raises equity. It ranks past `ipo`. */
const postIpoRank = sourcingChecklistFundingStages.length;
const postIpoEquityToken = "post_ipo_equity";
const postIpoNonEquityTokens: ReadonlySet<string> = new Set([
  "post_ipo_debt",
  "post_ipo_secondary",
]);

type MilestoneRoundClass = Readonly<{
  /** A stage round, an untyped round, a post-IPO equity round or the IPO. */
  equity: boolean;
  /** A stage's ladder index, `postIpoRank` for a post-IPO round, else null. */
  rank: number | null;
  stage: SourcingChecklistFundingStage | null;
}>;

type RoundEvent = MilestoneRoundClass & Readonly<{ day: number; on: string }>;

function milestoneRoundClass(token: string | null): MilestoneRoundClass {
  if (token === postIpoEquityToken) {
    return { equity: true, rank: postIpoRank, stage: null };
  }
  if (token !== null && postIpoNonEquityTokens.has(token)) {
    return { equity: false, rank: postIpoRank, stage: null };
  }
  const classified = classifyRound(token);
  if (classified === "neutral")
    return { equity: false, rank: null, stage: null };
  if (classified === "unknown")
    return { equity: true, rank: null, stage: null };
  return { equity: true, rank: stageRank(classified), stage: classified };
}

const ipoRoundClass: MilestoneRoundClass = Object.freeze({
  equity: true,
  rank: stageRank("ipo"),
  stage: "ipo",
});

/** Same-day order: neutral, untyped, then by ladder rank, so the last event
 * of a day is its highest-ranked round. */
function roundTieOrder(event: RoundEvent): number {
  return event.rank ?? (event.equity ? -1 : -2);
}

/**
 * Every dated round on record, ascending: the cached rounds, the snapshot's
 * dated last round unless a cached round already carries its date, and the
 * IPO date. Unlike `stageEvents` it keeps neutral and untyped rounds and does
 * not collapse repeats: a milestone asks whether a round happened, not which
 * stage was held.
 */
function roundEvents(facts: CompanyFactsView): readonly RoundEvent[] {
  const events: RoundEvent[] = [];
  const cachedDays = new Set<number>();
  const push = (
    on: string | null,
    roundClass: MilestoneRoundClass,
  ): number | null => {
    if (on === null) return null;
    const day = isoDateToDays(on);
    if (day === null) return null;
    events.push({ day, on, ...roundClass });
    return day;
  };
  for (const round of facts.fundingRounds) {
    const day = push(round.announcedOn, milestoneRoundClass(round.roundType));
    if (day !== null) cachedDays.add(day);
  }
  const lastRoundDay =
    facts.lastFundraiseOn === null
      ? null
      : isoDateToDays(facts.lastFundraiseOn);
  if (lastRoundDay !== null && !cachedDays.has(lastRoundDay)) {
    push(facts.lastFundraiseOn, milestoneRoundClass(facts.lastRoundType));
  }
  push(facts.ipoOn, ipoRoundClass);
  return events.sort(
    (left, right) =>
      left.day - right.day || roundTieOrder(left) - roundTieOrder(right),
  );
}
```

Token classes:

| Token                                                                                               | `stage` | `equity` | `rank` | Counts with `fundingStages` null | Can be a wanted stage |
| --------------------------------------------------------------------------------------------------- | ------- | -------- | ------ | -------------------------------- | --------------------- |
| The twelve closed stages (`pre_seed` … `growth`, `ipo`), and the `ipoOn` date as `ipo`              | itself  | true     | 0 – 11 | yes                              | yes                   |
| `post_ipo_equity`                                                                                   | null    | true     | 12     | yes                              | no                    |
| `post_ipo_debt`, `post_ipo_secondary`                                                               | null    | false    | 12     | no                               | no                    |
| `convertible_note`, `debt_financing`, `grant`, `non_equity_assistance`, `secondary_market`          | null    | false    | null   | no                               | no                    |
| Anything else, and a dated last round with no type (`series_unknown`, `private_equity`, `angel`, …) | null    | true     | null   | yes ("untyped")                  | no (it is unknown)    |

### 4.3 The round operand

```ts
type RoundOperand = Readonly<{
  /** 1 pass, [0.5, 1) near, 0 fail, null not known. */
  closeness: number | null;
  /** True when the round history could still settle a not-known operand. */
  pendingHistory: boolean;
  required: boolean;
  /** The round the operand was decided on; null when not known. */
  round: Readonly<{
    on: string;
    stage: SourcingChecklistFundingStage | null;
  }> | null;
}>;

const notRequiredRound: RoundOperand = Object.freeze({
  closeness: 1,
  pendingHistory: false,
  required: false,
  round: null,
});

function roundOperand(
  predicate: SourcingChecklistCompanyClassPredicate,
  facts: CompanyFactsView,
  asOf: PartialCalendarDate,
): RoundOperand {
  const months = predicate.raisedWithinMonths;
  if (months === null) return notRequiredRound;
  const unknown = (pendingHistory: boolean): RoundOperand =>
    Object.freeze({
      closeness: null,
      pendingHistory,
      required: true,
      round: null,
    });
  const decided = (closeness: number, event: RoundEvent): RoundOperand =>
    Object.freeze({
      closeness,
      pendingHistory: false,
      required: true,
      round: Object.freeze({ on: event.on, stage: event.stage }),
    });

  const asOfBounds = partialDateDayBounds(asOf);
  if (asOfBounds === null) return unknown(false);
  const windowStart = calendarDayMonthsBefore(asOfBounds.latest, months);
  const windowStartDay = daysSinceEpoch(windowStart);
  const graceStartDay = daysSinceEpoch(
    calendarDayMonthsBefore(windowStart, raisedWithinGraceMonths),
  );

  const wantedStages = predicate.fundingStages;
  const isWanted = (event: RoundEvent): boolean =>
    wantedStages === null
      ? event.equity
      : event.stage !== null && wantedStages.includes(event.stage);

  const events = roundEvents(facts);

  // Rows 1 and 2: the newest wanted round at or after the grace band.
  const recentWanted = events.filter(
    (event) => event.day >= graceStartDay && isWanted(event),
  );
  const wanted = recentWanted[recentWanted.length - 1];
  if (wanted !== undefined) {
    return wanted.day >= windowStartDay
      ? decided(1, wanted)
      : decided(
          1 -
            (0.5 * (windowStartDay - wanted.day)) /
              (windowStartDay - graceStartDay),
          wanted,
        );
  }

  const lastRoundDay =
    facts.lastFundraiseOn === null
      ? null
      : isoDateToDays(facts.lastFundraiseOn);
  const historyComplete = facts.historyStatus === "complete";
  const cachedDays = facts.fundingRounds
    .map((round) => isoDateToDays(round.announcedOn))
    .filter((day): day is number => day !== null);
  const newestCachedDay =
    cachedDays.length === 0 ? null : Math.max(...cachedDays);
  // A last round with a type and no date gets its date from the cache when
  // the newest cached round has that type.
  const matchedByType =
    lastRoundDay === null &&
    facts.lastRoundType !== null &&
    historyComplete &&
    newestCachedDay !== null &&
    facts.fundingRounds.some(
      (round) =>
        round.roundType === facts.lastRoundType &&
        isoDateToDays(round.announcedOn) === newestCachedDay,
    );
  /** The snapshot's own last round is on the list, so the newest event is
   * the company's newest round. Every "too old" or "below" fail rests on it. */
  const lastRoundKnown = lastRoundDay !== null || matchedByType;
  /** The cache reaches the snapshot's last round, so every recent round is
   * on the list. */
  const historyCovers =
    historyComplete &&
    (matchedByType ||
      (lastRoundDay !== null &&
        newestCachedDay !== null &&
        newestCachedDay >= lastRoundDay));
  const ipoDay = facts.ipoOn === null ? null : isoDateToDays(facts.ipoOn);

  const newest = events[events.length - 1];
  if (newest !== undefined) {
    // Row 3: the newest round is too old.
    if (lastRoundKnown && newest.day < graceStartDay) return decided(0, newest);
    if (wantedStages !== null) {
      // Row 4: the newest round is a known stage below every wanted stage.
      const lowestWantedRank = Math.min(...wantedStages.map(stageRank));
      if (
        lastRoundKnown &&
        newest.rank !== null &&
        newest.rank < lowestWantedRank
      ) {
        return decided(0, newest);
      }
      // The company went public before the grace band: no ladder stage can
      // follow an IPO, and the IPO itself is too old.
      if (ipoDay !== null && ipoDay < graceStartDay) return decided(0, newest);
    }
    // Row 5, settled: the full recent record holds no wanted round and no
    // untyped round that could be one. The rounds do not prove "no IPO".
    const untypedRecent =
      wantedStages !== null &&
      events.some(
        (event) =>
          event.day >= graceStartDay && event.equity && event.rank === null,
      );
    const ipoUnreadable =
      wantedStages !== null && wantedStages.includes("ipo") && ipoDay === null;
    if (historyCovers && !untypedRecent && !ipoUnreadable) {
      return decided(0, newest);
    }
  }

  // Rows 5 to 7: not known. History is worth fetching only when the snapshot
  // records a last round, and never for an IPO-only milestone, which is read
  // from the IPO date.
  const ipoOnly =
    wantedStages !== null && wantedStages.every((stage) => stage === "ipo");
  return unknown(
    !historyComplete &&
      !ipoOnly &&
      (facts.lastRoundType !== null || lastRoundDay !== null),
  );
}
```

This procedure was run as a standalone script outside the repository against every case of
section 4.5; the outcomes there are its output.

### 4.4 Semantics, edge by edge

**Window bounds, at day precision.** `asOfDay` is the as-of date; `windowStart` is the same day of
the month N months earlier, clamped to the month's last day; `graceStart` is `windowStart` less
three months by the same function. Pass: `round day >= windowStart` (inclusive). Near:
`graceStart <= round day < windowStart` (inclusive start). Too old: `round day < graceStart`. With
as-of 2026-10-03 and N = 12: window from 2025-10-03, band from 2025-07-03. With as-of 2026-05-31 and
N = 3: window from 2026-02-28, band from 2025-11-28.

**A round dated after the as-of date** counts as inside the window (R1). It arises only on a
continuation or rescore whose pool date trails the snapshot.

**Closeness in the band** is `1 - 0.5 x daysOutside / bandDays`: 0.9946 one day outside, 0.75
half-way, exactly 0.5 on `graceStart`. `statusFromCloseness` reads 0.5 and above as `near`, so the
whole band is a Near-miss (M-D3) and the first day before it is a fail.

**Snapshot age.** No adjustment. A round announced after the snapshot was taken (up to 30 days) is
unseen, so a company can read "too old" until its snapshot refreshes. This is the project plan's
accepted gap.

**Which round is the evidence.** Pass or near: the newest wanted round at or after `graceStart`;
on one day, the highest-ranked stage, then an untyped round. Fail: the newest round on record of
any kind, by the same tie order.

**IPO.** `ipoOn` is a round of stage `ipo`.

| `fundingStages`        | `ipoOn`                            | Result                                                                                                                                      |
| ---------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| contains `ipo`         | in the window / in the band        | pass / near, `companyStage: "ipo"`                                                                                                          |
| any non-null value     | before `graceStart`                | fail unless a wanted round is on record at or after `graceStart`                                                                            |
| does not contain `ipo` | at or after `graceStart`           | not known: an IPO ranks above every other stage. History is planned only if the snapshot also records a last round                          |
| contains `ipo`         | null                               | read from the rounds: fail when the newest round is too old or a private stage; otherwise not known. An IPO-only milestone plans no history |
| null                   | in the window / in the band        | pass / near (an IPO raises equity)                                                                                                          |
| null                   | before `graceStart`, no last round | not known, no history: post-IPO raises are not on record                                                                                    |

`notPublic` beside an `ipo` milestone contradicts itself; the categorical part fails first, as today.

**"Below every wanted stage".** A stage round whose ladder index is lower than the lowest wanted
index. `growth` (index 10) sits between `series_h` and `ipo`, as the contract declares the ladder.
A newest round ranked between two wanted stages, or above them, is not known. With `fundingStages`
null no round is "below": every stage and untyped round is wanted, so only a neutral or
non-equity post-IPO newest round reaches the not-known rows.

**Can cached history contradict a snapshot-decided fail?** The list is the union, so a cached round
newer than a stale snapshot is seen: a wanted one passes, any other moves "newest" forward. A cache
older than the snapshot cannot overturn "too old" or "below", which rest on the snapshot's own last
round; it only fails to support the "full record" fail (`historyCovers` is false), which leaves
Not known. Because `complete` history is never refetched, that Not known is permanent (follow-up F1).

**Other operands.** The categorical part still short-circuits first: a 0 gives closeness 0 with no
round evidence, a null gives not known and plans nothing. When the field is set, `stageOperand` is
not called (the stage condition ignores `measured`); headcount and growth follow `measured` as
today; `minMonths` is unchanged. Closeness is 0 if any operand is 0, else null if any is null, else
`min(duration, growth, round)`.

**Quantifier and stints.** The operand takes no stint: every stint at one company gets the same
round result, and the quantifier only picks which employers are read. The evaluator's rule is
unchanged: one passing stint passes with its evidence; otherwise an undecided stint, or an
employment collection that is truncated or of unknown completeness, gives `unverified`; otherwise
the best stint's closeness and evidence (R16 keeps the truncation rule for `current` too).

**Combinators.** No change. `not`: a pass becomes a fail, a "too old" fail becomes a pass, a band
closeness `c` becomes `1 - c` (a fail, except exactly 0.5), not known stays not known.
`or[employer(named), employer_definition(milestone)]` passes on the named employer whatever the
milestone says.

### 4.5 Decision table (prototype output)

Definition `fundingStages: ["series_c"]`, `raisedWithinMonths: 12`, as-of 2026-01-01 (window from
2025-01-01, band from 2024-10-01) unless stated. "S" is the snapshot's last round. "Plan" is
`pendingHistory`.

| #   | Facts                                                                                | Closeness            | Round evidence                       | Plan |
| --- | ------------------------------------------------------------------------------------ | -------------------- | ------------------------------------ | ---- |
| 1   | S `series_c` 2025-06-15                                                              | 1                    | `series_c`, 2025-06-15               | no   |
| 2   | S `series_c` 2025-01-01 / 2026-01-01 / 2026-01-20                                    | 1                    | `series_c`, that date                | no   |
| 3   | S `series_c` 2024-12-31 / 2024-11-16 / 2024-10-01                                    | 0.9946 / 0.75 / 0.5  | `series_c`, that date                | no   |
| 4   | S `series_c` 2024-09-30                                                              | 0                    | `series_c`, 2024-09-30               | no   |
| 5   | S `debt_financing` 2023-06-10; S with no type 2023-06-10                             | 0                    | null, 2023-06-10                     | no   |
| 6   | S `series_b` 2025-06-15; S `series_b` 2024-11-16                                     | 0                    | `series_b`, that date                | no   |
| 7   | S `series_d` 2025-06-15                                                              | null                 | none                                 | yes  |
| 8   | S `debt_financing` 2025-06-15; S `series_unknown` 2025-06-15                         | null                 | none                                 | yes  |
| 9   | `lastRoundType: "series_c"`, no date                                                 | null                 | none                                 | yes  |
| 10  | No type, no date, no rounds, no IPO date                                             | null                 | none                                 | no   |
| 11  | Stages null; S `series_unknown`, `series_a`, or no type, 2025-06-15                  | 1                    | null / `series_a` / null, 2025-06-15 | no   |
| 12  | Stages null; S `grant` 2025-06-15                                                    | null                 | none                                 | yes  |
| 13  | Stages null; S `post_ipo_equity` 2025-06-15, IPO 2015                                | 1                    | null, 2025-06-15                     | no   |
| 14  | Stages null; S `post_ipo_debt` 2025-06-15, IPO 2015                                  | null                 | none                                 | yes  |
| 15  | Stages null; IPO 2015-05-01, no last round                                           | null                 | none                                 | no   |
| 16  | Stages null, or `["ipo"]` with N = 18; IPO 2025-03-01                                | 1                    | `ipo`, 2025-03-01                    | no   |
| 17  | `["ipo"]`, N = 18; IPO 2015-05-01, no last round                                     | 0                    | `ipo`, 2015-05-01                    | no   |
| 18  | `["ipo"]`, N = 18; IPO 2015-05-01; S `post_ipo_equity` 2025-06-15                    | 0                    | null, 2025-06-15                     | no   |
| 19  | `["ipo"]`, N = 18; no IPO date; S `post_ipo_equity` 2025-06-15                       | null                 | none                                 | no   |
| 20  | `["ipo"]`; S `growth` 2025-06-15                                                     | 0                    | `growth`, 2025-06-15                 | no   |
| 21  | IPO 2025-03-01, no last round                                                        | null                 | none                                 | no   |
| 22  | IPO 2015-03-01, no last round                                                        | 0                    | `ipo`, 2015-03-01                    | no   |
| 23  | Complete; C 2025-02-15, C 2025-08-15                                                 | 1                    | `series_c`, 2025-08-15               | no   |
| 24  | `["series_c","series_d"]`; complete; C 2025-02-15, D 2025-08-15 (or both on one day) | 1                    | `series_d`, newest date              | no   |
| 25  | Complete; C 2025-02-15, D 2025-08-15 (S = the D round)                               | 1                    | `series_c`, 2025-02-15               | no   |
| 26  | Complete; C 2024-11-16, D 2025-08-15                                                 | 0.75                 | `series_c`, 2024-11-16               | no   |
| 27  | Complete; C 2023-02-15, D 2025-08-15; same with `debt_financing` 2025-03-15 between  | 0                    | `series_d`, 2025-08-15               | no   |
| 28  | Complete; `series_unknown` 2025-03-15, D 2025-08-15                                  | null                 | none                                 | no   |
| 29  | Complete but stale: cached B 2023-02-15 only; S `series_d` 2025-08-15                | null                 | none                                 | no   |
| 30  | Complete; cached B 2024-01-15, C 2025-07-15; S (older) `series_b` 2024-01-15         | 1                    | `series_c`, 2025-07-15               | no   |
| 31  | Complete; `lastRoundType: "series_c"` undated; cached C 2025-06-15 / C 2023-06-15    | 1 / 0                | `series_c`, that date                | no   |
| 32  | Complete; `lastRoundType: "series_c"` undated; cached newest is B 2023, or no rounds | null                 | none                                 | no   |
| 33  | Complete; cached C 2023-06-15; no last-round fields on the snapshot                  | null                 | none                                 | no   |
| 34  | `["series_a","series_c"]`; S `series_b` 2025-06-15                                   | null                 | none                                 | yes  |
| 35  | As-of 2026-05-31, N = 3; S C 2026-02-28 / 2026-02-27 / 2025-11-28 / 2025-11-27       | 1 / 0.9946 / 0.5 / 0 | `series_c`, that date                | no   |

Rows 1 to 10 are the project plan's table. Row 10 is M-D2.

### 4.6 Combining the operands (`assessEmployerDefinitionStint`)

- `categoricalOutcome` returns to its four operands: delete M1's `raisedWithin` lines and comment.
- `EmployerDefinitionOutcome` gains
  `/** The ISO day of the funding round a "raised within" definition was decided on. */ companyRoundOn: string | null;`
  and `unresolvedOutcome` gains `companyRoundOn: null`. `employerDefinitionEvidence` adds
  `"companyRoundOn"` to its `Pick` and returns `companyRoundOn: outcome.companyRoundOn`.
- In `assessEmployerDefinitionStint`, replace `:776-814` with:

```ts
const stage =
  predicate.raisedWithinMonths === null
    ? stageOperand(predicate, facts, stint, asOf)
    : notRequiredStage;
const round = roundOperand(predicate, facts, asOf);
const headcount = headcountOperand(predicate, facts, stint, asOf);
const duration = durationCloseness(minMonths, stint);
const growth = growthOperand(predicate, facts, stint, allowanceMin, asOf);

const closenesses = [
  stage.trilean,
  headcount.trilean,
  duration.closeness,
  growth.closeness,
  round.closeness,
];
const closeness = closenesses.some((value) => value === 0)
  ? 0
  : closenesses.some((value) => value === null)
    ? null
    : Math.min(duration.closeness!, growth.closeness!, round.closeness!);

const whileThere = predicate.measured === "while_there";
const needsHistory =
  facts.historyStatus !== "complete" &&
  duration.closeness !== null &&
  duration.closeness >= 0.5 &&
  // A decided milestone fail is final: history cannot rescue the stint.
  round.closeness !== 0 &&
  !(stage.trilean === 0 && stage.measured === "while_there") &&
  !(headcount.trilean === 0 && headcount.measured === "while_there") &&
  ((whileThere &&
    (stage.pendingWhileThere ||
      headcount.pendingWhileThere ||
      growth.pendingWhileThere)) ||
    // A today-measured headcount fail is final too.
    (round.pendingHistory && !(!whileThere && headcount.trilean === 0)));

return {
  needsHistory,
  outcome: Object.freeze({
    closeness,
    definitionId: definition.id,
    growthMeasured: growth.measured,
    growthPctPerYear: growth.growth,
    months: duration.months,
    ...stageSizeAndRoundEvidence(stage, headcount, round, closeness),
  }),
};
```

For a definition with the field null, `round` is `notRequiredRound`: closeness 1 (dropped by the
`min`), `pendingHistory` false, so the expression reduces to today's (A4). The milestone branch does
not gate on growth: planning calls this function with `allowanceMin: null` (`:958`), which would
understate a growth result that the real allowance makes `near`.

```ts
/** A milestone definition writes either its round or the headcount figure,
 * never both: one `stageMeasured` label cannot describe a round. The round
 * gives way when another operand alone failed the stint, so a round with a
 * failing status is always the round that failed it. */
function stageSizeAndRoundEvidence(
  stage: StageOperand,
  headcount: HeadcountOperand,
  round: RoundOperand,
  closeness: number | null,
): Pick<
  EmployerDefinitionOutcome,
  "companyHeadcount" | "companyRoundOn" | "companyStage" | "stageMeasured"
> {
  if (!round.required) {
    return { ...stageAndSizeEvidence(stage, headcount), companyRoundOn: null };
  }
  const anotherOperandFailed =
    round.closeness !== 0 && closeness !== null && closeness < 0.5;
  if (round.round === null || anotherOperandFailed) {
    return {
      ...stageAndSizeEvidence(notRequiredStage, headcount),
      companyRoundOn: null,
    };
  }
  return {
    companyHeadcount: null,
    companyRoundOn: round.round.on,
    companyStage: round.round.stage,
    stageMeasured: null,
  };
}
```

| Round       | Other operands                  | Stint closeness | Written                                  |
| ----------- | ------------------------------- | --------------- | ---------------------------------------- |
| pass / near | all pass or near                | `min`, >= 0.5   | the round (E1, E2)                       |
| pass / near | growth or `minMonths` below 0.5 | < 0.5           | no round; `months` / growth figures (E4) |
| pass / near | headcount fails                 | 0               | the headcount figure and its label (E4)  |
| fail        | anything                        | 0               | the round (E3)                           |
| not known   | headcount fails                 | 0               | the headcount figure and its label (E4)  |
| not known   | otherwise                       | null            | discarded by the evaluator (E6)          |

Update the function's doc comment (`:817-826`) to add: "A definition that sets `raisedWithinMonths`
replaces the stage reading with a round dated inside the window before the as-of date, read from
the same rounds whatever `measured` says."

### 4.7 History planning (`planCompanyHistoryNeeds`)

Replace `:900-905` and the membership test at `:921`:

```ts
const historyDefinitionIds = new Set(
  spec.definitions
    .filter(
      (definition) =>
        definition.predicate.measured === "while_there" ||
        definition.predicate.raisedWithinMonths !== null,
    )
    .map((definition) => definition.id),
);
if (historyDefinitionIds.size === 0) return [];
```

Nothing else in the function changes; ordering stays "most recent stint start first" (R15). Extend
the doc comment (`:877-893`): a `today`-measured definition never needs history "unless it sets
`raisedWithinMonths` and the snapshot records a last round, by type or date, that cannot settle it".

The milestone is pending history exactly when all hold: the operand is not known; `historyStatus`
is not `complete`; the snapshot has a `lastRoundType` or a dated `lastFundraiseOn`; the milestone is
not IPO-only. `needsHistory` adds the unchanged gates (snapshot present, categorical part 1, stint
long enough for `minMonths`) and the two final-fail gates above.

**Proof that a no-record employer plans nothing.** No record means `lastRoundType` and
`lastFundraiseOn` are both null. `roundOperand` then returns through `unknown(false)` or a decided
result, both with `pendingHistory: false`, so the milestone branch of `needsHistory` is false. The
only other branch is T4's, which needs a `while_there` headcount or growth operand; a definition
with neither (no headcount range, growth floor 0) plans nothing for that employer.

**Credit bound under the M0 caps.** `ensureCompanyFacts` is not edited, so T4's proof stands: a
page's company spend cannot exceed the cap's headroom after its own search, whatever `planHistory`
returns. With the 100-credit cap, 20 pages and 100-person pages, the history budget on page `p` is
`remaining - search - snapshots - (20 - p) x 3,000`, and the run has spent at most
`40,000 + 3,000p` milli-credits after page `p`, of which `3,000p` is people search. So:

| Scope    | Worst case added by milestone history                                                                            |
| -------- | ---------------------------------------------------------------------------------------------------------------- |
| One page | `min(25, floor((40,000 - snapshot charges so far) / 2,000))`: 20 companies, 40 credits, reachable only on page 1 |
| One run  | 40 credits less the run's snapshot charges, about 20 companies. The 25-a-page and 100-a-run limits do not bind   |

This is the surplus M0's plan (3.7) already documents; M2 adds candidates for it and no new
maximum. A Find N more continuation has its own cap and so its own 40 credits.

### 4.8 Audit text (`describeChecklistDefinition`, `sourcing-workspace.ts:1152-1154`)

```ts
if (predicate.raisedWithinMonths !== null) {
  parts.push(
    predicate.fundingStages === null
      ? `raised an equity round in the last ${String(predicate.raisedWithinMonths)} months`
      : `raised a round at (${predicate.fundingStages.join(", ")}) in the last ${String(predicate.raisedWithinMonths)} months`,
  );
} else if (predicate.fundingStages !== null) {
  parts.push(`funding stage in (${predicate.fundingStages.join(", ")})`);
}
```

The trailing growth part still prints `measured`, which governs headcount and growth only.

### 4.9 Files with no code change

| File                                     | Why                                                                                                                                                                                                    |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `sourcing-checklist-evaluator.ts`        | It spreads `employerDefinitionEvidence(outcome)` over `emptyEvidenceDetail`, which M1 gave `companyRoundOn: null`. Tests only.                                                                         |
| `sourcing-company-facts-selection.ts`    | Evaluates with no facts; a milestone definition reads unverified there like any other. Tests only.                                                                                                     |
| `sourcing-run-scan.ts`                   | Already binds `planHistory` and the as-of date. Tests only.                                                                                                                                            |
| `sourcing-checklist-rescore.ts`          | Cache read only; decides a milestone from cached rounds and the snapshot. One test.                                                                                                                    |
| `sourcing-chat-estimate.ts`              | `planHistory: () => []` stays. Append to the comment at `:269-275`: "A 'raised within' milestone is read from the same snapshot and any cached rounds; one they cannot settle is not known." One test. |
| `ensureCompanyFacts`, SQL, adapters, web | Out of scope.                                                                                                                                                                                          |

`packages/contracts/src/sourcing-checklist.ts`, comments only (both written by M1): in the
predicate comment replace "Nothing evaluates it until PRO-317." with "Evaluated per employer from
company facts (PRO-317)."; in the evidence detail comment replace "the evaluator writes
`companyRoundOn` null until PRO-317" with "set only for a 'raised within' requirement, with
`stageMeasured` null".

## 5. Implementation steps

1. Cut the branch from M1's tip; record the SHA. Confirm M1's guard, `companyRoundOn` in
   `emptyEvidenceDetail`, and the typed test helpers carrying `raisedWithinMonths: null` are present.
2. Domain: section 4.1 and its test. `pnpm --filter @provena/domain test`.
3. `sourcing-company-facts.ts`: sections 4.2, 4.3, 4.6, 4.7; remove M1's guard. Import
   `calendarDayMonthsBefore` beside `partialDateDayBounds` (`:16`).
4. Tests of section 6 for `packages/application`, including removing M1's guard tests.
5. The two comment edits (4.9). Commit 1; `pnpm check`.
6. Audit text (4.8) and its tests. Commit 2; `pnpm check`.
7. Docs (section 8). Commit 3; Prettier and `git diff --check`.

## 6. Test plan

All in `packages/application/test` unless a path is given. Every fixture is synthetic. Dates assume
each file's own as-of constant.

### `packages/domain/test/partial-date-months.test.ts`

New `describe("calendarDayMonthsBefore")`: 2026-10-03 less 12 is 2025-10-03; 2024-03-31 less 1 is
2024-02-29; 2026-05-31 less 3 is 2026-02-28; 2026-01-31 less 2 is 2025-11-30 (year crossing);
2026-01-15 less 120 is 2016-01-15; less 0 returns the same day.

### `sourcing-company-facts.test.ts`

Remove (M1, find by `raisedWithinMonths: 12`): "closeness null once the field is set" and
"`planCompanyHistoryNeeds` names no company for a `while_there` definition that sets the field".
Keep M1's acquired-company case (still 0) and its "null equals today's" case.

Give `close()` an optional trailing `asOfOverride` argument. New
`describe("employerDefinitionCloseness: raised within (PRO-317)")`, one `it` per row of section
4.5 (rows that list several dates use `it.each`), each asserting `closeness`, `companyStage`,
`companyRoundOn`, `stageMeasured: null` and `companyHeadcount: null`; band values with
`toBeCloseTo`. Plus:

- the same facts give the same result under `measured: "today"` and `"while_there"`;
- the result is the same for a current stint, a past stint and a stint with no dates;
- categorical: an acquired company with `notAcquired` gives 0 and no round; an unknown founding
  year with `foundedAfter` gives null;
- evidence rules (section 4.6 table), with `minHeadcount: 50, maxHeadcount: 200`: round passes and
  headcount 120 today: the round, no headcount; round passes and headcount 400: closeness 0,
  `companyHeadcount: 400`, `stageMeasured: "today"`, no round; round too old and headcount 400: the
  round; round not known and headcount 400: closeness 0 with the headcount;
- growth floor 20: growth 5 with a passing round gives 0 and no round; growth 15 with allowance 10
  gives 0.5 with the round;
- `minMonths: 36` on a 35-month stint with a round at band closeness 0.75 gives 0.67, `months: 35`
  and the round;
- regression: `fundingStages: ["series_c"]` with `raisedWithinMonths: null` over the `ladder`
  fixture equals the existing A1 result (`:639-648`);
- `employerDefinitionEvidence` returns `companyRoundOn` (extend the case at `:1078`).

New `describe("planCompanyHistoryNeeds: raised within (PRO-317)")`, with `specFor` / `rowFor`
(`:1093-1149`) and `measured: "today"` unless stated:

- plans rows 7, 8, 9, 12, 14 and 34 of section 4.5;
- plans nothing for row 10 (no record: A3), rows 1, 3, 4, 6 (decided), 15, 19 and 21;
- plans nothing once `historyStatus` is `complete` (rows 28, 29);
- plans nothing when the categorical part fails, when the stint is too short for `minMonths`, and
  for a `today` definition whose headcount range fails on today's headcount;
- plans a `while_there` definition with a headcount range when the round is pending;
- `quantifier: "current"`: plans the current employer and not a past one with the same facts;
- two companies: order is still most recent stint start first.

In `describe("with a credit budget (S7)")` (`:1653`): `planHistory` bound to
`planCompanyHistoryNeeds` over a `today` milestone spec and 30 deciding companies whose snapshots
are row 7, budget for three histories: exactly three are reserved and fetched, `budgetExhausted` is
true, `companyCreditsUsedMilli <= budgetMilli`. Second case, `historyReserveMilli` equal to the
remaining budget: zero history calls.

### `sourcing-company-facts-selection.test.ts`

In the PRO-311 block (`:325`): "selects a row whose only undecided requirement is a raised-within
definition measured today"; "skips it when two other requirements already fail".

### `sourcing-checklist-evaluator-v4.test.ts`

Replace M1's "unverified while the field is set" case. New
`describe("raised within (PRO-317)")` over `spec()` / `row()` / `facts()` (`:59-148`): pass (band
`match`, evidence parses under `sourcingChecklistEvidenceV5Schema`, `companyRoundOn` set); band
(status `near`, row `near_miss`); too old (status `fail`, row `hidden`, the last round in the
evidence); no record (status `unverified`, row `near_miss`, evidence `definitionId` only);
`quantifier: "any"` with a failing and a passing employer (the passing round); a `not` group (too
old passes, a pass fails, no record stays unverified); `or` with a named employer that matches
(pass, no facts needed); truncated employment with a too-old round (unverified).

### `sourcing-run-scan.test.ts`

New `describe("raised-within definitions (PRO-317)")` beside the PRO-311 block (`:962`), a
`today`-measured `["series_c"]` / 12-month definition with growth floor 0. The clock is 2026-09-26
(window from 2025-09-26). Use the last claimable ordinal (20 after M0) where history must be
affordable.

- "plans no history for an employer with no funding record": the default `loaded` facts;
  `reserveHistory` and `enrich` not called; the row is `near_miss`, its requirement `unverified`;
  recorded company credits are the snapshot's 30.
- "buys history for a later-stage last round and decides on it": `loadCompanyFacts` resolves first
  with S `series_e` 2026-06-15, then with `historyStatus: "complete"` and rounds C 2026-02-15 and E
  2026-06-15; `reserveHistory` answers `reserve`; `enrich` called with `[1]`; the row is `match`
  with `companyRoundOn: "2026-02-15"` and `companyStage: "series_c"`.
- "keeps the reserve on a full first page": ordinal 1 at the fixture's 30,000 headroom: snapshot
  bought, no history, requirement `unverified`.
- "the cap holds": the PRO-311 five-company case (`:1054-1142`) with this definition: `enrich`
  receives exactly two ids and `3,000 + recorded <= remainingCreditMilli`.

### `sourcing-chat-estimate.test.ts`, `sourcing-checklist-rescore.test.ts`

- Estimate, in "company-facts trimming": a milestone spec whose sample employer's snapshot is row 7
  of section 4.5: `enrich` is never called and the row counts as a near miss; with row 1 it counts
  as a match.
- Rescore, beside `:337`: cached facts with a wanted round in the window give band `match` and
  `companyRoundOn`, through `loadCompanyFacts` only.

### `sourcing-workspace.test.ts`

In the PRO-308 block (`:1700`): replace M1's "text unchanged" assertion. A definition with
`fundingStages: ["series_c"]`, `raisedWithinMonths: 12` renders
`raised a round at (series_c) in the last 12 months` and not `funding stage in`; with
`fundingStages: null` it renders `raised an equity round in the last 12 months`; the existing
`funding stage in (seed, series_a)` assertion (`:1780`) still passes for a null field.

## 7. Validation

Implementer (no local Supabase stack, no provider call):

```sh
pnpm --filter @provena/domain exec vitest run test/partial-date-months.test.ts
pnpm --filter @provena/application exec vitest run test/sourcing-company-facts.test.ts test/sourcing-company-facts-selection.test.ts test/sourcing-checklist-evaluator-v4.test.ts test/sourcing-checklist-evaluator.test.ts test/sourcing-run-scan.test.ts test/sourcing-workspace.test.ts test/sourcing-chat-estimate.test.ts test/sourcing-checklist-rescore.test.ts
pnpm --filter @provena/contracts test
pnpm exec prettier --check AGENTS.md README.md docs && git diff --check
pnpm check
```

`pnpm check` after commits 1 and 2.

Orchestrator:

| Scope    | Command                                                                                                                              | Relevant to M2                                                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| Worker   | `pnpm local:setup`, then `pnpm test:integration`                                                                                     | Yes: the company-facts scenario runs the real scan worker over the edited planner     |
| Browser  | `pnpm local:setup`, `pnpm build:test`, then `playwright test e2e/sourcing-checklist.spec.ts e2e/sourcing-scan.spec.ts` in `apps/web` | Yes: the fixture runs the real evaluator; proves null-field definitions are unchanged |
| Database | `pnpm check:database:core`                                                                                                           | Not for M2's diff (no SQL); the stack's `Database` workflow runs it regardless        |
| Remote   | `CI` and `Database` on the pull request head (`bash scripts/codex/ci-status.sh <PR>`)                                                | Yes                                                                                   |

## 8. Documentation

**`AGENTS.md`**: edit M1's paragraph and add one after it.

- In M1's paragraph: "exists, and nothing sets or evaluates it yet" becomes "exists; M2 (below)
  evaluates it, and nothing sets it yet". Delete "A definition that carries a value leaves its
  requirement undecided ("Not known") rather than passing on its other fields, and". The last
  sentence becomes "The form field and chips, and the teaching prompt, are PRO-318 and PRO-319."
- New paragraph:

> A definition that sets `raisedWithinMonths` is evaluated now (M2, PRO-317; no migration). The
> window is calendar time before the run's as-of date (the lineage's pool date on a continuation
> or rescore), not the stint's dates; the requirement's quantifier picks the employers. The round
> list is the cached rounds, the snapshot's dated last round and the IPO date. A wanted round dated
> inside the window passes; one up to three months before it is a Near-miss, closeness scaled from
> 1 to 0.5 across the band. With `fundingStages` null any equity round counts, untyped tokens
> included; debt, grants, secondaries, convertible notes and post-IPO debt or secondary rounds do
> not, and a post-IPO round is never the IPO. The requirement fails when the newest round on
> record is older than the band, is a known stage below every wanted one, when the company went
> public before the band, or when cached history that reaches the snapshot's last round shows no
> wanted and no untyped round; each fail rests on the snapshot's own last round or the IPO date.
> Otherwise it is "Not known": no funding record at all (which plans no history fetch), a newest
> round later than the wanted stages, neutral or untyped, or a last round with a type and no date.
> For those last cases the 2-credit round history is planned, for `today` and `while_there`
> definitions alike, inside the unchanged page budget, history reserve and 25-per-page and
> 100-per-run limits; an IPO-only milestone is read from the IPO date and plans none. The stage
> condition ignores `measured` when the field is set; headcount and growth still follow it.
> Evidence carries the deciding round's stage (null when untyped) and date in `companyStage` and
> `companyRoundOn` with `stageMeasured` null, the newest round on a fail, and never a round beside
> a headcount figure. Limits: a snapshot can be 30 days old, so a round announced since is unseen;
> cached round history is permanent, so a company whose cache predates its last round stays "Not
> known"; `estimate_checklist` and the rescore read the cache only. The stored audit text names
> the condition. The form field, chips and teaching prompt are PRO-318 and PRO-319.

**`README.md`**: in M1's paragraph replace "Nothing evaluates, teaches or edits the field yet: a
definition that carries it reads "Not known"." with "It is checked in code per employer from the
cached company facts (PRO-317): a wanted round inside the window passes, one up to three months
outside is a near miss, and an employer with no funding record is "not known". Nothing teaches or
edits the field yet."

**`docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`**, the "Crust (company facts)" row (`:1273`): after
"can plan the history fetch (PRO-311)" add "; so can a "raised within" milestone whose snapshot
records a last round it cannot settle (PRO-317)".

**`docs/DATABASE_ARCHITECTURE.md`** (`:1620-1623`): "is read by the stage check" becomes "is read by
the stage check and the raised-within check (PRO-317)".

**`docs/plans/company-funding-milestones/`**: add this file as
`pro-317-m2-milestone-evaluation.md`; in `plan.md` update M2's row, the validation table, the
progress log, the known-gap sentence about permanent history (it does bite for staleness; see R11),
and add follow-ups F1 to F3 below.

No edit: `docs/PRD.md`, `docs/SUPABASE_IMPLEMENTATION.md`, `docs/OPERATIONS_RUNBOOKS.md`, ADRs.

## 9. Base and rebase

- Cut from M1's tip. If M1 is rebased, rebase and re-run step 1's checks. Conflicts can only be in
  `categoricalOutcome` (take M2's four-operand version), the M1 tests M2 replaces, and the
  `AGENTS.md` / `README.md` paragraphs.
- M3 is developed on M1 and rebased onto M2. Files both touch: `sourcing-workspace.ts` (M3 removes
  M1's `Omit` near `:1394`; M2 edits `:1152-1154`), `AGENTS.md`, `README.md`, `plan.md`. M3 owns
  `apps/web`; M2 does not touch it.

## 10. Risks and rollback

| Risk                                                                                                         | Mitigation                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Milestone history spends the run's 40-credit surplus on page 1; later pages' snapshots then eat people pages | M0's documented side effect; the cap and reserve hold by construction. M4's live check measures pages reached. Follow-up F2 if it bites. |
| The Run card's estimate does not price history                                                               | Unchanged behaviour: the projection can be up to 40 credits low; the cap still stops the run.                                            |
| A stale `complete` cache leaves a company permanently "Not known"                                            | Fail-closed by design (R11); follow-up F1.                                                                                               |
| A snapshot up to 30 days old misses a new round and reads "too old"                                          | Accepted in the project plan; stated in the docs.                                                                                        |
| The ladder order is wrong for a token (`growth` before a lettered round)                                     | Only the "below" fail and the IPO rule use order. Follow the declared ladder (R9); T4 FU2 revisits tokens.                               |
| Before M3 merges, a round renders as a bare stage name                                                       | Truthful, and `stageMeasured` is null so no `today` label is attached (R13).                                                             |
| Most employers have no funding record, so Near-misses are many                                               | M-D2, owner decision; M4 reports the split.                                                                                              |
| `historyStatus: "unavailable"` companies are re-planned each page                                            | Existing T4 behaviour; the per-page 25 limit and the budget bound it.                                                                    |

Rollback: revert the pull request. No schema, prompt or stored-shape change is involved; evidence
written with a `companyRoundOn` date stays valid v5, and a definition with the field reads "Not
known" again under M1's guard. Evaluations already stored keep their bands until a rescore.

## 11. Decisions

Each is taken as recommended; none is open. M-D1 to M-D5 and the evaluation table are not reopened.

| ID  | Decision                                              | Options                                                                                                                                                                                                                                    | Taken and why                                                                                                                                 |
| --- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | A round dated after the as-of date                    | (a) **Recommended:** inside the window (no upper bound). (b) Ignore it, leaving the snapshot unable to say what the newest round was.                                                                                                      | (a). The provider recorded it; the as-of date trails real time only by a lineage's age, and (b) turns a real newer round into "Not known".    |
| R2  | Month subtraction                                     | (a) **Recommended:** clamp to the month's last day; `graceStart` is `windowStart` less 3 by the same function. (b) JavaScript overflow (`setUTCMonth`). (c) `graceStart` as as-of less N + 3.                                              | (a). Overflow moves 31 May less 3 to 3 March, shrinking the window; (a) follows the table's own definition of `graceStart`.                   |
| R3  | Closeness across the band                             | (a) **Recommended:** linear by days from 1 to 0.5. (b) `numericClosenessAtLeast`, 1 to 0. (c) Flat 0.5.                                                                                                                                    | (a). M-D3 makes the whole three months a Near-miss; (b) fails the second half; (c) loses the scaling M-D3 asks for.                           |
| R4  | A dated last round with no type, `fundingStages` null | (a) **Recommended:** counts as an untyped equity round. (b) Not known.                                                                                                                                                                     | (a). Only tokens known to be non-equity are excluded; this is the same call as `undisclosed`.                                                 |
| R5  | `post_ipo_*` tokens                                   | (a) **Recommended:** never the IPO; `post_ipo_equity` is an equity round; debt and secondary do not count. (b) `classifyRound` as is (all three are `ipo`).                                                                                | (a). (b) matches "went public in the last 18 months" on any old public company that raised since.                                             |
| R6  | The IPO date                                          | (a) **Recommended:** a round of stage `ipo`; an equity round when no stage is named; older than the band, it fails any staged milestone; alone, it is not a last-round record for history planning. (b) Read it only when `ipo` is wanted. | (a). Without the old-IPO fail, every employee of a long-public company with no last-round fields is a Near-miss for "went public recently".   |
| R7  | Evidence on pass or near                              | (a) **Recommended:** the newest wanted round at or after `graceStart`. (b) The oldest.                                                                                                                                                     | (a). It is the one closest to the window and the one a reader expects.                                                                        |
| R8  | Evidence on a milestone fail                          | (a) **Recommended:** the newest round on record, any kind. (b) The newest equity round. (c) The IPO for the already-public fail.                                                                                                           | (a). One rule; "Last raised" is then always literally true.                                                                                   |
| R9  | "Below every wanted stage"                            | (a) **Recommended:** ladder index below the lowest wanted index, ladder as declared, `growth` included; never applies with `fundingStages` null. (b) Exempt `growth` from ordering.                                                        | (a). One order everywhere; (b) adds a special case for a token not yet seen live.                                                             |
| R10 | What a "too old" or "below" fail rests on             | (a) **Recommended:** the snapshot's last round: dated, or typed and matched to the newest cached round. (b) Any `complete` history. (c) A dated snapshot round only.                                                                       | (a). (b) fails on a cache that may be a year stale with nothing to check it against; (c) makes "a type with no date" unsettleable by history. |
| R11 | The "full record" fail                                | (a) **Recommended:** `complete` history that reaches the snapshot's last round, with no untyped round at or after `graceStart`, and not when `ipo` is wanted without an IPO date. (b) `complete` alone.                                    | (a). History is permanent, so (b) would fail on a stale cache; rounds do not prove "no IPO".                                                  |
| R12 | When history is planned                               | (a) **Recommended:** not known, history not `complete`, the snapshot records a last-round type or date, not IPO-only. (b) Also for an IPO date alone. (c) Any not-known employer.                                                          | (a). M-D2 forbids (c); (b) and IPO-only fetches cannot settle anything the IPO date does not.                                                 |
| R13 | A round beside a headcount figure                     | (a) **Recommended:** never both; the round gives way when another operand alone failed. (b) Write both, `stageMeasured` labelling the headcount.                                                                                           | (a). Keeps "`stageMeasured` null with a round" literally true, so the current web and M3 cannot mislabel a round as `today`.                  |
| R14 | Planning gates                                        | (a) **Recommended:** none after a decided milestone fail or a `today` headcount fail; no growth gate. (b) No extra gates. (c) Gate on growth too.                                                                                          | (a). Saves 2 credits on stints that cannot reach Near-miss; (c) could under-plan because planning has no allowance.                           |
| R15 | Planning order                                        | (a) **Recommended:** unchanged, most recent stint start first. (b) Decisive milestone cases first.                                                                                                                                         | (a). No evidence yet that order matters; M4's live check can show it (F2).                                                                    |
| R16 | Truncated employment with `quantifier: "current"`     | (a) **Recommended:** unchanged: no passing stint and truncated history is `unverified`. (b) Ignore truncation for `current`.                                                                                                               | (a). It is T4's rule for every definition; changing it is not this ticket.                                                                    |
| R17 | Where month subtraction lives                         | (a) **Recommended:** `packages/domain`, exported. (b) Local to `sourcing-company-facts.ts`.                                                                                                                                                | (a). It is calendar arithmetic beside its siblings, and M3 may want it for display.                                                           |
| R18 | Not-known evidence                                    | (a) **Recommended:** `definitionId` only. (b) Carry the newest round.                                                                                                                                                                      | (a). The evaluator's unresolved branch already discards stint evidence; M3 shows "Not known" with no figure.                                  |
| R19 | Audit text                                            | (a) **Recommended:** replace the stage part with "raised a round at (…) in the last N months". (b) Append a second part beside "funding stage in (…)".                                                                                     | (a). With the field set the stage is not a held-stage condition, and (b) would say it is.                                                     |
| R20 | Commit shape                                          | (a) **Recommended:** evaluation; audit text; docs. (b) One commit.                                                                                                                                                                         | (a). Each is green and reviewable alone.                                                                                                      |

### Follow-ups (not in M2)

| ID  | Follow-up                                                                                                               |
| --- | ----------------------------------------------------------------------------------------------------------------------- |
| F1  | Refresh cached round history when the snapshot's last round is newer than the newest cached round.                      |
| F2  | Order or cap milestone history by how decisive it is, if the live check shows the surplus spent on untyped last rounds. |
| F3  | Scope the truncated-employment guard to the requirement's quantifier.                                                   |

## 12. Commit plan

Messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. No AI attribution. Stage explicit paths.

1. `feat(sourcing): evaluate a raised-within funding milestone from company facts`

   Body: a definition that sets raisedWithinMonths is decided per employer from the cached rounds,
   the snapshot's last round and the IPO date; a wanted round in the window passes, one up to three
   months before it is a near miss, and no funding record is not known and plans no history; the
   round history is planned only for a last round the snapshot cannot settle; replaces the
   undecided guard.
   Files: `packages/domain/src/partial-date-months.ts`, `index.ts`, its test;
   `packages/application/src/sourcing-company-facts.ts`, `sourcing-chat-estimate.ts` (comment);
   `packages/contracts/src/sourcing-checklist.ts` (comments); application tests except
   `sourcing-workspace.test.ts`.
   Footer: `Refs: PRO-317`

2. `feat(sourcing): name the raised-within condition in the stored audit text`

   Files: `packages/application/src/sourcing-workspace.ts`, `test/sourcing-workspace.test.ts`.
   Footer: `Refs: PRO-317`

3. `docs(sourcing): record the raised-within milestone evaluation`

   Files: `AGENTS.md`, `README.md`, `docs/INNGEST_AND_INTEGRATION_CONTRACTS.md`,
   `docs/DATABASE_ARCHITECTURE.md`, `docs/plans/company-funding-milestones/`.
   Footer: `Refs: PRO-317`

## 13. Handoff

The implementer reports: the pull request link and base; M1's tip SHA at cut time and at the last
rebase; the three commit SHAs; any line or name in sections 2, 4 or 6 that differed on M1's tip
(in particular the titles of M1's guard tests); the output of every implementer command in section
7; and any row of section 4.5 whose test needed a different expectation. The orchestrator adds
`pnpm test:integration`, the two browser specs (naming any taken from CI) and the `CI` and
`Database` runs, and gives M3's planner section 1.1.

## Progress log

| Date       | SHA                      | Change or evidence                                                                                                                                                                                                                                                  | Next step            |
| ---------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| 2026-10-03 | `5e73c7bda`              | Plan written. The decision procedure of section 4.3 was run as a standalone script outside the repository; section 4.5 is its output. No repository file changed.                                                                                                   | Cut the branch on M1 |
| 2026-10-04 | `3bf7c2d0f`, `10063acad` | Implemented on M1's tip `65cfd802e`: evaluation, planning and evidence; audit text; docs follow. `pnpm check` green at both feature commits. Row 27 of section 4.5 needs the snapshot's last round set to the newest cached round, which the table leaves implicit. | M2 review            |
