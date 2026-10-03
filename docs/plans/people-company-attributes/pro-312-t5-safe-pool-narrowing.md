# PRO-312 (T5): pool narrowing from an age ceiling, and why not from graduation

| Field                    | Value                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                                                              |
| Owner                    | Shivam Suri (implementer: one agent, own worktree)                                                                  |
| Tracking                 | [PRO-312](https://linear.app/provena-os/issue/PRO-312), project P-PRO-15                                            |
| Target                   | Sourcing Search: People & Company Attributes                                                                        |
| Branch                   | `feat/pro-312-t5-safe-pool-narrowing`, cut from T2's pushed branch `feat/pro-309-t2-age-graduation-evaluation`      |
| Pull request base        | T2's pull request (stacked). Retarget to `main` after T2 merges                                                     |
| Verified repository base | `099980aa7335940483eb0fe81f15852c7ef727af` for every line reference; record T2's branch head when the branch is cut |
| Last verified            | 2026-10-03                                                                                                          |
| Review cadence           | Re-verify section 4.0 against T2's branch before coding, and after any T2 force-update                              |

Sibling plans this one depends on:
[T2](./pro-309-t2-age-graduation-evaluation.md) (sections 4.2, 4.3, 4.5, 9)
and [T6](./pro-313-t6-sourcing-tab-ui.md) (D6, the ownership split).

## 0. Narrowing mode: settled

**Mode A, "ceiling or missing" (owner, 2026-10-03, after probe P3 passed
exactly).** The derived ceiling is sent as
`or[ years_of_experience_raw =< N, years_of_experience_raw is_null ]`, so a
person with no provider figure stays in the pool. Sections 3.4 and 3.6 hold
the evidence. Everything from section 4 on describes this mode only.

Rejected, for the record:

- **B, derive nothing.** Not needed once P3 proved the or-missing shape. It
  remains the rollback position (section 11).
- **C, a plain ceiling with a documented exception.** It drops about 11% of a
  title pool (probe P1), people whose age is often still estimable, and would
  have needed an ADR 0010 amendment.

## 1. Outcome

A checklist with an age ceiling ("under 26") sends a loose
years-of-experience ceiling to Crustdata, so the scan does not page through
people whose listed career is far too long to fit. The ceiling is derived in
code, shown as a "Safe narrowing" chip with no remove control, re-derived on
every save, and refused by the compiler when stale. A person with no recorded
experience figure stays in the pool. Graduation recency does not narrow the
pool.

### Acceptance criteria

1. `estimated_age.max` reached through the top level or an `and` group derives
   one `years_of_experience` pool filter with
   `max = ruleMax − 16 + allowance + 2`, clamped as in section 4.2.
2. A minimum-only age rule, an age rule inside `or` / `not`,
   `years_since_graduation`, `inferred_gender` and company stage or size
   derive nothing.
3. The ceiling does not depend on which pool fields the checklist uses (no
   pool guard; section 12, Q6).
4. Property test against T2's evaluator: for generated profiles and specs,
   every row banded Match or Near-miss whose age is estimable has
   `careerSpanMonths / 12 + 1 ≤ derived max`. The test fails if it is vacuous.
5. A stale derived `years_of_experience` filter is refused as `invalid_spec`.
   A version stored before this change (age ceiling, no derived filter) still
   compiles, unnarrowed.
6. The chip reads "Up to N years of experience, or none recorded" with the
   existing Safe narrowing badge and no remove control.
7. No prompt row, migration, schema floor or model-facing schema changes.
8. The derived ceiling compiles to exactly
   `{ op: "or", conditions: [ { field: "years_of_experience_raw", type: "=<", value: N }, { field: "years_of_experience_raw", type: "is_null", value: null } ] }`
   directly under the root `and`, the shape probe P3 proved on 2026-10-03. An
   authored legacy `years_of_experience` filter still compiles to a single
   leaf.

### Ticket statements that were wrong or stale, and how each was settled

| Ticket statement                                                                  | Finding and ruling                                                                                                                                                                                                                                                      |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "without ever excluding someone the evaluator would band Match or Near-miss"      | Not true of the written formulas (section 3). True for age with T2's work-history floor and the extra margin. Not achievable for graduation, which therefore derives nothing.                                                                                           |
| `estimated_age.max → years_of_experience ≤ max − 16 + allowance`                  | Needs `+ 1` to be safe at every allowance (a month-precise span against a year-precise age; T2 section 9 item 3). Ruled: `+ 2`, the required year plus one year of slack for the provider's figure.                                                                     |
| `years_since_graduation.max → years_of_experience ≤ max + allowance + 4`          | Unsound: a graduation year is a fact with no link to career length, and `+ 4` drops an ordinary graduate who lists a job from two years before university. Ruled: derive nothing. The Linear ticket's scope and acceptance lines for graduation are superseded by this. |
| "Multiple contributions intersect to the widest safe bound"                       | The code takes the smallest ceiling. Each contribution is individually necessary for Match or Near-miss, so the intersection is safe. Same as S4 today (`sourcing-safe-narrowing.ts:187-200`).                                                                          |
| "the derived-only key list accepts the second field" (implying a schema change)   | Zod only. The strict JSON schema's pool-field enum is `sourcingChecklistPoolFieldKeys` (`sourcing-checklist.ts:1326`), which a derived key was never in. No prompt row from T5; the reserved `20261004010000` timestamp is released and T7's teaching prompt stays v16. |
| "Property test … on an age/graduation requirement"                                | Runs against T2's evaluator, on age only. Graduation is covered by a test that it derives nothing.                                                                                                                                                                      |
| "Why deliberately loose: `years_of_experience_raw` is not our career-span figure" | Correct, and the repository had no evidence of what that figure is or how a `=<` filter treats a person with none. Three probes settled it (sections 3.4, 3.6): the figure never exceeds ours, a range filter drops people with none, and an `is_null` leaf keeps them. |
| Outcome: "does not scan the whole SDR pool to find a few people"                  | Overstated. A safe bound is anchored on age 16, so "under 22" becomes "at most 9 years of experience". Measured on a 27,551-person SDR pool: 21,221 remain, a 23% reduction (section 3.5). Say so in the pull request.                                                  |
| T7's Linear title says "Chat prompt v15"                                          | Stale: T1 shipped v15. T7 ships v16 (unchanged by this ticket).                                                                                                                                                                                                         |

## 2. Current state (verified at `099980aa7`)

T2 does not edit any file T5 edits, except possibly
`packages/contracts/src/sourcing-checklist.ts` lines 726-730 (the graduation
default allowance), which is far from T5's region. Line references below are
therefore valid on T2's branch for T5's files; re-check them when the branch
is cut.

| Claim                                                                                                                                                                                                                                      | Source                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One derived-only pool key, `current_role_tenure_months`. A derived filter may use only that list; a non-derived filter only `sourcingChecklistPoolFieldKeys`.                                                                              | `packages/contracts/src/sourcing-checklist.ts:89-91`, `:149-171`                                                                                                                           |
| `years_of_experience` is **not** a checklist pool field today, so no stored checklist version carries it as an authored filter. Legacy specs may, and are untouched (they use `sourcingSearchFilterSchema`).                               | `sourcing-checklist.ts:63-77`; contract test `packages/contracts/test/sourcing-checklist.test.ts:311-327`                                                                                  |
| The model-facing schema lists only the pool keys and has no `derived` property. `estimate_checklist` reuses the same `$defs`. The drift test compares the prompt row with `sourcingChecklistSpecJsonSchema` and nothing else.              | `sourcing-checklist.ts:1321-1352`; `sourcing-chat-tools.ts:545-559`; `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                          |
| Catalog row: `years_of_experience`, person scope, `range`, bounds 0-60, include only, `=<` / `=>`, provider path `years_of_experience_raw`.                                                                                                | `packages/contracts/src/sourcing-field-catalog.ts:463-473`                                                                                                                                 |
| `deriveSafeNarrowing` strips every derived filter, walks top level and `and` groups only, widens by the requirement's effective allowance, and appends at most one derived filter.                                                         | `packages/application/src/sourcing-safe-narrowing.ts:74-126`, `:128-136`, `:160-221`                                                                                                       |
| `checklistDerivedFilterIsFresh` uses `find`, so it compares one stored derived filter with one fresh one. No stored derived filter compiles unnarrowed.                                                                                    | `packages/application/src/sourcing-search-compiler.ts:108-146`, `:415-423`                                                                                                                 |
| A `range` filter compiles to a person-scope leaf placed before the employment groups; a `range` chip has format `"range"` and `derived` is read off the filter generically.                                                                | `sourcing-search-compiler.ts:260-269`, `:447-448`, `:500-531`, `:555-560`                                                                                                                  |
| Callers of `deriveSafeNarrowing`: the chat turn's spec check, `estimate_checklist`, and `withFreshSafeNarrowing` on the two human save paths (chip removal, tuning). All are field-agnostic.                                               | `sourcing-chat-turn.ts:1024-1026`; `sourcing-chat-tools.ts:1176-1178`; `sourcing-workspace.ts:851-853`, `:1323-1325`, `:1699-1701`                                                         |
| `removeSourcingSearchChip` refuses any chip whose filter is derived, by `(field, mode)`. Field-agnostic.                                                                                                                                   | `sourcing-workspace.ts:941-953`                                                                                                                                                            |
| Run, Find N more and the scan worker compile the **stored** spec; none re-derives. `pool_changed` compares the compiled query byte for byte.                                                                                               | `apps/web/src/features/roles/sourcing-actions.ts:915`, `:1149`; `packages/application/src/sourcing-run-scan.ts:378`                                                                        |
| The Checklist card renders **every** derived chip as a current-role start date. A derived `years_of_experience` chip with `max: 9` would read "Current role started after {nine months ago}".                                              | `apps/web/src/features/roles/components/sourcing/sourcing-checklist.tsx:121-145`, `:161-163`                                                                                               |
| Evaluator: a near status needs closeness ≥ 0.5; an `and` group with an unverified operand is unverified unless some operand is exactly 0; one unverified requirement beside passes is a Near-miss.                                         | `packages/application/src/sourcing-checklist-evaluator.ts:112-129`, `:443-476`, `:511-518`, `:584-603`                                                                                     |
| `years_of_experience_raw` is a filter-only field on Person Search (not returned on search rows). Person Enrich returns `experience.years_of_experience_raw` and `experience.months_of_experience_raw`. `is_null` is a documented operator. | Deleted A5 evidence, readable with `git show 29ff025d^1:docs/plans/sourcing-quality-improvement.md` (lines 80-104) and `…/a5-crustdata-sourcing/evidence/a5-21/person-enrich-account.json` |
| Nothing in the repository says how the provider computes that figure, whether it is floored, or what a range filter does with a missing value.                                                                                             | Searched `docs/`, fixtures, adapters and history; `docs/INTEGRATION_API_READINESS.md:434` only says the field is searchable                                                                |
| ADR 0010 is Accepted and states that the pool filter "stays a safe superset of everything the evaluator would band Match or Near-miss".                                                                                                    | `docs/adr/0010-checklist-sourcing-engine.md:91-94`                                                                                                                                         |
| Baseline: `test/sourcing-safe-narrowing.test.ts` and `test/sourcing-search-compiler.test.ts` pass (49 tests) on Node 24.19.0.                                                                                                              | Run 2026-10-03                                                                                                                                                                             |

## 3. Recall-safety analysis

Notation. `Y` is the as-of year, `A` the estimated age, `J` the calendar year
of the earliest dated job, `S = careerSpanMonths / 12` our own career span in
years, `M` the rule's `max`, `a` the requirement's effective `allowance.max`
(0 when null).

### 3.1 Three separate gaps

**Gap 1: our estimate against our own career span.** The ticket's three age
rules anchor on a school entry first. Nothing ties that entry to the first
job, so without a floor `S` is unbounded for a given `A`:

| Person (as of 2026)                                           | Estimate without the floor | `S`  | "Under 26" (`M` 25, `a` 2), ticket bound `25 − 16 + 2 = 11` |
| ------------------------------------------------------------- | -------------------------- | ---- | ----------------------------------------------------------- |
| Bachelor's 2019-2023, internship 2021, SDR since 2023         | 25, Match                  | 5.3  | Kept                                                        |
| First job 2005, bachelor's 2020-2024 (mature student)         | 24, Match                  | 21.6 | **Dropped while the evaluator says Match**                  |
| Enlisted 2014, bachelor's 2020-2024 (veteran)                 | 24, Match                  | 12.3 | **Dropped while the evaluator says Match**                  |
| Lifeguard job 2017, high school to 2020, bachelor's 2020-2024 | 24, Match                  | 9.3  | Kept                                                        |
| No school dates, first job 2022                               | 26, Near-miss              | 4.8  | Kept                                                        |

In the two dropped rows the estimate is the thing that is wrong (the people
are about 39 and 30). T2 ships a work-history floor (T2 section 4.3 step 2,
decision D5; approved): no estimate may imply an age under 16 in the year of
the earliest dated job. With it the two rows read 37 and 28, fail "under 26",
and the evaluator and the pool agree.

**With the floor, the age bound is provable against our own data.** T2's
invariant (T2 section 9 item 2): whenever the age is estimable and a job is
dated, `A ≥ Y − J + 16`, and `S < Y − J + 1`, so `S < A − 15`.

- A decided age leaf that does not fail outright has closeness above 0, so
  `A ≤ M` when `a = 0` and `A ≤ M + a − 1` otherwise. (Closeness ≥ 0.5 gives
  the tighter `A ≤ M + a/2`, but an `and` group with an unverified sibling is
  itself unverified and can still be a Near-miss while the age leaf sits
  anywhere above 0. This is why the bound widens by the full allowance, as S4
  does.)
- Therefore `S < M + max(a − 1, 0) − 15`, and with
  `bound = M − 16 + a + 2`: `bound − S > 1` for every allowance.
- An age that is unverified because history is truncated and the estimate
  came from the first job (T2 section 9 item 4) has a read span below
  `M − 21`, also inside the bound.

So every Match or Near-miss with an estimable age has our own span more than
one year inside the derived ceiling. That year is the slack left for the
provider's figure: the bound holds for the provider too whenever its whole-year
figure is at most `floor(S) + 1`. Probe P2 tests exactly that.

**Graduation has no such invariant, and cannot be given one.** A graduation
year is a fact about a degree, not an estimate that a floor can correct:

| Person (as of 2026)                                | Years since graduation | `S`  | "Graduated in the last 5 years" (`max` 5, allowance 1)           |
| -------------------------------------------------- | ---------------------- | ---- | ---------------------------------------------------------------- |
| Cashier job 2015, bachelor's 2018-2022             | 4, Match               | 11.3 | Ticket bound `5 + 1 + 4 = 10`: **dropped, a true match**         |
| Working since 2010, part-time bachelor's 2019-2023 | 3, Match               | 16.5 | Dropped under `+ 4` and under any plausible constant: true match |

No finite experience ceiling is a superset, so graduation derives nothing.

**Gap 2: our career span against the provider's figure.** The filter runs on
`years_of_experience_raw`, which the evaluator never sees (Person Search does
not return it). Unknowns, each of which can make the provider's number larger
than ours: whether concurrent roles are summed rather than merged; whether it
is floored, rounded or raised; that it is computed over the full history while
ours is read from at most twenty entries per array. A fixed slack absorbs
rounding, not a different definition. S4's tenure bound was exact because it
filters on the same `start_date` the evaluator reads; this one is an empirical
claim. Probe P2 has since settled it (section 3.4): the provider's figure is
a floored count of employed months with overlaps merged and gaps excluded, and
was never above ours.

**Gap 3: people with no figure.** A range filter very likely drops a person
whose `years_of_experience_raw` is missing. Two populations:

- No employment entry at all (a student). Reachable only when the pool has no
  title, seniority or function condition.
- Employment entries without dates. The age may still be estimable from a
  school entry.

Probe P1 measured both (11% of a title pool, 44% of a location-only pool) and
probe P3 proved that an `is_null` leaf beside the ceiling keeps them (section
3.6). That closes this gap for the experience ceiling.

The existing tenure bound has the same hole (a current role with no start
date is unverified, a possible Near-miss, and is dropped by a `start_date`
filter); S4 did not document it.

### 3.2 Rulings (owner, 2026-10-03)

1. `estimated_age.max` derives `years_of_experience ≤ M − 16 + a + 2`.
2. T2 ships the work-history floor the proof rests on.
3. `years_since_graduation` derives nothing. ADR 0010 is not amended.
4. The ceiling is sent as "at most N, or no figure" (mode A, section 0).
5. No pool guard. It was first kept (Q6) because people with no figure might
   be dropped; the `is_null` leaf now keeps them, so the guard protects
   nobody (section 12).
6. Stated limits, in the module comment and `AGENTS.md`: the provider's figure
   is not ours (it was at most ours on every probed profile); a person whose
   age cannot be estimated is outside the guarantee.

Recall cost: none against our own evaluation for anyone with an estimable
age, and none from a missing provider figure.

### 3.3 Rejected alternatives (record only; none is to be built)

| Alternative                                                           | Why rejected                                                                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Graduation narrows as a documented exception (`max + allowance + 8`)  | Drops people who literally meet the requirement (mature and part-time graduates, veterans) and would need an ADR 0010 amendment. A contribution can be added later at no cost (section 11). |
| Ticket as written (`− 16`, `+ 4`, no floor, no margin, no pool guard) | Off by one year at small allowances, drops ordinary graduates, drops evaluator Matches whose work history contradicts the estimate, and loses students in location-only pools.              |
| Age narrowing without T2's floor                                      | Breaks the superset rule for anyone who worked before their degree. Moot: the floor is approved.                                                                                            |
| Derive nothing at all (mode B)                                        | No recall cost and no gain. Not needed once probe P3 proved the or-missing shape; kept as the rollback position.                                                                            |
| Plain ceiling with no `is_null` leaf (mode C)                         | Drops about 11% of a title pool (probe P1) and would need an ADR 0010 amendment.                                                                                                            |

### 3.4 Provider probes (authorised; run by the coordinator, not the implementer)

Both read-only. No personal data is recorded: counts and differences only.
Results go in the progress log and the pull request. The implementer does not
call Crustdata.

**P1, missing values (about 0.2 credit).** Six Person Search calls at
`limit: 1`, reading `total_count` only. For pool T (current title "Sales
Development Representative", country United States) and pool L (one mid-sized
city, no other condition), record three counts each:

| Count | Query                                        |
| ----- | -------------------------------------------- |
| `c0`  | The pool alone                               |
| `c1`  | The pool and `years_of_experience_raw =< 60` |
| `c2`  | The pool and `years_of_experience_raw => 0`  |

`missing = (c0 − c2) / c0` is the share of the pool with no figure that a
range filter drops.

| P1 result                              | Action                                                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Pool T `missing` ≤ 2%                  | Proceed. The pool guard stays whatever pool L shows.                                                                           |
| Pool T `missing` > 2%                  | Raise with the owner before merge, with both pools' counts. Do not merge until answered.                                       |
| Pool L `missing` (any value)           | Informational: record it. If both pools show 0, note in the pull request that the pool guard is a candidate for later removal. |
| `c1 < c2` by more than a rounding blip | Record it (people with a figure above 60). No action.                                                                          |

**P2, definition (about 10 credits).** Person Enrich on ten profiles, chosen
so that at least three have overlapping roles and at least two have a history
of ten or more roles. For each, compute our `careerSpanMonths` from the same
response through the run normalizer's reading, and record
`d = years_of_experience_raw − floor(careerSpanMonths / 12)`, whether roles
overlap, and whether the history exceeds twenty entries in either array. Also
record whether `years_of_experience_raw = floor(months_of_experience_raw / 12)`.

| P2 result                                                                        | Action                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `d ≤ 1` on all ten                                                               | The margin stays 2. Merge may proceed (subject to P1).                                                                                                                         |
| `d ≥ 2` on any profile, and every such profile has overlapping roles             | The provider sums concurrent roles: no fixed margin is safe. Do not merge the derivation. Raise with the owner; the default outcome is "derive nothing" (the last row of 3.3). |
| `d ≥ 2` on any profile that has no overlapping roles and no more than 20 entries | Unexplained definition. Raise with the owner with the ten differences. Do not merge until answered.                                                                            |
| `d ≥ 2` only on profiles with more than 20 entries in an array                   | Our read is truncated there, not the provider's definition. The margin stays 2; record it.                                                                                     |

#### Results (run by the coordinator, 2026-10-03; 0.75 credits; nothing written to disk)

P1. `total_count_relation` was null on all six calls.

| Pool                               | `c0` alone | `c1` (`=< 60`) | `c2` (`=> 0`) | `missing` |
| ---------------------------------- | ---------- | -------------- | ------------- | --------- |
| T: SDR title, United States        | 27,551     | 24,517         | 24,517        | 11.0%     |
| L: one mid-sized US city, no title | 144,446    | 80,473         | 80,469        | 44.3%     |

P2. The account is denied `years_of_experience_raw` as a response field, so
the probe departed from the specification above: it pinned the filter to one
year at a time (3, 8, 15, 25) and read the returned employment dates, on
twelve profiles rather than ten. `= 8` and the range `[8, 9)` both returned
3,068, so the figure is a whole number of years. `d` per profile: −1, 0, 0, 0,
0, −1, −2, −1, −6, 0, 0, 0. All twelve fit
`floor(months employed, overlaps merged and gaps excluded, / 12)`; summing
role durations is ruled out. Not observed: `months_of_experience_raw`, a
history over twenty entries, undated entries.

#### What the decision tables said, and what was decided

| Table row that applied                     | Outcome                                                                                                                                                                                 |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1, "Pool T `missing` > 2%" (11.0%)        | Raised with the owner. Decided: mode A, the or-missing shape (section 0), confirmed by probe P3 below.                                                                                  |
| P1, "Pool L `missing` (any value)" (44.3%) | Recorded. A plain ceiling would have needed the pool guard; with the `is_null` leaf the guard protects nobody and is removed (section 12, Q6).                                          |
| P1, "`c1 < c2`"                            | Did not apply: equal in pool T; in pool L `c1` is four higher than `c2`, which is count drift between calls (0.005%). 0.1% is the drift tolerance for later probes.                     |
| P2, "`d ≤ 1` on all" (largest `d` is 0)    | **The margin stays 2.** The provider's figure is a merged, gap-excluding, floored count, so it is at most `floor(S)`. The proof's condition (`≤ floor(S) + 1`) holds with a year spare. |
| P2 rows for `d ≥ 2`                        | Did not apply.                                                                                                                                                                          |

P2 leaves two things unobserved: a history longer than the twenty entries we
read (ours would then be the lower figure), and undated entries. Neither
changes the outcome: the first is a truncation of our read that T2 already
treats as a lower bound, and an undated entry cannot add to a dated count.

### 3.5 What the narrowing is worth

| Request          | `M`, `a` | Derived ceiling |
| ---------------- | -------- | --------------- |
| Under 22         | 21, 2    | 9 years         |
| 21-25            | 25, 2    | 13 years        |
| Under 30         | 29, 2    | 17 years        |
| Under 26, strict | 25, 0    | 11 years        |

Measured on 2026-10-03 (probe P3) for the "under 22" ceiling of 9 years, on
the SDR title pool in the United States:

| Query                                                | People | Share of the pool |
| ---------------------------------------------------- | ------ | ----------------- |
| The pool alone                                       | 27,551 | 100%              |
| The pool with the derived node (`=< 9` or no figure) | 21,221 | 77.0%             |
| For comparison, a plain `=< 9` (not what is sent)    | 18,187 | 66.0%             |

So this search scans 23% fewer people, 6,330 of them, and keeps the 3,034 with
no figure. A junior title pool is mostly inside nine years already; a mixed
pool (account executives, engineers) loses more of its senior half. The
estimate tool's pool count shows the actual effect per search.

### 3.6 Keeping people with no figure: the proven shape

**The shape.** One node, in the person-scope position directly under the root
`and`, beside the pool leaves:

```json
{
  "op": "or",
  "conditions": [
    { "field": "years_of_experience_raw", "type": "=<", "value": 13 },
    { "field": "years_of_experience_raw", "type": "is_null", "value": null }
  ]
}
```

**Why it restores the superset rule.** A person with a figure is covered by
the proof and by P2 (the provider's figure is at most `floor(S)`). A person
with no figure passes the `is_null` leaf. Nobody else exists.

**What was known before the probe.** `=<` on this field and an `or` group
under the root were already proven (catalog row and golden vectors; title
families ran live in the S7 canary). `is_null` with `value: null` is a
documented operator (`docs/INTEGRATION_API_READINESS.md:396-406`) and was
accepted on this account on 2026-09-11 for
`experience.employment_details.current.title`, where the deleted A5 lane used
it to mean "no current employment entry", that is, an absent parent
(`git show 29ff025d^1:docs/plans/a5-crustdata-sourcing/canary-and-activation.md`).
A negated range is not expressible: the compiled tree has only `and` / `or`.
The Crust adapter forwards the filter tree unvalidated
(`professional-search-contract.ts:96-98`), so the adapter does not change.

**Probe P3 (coordinator, 2026-10-03; 0.15 credit; `total_count_relation` null
on every call).** Pool T as in P1. The shape was accepted on the first attempt.

| Call | Added root condition      | Expected       | Observed       |
| ---- | ------------------------- | -------------- | -------------- |
| 0    | None (pool alone, re-run) | 27,551         | 27,551         |
| 1    | `or[ =< 60, is_null ]`    | 27,551         | 27,551 (exact) |
| 2    | `is_null` alone           | 3,034          | 3,034 (exact)  |
| 3    | `=< 9` alone              | Record         | 18,187         |
| 4    | `or[ =< 9, is_null ]`     | 18,187 + 3,034 | 21,221 (exact) |

On this pool the range leaf and the `is_null` leaf are exact complements, and
the `or` group is their exact union. Total probe spend for P1-P3: 0.90 credit.

**Probe P4, the one remaining confirmation (coordinator; one call at
`limit: 1`, about 0.03 credit; gates the merge, not the build).** P3 ran on a
title pool, where everyone has an employment entry. Removing the pool guard
also relies on `is_null` matching a person with no employment entry at all.
The A5 evidence above says an absent parent matches; P4 checks it on this
field.

| P4: pool L (as in P1, `c0` = 144,446) with `or[ =< 60, is_null ]`   | Action                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Within 0.1% of the pool-alone count (re-run it in the same sitting) | Confirmed. Merge may proceed.                                                                                                                                                                                                                              |
| Short by more than 0.1%, or refused                                 | Restore the pool guard before merge: in `deriveSafeNarrowing`, keep the experience ceiling only if some non-derived filter has `mode === "include"` and a catalog row whose `scope` is not `"person"`; add its two edge-case tests; say so in `AGENTS.md`. |

**What the shape changes, and what it does not.**

| Concern                         | Effect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stored spec                     | None. The derived filter is `{ field: "years_of_experience", mode: "include", min: null, max: N, derived }`. The `is_null` leaf is never stored; it is how a derived filter on this catalog row compiles.                                                                                                                                                                                                                                                                                |
| Compiled query                  | The person-scope position holds the two-leaf `or` group, `=<` leaf first, `is_null` leaf second. A legacy spec's authored `years_of_experience` filter compiles to a single leaf as today.                                                                                                                                                                                                                                                                                               |
| Golden vectors                  | T5's new cases carry the group exactly as written above. Existing vectors are byte-identical: none has a derived range filter.                                                                                                                                                                                                                                                                                                                                                           |
| Compiler tests' invariants      | `assertNoForbiddenSyntax` (no `all_of`, no pipe) and "every negative directly under the root" (`(!)`, `not_in`, `geo_exclude`) are unaffected by an `is_null` leaf inside an `or`.                                                                                                                                                                                                                                                                                                       |
| Chip                            | Same data (a `range` chip, `derived: true`, `max: N`). The text says what is kept: "Up to N years of experience, or none recorded".                                                                                                                                                                                                                                                                                                                                                      |
| `checklistDerivedFilterIsFresh` | Compares stored filters with a fresh derivation (field, mode, min, max, requirement ids). The `or` group is not stored, so it plays no part: a stored ceiling is fresh or stale exactly as it would be without the `is_null` leaf.                                                                                                                                                                                                                                                       |
| Continuation `pool_changed`     | The comparison is over the compiled query, so it includes the `or` group on both sides: the scanned run's stored query and the posted version's query come from the same compiler. No lineage scanned before T5 has the group, and a version saved before T5 has no derived experience filter, so nothing already scanned changes. Changing the shape after release would make every lineage with an age ceiling refuse Find N more, which is why it was fixed before the first release. |
| Estimate and preview equality   | Unaffected: `sourcingCompiledFiltersEqual` compares leaf values through `JSON.stringify`, which handles `null`.                                                                                                                                                                                                                                                                                                                                                                          |
| Existing tenure-derived filter  | Not changed here. It has the same missing-value hole on `current.start_date` (section 3.1, gap 3); follow-up F4.                                                                                                                                                                                                                                                                                                                                                                         |

## 4. Design

### 4.0 Symbols T5 imports from T2 (the only place they are named)

| Symbol                                                                                                  | Module (T2 creates or edits it)                           | Used by T5 in                                                                  |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `sourcingAgeEstimateRules` (reads `.minimumAgeAtFirstJob`, which is 16)                                 | `packages/application/src/sourcing-age-estimate-rules.ts` | `src/sourcing-safe-narrowing.ts` (the one production import) and its unit test |
| `estimateAge(profile: SourcingReadProfile, asOf: PartialCalendarDate): SourcingAgeEstimate \| null`     | `packages/application/src/sourcing-age-estimate.ts`       | `test/sourcing-safe-narrowing.property.test.ts`                                |
| `careerSpanMonths(stints: readonly SourcingEmployerStint[], asOf: PartialCalendarDate): number \| null` | `packages/application/src/sourcing-profile-facts.ts`      | `test/sourcing-safe-narrowing.property.test.ts`                                |

Already on `main` and unchanged by T2: `readProfile`, `buildEmployerStints`
(`sourcing-profile-facts.ts`), `evaluateSourcingChecklist`
(`sourcing-checklist-evaluator.ts`). T5 imports nothing else from T2 and
creates no file T2 creates.

Before coding, open the three T2 modules on the branch and confirm each name
and signature. If T2's code differs from this table, T2's code wins: use its
names, and say so in the pull request. T5 also relies on T2's behaviour, not
only its names: the work-history floor (T2 section 4.3 step 2) and the
`ageBasis` values `degree_start`, `degree_end`, `high_school`, `first_job`.
The property test is what verifies the floor is present.

### 4.1 Contracts (`packages/contracts/src/sourcing-checklist.ts`)

```ts
export const sourcingChecklistDerivedPoolFieldKeys = Object.freeze([
  "current_role_tenure_months",
  "years_of_experience",
] as const satisfies readonly SourcingFieldKey[]);
```

Rewrite the doc comment above it (lines 79-88) and the sentence at 141-148
that says "the one filter". No other contract change: the per-filter refinement
at 156-171 already reads the list, `validateSourcingSearchFilterFields`
already enforces integer bounds 0-60 and include-only for the row, and
`validateSourcingFilterSet` already refuses a duplicate `(field, mode)`.
`sourcingChecklistSpecJsonSchema` is untouched.

### 4.2 Derivation (`packages/application/src/sourcing-safe-narrowing.ts`)

New export:

```ts
/** One year the proof needs (a month-precise span against a year-precise
 * age) plus one year of slack for the provider's own figure. */
export const sourcingExperienceNarrowingMarginYears = 2;
```

New import: `sourcingAgeEstimateRules` (section 4.0), plus
`sourcingFieldCatalogRow` from `@provena/contracts`.

Algorithm, replacing `collectRoleTenureContributions` with one walker so the
"top level and `and` only" rule stays in one place:

1. `withoutDerived = spec.filters` minus derived filters (unchanged).
2. Walk each requirement's rule with its effective allowance (unchanged
   helper, lines 128-136). Collect three lists: role-tenure mins, role-tenure
   maxes (unchanged logic), and experience ceilings. An experience ceiling
   comes from one predicate only, `estimated_age` with `max !== null`:
   `value = rule.max − sourcingAgeEstimateRules.minimumAgeAtFirstJob + (allowance.max ?? 0) + sourcingExperienceNarrowingMarginYears`.
   Every other kind, including `years_since_graduation`, and every `min`,
   contributes nothing.
3. For each experience ceiling: `value = Math.max(0, value)`; drop it when
   `value > sourcingFieldCatalogRow("years_of_experience").bounds.max` (a
   ceiling above 60 narrows nothing and would fail the row's own bounds).
4. Build up to two derived filters and append them in a fixed order: role
   tenure first (so every existing spec stays byte-identical), then
   experience with `field: "years_of_experience"`, `mode: "include"`,
   `min: null`, `max = smallest surviving ceiling`, `values`, `companyIds`
   and `radiusKm` null, and `derived.fromRequirementIds` = the surviving
   contributors' requirement ids, first-seen and deduplicated.
5. Keep the "same reference when nothing changes" return for a spec with no
   contributions and no derived filter.

Signature unchanged: `deriveSafeNarrowing(spec: SourcingChecklistSpec): SourcingChecklistSpec`.
Rewrite the module comment: two keys; the proof of section 3.1 in a few
lines, naming T2's floor as its premise; why graduation derives nothing; that
the compiler adds the `is_null` leaf so no pool guard is needed; the two
stated limits.

Edge cases (pool is one `current_title` include unless stated):

| Spec                                                                              | Derived `years_of_experience`                               |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `estimated_age` max 21, default allowance (2)                                     | max 9                                                       |
| `estimated_age` min 21, max 25                                                    | max 13 (the min is ignored)                                 |
| `estimated_age` min 30 only                                                       | none                                                        |
| max 25, explicit allowance max 0                                                  | max 11                                                      |
| max 12, allowance 0 (computes −2)                                                 | max 0                                                       |
| max 80 (computes 68)                                                              | none                                                        |
| Inside `and` whose first child is `role_tenure_months` max (default allowance 12) | `M − 16 + 12 + 2`, the same allowance the evaluator applies |
| Inside `or`, or inside `not`                                                      | none                                                        |
| Two age ceilings, 25 and 30                                                       | max 13, both ids                                            |
| Two age ceilings, 25 and 80                                                       | max 13, the first id only                                   |
| Pool is `person_city` only, age max 21                                            | max 9 (no pool guard)                                       |
| Pool has `current_title` in exclude mode only plus a city, age max 21             | max 9                                                       |
| Age ceiling plus a role-tenure ceiling                                            | both derived filters, tenure first                          |
| `years_since_graduation` max 5, alone or beside a `min`                           | none                                                        |
| `inferred_gender`, `employer_definition`, a `years_of_experience` requirement     | none                                                        |

### 4.3 Compiler (`packages/application/src/sourcing-search-compiler.ts`)

Replace `checklistDerivedFilterIsFresh` (lines 108-146) with a per-field
comparison, and update its one call site (415-417):

```ts
function checklistDerivedFiltersAreFresh(spec): boolean {
  const stored = spec.filters.filter(isDerived);
  if (stored.length === 0) return true;
  const fresh = deriveSafeNarrowing(spec).filters.filter(isDerived);
  return stored.every((candidate) => {
    const match = fresh.find(
      (entry) =>
        entry.field === candidate.field && entry.mode === candidate.mode,
    );
    return match !== undefined && sameBoundsAndRequirementIds(candidate, match);
  });
}
```

`sameBoundsAndRequirementIds` is today's comparison (min, max, and
`fromRequirementIds` compared as sorted lists) extracted unchanged.

Rule: every stored derived filter must equal the fresh one for its field; a
fresh filter with no stored counterpart is allowed. That keeps today's
behaviour exactly (no stored derived filter compiles unnarrowed, a wider pool
drops nobody) and extends it to a version saved between T1 and T5 that has a
tenure-derived filter and an age requirement. Requiring set equality instead
would refuse such an approved version at Run. Update the function's comment
and the two `derived` doc comments at lines 478-481 and 491-494. No change to
`compileFilterNode`, `chip` or `describeSourcingSearchChips`: the new chip is
`format: "range"`, `derived: true`, key `years_of_experience|include|`.

**Keep missing values.** Two small changes produce the proven shape of
section 3.6.

1. `packages/contracts/src/sourcing-field-catalog.ts`: the catalog owns every
   wire detail, so the operator goes on the row. Widen
   `SourcingRangeFieldRow["operators"]` to
   `Readonly<{ max: "=<"; min: "=>"; missing?: "is_null" }>` and set
   `missing: "is_null"` on the `years_of_experience` row only (lines 463-473),
   with a comment naming probe P3 and its date. The rendered catalog prompt
   prints key, group, scope, modes, type, bounds and vocabulary, not
   operators, so its text and the contract test that pins it are unchanged.
2. `sourcing-search-compiler.ts`, in `compileSourcingSearch`'s loop (436-455),
   directly after `compileFilterNode` returns:

   ```ts
   const keepsMissing =
     isDerivedFilter(filter) &&
     row.valueType === "range" &&
     row.operators.missing !== undefined;
   const node = keepsMissing
     ? group("or", [
         compiled,
         leaf(row.providerPath, row.operators.missing, null),
       ])
     : compiled;
   ```

   `isDerivedFilter` is the same predicate the freshness check uses (a filter
   whose `derived` is neither null nor undefined). The `=<` leaf is first and
   the `is_null` leaf second, always. An authored legacy `years_of_experience`
   filter is not derived and compiles as today. The existing
   `mode === "exclude"` flattening on the next lines does not apply (the row
   is include-only). The derived experience filter never has a `min`, so
   `compiled` is always the single `=<` leaf; assert that in a test rather
   than handling a two-bound case.

### 4.4 What each path needs for a second derived filter

| Path                                                       | Needs                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat turn (`checkAgentSpec`)                               | Comment at `sourcing-chat-turn.ts:1017-1023` only. One test.                                                                                                                                                                                                                                  |
| `estimate_checklist`                                       | Nothing. It derives, then compiles, so the estimate's pool count reflects the ceiling.                                                                                                                                                                                                        |
| `preview_people`                                           | Nothing. It compiles the model's draft, which has no derived filter (allowed).                                                                                                                                                                                                                |
| Chip removal and tuning saves (`withFreshSafeNarrowing`)   | Comments at `sourcing-workspace.ts:845-850` and `:941-944` only. Tests in section 6.                                                                                                                                                                                                          |
| Stored audit text                                          | Nothing. The generic branch prints "years of experience at most 9".                                                                                                                                                                                                                           |
| Run and Find N more (web actions), scan worker             | Nothing. They compile the stored spec, so the query they send and store includes the `or` group. A lineage scanned before this change keeps its unnarrowed query until a save re-derives; after that save Find N more is refused `pool_changed`, exactly as a tenure allowance edit is today. |
| Rescore                                                    | Nothing. It re-checks scanned people only. If an allowance is widened, people the earlier, narrower pool never returned are not in that set; "Re-checked N people" stays accurate. Same as tenure today.                                                                                      |
| View model                                                 | Comment at `sourcing-view-model.ts:42-44` only.                                                                                                                                                                                                                                               |
| Checklist card                                             | Section 4.5.                                                                                                                                                                                                                                                                                  |
| Chat evaluation corpus, workflow testkit, browser fixtures | Nothing. None carries an age ceiling at this base. If T2's branch added one to a fixture, that fixture still loads (a missing derived filter is allowed).                                                                                                                                     |

One-time effect, like T1's: the first chat turn or human edit on a Role whose
stored version already has an age ceiling appends a version carrying the new
filter even if nothing else moved, which withdraws approval by arithmetic.
State it in the pull request.

### 4.5 Web (T5 owns these lines; T6's plan, D6, leaves them alone)

- `sourcing-checklist.tsx`, `describeSafeNarrowingChipText` (121-145): return
  early on the field, before the month arithmetic.

  ```ts
  if (chip.field === "years_of_experience") {
    return t("checklist.narrowing.experienceMax", { max: chip.max ?? 0 });
  }
  ```

  Update the function's doc comment (111-120) to name both chips.

- `apps/web/messages/en.json`, inside `checklist.narrowing` (824-828), add
  `"experienceMax": "Up to {max, number} years of experience, or none recorded"`.
  The copy states both halves of the `or` group. The Safe
  narrowing badge and the missing remove control already apply to any derived
  chip. Commit the regenerated `en.d.json.ts` (the web build in `pnpm check`
  writes it; do not hand-edit).

### 4.6 Design decisions

| ID  | Decision                                                                             | Why                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Margin of 2 years on top of the ticket's formula.                                    | One year is required by the proof; one is slack for the provider's figure. Owner-approved.                                                                                                   |
| D2  | Graduation derives nothing.                                                          | No invariant exists; ADR 0010 stands. Owner-approved.                                                                                                                                        |
| D3  | No pool guard.                                                                       | The `is_null` leaf keeps people with no figure, so a guard would protect nobody and would only withhold narrowing from location-only pools. Follows from probe P3; confirmed at merge by P4. |
| D4  | Freshness is per field, and a missing derived filter is allowed.                     | Rolling compatibility for versions saved between T1 and T5.                                                                                                                                  |
| D5  | No new contract constant; the age-16 figure is read from T2's rules file.            | One source for the estimate and the bound.                                                                                                                                                   |
| D6  | A `years_of_experience` requirement ceiling does not narrow in this ticket.          | Owner ruling; follow-up F1 (section 12).                                                                                                                                                     |
| D7  | The ceiling compiles to `or[ =< N, is_null ]`, with the operator on the catalog row. | Restores the superset rule for the 11% of a title pool with no figure. Proven by probe P3 on 2026-10-03.                                                                                     |

## 5. Implementation steps

Everything is built on the branch cut from T2's pushed branch. Run each
narrow command before moving on.

0. **Verify T2.** Section 4.0: confirm the three symbols on the branch.
   Record T2's branch head SHA in the progress log.
1. **Contracts.** Section 4.1. In
   `packages/contracts/test/sourcing-checklist.test.ts` (S4 block, 277-360):
   change the "refuses a derived filter on any field but…" case to use
   `current_company_tenure_years` and rename it "…outside the derived-only
   list"; add accept (derived `years_of_experience` max 9 naming a real
   requirement), refuse (the same filter without `derived`), refuse (derived
   with `max: 61`).
   `pnpm --filter @provena/contracts exec vitest run test/sourcing-checklist.test.ts`
2. **Derivation.** Section 4.2, the unit tests and the property test of
   section 6.
   `pnpm --filter @provena/application exec vitest run test/sourcing-safe-narrowing.test.ts test/sourcing-safe-narrowing.property.test.ts`
3. **Compiler and vectors.** Section 4.3 (per-field freshness, the catalog
   operator and the or-missing wrap) and the vectors and shape test in
   section 6.
   `pnpm --filter @provena/application exec vitest run test/sourcing-search-compiler.test.ts`,
   `pnpm --filter @provena/integrations exec vitest run test/crust/sourcing-search-request.test.ts`
   and `pnpm --filter @provena/contracts exec vitest run test/sourcing-field-catalog.test.ts`
4. **Save paths.** Comments and tests from sections 4.4 and 6.
   `pnpm --filter @provena/application exec vitest run test/sourcing-workspace.test.ts test/sourcing-chat-turn.test.ts test/sourcing-chat-tools.test.ts`
5. **Web chip.** Section 4.5 and one component test.
   `pnpm --filter @provena/web exec vitest run src/features/roles/components/sourcing/sourcing-checklist.test.tsx`
6. **Docs.** Section 9.
7. **Gates.** Section 8.
8. **Open the pull request** against T2's pull request. Do not merge before
   the coordinator records probe P4 (section 3.6); if P4 falls short, apply
   the guard fallback in that section first.

## 6. Test plan

**`packages/application/test/sourcing-safe-narrowing.test.ts`** (extend; add
`experienceFilterOf(spec)` beside `derivedFilterOf`):

- One case per row of the edge-case table in section 4.2. The expected
  numbers are written with `sourcingAgeEstimateRules.minimumAgeAtFirstJob`
  and `sourcingExperienceNarrowingMarginYears`, plus one case that pins both
  constants to 16 and 2.
- Existing tenure cases unchanged and green; a spec with only tenure
  requirements produces output deep-equal to today's.
- Idempotence with both derived filters; a stale derived experience filter is
  dropped when the age requirement is gone.
- A `years_since_graduation` ceiling derives nothing, alone and beside an age
  minimum.
- Arithmetic proof: for `M` in 16-70, `a` in {0, 1, 2, 3, 5, 12}, every
  integer `A` whose ceiling-side closeness (`A ≤ M`, else `1 − (A − M)/a`) is
  above 0, and the largest span T2's invariant allows
  (`spanMonths = 12 × (A − 15) − 1`): when a ceiling is derived,
  `spanMonths / 12 + 1 ≤ ceiling`. A second assertion shows the ticket's own
  formula (`M − 16 + a`) fails `spanMonths / 12 ≤ ceiling` at `a = 0`, pinning
  why the margin exists.

**`packages/application/test/sourcing-safe-narrowing.property.test.ts`** (new;
runs against T2's evaluator):

- Deterministic generator: an inline `mulberry32` PRNG, five fixed seeds, 500
  profiles each, as-of `2026-10-01`.
- Profile generator (profile JSON v4 shape, read through `readProfile`): a
  true birth year 1960-2008; schools drawn from {none, high school with end
  year, bachelor's with start and end, bachelor's with end only, no-degree
  university entry, master's only, bachelor's then master's}, with a start
  delay of 0-3 years and, for one profile in eight, 5-20 years (mature
  student); 0-6 jobs with the first start at true age 14-30, month precision,
  one in ten with a null start date, overlapping and open-ended entries
  allowed; `collectionEvidence.employmentTruncated` false, true or absent.
- Spec generator: a `current_title` pool; one `estimated_age` requirement
  with `max` 18-45, an optional `min`, `allowance.max` in {null, 0, 1, 2, 5};
  one spec in four nests it in an `and` group beside an `employer_definition`
  leaf whose definition has no company facts (an unverifiable sibling); one in
  eight nests it in `or` (asserts no derived experience filter and skips the
  oracle).
- Oracle: run `deriveSafeNarrowing`, then
  `evaluateSourcingChecklist(spec, [row], { asOfDateUtc })`. When the band is
  `match` or `near_miss`, `estimateAge(profile, asOf)` is not null,
  `careerSpanMonths(buildEmployerStints(profile, asOf), asOf)` is not null and
  a derived experience filter exists:
  `spanMonths / 12 + 1 ≤ filter.max`.
- Vacuity guards (hard failures, not skips): at least 15% of rows reach the
  assertion; each `ageBasis` (`degree_start`, `degree_end`, `high_school`,
  `first_job`) appears at least 20 times among them (read from the row's
  evidence); at least 20 mature-student profiles were generated; at least 20
  asserted rows came through the `and` group.
- One named case outside the generator: first job 2005, bachelor's 2020-2024,
  "under 26". Asserts the band is `hidden` (T2's floor), so a T2 branch
  without the floor fails here with a readable message rather than only in
  the generated run.

**`packages/application/test/sourcing-search.vectors.json`** (append only;
generate each `expected` by running the compiler, then review it against the
shape stated here):

- "The experience node" below is exactly
  `{ "op": "or", "conditions": [ { "field": "years_of_experience_raw", "type": "=<", "value": 13 }, { "field": "years_of_experience_raw", "type": "is_null", "value": null } ] }`.
- `cases`:
  1. Age max 25, `current_title` pool, derived ceiling 13 (`asOfDateUtc`
     `2026-09-25`): root `and` of the experience node then the title leaf;
     chips in catalog order (title, then a `range` chip with `derived: true`,
     `max: 13`, key `years_of_experience|include|`).
  2. Both derived filters (role tenure max 48 → 60, age max 25 → 13): root
     `and` of the experience node and the current-employment group
     `and[title, start_date => 2021-09-25]`; three chips (title, experience,
     tenure).
  3. Age min 30 only, no derived filter: the title leaf only.
  4. Compatibility: age max 25 with no derived filter compiles to the title
     leaf only.
  5. Compatibility: tenure-derived filter present, age max 25 present, no
     experience filter: compiles exactly as the S4 case does.
  6. A **legacy** spec with an authored `years_of_experience` max 10 still
     compiles to the single `=<` leaf (no `is_null`), pinning that only a
     derived filter keeps missing values.
  7. A `person_city`-only pool with age max 21: root `and` of the city leaf
     and the experience node with `value: 9` (person-scope nodes in catalog
     order), pinning that there is no pool guard.
- `rejected` (all `invalid_spec`): a stale ceiling (40 where 13 is fresh); a
  derived experience filter when the only age rule is min-only; a derived
  experience filter whose only source is a `years_since_graduation` ceiling;
  `years_of_experience` as a non-derived checklist pool filter.
- Outside the vectors, in `test/sourcing-search-compiler.test.ts`, a describe
  named for probe P3 (2026-10-03) that pins the shape by exact equality:
  compiling the case-1 spec yields a root `and` whose first condition
  `toEqual`s the experience node above (key order `field`, `type`, `value`;
  `=<` leaf first, `is_null` leaf second; `value: null`, not undefined or
  absent); a checklist spec with both derived filters wraps only the
  experience node (the tenure `start_date` leaf has no `is_null` sibling);
  and `sourcingCompiledFiltersEqual` treats two compiles of the same spec as
  equal and a plain `=<` leaf as different from the group.
- In `packages/contracts/test/sourcing-field-catalog.test.ts`, assert that
  `years_of_experience` is the only catalog row with a `missing` operator and
  that the rendered catalog prompt is unchanged.
- Byte-identity proof for the existing entries, run before committing:
  `diff <(git show HEAD:packages/application/test/sourcing-search.vectors.json | jq -S '{c: .cases[:11], r: .rejected[:9], d: .diffs}') <(jq -S '{c: .cases[:11], r: .rejected[:9], d: .diffs}' packages/application/test/sourcing-search.vectors.json)`
  prints nothing, and `git diff --stat` for the file shows insertions only.
  Existing specs cannot change behaviour: ten are legacy, and the S4 checklist
  case has no age rule, so its fresh derivation is unchanged.

**`packages/application/test/sourcing-workspace.test.ts`** (insert inside the
existing `removeSourcingStrategyFilter` (583-828) and
`saveSourcingChecklistTuning` (1165-1356) describes; never at the end of the
file and never in T1's block at 1504-1612, which T6 edits):

- An allowance edit from null to 5 on an age-max-25 requirement saves a spec
  whose derived ceiling moved from 13 to 16.
- Removing the age requirement saves a spec with no derived experience filter.
- With a pool of one title and one city, removing the title chip saves a spec
  that still carries the derived experience filter (no pool guard).
- The chip key `years_of_experience|include|` is refused by
  `removeSourcingSearchChip` as `filter_not_found`.

**`packages/application/test/sourcing-chat-turn.test.ts`**: a model answer
with an age ceiling and no derived filter is persisted with the derived
filter (max as computed) and compiles.

**`sourcing-checklist.test.tsx`** (insert directly after the S4 case near
line 418): a derived `years_of_experience` chip with `max: 9` reads "Up to 9
years of experience, or none recorded", shows the Safe narrowing badge and has
no remove button.

## 7. Migration, schema floor and prompt drift

None. Evidence: the model-facing schema builds its pool enum from
`sourcingChecklistPoolFieldKeys` (`sourcing-checklist.ts:1326`) and has no
`derived` property; `estimateChecklistToolJsonSchema` reuses those `$defs`;
the drift test hashes that schema only; a contract test already pins the enum
to the pool keys (`sourcing-checklist.test.ts:496-502`). The drift test in
section 8 confirms it. No pgTAP pin moves, `schema-compatibility.ts` is
untouched, and T4's `20261004000000` migration is unaffected.

For T7 (not built here): one sentence for the v16 teaching template beside the
existing `current_role_tenure_months` sentence: "`years_of_experience` is
never a pool field you write either: code derives a loose ceiling from an
`estimated_age` maximum after you save it; write the age as a requirement."

## 8. Validation

| Scope              | Command                                                                                                                                               | Local Supabase stack                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Narrow             | The commands in section 5                                                                                                                             | No                                                                                                    |
| Drift              | `pnpm exec tsx --test scripts/database/sourcing-chat-prompt-schema-drift.test.ts`                                                                     | No                                                                                                    |
| Docs               | `pnpm exec prettier --check AGENTS.md README.md docs/plans/people-company-attributes` and `git diff --check`                                          | No                                                                                                    |
| Repository         | `pnpm check`                                                                                                                                          | No                                                                                                    |
| Browser regression | `pnpm local:setup`, then `pnpm test:e2e` for `sourcing-checklist.spec.ts` and `sourcing-chat.spec.ts` (existing Safe narrowing cases must still pass) | **Yes**: serialize with the other worktrees, or take the result from the pull request's CI and say so |
| Remote             | `CI` and `Database` on the pull request                                                                                                               | No                                                                                                    |

Not required: `pnpm check:database:core`, `pnpm check:foundation`,
`pnpm test:integration` (no database object or worker changes). The
implementer makes no provider call.

## 9. Documentation

`AGENTS.md`: one standalone paragraph directly after T2's paragraph (T2's
plan fixes the insertion point: after "…first (see the Operations runbook)."
and before "Verify this boundary…"; paragraphs in ticket order). Exact text:

> Safe narrowing has a second derived-only pool key (T5, PRO-312).
> `sourcingChecklistDerivedPoolFieldKeys` lists `years_of_experience` beside
> `current_role_tenure_months`; the model-facing schema and the prompt row did
> not change, because a derived key was never in the pool-field enum.
> `deriveSafeNarrowing` turns an `estimated_age` ceiling reached through the
> top level or an `and` group into `years_of_experience ≤ max − 16 + allowance + 2`,
> where 16 is `sourcingAgeEstimateRules.minimumAgeAtFirstJob`, the same floor
> the age estimate applies, so anyone banded Match or Near-miss with an
> estimable age has a career span more than a year inside the ceiling. A
> minimum-only age rule, an age rule inside `or` or `not`,
> `years_since_graduation`, `inferred_gender` and company stage or size derive
> nothing: a graduation year has no fixed relation to career length, so no
> experience ceiling is a superset for it. A ceiling above the field's
> 60-year bound is dropped. The compiler sends the ceiling as
> `or[years_of_experience_raw =< N, years_of_experience_raw is_null]`, the
> `missing` operator on the catalog row, so a person with no such figure stays
> in the pool; an authored legacy `years_of_experience` filter still compiles
> to a single leaf. That shape was proven by bounded provider probes on
> 2026-10-03: a plain range filter dropped 11% of a title pool for having no
> figure, the `is_null` leaf matched exactly those people, and the `or` group
> returned their exact union. Because nobody is dropped for a missing figure,
> the ceiling is derived whatever fields the pool uses. The same probes found
> Crustdata's figure (employed months with overlaps merged and gaps excluded,
> floored to whole years) never above our own career span; it is still the
> provider's figure, not ours, and a person whose age cannot be estimated is
> outside the guarantee, as a current role with no start date already is for
> the tenure bound. The probe record is in
> `docs/plans/people-company-attributes/pro-312-t5-safe-pool-narrowing.md`.
> `compileSourcingSearch` compares each stored derived filter with a fresh
> derivation and refuses a mismatch as `invalid_spec`; a version saved before
> this change lacks the new filter and still compiles unnarrowed. The
> Checklist card shows "Up to N years of experience, or none recorded" with
> the Safe narrowing badge and no remove control.

`README.md`: one paragraph directly after T2's.

> An age ceiling on a checklist also narrows the search pool (PRO-312): code
> derives a loose years-of-experience ceiling (`max − 16 + allowance + 2`)
> that the compiler re-checks on every run and the Checklist card shows as
> Safe narrowing. It is sent as "at most N years, or no recorded figure", a
> shape proven against the provider on 2026-10-03, so people with no recorded
> experience stay in the pool. Graduation recency, gender and company stage or
> size do not narrow the pool.

Not T5's: `docs/plans/smart-sourcing-search.md` section 8.4, `docs/PRD.md`
and ADR 0010 (unchanged). For T7: note under 8.4 that an unverified
requirement was never covered by the superset rule, and that a derived range
filter keeps missing values.

## 10. Parallel work, base and rebase

Files touched, with the regions (line numbers at `099980aa7`):

| File                                                                                 | Region                                             | Also touched by                                  | Rule                                                   |
| ------------------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------ | ------------------------------------------------------ |
| `packages/contracts/src/sourcing-checklist.ts`                                       | 79-91, comment at 141-148                          | T2 (680-681, 726-730), T4 possibly (definitions) | Two small hunks; do not reformat                       |
| `packages/contracts/test/sourcing-checklist.test.ts`                                 | S4 describe, 277-360                               | T3, T4 (their own blocks)                        | Insert in place                                        |
| `packages/contracts/src/sourcing-field-catalog.ts` and its test                      | Range row type; `years_of_experience` row 463-473  | Nobody known                                     | One optional operator on one row                       |
| `packages/application/src/sourcing-safe-narrowing.ts`                                | Whole file                                         | Nobody                                           | T5's                                                   |
| `packages/application/src/sourcing-search-compiler.ts`                               | 108-146, 415-417, 436-455, comments 478-494        | Nobody known                                     |                                                        |
| `packages/application/src/sourcing-chat-turn.ts`                                     | Comment 1017-1023                                  | Nobody known                                     | Comment only                                           |
| `packages/application/src/sourcing-workspace.ts`                                     | Comments 845-850, 941-944                          | **T6** (1388-1399, 1428-1430, 1466-1472)         | Comment only; disjoint                                 |
| `packages/application/test/sourcing-safe-narrowing.test.ts`, new `.property.test.ts` | Whole file                                         | Nobody                                           |                                                        |
| `packages/application/test/sourcing-search.vectors.json`                             | Append to `cases` and `rejected`                   | Nobody known                                     | Append only                                            |
| `packages/application/test/sourcing-workspace.test.ts`                               | Inside two existing describes (583-828, 1165-1356) | **T6** (inside 1504-1612)                        | Never at end of file                                   |
| `packages/application/test/sourcing-chat-turn.test.ts`                               | One case                                           | Nobody known                                     |                                                        |
| `apps/web/src/features/roles/components/sourcing/sourcing-checklist.tsx`             | 111-145                                            | **T6** (line 54, 238 onward)                     | T6's plan leaves 63-221 to T5                          |
| `…/sourcing/sourcing-checklist.test.tsx`                                             | Directly after the S4 case near 418                | **T6** (255-340, 680-735)                        | Insert in place                                        |
| `apps/web/messages/en.json`, `en.d.json.ts`                                          | `checklist.narrowing` (824-828)                    | **T6** (other keys)                              | One key; regenerate the declaration after every rebase |
| `apps/web/src/features/roles/sourcing-view-model.ts`                                 | Comment 42-44                                      | T6 (other regions)                               | Comment only                                           |
| `AGENTS.md`, `README.md`                                                             | One paragraph each                                 | Every ticket                                     | Keep all, in ticket order; T5's follows T2's           |

T5 creates no file that another ticket creates, and edits none of T2's files
(`sourcing-age-estimate*.ts`, `sourcing-profile-facts.ts`,
`sourcing-checklist-evaluator.ts`, `sourcing-signal-scorer.ts`).

Base and rebase:

- Cut the branch from T2's pushed branch head. The pull request targets T2's
  pull request and says so under "Stack" (base, depends on PRO-309).
- If T2's branch is updated after T5 is cut, rebase T5 onto the new head,
  re-run section 4.0's check and step 2's tests, and regenerate
  `en.d.json.ts` only if `en.json` conflicted.
- When T2 merges to `main`, rebase T5 onto `main`, retarget the pull request,
  and re-run `pnpm check`. If T6 has merged by then, expect textual conflicts
  only in `en.json` / `en.d.json.ts` and the two `AGENTS.md` / `README.md`
  insertion points: keep both sides, regenerate the declaration.
- Never rewrite T2's branch from the T5 worktree.

Dependencies:

- **T2 (hard).** Section 4.0. T5 cannot build, test or merge without it.
- **T6 (none).** T6 merges independently. If a T6 browser fixture seeds an
  age ceiling without a derived filter it still loads and compiles; the first
  edit in that test adds the chip.
- **T7.** One prompt sentence (section 7) and the docs noted in section 9.
- **T3, T4.** None.

## 11. Risks and rollback

| Risk                                                                                                   | Mitigation                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Missing figures: a plain range filter drops 11% of a title pool (measured, P1)                         | The compiled `or` group with the `is_null` leaf, proven exact by probe P3                                                                                                                                                                                                                                                                                             |
| `is_null` does not match a person with no employment entry (unobserved: P3 ran on a title pool)        | Probe P4 before merge, with the guard fallback in section 3.6. A later provider refusal of the operator would fail the run's search visibly, not narrow silently                                                                                                                                                                                                      |
| The compiled shape changes after release (group to plain leaf or back)                                 | Every lineage with an age ceiling would refuse Find N more as `pool_changed`. The shape is fixed before the first release and pinned by an exact-equality test                                                                                                                                                                                                        |
| T2's branch changes a symbol or drops the floor after T5 is cut                                        | Section 4.0's check on every rebase; the named mature-student case and the property test fail loudly                                                                                                                                                                                                                                                                  |
| Mixed deploy: one app writes a version with the new derived filter while the other still runs old code | Old code refuses the unknown derived key, so that Role's strategy fails to parse or to scan until both apps are current. Deploy web and workflows together; same exposure S4 and T1 had. State it in the pull request                                                                                                                                                 |
| A plain revert after versions were saved with the new filter                                           | Unsafe: the reverted contract cannot parse those versions. Roll back forward to mode B: keep the contract key, remove the `estimated_age` arm in `deriveSafeNarrowing`. Versions that carry the filter then refuse Run as `invalid_spec` until any edit or chat turn re-derives them. Count affected versions with a read-only query on `app.strategy_versions` first |
| Narrowing is weaker than the ticket promised                                                           | Stated in section 3.5 and in the pull request; the estimate tool shows the real pool                                                                                                                                                                                                                                                                                  |

## 12. Resolved decisions and follow-ups

Owner rulings, 2026-10-03. Nothing here is open. Probe P4 (section 3.6) is a
merge gate, not a decision.

| ID  | Question                                                                | Ruling                                                                                                                                                                                                                                     | Where it lands                          |
| --- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| Q1  | Work-history floor: no age estimate under 16 at the earliest dated job? | Yes. T2 ships it.                                                                                                                                                                                                                          | T2 section 4.3; T5 sections 3.1 and 4.0 |
| Q2  | Graduation: derive nothing, or a documented exception?                  | Derive nothing. No ADR 0010 amendment.                                                                                                                                                                                                     | Sections 4.2, 6, 9                      |
| Q3  | Run probes P1 and P2 (about 10 credits) before merge?                   | Yes. The coordinator runs them through the Crustdata connector and applies section 3.4's rule.                                                                                                                                             | Section 3.4; progress log               |
| Q4  | The ceiling formula                                                     | `max − 16 + allowance + 2`.                                                                                                                                                                                                                | Section 4.2                             |
| Q5  | Should a `years_of_experience` requirement ceiling also narrow?         | Not in this ticket. Follow-up F1.                                                                                                                                                                                                          | Below                                   |
| Q6  | Keep the pool guard?                                                    | First ruled yes, because people with no figure might be dropped. **Superseded, following from probe P3:** the `is_null` leaf keeps them, so the guard protects nobody and is removed. P4 confirms it on a location-only pool before merge. | Sections 3.6, 4.2                       |
| Q7  | Narrowing mode, after P1 showed 11% of a title pool has no figure       | **A, ceiling or missing (2026-10-03),** after probe P3 passed exactly. B and C rejected (section 0).                                                                                                                                       | Sections 0, 3.6, 4.3, 6, 9              |

Named follow-ups (not built here; the coordinator files them):

- **F1. Narrow the pool from a `years_of_experience` ceiling.** A
  `years_of_experience.max` requirement would derive
  `max + allowance + 2` on the same derived key, intersected with the age
  ceiling. It needs no floor (the evaluator reads the same span), only probe
  P2's confirmation that the provider's figure tracks ours. One arm in the
  walker, the edge-case rows and a property block.
- **F2.** Withdrawn: the pool guard is removed in this ticket (Q6).
- **F3. Narrow graduation on education dates.** A graduation ceiling can be a
  true superset only as a filter on school end dates ("any school ended in or
  after year X" contains "the first degree ended in or after year X"). Needs
  a proven provider filter path and a catalog row.
- **F4. The tenure bound's own missing-value hole.** The S4
  `current_role_tenure_months` filter drops a current role with no start
  date, which the evaluator reads as unverified (a possible Near-miss). Size
  it with a count probe like P1 before deciding whether it needs the same
  `is_null` treatment on a nested employment field.

## 13. Handoff

The implementer reports: the pull request link and its base; T2's branch head
SHA at cut time and at the last rebase; any T2 symbol that differed from
section 4.0; the output of every command in section 8, naming which browser
results came from CI; and the vectors byte-identity check. The coordinator
adds probe P4's result and the action taken under section 3.6.

## Progress log

| Date       | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Next step                                                             |
| ---------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| 2026-10-03 | `099980aa7` | Plan written. Baseline narrowing and compiler tests pass (49).                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Owner rulings.                                                        |
| 2026-10-03 | `099980aa7` | Owner rulings recorded (section 12). Plan finalised for a branch stacked on T2.                                                                                                                                                                                                                                                                                                                                                                                                                                          | T2's branch is pushed; cut T5's branch; step 0.                       |
| 2026-10-03 | `099980aa7` | **Probes P1 and P2** (coordinator, 0.75 credits; full figures in section 3.4). P1: pool T 27,551 / 24,517 / 24,517, missing 11.0%; pool L 144,446 / 80,473 / 80,469, missing 44.3%. P2 (12 profiles, filter-pinned because the response field is denied): `d` = −1, 0, 0, 0, 0, −1, −2, −1, −6, 0, 0, 0; whole years; merged employed months, gaps excluded. Tables applied: margin stays 2 (P2); pool T over 2%, so raised with the owner (P1).                                                                         | Owner chooses the narrowing mode (Q7).                                |
| 2026-10-03 | `099980aa7` | **Probe P3** (coordinator, 0.15 credit; total probe spend 0.90). Pool T: alone 27,551; `or[=< 60, is_null]` 27,551; `is_null` alone 3,034; `=< 9` alone 18,187; `or[=< 9, is_null]` 21,221. All exact; shape accepted on the first attempt. **Narrowing mode A chosen** by the coordinator on the plan's own rule (A if P3 passes); the owner delegated the choice to the coordinator on 2026-10-03. Pool guard removed as a consequence (Q6). T2's symbols and paths re-checked against T2's finalised plan: unchanged. | Coordinator runs P4. Cut T5's branch from T2's pushed branch; step 0. |
| 2026-10-03 | `099980aa7` | **Probe P4** (coordinator, 0.06 credit; total probe spend 0.96). Pool L alone 144,446; with `or[=< 60, is_null]` 144,446, exact. Confirmed: no guard fallback needed.                                                                                                                                                                                                                                                                                                                                                    | Cut T5's branch from T2's pushed branch; step 0.                      |
