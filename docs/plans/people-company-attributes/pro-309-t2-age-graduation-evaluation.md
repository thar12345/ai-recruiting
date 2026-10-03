# PRO-309 (T2): evaluate estimated age, graduation recency and years of experience

| Field                    | Value                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                              |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                  |
| Tracking                 | [PRO-309](https://linear.app/provena-os/issue/PRO-309), project P-PRO-15            |
| Target                   | Sourcing Search: People & Company Attributes                                        |
| Target branch            | `main`. T5 (PRO-312) branches from this ticket's pushed branch and stacks on it.    |
| Verified repository base | `099980aa7335940483eb0fe81f15852c7ef727af`                                          |
| Last verified            | 2026-10-03                                                                          |
| Review cadence           | Re-verify line references after any merge that touches the evaluator or its imports |

Branch: `feat/pro-309-t2-age-graduation-evaluation`.

Every decision in this plan is settled (section 13). The implementer builds
exactly what is written here.

## 1. Outcome

"Under 22", "21–25", "graduated in the last 5 years" and "worked for 3 years"
are checked in code against each scanned profile. A profile whose dates cannot
answer the question reads as unverified, never as a guess.

Nothing here goes to the AI judge, a provider, the database schema, the chat
JSON schema or the UI.

### Acceptance criteria

1. Each age basis (`degree_start`, `degree_end`, `high_school`, `first_job`)
   produces the expected integer estimate and is written to evidence v4 as
   `estimatedAge` and `ageBasis`.
2. A profile with no dated school and no dated job is `unverified` for
   `estimated_age`, and bands Near-miss when that is its only non-pass.
3. A profile whose only school entry is a master's (or other postgraduate
   degree) never uses that entry as the undergraduate anchor: it falls through
   to high school, then first job.
4. No age estimate implies the person was under 16 in the year of their
   earliest recorded job.
5. A first-degree end year in the current year or the future gives zero years
   since graduation, never a negative number; the age estimate from such an
   entry is unaffected.
6. `years_since_graduation` writes `graduationYear`; with no first-degree end
   year it is `unverified`.
7. The default allowance for `years_since_graduation` is 2 years on each bound
   present, so one year outside the bound is a Near-miss.
8. `years_of_experience` writes `years` (one decimal) beside the existing
   `months`, and treats a span read from truncated history
   (`collectionEvidence.employmentTruncated === true`) as a lower bound.
9. "At least 3 years of experience" fails a person whose dated career span is
   zero (already true on `main`; pinned by a regression test).
10. A profile with no dated employment stays `unverified` for
    `years_of_experience`, including when both employment arrays are known to
    be empty.
11. `sourcing-signal-scorer` tests and golden vectors pass unchanged.
12. `sourcingChecklistSpecJsonSchema` and
    `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` are unchanged
    and green.
13. `pnpm check` passes.

### Ticket statements reconciled with `main` and the owner's rulings

| Ticket statement                                                                 | What the plan does                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "`years_of_experience`: allowance read in years (new unit from T1)"              | Already done by T1. `sourcingChecklistDefaultAllowance` returns 1 under / 2 over (`packages/contracts/src/sourcing-checklist.ts:716-720`) and the evaluator divides the span by 12 and passes the allowance straight through (`sourcing-checklist-evaluator.ts:348-358`). T1's test `sourcing-checklist-evaluator-v4.test.ts:185-198` proves it. No change. |
| "'3 years of experience' no longer passes someone with 0 years"                  | Already true on `main`: 0 years against a floor of 3 with a 1-year allowance is closeness 0, status `fail`. T2 adds the regression test. A profile with no dated employment is `unverified` and stays so (resolved decision Q3).                                                                                                                            |
| "unverified when `employmentTruncated` is true and the bound is not already met" | Taken literally this turns a truncated profile that is already _over_ a ceiling (25 years read against "at most 5") into `unverified`, which would surface it as a Near-miss. The rule is direction-aware (section 4.5).                                                                                                                                    |
| "`estimateAge(profile, asOfDateUtc)`"                                            | The signature is `estimateAge(profile, asOf: PartialCalendarDate)`, like every sibling in `sourcing-profile-facts.ts`; the evaluator already holds that value.                                                                                                                                                                                              |
| "`estimateAge` … in `sourcing-profile-facts.ts`"                                 | The estimate lives in a new file, `sourcing-age-estimate.ts`, to keep the shared file's diff small (T4 also edits it). `readSchools` and `careerSpanMonths` are in `sourcing-profile-facts.ts` as written.                                                                                                                                                  |
| Three estimate rules, "first rule that applies"                                  | Kept, plus a work-history floor: no estimate implies an age under 16 at the earliest recorded job (resolved decision Q1). T5's pool bound depends on it.                                                                                                                                                                                                    |
| Validation names `sourcing-checklist-evaluator.test.ts`                          | That file has no `years_of_experience`, age or graduation case today, and T3 and T4 add to it. New cases go in a new `sourcing-checklist-evaluator-age.test.ts`; the shared file is untouched.                                                                                                                                                              |
| T1's default allowance of 1 year for `years_since_graduation`                    | Years since graduation is a whole number (schools carry year precision only), so with an allowance of 1 a one-year miss is closeness `1 − 1/1 = 0`, a `fail`: the default never produced a Near-miss. T2 changes the default to 2 in its own commit (resolved decision Q4, section 4.8).                                                                    |
| T5's graduation formula                                                          | Dropped by owner ruling: T5 derives nothing from a graduation requirement (resolved decision Q5). T2 guarantees no link between graduation year and career span.                                                                                                                                                                                            |
| T5's age formula                                                                 | By owner ruling T5 uses `years_of_experience ≤ max − 16 + allowance + 2` and relies on T2's work-history floor (section 9).                                                                                                                                                                                                                                 |

## 2. Current state (verified at `099980aa7`)

| Claim                                                                                                                                                                                                                                                                                              | Source                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `readSchools` keeps only `name`; an entry with a blank or missing name is dropped. `SourcingProfileSchoolEntry` is `{ name }`.                                                                                                                                                                     | `packages/application/src/sourcing-profile-facts.ts:78-90`                                                                                                                                                    |
| `readProfile` returns `currentEmployment`, `pastEmployment`, `schools`, `employmentTruncated` (boolean or null; null for a pre-v4 snapshot or unknown collection evidence).                                                                                                                        | `sourcing-profile-facts.ts:92-128`                                                                                                                                                                            |
| `careerSpanMonths(stints, asOf)` is a private function of the evaluator: earliest stint start to `asOf`, clamped at 0, null with no dated stint.                                                                                                                                                   | `packages/application/src/sourcing-checklist-evaluator.ts:323-338`                                                                                                                                            |
| The scorer computes the same span inline for its facts block and for `experience_fit`.                                                                                                                                                                                                             | `packages/application/src/sourcing-signal-scorer.ts:89-100`, `:134`, `:249-256`                                                                                                                               |
| `monthsBetween` never returns a negative number (`partialDateMonthSpan` returns null when the end precedes the start, and floors the minimum at 0). So the evaluator's clamp and the scorer's clamp are both no-ops, and the two computations are identical.                                       | `packages/domain/src/partial-date-months.ts:83-102`                                                                                                                                                           |
| `evaluateYearsOfExperienceRule` reads years as `spanMonths / 12`, applies the allowance in years, writes `months` only, and has no truncation guard.                                                                                                                                               | `sourcing-checklist-evaluator.ts:340-361`                                                                                                                                                                     |
| `estimated_age`, `years_since_graduation` and `inferred_gender` share one switch arm that returns unverified with all-null evidence.                                                                                                                                                               | `sourcing-checklist-evaluator.ts:495-501`                                                                                                                                                                     |
| Evidence v4 detail already carries `years` (number), `estimatedAge` (int), `graduationYear` (int), `ageBasis` (`degree_start`, `degree_end`, `high_school`, `first_job`), all nullable.                                                                                                            | `packages/contracts/src/sourcing-checklist.ts:262-269`, `:1061-1079`                                                                                                                                          |
| The rule shape for all three numeric kinds is `{ kind, min, max }` with integer bounds and at least one bound set.                                                                                                                                                                                 | `sourcing-checklist.ts:408-446`                                                                                                                                                                               |
| The default graduation allowance is 1 on each bound present; the function's doc comment says "1 year either way".                                                                                                                                                                                  | `sourcing-checklist.ts:726-730`, `:681`                                                                                                                                                                       |
| Profile v3 and v4 school entries: `name`, `degree` (source text, at most 300 characters, nullable), `startDate` and `endDate` at year precision (nullable), plus description and location. At most 10 entries, in provider order; `collectionEvidence.schools.omittedByLimitCount` records a loss. | `packages/application/src/sourcing-run-normalizer.ts:234-288`, `packages/contracts/src/sourcing-profile.ts:62-86`                                                                                             |
| Profile v2 school entries are `{ name, startDate, endDate }` with no `degree` key; v1 entries are `{ name }`.                                                                                                                                                                                      | `git show b73f12429:packages/application/src/sourcing-run-normalizer.ts` (lines 77-81), `git show 9d61c9eaf:…` (line 76)                                                                                      |
| Employment dates are month precision; at most 20 entries per array (v4).                                                                                                                                                                                                                           | `sourcing-run-normalizer.ts:160-173`, `sourcing-profile.ts:8`                                                                                                                                                 |
| The judgement writer copies each requirement's code evidence through unchanged.                                                                                                                                                                                                                    | `packages/application/src/sourcing-checklist-judgement.ts:113-171`                                                                                                                                            |
| The results UI reads only `growthPctPerYear` and `growthMeasured` from evidence today; it does not render `months`.                                                                                                                                                                                | `apps/web/src/features/roles/components/sourcing/sourcing-results.tsx:238-239`                                                                                                                                |
| The browser fixture builds profile v2 by default (no `collectionEvidence`), so `employmentTruncated` reads null there.                                                                                                                                                                             | `apps/web/e2e/sourcing-fixture.ts:951-1010`                                                                                                                                                                   |
| Existing tests pass on the base: `sourcing-checklist-evaluator-v4.test.ts`, `sourcing-checklist-evaluator.test.ts`, `sourcing-signal-scorer.test.ts` (3 files, 50 tests).                                                                                                                          | Run 2026-10-03 with Node 24.19.0: `./node_modules/.bin/vitest run test/…` in `packages/application`                                                                                                           |
| The only test whose expectations depend on the evaluator's treatment of the new kinds is T1's v4 test.                                                                                                                                                                                             | `grep -rl "estimated_age\|years_since_graduation"` across `packages`, `apps`, `scripts`, `supabase`: every other hit is contracts, workspace text, the flat-shape normalizer, UI copy or the prompt migration |
| A scorer test already proves that adding degree, description and location to school entries leaves scores and ranks unchanged.                                                                                                                                                                     | `packages/application/test/sourcing-signal-scorer.test.ts:209-260`                                                                                                                                            |

### Every caller of the code T2 changes

`evaluateSourcingChecklist` (signature unchanged, so no caller changes):

| Caller                                                                        | `asOfDateUtc` source                                  | Effect of T2                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sourcing-run-scan.ts:583` (scan page, the live checklist path)               | The run's pinned pool date                            | Age and graduation requirements are decided; evidence gains the new keys                                                                                                                                                                                          |
| `sourcing-run.ts:439` (single-pull checklist branch of `runSourcingRun`)      | Compile option or today                               | Same                                                                                                                                                                                                                                                              |
| `sourcing-checklist-rescore.ts:225` (zero-cost rescore)                       | Passed in by the worker                               | Same; a rescore of an older run re-decides these requirements from saved profiles                                                                                                                                                                                 |
| `sourcing-chat-estimate.ts:307` (`estimate_checklist`)                        | Passed in                                             | The sample's pass rate now reflects age and graduation requirements                                                                                                                                                                                               |
| `sourcing-company-facts-selection.ts:87` (which rows still need company data) | Passed in                                             | A row that now definitely fails an age requirement plus one other is Hidden without facts and is no longer looked up. This only reduces spend; the selection stays an over-approximation because age and graduation results do not depend on company facts.       |
| `scripts/local/sourcing-canary.ts:1468`                                       | Canary date                                           | Same evaluator, no code change                                                                                                                                                                                                                                    |
| `apps/web/e2e/sourcing-fixture.ts:1063`, `:1628`                              | Real clock                                            | Fixture rows are profile v2 with `employmentTruncated` null. The existing `years_of_experience` requirement in `sourcing-checklist.spec.ts:70-80` is decided exactly as before (the truncation rule fires only on `true`); its evidence gains a non-null `years`. |
| `sourcing-checklist-judgement.ts`                                             | n/a (does not call the evaluator, only `computeBand`) | Passes the richer evidence through untouched                                                                                                                                                                                                                      |

`readProfile` and `profile.schools`:

| Reader                                                                  | What it reads from `schools`     | Effect of widening                                       |
| ----------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------- |
| `sourcing-signal-scorer.ts:222-234` (`school_set`)                      | `schools.length` and each `name` | None: the name filter that decides `length` is unchanged |
| `sourcing-checklist-evaluator.ts:418-430` (`school` rule)               | `schools.length` and each `name` | None                                                     |
| `sourcing-company-facts.ts:67`, `:376`; `sourcing-chat-estimate.ts:118` | Employment only                  | None                                                     |
| `sourcing-signal-scorer.ts:78-137` (`computeFacts`)                     | Nothing (`void profile`)         | None                                                     |

`candidate-review.ts` and `sourcing-profile-projection.ts` read `profileJson.schools` directly, not through `readProfile`; they are unaffected.

`sourcingChecklistDefaultAllowance` (its graduation arm changes, section 4.8):

| Reader                                                                   | Effect of the graduation default becoming 2                                                                                    |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `sourcing-checklist-evaluator.ts:546-553`                                | A null graduation allowance is evaluated with 2                                                                                |
| `sourcing-workspace.ts:1105-1118` (`describeRequirementAllowance`)       | Text rendered at the next save reads `±+2yr`; text already stored on a version row is not re-rendered                          |
| `apps/web/src/features/roles/sourcing-view-model.ts:131`                 | The Checklist card shows 2 for a null graduation allowance                                                                     |
| `sourcing-safe-narrowing.ts:131`                                         | None: no graduation requirement contributes a derived filter, on `main` or after T5 (resolved decision Q5)                     |
| `packages/contracts/src/sourcing-checklist.ts:1319` onward (JSON schema) | None: the schema never calls the function; `allowance` is `{ min: integer or null, max: integer or null }` with no default key |

## 3. Scope

In scope:

- `packages/application`: two new source files, three edited source files,
  three new test files, a two-line edit to T1's evaluator test and a one-line
  edit to the workspace test.
- `packages/contracts`: the graduation arm of
  `sourcingChecklistDefaultAllowance`, its doc comment and its test. Nothing
  else in the package.
- One standalone paragraph each in `AGENTS.md` and `README.md`.

Not in scope: the chat JSON schema, prompts, migrations, the database package,
UI and copy (T6), pool narrowing (T5), gender (T3), company stage and size
(T4), the teaching prompt, evaluation corpus and PRD text (T7).

## 4. Design

### 4.1 Files

| File                                                                | Change                                                                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `packages/application/src/sourcing-age-estimate-rules.ts` (new)     | Constants only, no imports                                                                                           |
| `packages/application/src/sourcing-age-estimate.ts` (new)           | School classification, first-degree selection, `estimateAge`, `graduationYear`, `calendarYearOf`                     |
| `packages/application/src/sourcing-profile-facts.ts`                | Widen `SourcingProfileSchoolEntry` and `readSchools` (lines 78-90); append `careerSpanMonths` at the end of the file |
| `packages/application/src/sourcing-checklist-evaluator.ts`          | Three regions, section 4.6                                                                                           |
| `packages/application/src/sourcing-signal-scorer.ts`                | `computeFacts` calls the shared `careerSpanMonths` (lines 89-100 and 134)                                            |
| `packages/contracts/src/sourcing-checklist.ts`                      | Graduation default 1 → 2 (lines 726-730) and the doc comment (line 681)                                              |
| `packages/contracts/test/sourcing-checklist.test.ts`                | Title at line 1276, expectation at line 1297                                                                         |
| `packages/application/test/sourcing-workspace.test.ts`              | Expected text at line 1579                                                                                           |
| `packages/application/test/sourcing-checklist-evaluator-v4.test.ts` | Lines 156 and 277-278 (section 4.6)                                                                                  |

### 4.2 Constants (`sourcing-age-estimate-rules.ts`)

Exact content:

```ts
/**
 * The fixed ages the checklist's estimated-age reading assumes (PRO-309).
 * Constants only, so the evaluator's estimate and the pool narrowing derived
 * from it read the same figures.
 */
export const sourcingAgeEstimateRules = Object.freeze({
  /** Age in the calendar year a first degree starts. */
  ageAtFirstDegreeStart: 18,
  /** Age in the calendar year a first degree ends. */
  ageAtFirstDegreeEnd: 22,
  /** Age in the calendar year high school ends. */
  ageAtHighSchoolEnd: 18,
  /** Age in the calendar year of the earliest recorded job, when no school
   * entry can anchor the estimate. */
  ageAtFirstJob: 22,
  /** No estimate may imply the person was younger than this in the calendar
   * year of their earliest recorded job. */
  minimumAgeAtFirstJob: 16,
  /** An anchor that implies an age outside this window is ignored. */
  minimumPlausibleAge: 14,
  maximumPlausibleAge: 100,
} as const);
```

### 4.3 School reading and the age estimate

`sourcing-profile-facts.ts`:

```ts
export type SourcingProfileSchoolEntry = Readonly<{
  degree: string | null;
  endDate: PartialCalendarDate | null;
  name: string;
  startDate: PartialCalendarDate | null;
}>;
```

`readSchools` keeps its one filter (an entry needs a non-blank string `name`)
and additionally reads `degree` (a string that is non-empty after trimming,
else null) and `startDate` / `endDate` through the existing
`readPartialCalendarDate`. A missing key reads as null, which is what makes v1
and v2 snapshots safe without a version check.

`sourcing-age-estimate.ts` exports:

```ts
export type SourcingSchoolLevel =
  "high_school" | "undergraduate" | "postgraduate" | "other" | "unknown";

export function classifySchoolEntry(
  entry: SourcingProfileSchoolEntry,
): SourcingSchoolLevel;

/** The entry both the age estimate and the graduation year read. */
export function selectFirstDegreeEntry(
  profile: SourcingReadProfile,
): SourcingProfileSchoolEntry | null;

/** Calendar year of the earliest dated entry in either employment array. */
export function earliestEmploymentStartYear(
  profile: SourcingReadProfile,
): number | null;

export type SourcingAgeEstimate = Readonly<{
  age: number;
  basis: SourcingChecklistAgeBasis;
}>;

export function estimateAge(
  profile: SourcingReadProfile,
  asOf: PartialCalendarDate,
): SourcingAgeEstimate | null;

export function graduationYear(profile: SourcingReadProfile): number | null;

/** `partialDateDayBounds(date)?.earliest.year`, or null for a malformed date. */
export function calendarYearOf(date: PartialCalendarDate): number | null;
```

Every year in this module, including the as-of year, is read through
`calendarYearOf`. The evaluator imports it too, for the years-since-graduation
subtraction. Every fixed age comes from `sourcingAgeEstimateRules`; the module
contains no numeric literal for an age.

**Classification.** Dots are removed from the degree text first, so `B.Tech`
reads as `BTech`, `B.S.` as `BS` and `Ph.D.` as `PhD`. Checks run in this
order and the first hit wins:

| Order | Level           | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | `undergraduate` | Degree text contains, as a whole word and in any case: a word starting `bachelor` or `undergrad`, or `bsc`, `btech` / `b tech`, `beng`, `basc`, `bse`, `bba`, `bcom`, `bfa`, `bca`, `llb`. Or contains `BA`, `BS`, `BE`, `AB`, `SB` as a whole word in exactly that capitalisation. Or starts with one of those five in any case.                                                                                                                 |
| 2     | `postgraduate`  | Degree text contains, as a whole word and in any case: a word starting `master`, `doctor` or `postgrad`, or `msc`, `mba`, `meng`, `mtech` / `m tech`, `mphil`, `mfa`, `mpa`, `mph`, `mres`, `llm`, `phd`, `dphil`, `pgd`, `pgdm`. Or contains `MS`, `MA`, `MD`, `JD` as a whole word in exactly that capitalisation. Or starts with one of those four in any case.                                                                                |
| 3     | `high_school`   | Degree text contains (any case) `high school`, `secondary school`, `higher secondary`, `senior secondary`, `hsc`, `ssc`, `gcse(s)`, `a-level(s)` / `a level(s)`, `international baccalaureate`, `baccalauréat`, `abitur`, `ged`, `sixth form`. Or the school name contains (any case) `high school`, `secondary school`, `senior secondary`, `grammar school`, `sixth form`, `lycée` / `lycee`, `gymnasium`, `preparatory school`, `prep school`. |
| 4     | `other`         | Any other non-null degree text (associate degrees, certificates, diplomas, bootcamps, exchange terms). Never an anchor and never a blocker.                                                                                                                                                                                                                                                                                                       |
| 5     | `unknown`       | No degree text and the name is not a high school by rule 3.                                                                                                                                                                                                                                                                                                                                                                                       |

Undergraduate is checked before postgraduate so a joint "BS/MS" entry anchors
as the undergraduate entry it starts as. The two-letter abbreviations are
case-sensitive except at the start of the text because `be`, `ma` and `ab` are
also ordinary words.

Use these patterns. They were run against every degree text in the section 7
classification list on 2026-10-03 with the expected result:

```ts
const undergraduateWords =
  /\b(bachelor\w*|undergrad\w*|bsc|b ?tech|beng|basc|bse|bba|bcom|bfa|bca|llb)\b/iu;
const undergraduateShort = /\b(BA|BS|BE|AB|SB)\b/u;
const undergraduateLeading = /^\s*(ba|bs|be|ab|sb)\b/iu;
const postgraduateWords =
  /\b(master\w*|doctor\w*|postgrad\w*|msc|mba|meng|m ?tech|mphil|mfa|mpa|mph|mres|llm|phd|dphil|pgdm?)\b/iu;
const postgraduateShort = /\b(MS|MA|MD|JD)\b/u;
const postgraduateLeading = /^\s*(ms|ma|md|jd)\b/iu;
const highSchoolDegree =
  /\b(high school|secondary school|higher secondary|senior secondary|hsc|ssc|gcses?|a[ -]?levels?|international baccalaureate|baccalaur[ée]at|abitur|ged|sixth form)\b/iu;
const highSchoolName =
  /\b(high school|secondary school|senior secondary|grammar school|sixth form|lyc[ée]e|gymnasium|preparatory school|prep school)\b/iu;
```

**First-degree entry** (`selectFirstDegreeEntry`). An entry is _dated_ when it
has a start year or an end year. Its `impliedStart` is `startYear`, else
`endYear − 4` (`ageAtFirstDegreeEnd − ageAtFirstDegreeStart`). Its `orderYear`
is `startYear`, else `endYear`.

1. If any dated entry is `undergraduate`: the one with the smallest
   `impliedStart`; ties keep the earlier array position.
2. Otherwise, among dated `unknown` entries whose `orderYear` is strictly
   earlier than the `orderYear` of every dated `postgraduate` entry: the one
   with the smallest `impliedStart`; ties keep the earlier array position.
   This is the ticket's "no degree text and it is the earliest university
   entry".
3. Otherwise null.

**Age estimate** (`estimateAge`). Let `J = earliestEmploymentStartYear(profile)`
and `Y` the as-of year. Candidates are tried in order; the first that survives
the three checks below is returned:

| Order | Applies when                                | Birth year                 | Basis          |
| ----- | ------------------------------------------- | -------------------------- | -------------- |
| 1a    | The first-degree entry has a start year     | `startYear − 18`           | `degree_start` |
| 1b    | The first-degree entry has only an end year | `endYear − 22`             | `degree_end`   |
| 2     | Some `high_school` entry has an end year    | latest such `endYear − 18` | `high_school`  |
| 3     | `J` is not null                             | `J − 22`                   | `first_job`    |

For each candidate, in this order:

1. **Plausibility of the anchor itself.** If `Y − birthYear` is below 14 or
   above 100, skip the candidate and try the next one. This runs before the
   floor so a nonsense school year falls through to the next rule instead of
   being rescued by the floor.
2. **Work-history floor.** If `J` is not null and the birth year is later than
   `J − 16`, the birth year becomes `J − 16` and the basis becomes
   `first_job`. (Never binds on candidate 3.)
3. `age = Y − birthYear`. If the floor pushed it above 100, skip the
   candidate; otherwise return `{ age, basis }`.

No candidate left: null.

**Graduation year** (`graduationYear`): the end year of
`selectFirstDegreeEntry(profile)`, else null. It is never estimated from a
start year, from a high-school entry or from a postgraduate entry.

### 4.4 Edge cases (as of 2026-01-01 unless stated)

| #   | Profile                                                                             | Result                                                                                            |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 1   | "Bachelor of Science" 2018-2022                                                     | Age 26, `degree_start`; graduation 2022                                                           |
| 2   | "BA, Economics", end 2022 only                                                      | Age 26, `degree_end`; graduation 2022                                                             |
| 3   | "B.Tech" start 2018 only                                                            | Age 26, `degree_start`; graduation null (unverified)                                              |
| 4   | One entry, no degree text, "Example State University" 2018-2022                     | Age 26, `degree_start`; graduation 2022                                                           |
| 5   | Only "Master of Science" 2022-2024; first job 2024-07                               | Age 24, `first_job` (not 22 from the master's start); graduation null                             |
| 6   | Only "MBA" 2022-2024; no dated job                                                  | Age null (unverified); graduation null                                                            |
| 7   | "MS" 2022-2024 and a no-degree entry 2016-2020                                      | The no-degree entry anchors: age 28, `degree_start`; graduation 2020                              |
| 8   | "MS" 2022-2024 and a no-degree entry 2022-2024 (same years)                         | No anchor (not strictly earlier); falls to high school, then first job                            |
| 9   | "MS" 2018-2020 and a no-degree entry 2023                                           | No anchor                                                                                         |
| 10  | "Lincoln High School", end 2018; no university entry                                | Age 26, `high_school`; graduation null                                                            |
| 11  | High school end 2014 and "BS" 2015-2019                                             | The degree wins: age 29, `degree_start`                                                           |
| 12  | High school with a start year only                                                  | Not usable; falls to first job                                                                    |
| 13  | No schools; earliest job 2020-06                                                    | Age 28, `first_job`                                                                               |
| 14  | No dated school, no dated job                                                       | Age null and graduation null: both unverified                                                     |
| 15  | "BS" 2024-2028 (in progress)                                                        | Age 20, `degree_start`; graduation 2028, years since graduation 0                                 |
| 16  | "BS", end 2028 only                                                                 | Age 20, `degree_end`; years since graduation 0                                                    |
| 17  | "BS", end 2026 (this year)                                                          | Years since graduation 0                                                                          |
| 18  | "BS" start 2035 (implausible), first job 2020                                       | Degree anchor gives age 9, skipped before the floor; age 28, `first_job`                          |
| 19  | Two "BS" entries 2016-2018 and 2018-2020 (a transfer)                               | Earliest wins: age 28; graduation 2018 (known limitation, section 8)                              |
| 20  | "BS/MS" 2016-2021                                                                   | `undergraduate`: age 28; graduation 2021                                                          |
| 21  | "BS" start 2023; earliest job 2010                                                  | Floor binds: birth year 1994, age 32, `first_job`                                                 |
| 22  | "BS" start 2018; earliest job 2017                                                  | Floor does not bind (17 at first job): age 26, `degree_start`                                     |
| 23  | "BS" start 2022; earliest job 2019 (a job at 15)                                    | Floor binds by one year: birth year 2003, age 23, `first_job`                                     |
| 24  | Degree text "Associate of Arts" 2018-2020 only; first job 2021                      | `other`, not an anchor: age 27, `first_job`                                                       |
| 25  | Degree text "bs" (lower case, whole text)                                           | `undergraduate` (leading abbreviation)                                                            |
| 26  | Degree text "Certificate in how to be a leader"                                     | `other` (lower-case `be` mid-text does not match)                                                 |
| 27  | Profile v2 school entries (dates, no `degree` key)                                  | Read as no degree text: `unknown` or `high_school` by name; rules above apply                     |
| 28  | Profile v1 school entries (`{ name }`)                                              | Undated: never an anchor; falls to first job                                                      |
| 29  | More than ten school entries (`collectionEvidence.schools.omittedByLimitCount > 0`) | Estimated from the ten that were kept; not treated as unverified (accepted limitation, section 8) |
| 30  | School entry with an unparseable date object                                        | That date reads as null; the entry's other date still counts                                      |
| 31  | Both employment arrays present and empty; no schools                                | Age null; `years_of_experience` unverified (not zero)                                             |

### 4.5 Evaluation

Three leaf evaluators in `sourcing-checklist-evaluator.ts`, all using the
existing `numericCloseness` and the requirement's effective allowance
(explicit value, else the contracts default).

A shared helper:

```ts
/**
 * A figure read from truncated employment history is a lower bound on the
 * true figure: it can prove a floor is met or a ceiling is exceeded, and
 * nothing else.
 */
function lowerBoundCloseness(
  value: number,
  bounds: Readonly<{ min: number | null; max: number | null }>,
  allowance: SourcingChecklistAllowance,
  lowerBoundOnly: boolean,
): number | null;
```

| Read value against the bounds       | `lowerBoundOnly` false | `lowerBoundOnly` true                           |
| ----------------------------------- | ---------------------- | ----------------------------------------------- |
| Above the ceiling                   | `numericCloseness`     | `numericCloseness` (the overshoot is certain)   |
| Below the floor                     | `numericCloseness`     | `null` (older history could close the gap)      |
| Inside the bounds, no ceiling set   | 1                      | 1 (the floor is certainly met)                  |
| Inside the bounds, a ceiling is set | 1                      | `null` (older history could breach the ceiling) |

The ceiling check comes first, so a rule with both bounds and a value over the
ceiling is decided.

**`years_of_experience`**

- `spanMonths = careerSpanMonths(context.stints, context.asOf)`; null is
  unverified with all-null evidence. This includes a profile whose employment
  arrays are both known to be empty: an empty list is never read as zero
  years.
- `years = spanMonths / 12`;
  `closeness = lowerBoundCloseness(years, rule, allowance, context.employmentTruncated === true)`.
- Evidence: `months: spanMonths`, `years: Math.round(years * 10) / 10`, and
  `truncated: true` only when the helper returned null.
- The comparison is exactly `=== true`. `employmentTruncated` of `null` (a
  pre-v4 snapshot, or unknown collection evidence) is not truncated. This
  differs on purpose from the `employer` and `promotion_count` rules, which
  use `!== false`; say so in a one-line comment.

**`estimated_age`**

- `estimate = estimateAge(context.profile, context.asOf)`; null is unverified
  with all-null evidence.
- `lowerBoundOnly = estimate.basis === "first_job" && context.employmentTruncated === true`
  (an unread older job would make the person older).
- `closeness = lowerBoundCloseness(estimate.age, rule, allowance, lowerBoundOnly)`.
- Evidence: `estimatedAge`, `ageBasis`, and `truncated: true` only when the
  helper returned null.

**`years_since_graduation`**

- `year = graduationYear(context.profile)`; null is unverified with all-null
  evidence.
- `asOfYear = calendarYearOf(context.asOf)` (null is unverified; it cannot be
  null for a valid `asOfDateUtc`).
- `years = Math.max(0, asOfYear − year)`. A still-enrolled student is 0 years
  since graduation.
- `closeness = numericCloseness(years, rule.min, rule.max, allowance)`.
- Evidence: `graduationYear: year` (the real year, including a future one).
  `years` stays null for this kind; it belongs to `years_of_experience`.

Statuses and bands follow from the existing `statusFromCloseness` and
`computeBand`: an unverified age or graduation requirement is a Near-miss when
it is the only non-pass and Hidden when anything else also misses.

Worked examples with the default allowances (age 2/2, graduation 2/2, years
of experience 1 under / 2 over), as of 2026-01-01:

| Requirement                    | Profile fact               | Closeness | Status       |
| ------------------------------ | -------------------------- | --------- | ------------ |
| Age at most 21 ("under 22")    | Estimated 21               | 1         | `pass`       |
| Age at most 21                 | Estimated 22               | 0.5       | `near`       |
| Age at most 21                 | Estimated 23               | 0         | `fail`       |
| Age 21 to 25                   | Estimated 20               | 0.5       | `near`       |
| Graduated at most 5 years ago  | Graduated 2021             | 1         | `pass`       |
| Graduated at most 5 years ago  | Graduated 2020 (6 years)   | 0.5       | `near`       |
| Graduated at most 5 years ago  | Graduated 2019 (7 years)   | 0         | `fail`       |
| Graduated at most 5 years ago  | Graduates 2028             | 1         | `pass`       |
| Graduated at least 2 years ago | Graduated 2025 (1 year)    | 0.5       | `near`       |
| Graduated at least 2 years ago | Graduates 2028 (0 years)   | 0         | `fail`       |
| At least 3 years of experience | Span 0 months              | 0         | `fail`       |
| At least 3 years of experience | Span 30 months             | 0.5       | `near`       |
| At least 3 years of experience | Span 24 months, truncated  | null      | `unverified` |
| At most 5 years of experience  | Span 120 months, truncated | 0         | `fail`       |
| At most 5 years of experience  | Span 48 months, truncated  | null      | `unverified` |

### 4.6 Exact edit regions in shared files

`sourcing-checklist-evaluator.ts` (line numbers at the verified base):

| Region | Lines   | Edit                                                                                                                                                                                                                                                                                                                                         |
| ------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1     | 33-42   | In the `sourcing-profile-facts.ts` import, replace `earlierDate,` with `careerSpanMonths,` (nothing else in this file uses `earlierDate`). Add one new import statement directly after line 42: `import { calendarYearOf, estimateAge, graduationYear } from "./sourcing-age-estimate.ts";`                                                  |
| R2     | 323-361 | Delete the private `careerSpanMonths` (323-338). In its place add `lowerBoundCloseness`. Rewrite `evaluateYearsOfExperienceRule` (340-361). Directly after it, and before `evaluatePromotionCountRule` (363), add `evaluateEstimatedAgeRule(context, bounds)` and `evaluateYearsSinceGraduationRule(context, bounds)`. One contiguous block. |
| R3     | 495-501 | Replace the two case labels `estimated_age` and `years_since_graduation` with their own arms above the `inferred_gender` arm; leave `case "inferred_gender":`, its comment (reworded to name gender only) and its return in place for T3.                                                                                                    |

No change to `RequirementEvaluationContext`, `evaluateRequirement`,
`computeBand` or `evaluateSourcingChecklist`.

`sourcing-profile-facts.ts`:

| Region | Lines     | Edit                                                                                                                      |
| ------ | --------- | ------------------------------------------------------------------------------------------------------------------------- |
| P1     | 78-90     | Widen `SourcingProfileSchoolEntry` and `readSchools`                                                                      |
| P2     | after 421 | Append a new "Career span" section with `careerSpanMonths(stints, asOf)` exported, body moved verbatim from the evaluator |

`sourcing-signal-scorer.ts`: add `careerSpanMonths` to the existing
`sourcing-profile-facts.ts` import; replace lines 89-100 with
`const spanMonths = careerSpanMonths(stints, asOf);`; line 134 becomes
`spanMonths,` (shorthand). `earlierDate` and `monthsBetween` stay imported
(`scoreJobChangeRecency` uses both).

`test/sourcing-checklist-evaluator-v4.test.ts` (T1's file):

| Lines   | Edit                                                                                                                                                                                                                                                          |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 156     | Delete the `{ kind: "estimated_age", min: 25, max: 35 }` row of the `it.each`. The shared row has one job from 2024 and no schools, so it now reads age 24, `near`. The `years_since_graduation` row stays valid (no first-degree entry is still unverified). |
| 277-278 | Change the first element of the expected status array from `"unverified"` to `"near"`.                                                                                                                                                                        |

### 4.7 Why the scorer's output cannot change

- `readSchools` drops and keeps exactly the same entries (the name filter is
  untouched), so `schools.length` and every `name` are identical; the scorer
  and the `school` rule read nothing else.
- `careerSpanMonths` is the evaluator's function moved verbatim. The scorer's
  inline version differs only by clamping after the label is computed, and
  `monthsBetween` is never negative, so both the label and the stored
  `spanMonths` are identical for every input.
- Proof in the suite: `sourcing-signal-scorer.vectors.json` and
  `sourcing-signal-scorer.test.ts` run unmodified, including the existing
  "keeps scores and ranks unchanged when v3 adds education display details"
  case.

### 4.8 Default graduation allowance becomes 2 (its own commit)

Edits:

| File                                                   | Lines   | Edit                                                                                                     |
| ------------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------------------- |
| `packages/contracts/src/sourcing-checklist.ts`         | 726-730 | Both `1` literals in the `years_since_graduation` arm become `2`                                         |
| `packages/contracts/src/sourcing-checklist.ts`         | 680-681 | Doc comment: "2 years either way for `estimated_age` and `years_since_graduation`"                       |
| `packages/contracts/test/sourcing-checklist.test.ts`   | 1276    | Title: "defaults estimated age and graduation to 2 years on the bounds present"                          |
| `packages/contracts/test/sourcing-checklist.test.ts`   | 1297    | `toEqual({ min: null, max: 2 })`; add one assertion that `{ min: 1, max: 6 }` gives `{ min: 2, max: 2 }` |
| `packages/application/test/sourcing-workspace.test.ts` | 1579    | `"at most 8 years since graduation (±+2yr)"`                                                             |

Evidence that this is safe to ship inside T2 (verified by reading the code at
the base):

- **JSON schema untouched.** `sourcingChecklistDefaultAllowance` is referenced
  in `sourcing-checklist.ts` only at its definition and recursion (lines 687, 695) and in two comments (557, 648). `sourcingChecklistSpecJsonSchema` is a
  literal whose `allowance` block is
  `{ max: { type: ["integer", "null"] }, min: { type: ["integer", "null"] } }`
  (lines 1521-1529), with no `default` and no description.
- **Drift test untouched.**
  `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` imports only
  `sourcingChatQuestionsJsonSchema` and `sourcingChecklistSpecJsonSchema` and
  compares them, and the v14 template, with migration `20261003010000`. None
  of those inputs changes. The v15 template's allowance sentence (migration
  line 48) names durations, growth points, counts and membership only.
- **No golden vector.** No `.json` fixture in the repository contains
  `years_since_graduation` (`sourcing-search.vectors.json`,
  `sourcing-signal-scorer.vectors.json`, `sourcing-judgement-blend.vectors.json`
  and the chat evaluation fixture included).
- **No stored spec changes meaning.** A stored requirement keeps
  `allowance: { min: null, max: null }`, which means "use the default". Until
  T2, every graduation requirement was evaluated as unverified whatever its
  allowance, so no stored evaluation, band or count ever depended on the
  figure. No derived pool filter depends on it either (only the two tenure
  kinds contribute on `main`, and T5 derives nothing from graduation).
  Display text already stored on a version row is not re-rendered.
- **No SQL reads it.** The only migration that mentions the kind is the v15
  prompt's schema.

The complete set of tests that assert the old figure is the two listed above;
`sourcing-view-model.test.ts` and `sourcing-checklist.test.tsx` have no
graduation-allowance assertion.

## 5. Design decisions

| ID  | Decision                                                                                        | Why                                                                                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Ages and years since graduation are whole calendar-year differences.                            | School dates are year precision. A fractional figure would claim precision the provider never gave.                                                                                                                          |
| D2  | Explicit undergraduate entries always beat a no-degree entry.                                   | An unlabelled entry may be a prep school or an exchange term. When a labelled bachelor's exists there is no reason to trust the unlabelled one.                                                                              |
| D3  | A no-degree entry anchors only when it is strictly earlier than every dated postgraduate entry. | This is what keeps a master's-only or master's-then-short-course profile from producing an age four years too young.                                                                                                         |
| D4  | Degree texts that are neither bachelor's, postgraduate nor high school (`other`) are ignored.   | Associate degrees, certificates and bootcamps start at any age. Falling through to the first job is the honest fallback.                                                                                                     |
| D5  | Work-history floor: no estimate implies an age under 16 at the earliest recorded job.           | Corrects mature students and career changers, and gives T5 the invariant its age bound needs. The birth year moves only as far as the floor, so a teenage job shifts the estimate by a year or two rather than replacing it. |
| D6  | A current or future graduation year counts as zero years since graduation.                      | Zero passes a ceiling ("in the last 5 years") and fails a floor ("at least 2 years ago"), which matches how a recruiter reads a final-year student. The evidence carries the real year.                                      |
| D7  | Truncated history makes a figure a lower bound, handled direction-aware.                        | The literal ticket wording would turn certain fails into Near-misses and would break T5's superset argument.                                                                                                                 |
| D8  | The truncation rule fires only on `employmentTruncated === true`.                               | `null` covers every browser-fixture row and any response where one employment array is absent; treating those as truncated would turn ordinary floor misses into Near-misses.                                                |
| D9  | A known-empty employment history is unverified for years of experience, not zero.               | An empty list is as likely to be a sparse profile as a person who has never worked; reading it as zero would pass sparse profiles on "at most N years".                                                                      |
| D10 | `years_of_experience` keeps writing `months` and adds `years`.                                  | Nothing renders `months` today, so nothing changes on screen; T6 gets the rounded figure it will show and older rows keep the exact one.                                                                                     |
| D11 | School-collection truncation (more than ten entries) is not handled.                            | Very rare, and it would add a field to the shared `SourcingReadProfile` that T4 is also editing around. Recorded as a limitation.                                                                                            |
| D12 | New evaluator cases go in a new test file.                                                      | T3 and T4 both add to the existing evaluator tests.                                                                                                                                                                          |
| D13 | The graduation default allowance is 2, changed in its own commit.                               | At whole-year precision an allowance of 1 never produces a Near-miss. The change touches neither the JSON schema nor anything stored (section 4.8).                                                                          |

## 6. Implementation steps

Use Node 24.19.0 (`nvm use` in the worktree; the shell default on this machine
is Node 20, under which pnpm 11 fails with `No such built-in module:
node:sqlite`). Run `pnpm install --frozen-lockfile` once in the new worktree.
Narrow application tests run as
`pnpm --filter @provena/application exec vitest run test/<file>`.

1. **School reading.** Edit `sourcing-profile-facts.ts` region P1. Add
   `test/sourcing-profile-facts.test.ts` (school cases).
   Run: `… vitest run test/sourcing-profile-facts.test.ts test/sourcing-signal-scorer.test.ts`
2. **Shared career span.** Append `careerSpanMonths` (P2); switch the evaluator
   import and delete its private copy (the first half of R1 and the first part
   of R2); switch the scorer. Add the career-span cases to
   `test/sourcing-profile-facts.test.ts`.
   Run: `… vitest run test/sourcing-profile-facts.test.ts test/sourcing-signal-scorer.test.ts test/sourcing-checklist-evaluator.test.ts test/sourcing-checklist-evaluator-v4.test.ts`
   (all green, nothing else changed yet).
   **Commit 1** (steps 1-2).
3. **Graduation default allowance.** Make the five edits in section 4.8 and
   nothing else.
   Run: `pnpm --filter @provena/contracts exec vitest run test/sourcing-checklist.test.ts`,
   `pnpm --filter @provena/application exec vitest run test/sourcing-workspace.test.ts test/sourcing-checklist-evaluator-v4.test.ts`,
   `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`.
   Confirm `git diff` for this step shows no change inside
   `sourcingChecklistSpecJsonSchema` (line 1319 onward of the contracts
   file).
   **Commit 2** (step 3 alone).
4. **Constants and estimate.** Create `sourcing-age-estimate-rules.ts`
   (section 4.2) and `sourcing-age-estimate.ts`. Add
   `test/sourcing-age-estimate.test.ts`.
   Run: `… vitest run test/sourcing-age-estimate.test.ts`
5. **Evaluator.** Finish R1, R2 and R3. Add
   `test/sourcing-checklist-evaluator-age.test.ts`. Make the two edits to
   `test/sourcing-checklist-evaluator-v4.test.ts`.
   Run: `… vitest run test/sourcing-checklist-evaluator-age.test.ts test/sourcing-checklist-evaluator-v4.test.ts test/sourcing-checklist-evaluator.test.ts`
6. **Package gate.** `pnpm --filter @provena/application typecheck` and
   `pnpm --filter @provena/application test` (covers rescore, scan, estimate,
   company-facts selection and judgement suites that call the evaluator).
   **Commit 3** (steps 4-6).
7. **Docs.** Add the two paragraphs in section 10. Run
   `pnpm exec prettier --check AGENTS.md README.md` and `git diff --check`.
   **Commit 4**.
8. **Repository gate.** `pnpm check`.
9. **Push the branch** before T5 starts; T5 branches from it.

## 7. Test plan

`packages/application/test/sourcing-profile-facts.test.ts` (new)

- `readProfile` keeps `degree`, `startDate`, `endDate` on a v4 school entry.
- A blank or missing school name is still dropped; `schools.length` matches
  the pre-change count for a mixed array (named, blank, non-object).
- A blank or non-string `degree` reads null; a malformed date object reads null
  while the entry's other date survives.
- A v2 entry (no `degree` key) and a v1 entry (`{ name }`) read with nulls.
- `careerSpanMonths`: earliest stint start to `asOf`; null with no dated stint;
  0 when the only job starts in the as-of month; ignores an undated stint
  beside a dated one.
- `scoreSourcingRunRows` returns deep-equal output for a profile whose schools
  carry degree and dates and the same profile with schools reduced to
  `{ name }` (a `school_set` and an `experience_fit` criterion on the spec).

`packages/application/test/sourcing-age-estimate.test.ts` (new)

- `classifySchoolEntry`, table-driven: "Bachelor of Science", "Bachelor's
  degree", "BA, Economics", "B.S.", "B.Tech", "B Tech", "BEng", "bs",
  "undergraduate studies", "Bachelor of Medicine, Bachelor of Surgery (MBBS)"
  → `undergraduate`; "Master of Science", "MBA", "M.S.", "Ph.D.", "Juris
  Doctor", "ma", "Postgraduate Diploma" → `postgraduate`; "BS/MS" →
  `undergraduate`; "High School Diploma", "International Baccalaureate",
  "Baccalauréat", "A-Levels", null degree at "Lincoln High School", null
  degree at "Lycée Exemple" → `high_school`; "Associate of Arts", "Certificate
  in how to be a leader", "Diploma" → `other`; null degree at "Example State
  University" → `unknown`.
- `estimateAge`: one case per row of section 4.4 that concerns age (rows 1-16,
  18, 20-28, 31), asserting `age` and `basis`.
- Work-history floor: rows 21, 22, 23.
- Invariant grid: for every school start year 2000-2025 and every first-job
  year 1995-2025, when the estimate is not null,
  `age ≥ asOfYear − firstJobYear + 16`.
- Plausibility: an anchor implying age 9 or 150 is skipped and the next rule
  answers; with no next rule the result is null; an implausible school anchor
  is not rescued by the floor (row 18).
- `graduationYear`: rows 1-10, 15-17, 19, 20.
- Determinism: the same profile and `asOf` give the same result on repeated
  calls, and a different `asOf` year shifts the age by exactly the difference.
- Constants: `sourcingAgeEstimateRules` equals the object in section 4.2.

`packages/application/test/sourcing-checklist-evaluator-age.test.ts` (new;
copy the small `spec` / `row` helpers from the v4 test rather than importing)

- `estimated_age` evidence and status for each basis; every other evidence key
  null; the envelope parses with `sourcingChecklistEvidenceV4Schema`.
- "Under 22" (`max: 21`): ages 21, 22, 23 → `pass`, `near` (0.5), `fail`.
- "21-25": age 20 → `near`; age 26 → `near`; age 18 → `fail`.
- An explicit allowance overrides the default (`allowance.max: 4`, age 23
  against `max: 21` → 0.5).
- No dated school or job: `unverified`, all-null evidence; band `near_miss`
  when the only other requirement passes; band `hidden` when another
  requirement also fails.
- Master's-only profile with a later first job: `ageBasis` is `first_job` and
  the age is the first-job figure.
- Floor through the evaluator: "BS" start 2023 with a first job in 2010 fails
  "under 22" with `estimatedAge: 32`, `ageBasis: "first_job"`.
- `first_job` basis with `employmentTruncated: true`: within a ceiling →
  `unverified` with `truncated: true` and `estimatedAge` set; floor met →
  `pass`; over a ceiling → decided.
- `years_since_graduation` with the default allowance, `max: 5`: graduated
  2021 → `pass`; 2020 → `near` (0.5); 2019 → `fail`. With `min: 2`: graduated
  2025 → `near`; graduates 2028 → `fail`. Unverified with no end year, on a
  grad-school-only profile and on a high-school-only profile. Future year and
  current year → 0 and pass a ceiling. `graduationYear` evidence carries the
  real year, including 2028.
- `years_of_experience`: the five rows of the section 4.5 table that concern
  it, plus: truncated with 48 months against `min: 3` → `pass`;
  `employmentTruncated: null` with a floor shortfall stays `fail`; no dated
  employment stays `unverified` with all-null evidence; both employment arrays
  present and empty with `employmentTruncated: false` stays `unverified`
  against both a floor and a ceiling; evidence carries both `months` and
  `years` (30 months → `years: 2.5`); `max: 5` with 72 months → `near` (0.5).
- Inside an `and` group beside a passing sibling, an unverified age keeps the
  group unverified; inside `not`, a passing age inverts to `fail`.
- `selectRowsNeedingCompanyFacts` regression: a row that fails an age
  requirement and has an unresolved `employer_definition` is not selected; a
  row that passes the age requirement is.

Edited tests: `sourcing-checklist-evaluator-v4.test.ts` (section 4.6),
`packages/contracts/test/sourcing-checklist.test.ts` and
`sourcing-workspace.test.ts` (section 4.8).

Unchanged and required green: `sourcing-signal-scorer.test.ts` (with its
vectors), `sourcing-checklist-evaluator.test.ts`,
`sourcing-checklist-rescore.test.ts`, `sourcing-run-scan.test.ts`,
`sourcing-chat-estimate.test.ts`, `sourcing-company-facts-selection.test.ts`,
`sourcing-checklist-judgement.test.ts`, `sourcing-safe-narrowing.test.ts`,
`scripts/database/sourcing-chat-prompt-schema-drift.test.ts`.

## 8. Migration, schema floor, prompt and compatibility

- **Migration:** none. Timestamp `20261004030000` is not used.
- **Schema floor:** does not move.
- **Chat JSON schema and prompt:** untouched. The one contracts edit is the
  graduation arm of `sourcingChecklistDefaultAllowance`, which the JSON schema
  never reads (section 4.8), so
  `scripts/database/sourcing-chat-prompt-schema-drift.test.ts` is unaffected
  and no schema-only prompt migration is needed.
- **Stored evidence:** already v4. T2 only fills keys T1 added. Rows written
  between T1 and T2 keep their unverified evidence (evaluations are
  immutable); a rescore or a later scan decides them.
- **Mixed versions during a deploy:** a scan page evaluated by the old worker
  leaves an age requirement unverified and a later page decides it. Both are
  valid v4 evidence. No hosted version is expected to carry these kinds yet
  (prompt v15's template does not teach them).
- **Provider, events, personal data:** no new call, event or stored field.
  `estimatedAge` is derived from data already in the saved profile.
- **Supabase stack:** not needed by any T2 validation command.

Known limitations to state in the pull request:

- A transfer student's graduation year is the first bachelor's entry's end
  year, which can be the transfer year.
- A master's-only profile whose first job follows the master's reads about two
  years young (first job minus 22).
- A profile with more than ten school entries is estimated from the ten kept.
- An unlabelled high school with an unrecognised name, on a profile with no
  labelled bachelor's, can anchor as a university entry (about four years
  old).
- A job recorded before age 16 raises the estimate to "16 at that job".

## 9. Parallel work: conflicts, dependencies, what siblings can rely on

Files T2 touches, and who else is likely to:

| File                                                                | T2 regions                             | Likely sibling edits                                                                       | Expected conflict and resolution                                                                                                                                         |
| ------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/application/src/sourcing-checklist-evaluator.ts`          | R1 (33-42), R2 (323-361), R3 (495-501) | T3: gender leaf, switch arm, maybe context; T4: `evaluateEmployerDefinitionRule` (204-279) | R3 conflicts with T3 (same seven lines): keep T2's two arms and T3's gender arm. R1 may conflict with any added import: keep all imports. R2 is T2's alone.              |
| `packages/application/src/sourcing-profile-facts.ts`                | P1 (78-90), P2 (appended)              | T4: possibly stint fields (211-339)                                                        | None expected. If T4 also appends at the end of the file, keep both blocks.                                                                                              |
| `packages/application/src/sourcing-signal-scorer.ts`                | import, 89-100, 134                    | None known                                                                                 | None expected                                                                                                                                                            |
| `packages/application/test/sourcing-checklist-evaluator-v4.test.ts` | 156, 277-278                           | T3 (158, 173-182, 278), T4 (200-245, 278)                                                  | Line 278 conflicts three ways. Final array after all three: each ticket's own index changed (`[0]` T2, `[2]` T3, `[3]` T4). Lines 156-158: delete each ticket's own row. |
| `packages/contracts/src/sourcing-checklist.ts`                      | 680-681, 726-730                       | T5: derived pool key list (89-91) and its schema refinement (145-165)                      | None: T5 is stacked on T2 and the regions are far apart                                                                                                                  |
| `packages/contracts/test/sourcing-checklist.test.ts`                | 1276, 1297                             | T5: derived-key cases                                                                      | None expected (T5 stacked)                                                                                                                                               |
| `packages/application/test/sourcing-workspace.test.ts`              | 1579                                   | T5: two-derived-filter cases                                                               | None expected (T5 stacked)                                                                                                                                               |
| `AGENTS.md`, `README.md`                                            | One new paragraph each                 | Every ticket                                                                               | Same insertion point. Keep every paragraph, in ticket order.                                                                                                             |
| New files (`sourcing-age-estimate*.ts`, three new tests)            | Whole file                             | T5 imports them                                                                            | None: T5 never creates or edits them                                                                                                                                     |

Dependencies:

- **On siblings:** none. T2 builds and tests on `main` alone.
- **T5 on T2 (hard).** T5 is implemented after this branch is pushed, branches
  from it and is stacked on it. T5 imports T2's exports; it does not copy the
  constants file.
- **T6 on T2:** the evidence semantics below.
- **T7 on T2:** how to phrase bounds, below.

### Exports siblings import (the one authoritative list)

| Export                                                                                                          | Module (`packages/application/src/`) | Signature                                                                                                                |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `sourcingAgeEstimateRules`                                                                                      | `sourcing-age-estimate-rules.ts`     | Frozen object, section 4.2. T5 reads `minimumAgeAtFirstJob` (16).                                                        |
| `estimateAge`                                                                                                   | `sourcing-age-estimate.ts`           | `(profile: SourcingReadProfile, asOf: PartialCalendarDate) => { age: number; basis: SourcingChecklistAgeBasis } \| null` |
| `graduationYear`                                                                                                | `sourcing-age-estimate.ts`           | `(profile: SourcingReadProfile) => number \| null`                                                                       |
| `earliestEmploymentStartYear`                                                                                   | `sourcing-age-estimate.ts`           | `(profile: SourcingReadProfile) => number \| null`                                                                       |
| `selectFirstDegreeEntry`, `classifySchoolEntry`, `calendarYearOf`, `SourcingSchoolLevel`, `SourcingAgeEstimate` | `sourcing-age-estimate.ts`           | Section 4.3                                                                                                              |
| `careerSpanMonths`                                                                                              | `sourcing-profile-facts.ts`          | `(stints: readonly SourcingEmployerStint[], asOf: PartialCalendarDate) => number \| null`                                |
| `readProfile`, `buildEmployerStints` (existing, unchanged)                                                      | `sourcing-profile-facts.ts`          | As on `main`                                                                                                             |
| `SourcingProfileSchoolEntry` (widened)                                                                          | `sourcing-profile-facts.ts`          | `{ name, degree, startDate, endDate }`                                                                                   |

These are the names and paths the T5 plan
(`pro-312-t5-safe-pool-narrowing.md`, its narrowing section and property test)
imports: `sourcingAgeEstimateRules` from `./sourcing-age-estimate-rules.ts`,
`estimateAge` from `./sourcing-age-estimate.ts`, and `careerSpanMonths`,
`buildEmployerStints` and `readProfile` from `./sourcing-profile-facts.ts`.
None is added to `packages/application/src/index.ts`; all consumers are inside
the package.

### What T5 can rely on

1. **Age invariant.** Whenever `estimateAge` is not null and the profile has a
   dated job, `estimatedAge ≥ asOfYear − earliestEmploymentStartYear + 16`.
   `careerSpanMonths / 12` is strictly less than
   `asOfYear − earliestEmploymentStartYear + 1` (month precision, and a stint's
   earliest start is never before the earliest dated entry), so
   `careerSpanYears < estimatedAge − 15`.
2. **Which decided ages can surface.** A leaf age requirement is Match or
   Near-miss only when `estimatedAge ≤ max + allowance / 2`. Inside an `and`
   group with an unverified sibling, any age with closeness above 0 keeps the
   group unverified, so the widest case is `estimatedAge < max + allowance`
   (or `≤ max` when the allowance is 0). With item 1:
   `careerSpanYears + 1 < max − 14 + allowance`, which T5's bound
   `max − 16 + allowance + 2` covers for every allowance.
3. **Which unverified ages can surface.** Only two: no dated anchor and no
   dated job (the career span is then null too), or a `first_job` estimate on
   truncated history that is within the ceiling (the read span is then below
   `max − 21`). A truncated profile that reads over the ceiling is a decided
   fail, never unverified.
4. **Graduation.** No invariant links graduation year to career span. T5
   derives nothing from a graduation requirement.
5. **Default allowances after T2.** Age 2/2, graduation 2/2, years of
   experience 1 under / 2 over.
6. The career span runs from the earliest dated stint start to the as-of
   date. Crustdata's `years_of_experience_raw` is a different figure.

### What T6 can rely on (evidence written per requirement)

| Kind                     | Keys set when decided                        | Keys set when unverified                                                               |
| ------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `estimated_age`          | `estimatedAge` (int), `ageBasis`             | All null (no estimate), or `estimatedAge`, `ageBasis`, `truncated: true` (lower bound) |
| `years_since_graduation` | `graduationYear` (int; may be in the future) | All null                                                                               |
| `years_of_experience`    | `years` (one decimal), `months` (exact)      | All null (no dated job), or `years`, `months`, `truncated: true` (lower bound)         |

Rows evaluated before T2 have `months` only for `years_of_experience` and
all-null evidence for the two new kinds. An `ageBasis` of `first_job` also
covers an estimate raised by the work-history floor. The Checklist card shows
a default graduation allowance of 2.

### What T7 should teach

Ages are whole years, so "under 22" is `max: 21` and "21-25" is
`min: 21, max: 25`; "graduated in the last 5 years" is `max: 5` and a current
student counts as 0; "worked for 3 years" is `years_of_experience` with
`min: 3`. Default tolerances: 2 years for age and graduation, 1 under / 2 over
for experience.

## 10. Documentation

Add each as its own paragraph. Do not edit T1's sentences; T7 reconciles them.

`AGENTS.md`: insert after the paragraph that ends "…first (see the Operations
runbook)." (line 2766 at the base) and before "Verify this boundary in the
code and `README.md`…":

> Estimated age, graduation recency and years of experience are code-checked
> now (T2, PRO-309), which supersedes the T1 sentence above for
> `estimated_age` and `years_since_graduation`; `inferred_gender` and the
> company stage and size fields are still unverified until their own tickets.
> `packages/application/src/sourcing-age-estimate.ts` is the one pure reading,
> with `asOf` injected: a person's first-degree school entry (a degree text
> that reads as a bachelor's, or, when none does, an entry with no degree text
> dated before every postgraduate entry) gives a birth year of start year
> minus 18, else end year minus 22; failing that a high-school entry's end
> year minus 18; failing that the earliest job's start year minus 22. A
> master's-only profile never uses the master's as the undergraduate anchor,
> and no estimate implies the person was under 16 at their earliest recorded
> job. `graduationYear` is that same first-degree entry's end year; a current
> or future year counts as zero years since graduation, and the default
> graduation allowance is now 2 years, because at whole-year precision 1 year
> never produced a Near-miss. No dated school or job leaves the requirement
> unverified, and an empty job history is never read as zero years.
> `years_of_experience` writes `years` beside `months`, and when
> `collectionEvidence.employmentTruncated` is true the read span is a lower
> bound: it can prove a floor met or a ceiling exceeded and is otherwise
> unverified. The evidence keys are `estimatedAge`, `ageBasis`,
> `graduationYear` and `years`. `careerSpanMonths` now lives in
> `sourcing-profile-facts.ts`, shared with the signal scorer, whose output is
> unchanged. No JSON-schema, prompt, migration or schema-floor change; nothing
> here reaches the AI judge or a provider. The fixed ages live in
> `sourcing-age-estimate-rules.ts`.

`README.md`: insert after the paragraph that ends "See `AGENTS.md`'s own
Sourcing section for the full detail." (line 1568 at the base):

> Estimated age, graduation recency and years of experience are checked in
> code (PRO-309). Age is estimated from the first degree (start year minus 18,
> else end year minus 22), else a high-school end year minus 18, else the
> first job's start year minus 22, and is never younger than 16 at the
> earliest recorded job; a master's-only profile does not use the master's as
> the undergraduate anchor. Graduation recency reads the same first-degree
> entry's end year, with a default tolerance of 2 years. A profile with no
> usable date is unverified, and years of experience read from truncated job
> history count only as a lower bound. Gender and company stage and size are
> still unverified until their tickets land.

`docs/PRD.md`, `docs/plans/smart-sourcing-search.md` and the project plan file
are T7's.

## 11. Validation commands

None of these needs the local Supabase stack.

| Scope      | Command                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Narrow     | `pnpm --filter @provena/application exec vitest run test/sourcing-profile-facts.test.ts test/sourcing-age-estimate.test.ts test/sourcing-checklist-evaluator-age.test.ts test/sourcing-checklist-evaluator-v4.test.ts test/sourcing-workspace.test.ts` |
| Contracts  | `pnpm --filter @provena/contracts exec vitest run test/sourcing-checklist.test.ts`                                                                                                                                                                     |
| Drift      | `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                                                                                                                                      |
| Regression | `pnpm --filter @provena/application exec vitest run test/sourcing-signal-scorer.test.ts test/sourcing-checklist-evaluator.test.ts test/sourcing-safe-narrowing.test.ts`                                                                                |
| Package    | `pnpm --filter @provena/application typecheck` and `pnpm --filter @provena/application test`                                                                                                                                                           |
| Docs       | `pnpm exec prettier --check AGENTS.md README.md docs/plans/people-company-attributes` and `git diff --check`                                                                                                                                           |
| Repository | `pnpm check`                                                                                                                                                                                                                                           |
| Remote     | `CI` and `Database` workflows on the pull request (the browser smoke exercises the evaluator through `sourcing-fixture.ts`)                                                                                                                            |

Not run locally and not required: `pnpm test:e2e`, `pnpm check:database:core`,
`pnpm check:foundation` (no UI, database or workflow change).

## 12. Risks and rollback

| Risk                                                                                                   | Mitigation                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Degree free text is messy; a real bachelor's goes unrecognised and the estimate falls to the first job | Closed, documented token lists with a table-driven test; the fallback is still an estimate, not a wrong pass; lists are one-line edits       |
| An age estimate is a hard requirement, so a wrong estimate hides a real match                          | The 2-year allowance gives a Near-miss at one year out; the basis is in the evidence for T6 to show; the limitations are listed in section 8 |
| The work-history floor makes a teenage job raise the estimate                                          | Bounded: the birth year moves only to the floor (a job at 15 costs one year)                                                                 |
| Three-way conflict on T1's test and the switch arm                                                     | Resolution rules in section 9                                                                                                                |
| The graduation default change is mistaken for a schema change in review                                | It is its own commit, with the evidence in section 4.8 and the drift test in its validation                                                  |

Rollback: revert the pull request. Evidence written with the new keys stays
readable (v4 is unchanged), no data needs repair, the requirements return to
unverified and the graduation default returns to 1. T5 is stacked on this
branch and must be reverted first.

## 13. Resolved decisions

| ID  | Question                                                                                           | Decision                                                                                                                                                               | Date       |
| --- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Q1  | Raise the age estimate so nobody is under 16 at their earliest recorded job?                       | Yes. The work-history floor is part of `estimateAge` (section 4.3).                                                                                                    | 2026-10-03 |
| Q2  | Should unknown truncation (`employmentTruncated` null) count as truncated for years of experience? | No. Only `employmentTruncated === true`.                                                                                                                               | 2026-10-03 |
| Q3  | Should a known-empty employment history read as zero years of experience?                          | No. It stays unverified.                                                                                                                                               | 2026-10-03 |
| Q4  | Change the default graduation allowance, which at 1 year never yields a Near-miss?                 | Yes, to 2, inside T2 as its own commit and step. Verified to touch neither the JSON schema, the drift test, a golden vector nor a stored spec's meaning (section 4.8). | 2026-10-03 |
| Q5  | What does T5 derive from a graduation requirement?                                                 | Nothing. T5's age bound is `max − 16 + allowance + 2` and relies on the Q1 floor.                                                                                      | 2026-10-03 |
| Q6  | How is a still-enrolled student (current or future graduation year) read?                          | As 0 years since graduation: passes a ceiling, fails a floor.                                                                                                          | 2026-10-03 |
| X1  | How does T5 get T2's exports while both are in flight?                                             | T5 is implemented after T2's branch is pushed, branches from it and is stacked on it, importing the exports listed in section 9.                                       | 2026-10-03 |

## 14. Handoff

The implementer reports: the pull request link, the pushed branch name and
head SHA (T5's base), the output of the commands in section 11, the final line
numbers of regions R1-R3 if they moved, and any token added to or removed from
the classification lists.

## Progress log

| Date       | SHA         | Change or evidence                                                                                        | Next step                   |
| ---------- | ----------- | --------------------------------------------------------------------------------------------------------- | --------------------------- |
| 2026-10-03 | `099980aa7` | Plan written; baseline evaluator and scorer tests pass (50).                                              | Owner rulings               |
| 2026-10-03 | `099980aa7` | Owner accepted Q1-Q6 and the stacking rule; Q4 verified schema-neutral and folded in; plan made `Active`. | Implement, then push for T5 |
