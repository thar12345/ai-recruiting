# Tenure baselines

A tenure baseline says how long people usually stay at an employer: for one tracked company and team, and for the companies of one size band and team, the median of completed stays in whole months, with the number of stays behind it. It is computed from the dated stints in [career-facts.md](career-facts.md) and the companies are the tracked ones in [market-company-tracking.md](market-company-tracking.md). No provider is called and nothing is spent. A person's months at their employer can then be read against it. The module sits in [talent-intelligence.md](talent-intelligence.md).

## Flow

### Who is due

1. `compute-tenure-baselines-v1` runs every Monday. A round is one step. `runTenureBaselineBatch` in `packages/application/src/talent-intelligence/tenure-baseline.ts` calls `private.claim_tenure_baseline_groups` for at most 500 groups, leaving out the keys the run has set aside. A run ends after twenty rounds with `round_limit`.
2. The claim is a predicate over `app.person_employment_stints`, not a queue. It takes no lock and writes nothing, and every write compares against current state, so a run that stops or a step that is retried claims again whatever is still due.
3. A group is due when it has stays and no row (`missing`), when its row has a lower rule version (`rule_changed`), other run settings (`policy_changed`: the two minimums and the age limit, not any other policy setting) or another fingerprint (`inputs_changed`), and when its row has no stays left (`empty`, the row is deleted). A row with a higher rule version is never due.
4. The fingerprint is the md5 of the histogram the row was computed from, so only the groups whose stays changed are recomputed.
5. The claim orders `empty`, `missing`, `rule_changed`, `policy_changed` and `inputs_changed`, then the key.

### What counts

One observation is one completed employer span of one person, so a person who left and came back counts once. The span's last job (the highest title ordinal) names the company and the team, and it must be linked to a tracked company with a team other than `other`.

A span counts when all of these hold:

- the person is not merged and their career facts are `built`;
- the span is not current, and its start and end are both known to the month, not only the year;
- it ended on or after the cut-off, the month `tenure_baseline_max_age_years` whole years before the figures month;
- it lasted 1 to 1200 months, counted inclusively: end month less start month, plus one.

`private.tenure_baseline_span_months` is that rule in SQL and `tenureSpanMonths` in `packages/domain/src/talent-intelligence/tenure-baseline.ts` is the same rule in TypeScript. `packages/domain/src/talent-intelligence/tenure-baseline.vectors.json` holds the cases, and the pgTAP suite and the domain tests both run them.

### Groups and the histogram

- A `company` group is the spans of one market company and team, keyed `company:<id>:<team>`.
- A `size_band` group is the spans of the companies in one size band and team, keyed `size_band:<band>:<team>`. The band is `private.talent_company_size_band` of the company's latest headcount, the eight bands of `companySizeBands`. A company with no headcount is in no band group.
- The claim returns each due group as a list of months and how many spans stayed that long, with its fingerprint. It names no person, title or employer.

### Compute and write

1. The domain computes each baseline in `buildTenureBaseline`. The median is the middle stay, or for an even count the floor of the mean of the two middle ones.
2. A group is `usable` when its stays reach the minimum of its level, `tenure_baseline_min_company_stints` (10 or more) for a company and `tenure_baseline_min_size_band_stints` for a band. Below it the group is `insufficient` and holds no median.
3. The use case checks that the claim's cut-off equals the domain's, and throws when SQL and TypeScript disagree on the age rule.
4. One call to `private.write_tenure_baselines` stores up to 500 elements, each an upsert or a delete. The door refuses a request that is malformed, repeats a key or names a status that disagrees with the current minimum, and answers `policy_changed` without writing when the policy version is not the current one.
5. In key order the door skips a company that no longer exists (`company_missing`) and a row stored under a higher rule version (`older_rule`). The rule version is compared in the statement, so a newer rule is never overwritten. The use case leaves a skipped or refused key out of the run's later claims, so a run always ends.

### Read and fallback

1. A caller passes (company, team) pairs to `loadTenureBaselines` in `packages/application/src/talent-intelligence/tenure-baseline.ts`. It refuses a batch with no pair, more than 1000 pairs, a malformed id or an unknown team before any read.
2. `private.load_tenure_baselines` returns, for each distinct pair, whether the company is tracked, its size band and the stored company row and band row. It decides nothing. A vendor source of tenure would replace this door's body, not its readers.
3. `resolveTenureBaseline` answers `company` when the company row is usable and still reaches the company minimum now, else `size_band` under the same rule, else `none` with the counts it saw. A raised minimum hides a stored figure at once. A lowered one takes effect at the next run.
4. The team `other`, a company that is not tracked, a company with no band and a pair with no row answer `none`.

### Comparison

`compareTenureWithBaseline` reads a person's whole months at their employer against the answer. With the median `d` and the months `m`, integer arithmetic only:

| Result        | When                                                                              |
| ------------- | --------------------------------------------------------------------------------- |
| `shorter`     | `m * 100` is below `d * tenure_typical_from_percent`                              |
| `typical`     | below `d * tenure_longer_from_percent`                                            |
| `longer`      | below `d * tenure_much_longer_from_percent`                                       |
| `much_longer` | otherwise                                                                         |
| `unknown`     | the months are unknown (`tenure_unknown`) or the answer is `none` (`no_baseline`) |

The result carries the baseline it used or saw, so a figure never travels without the number of stays behind it.

## Components

| Layer            | File                                                                          |
| ---------------- | ----------------------------------------------------------------------------- |
| Domain           | `packages/domain/src/talent-intelligence/tenure-baseline.ts`                  |
| Domain policy    | `packages/domain/src/talent-intelligence/policy.ts`                           |
| Application      | `packages/application/src/talent-intelligence/tenure-baseline.ts`             |
| Database adapter | `packages/database/src/talent-intelligence/tenure-baseline-repository.ts`     |
| Function         | `apps/workflows/src/inngest/compute-tenure-baselines.ts`                      |
| Migration        | `supabase/migrations/20261130133901_talent_intelligence_tenure_baselines.sql` |
| Database tests   | `supabase/tests/402_talent_intelligence_tenure_baselines.test.sql`            |
| Catalogue tests  | `scripts/database/talent-intelligence-tenure-baseline-catalogue.test.ts`      |
| Literal guard    | `scripts/architecture/talent-intelligence-policy-literals.test.ts`            |

## Data

`app.tenure_baselines` has one row per group. It holds the level, the company or the band, the team, the status, the median in months (null exactly when `insufficient`), the stint count, the input fingerprint, a digest of the run settings it was computed under, the rule version, the policy version and the day it was computed. Partial unique indexes keep one row per company and team and one per band and team. The team `other` never has a row, and a row never has a stint count of 0. A row names no person, title or employer.

The row is aggregate and rebuildable. Row level security is on, no runtime role holds a table privilege, and the backup role can read it. The backup classification marks it `exported`, and the training dataset does not read it.

## Doors and settings

| Door                                   | Caller           | Outcomes                                        |
| -------------------------------------- | ---------------- | ----------------------------------------------- |
| `private.claim_tenure_baseline_groups` | `provena_worker` | `claimed`, `empty`, `invalid_request`.          |
| `private.write_tenure_baselines`       | `provena_worker` | `written`, `policy_changed`, `invalid_request`. |
| `private.load_tenure_baselines`        | `provena_worker` | `loaded`, `invalid_request`.                    |

`packages/database/src/client.ts` serves the three methods to the worker runtime only. The adapter reads every result with exact keys and refuses a key that is not the one its parts compose, a histogram that is not strictly ascending and a read that does not answer exactly the pairs asked.

| Setting                                | Default | Member limits | Takes effect  |
| -------------------------------------- | ------- | ------------- | ------------- |
| `tenure_baseline_min_company_stints`   | 10      | 10 to 1000    | the next run  |
| `tenure_baseline_min_size_band_stints` | 30      | 10 to 10,000  | the next run  |
| `tenure_baseline_max_age_years`        | 6       | 1 to 30       | the next run  |
| `tenure_typical_from_percent`          | 75      | 1 to 99       | the next read |
| `tenure_longer_from_percent`           | 125     | 101 to 199    | the next read |
| `tenure_much_longer_from_percent`      | 200     | 200 to 1000   | the next read |

The two minimums cannot go below 10. The ranges of the three percentages do not overlap, so `shorter`, `typical`, `longer` and `much_longer` stay in that order whatever a Member sets.

## Gates and authority

The job calls no provider, so it runs without `TALENT_INTELLIGENCE_ENABLED`. Stints come from global person profiles, not from a client's decisions, so no client's data-use rule applies. No Member door reads a baseline. The function is registered with the other functions in `apps/workflows/src/app/api/inngest/route.ts`.

## Invariants

- A median is never stored or returned without its stint count. Below the minimum no median is stored.
- A row is recomputed only when its stays, the policy or the rule version changed.
- A write never lowers a rule version and never stores a status that disagrees with the current minimum.
- No door answer, step output or log names a person, a title or an employer.
- The claim and the read write nothing.

## Known gaps

- The people are those Provena sourced, who were findable and in a role, so very short stays are under-counted.
- Only completed stays count, so people who are still there are left out and the median leans short.
- A person who left and came back is one span, so the time away counts as tenure and leans the median long.
- A redaction or a rebuild shows in the baselines at the next weekly run.
- A company's band comes from the latest headcount on `app.market_companies` only.
- No vendor tenure data is used, and no web door exists for a Member.
