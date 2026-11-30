# Company as of a date

A tracked company can be asked what it looked like on a past day: its headcount, size band, last funding round, total raised, stage and the headcount of one team. It is read from history that is already stored, so the module calls no provider, fetches nothing on demand and adds no table. The history comes from the headcount points and the monthly enrichment described in [market-company-enrichment.md](market-company-enrichment.md), and the companies are the tracked ones in [market-signals.md](market-signals.md). The module sits in [talent-intelligence.md](talent-intelligence.md).

## Flow

### One batch

1. A caller passes questions to `answerMarketCompanyAsOfQuestions` in `packages/application/src/talent-intelligence/company-as-of.ts`. A question is `as_of` (a company, a day and optionally a team), `early_joiner` (a company and a day, month or year start) or `growth` (a company, a start day and an end day).
2. The use case refuses the whole batch as `invalid_request`, before any read, for no question or more than 500, a malformed id, a day that is not a calendar day or is before 1900-01-01 or after today in UTC, a team that is not one of the twelve, a start that is not a date, or an end before its start.
3. It builds the fewest pairs of company, day and team: an `as_of` question one, an `early_joiner` question one (the first day its start can be), a `growth` question two. One call to `loadMarketCompanyAsOfHistories` reads them all.
4. `private.load_market_company_as_of` returns the stored observations next to each requested day and never applies a rule. It refuses the same inputs with `invalid_request`, and more than 1000 pairs.
5. The use case checks that every asked company came back once, else it throws. It answers each question with the pure functions in `packages/domain/src/talent-intelligence/company-as-of.ts` and returns the answers in the order the questions came.

### What the door returns

For each distinct company, ordered by id:

- the tracking status: `tracked`, `dormant`, or `untracked` for an id with no market company, which has nothing else;
- the listing day;
- the UTC day of the newest enrichment fetch that completed and stored its funding, null when none did;
- every latest funding round, from `private.latest_market_funding_rounds`;
- for each requested day and each provider, the latest headcount point on or before it and the earliest after it;
- for each requested team and day, the team month on or before the day and the one after it, every label of the team summed with the count of labels. The label `other` is never returned.

The true nearest point to a day is always one of its two neighbours, so the observations a batch carries for several days of one company are exact for each. SQL holds no window.

## What an answer holds

Each part is known or unknown with its own reason. A known part never depends on another.

| Part           | Rule                                                                                                                                                            | Unknown reasons                                                                |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Headcount      | The point nearest the day within the tolerance, from either provider. A tie goes to the earlier day, and the same day from both goes to Crustdata.              | `no_points`, `outside_tolerance`                                               |
| Size band      | The band of a known headcount: `up_to_10`, `11_to_50`, `51_to_200`, `201_to_500`, `501_to_1000`, `1001_to_5000`, `5001_to_10000`, `over_10000`.                 | `headcount_unknown`                                                            |
| Last round     | The last round announced on or before the day. A round on the day counts. On one day a neutral round sorts before an unplaced one and that before a staged one. | `funding_not_enriched`, `funding_stale`, `no_round_before`                     |
| Total raised   | The sum of every round on or before the day, whatever its type.                                                                                                 | `funding_not_enriched`, `funding_stale`, `no_round_before`, `amount_missing`   |
| Stage          | `public` from a listing day on or before the day. Otherwise the stage of the last round that is not neutral.                                                    | `funding_not_enriched`, `funding_stale`, `no_round_before`, `round_not_staged` |
| Team headcount | The team month whose last observed day is nearest the day within the tolerance, a tie going to the earlier. Null when no team was asked.                        | `no_points`, `outside_tolerance`                                               |

`amount_missing` carries the sum of the known amounts and how many rounds had none. No round before the day never gives a stage such as `pre_seed`.

### Tolerance and funding coverage

- A point is within the tolerance when it is within `company_as_of_headcount_tolerance_months` whole calendar months of the day, either side, inclusive. A month that does not have the day clamps to its last day.
- Funding is `funding_not_enriched` when no fetch ever stored it, even if a round is held. It is `funding_stale` when the day is more than the tolerance after the day funding was last stored, because a later round could be missing. A listing day still proves `public`.
- Headcounts of the two providers are never put on one scale. An answer takes the nearest point whichever provider it is from, and growth uses one provider.

### Stages

The stage list is `pre_seed`, `seed`, `series_a` to `series_h`, then `public`, and a stage's rank is its position from 1. The round types `pre_seed`, `seed` and `series_a` to `series_h` map to themselves, and `ipo` and the `post_ipo_` types to `public`. `convertible_note`, `debt_financing`, `grant`, `non_equity_assistance` and `secondary_market` leave the stage as it was. Any other type, such as `angel`, `series_unknown` or `venture_round`, is not placed and answers `round_not_staged`. The map is fixed in the domain, not read from the Member-editable market signal rules, and `scripts/database/talent-intelligence-company-as-of-catalogue.test.ts` keeps every staged type inside that rules document's default round types.

## Early joiner and growth

An early joiner answer is `yes`, `no` or `unknown`, with the figures it used.

1. The start is a day, a month or a year, and its first and last possible days bound it.
2. The headcount part reads the headcount on the first day. Below `company_early_joiner_headcount_under` is `yes`, at or above is `no`, and an unknown headcount is `unknown`. A year start has an unknown headcount part.
3. The round part names the stage at `company_early_joiner_before_stage_rank`. It is `no` when a stage of that rank or above, or a listing, was reached on or before the first day. It is `yes` when a stage of that rank or below is reached only after the last day and none of that rank or above falls on or before it. Otherwise it is `unknown`: a round inside the start's own month or year proves neither, whatever follows it.
4. The answer is `yes` when either part is `yes`, `no` when both are `no`, and `unknown` otherwise.

Growth while there answers the headcount on a start day and an end day and their ratio in basis points, rounded down. Both figures come from one provider, Crustdata when it has a point near both days and Exa otherwise. It is unknown with `start_unknown`, `end_unknown`, `no_common_provider` or `start_zero`.

## Components

| Layer            | File                                                                       |
| ---------------- | -------------------------------------------------------------------------- |
| Domain           | `packages/domain/src/talent-intelligence/company-as-of.ts`                 |
| Domain policy    | `packages/domain/src/talent-intelligence/policy.ts`                        |
| Application      | `packages/application/src/talent-intelligence/company-as-of.ts`            |
| Database adapter | `packages/database/src/talent-intelligence/company-as-of-repository.ts`    |
| Migration        | `supabase/migrations/20261129214918_talent_intelligence_company_as_of.sql` |
| Database tests   | `supabase/tests/369_talent_intelligence_company_as_of.test.sql`            |
| Catalogue test   | `scripts/database/talent-intelligence-company-as-of-catalogue.test.ts`     |

## Door and settings

| Door                                | Caller           | Outcomes                     |
| ----------------------------------- | ---------------- | ---------------------------- |
| `private.load_market_company_as_of` | `provena_worker` | `loaded`, `invalid_request`. |

The door takes no lock, writes nothing and is stable. The adapter reads every result with exact keys and refuses a company that was not asked about, a team that was not asked for, an untracked company that carries anything, and more observations than the asked days can have. `packages/database/src/client.ts` serves the method to the worker runtime only.

| Setting                                    | Default | Member limits |
| ------------------------------------------ | ------- | ------------- |
| `company_as_of_headcount_tolerance_months` | 3       | 1 to 12       |
| `company_early_joiner_headcount_under`     | 50      | 2 to 100,000  |
| `company_early_joiner_before_stage_rank`   | 5       | 1 to 11       |

Rank 5 is `series_c`. The settings take effect at the next read. The door returns them with the policy version it read them from.

## Invariants

- A headcount is never taken from a point outside the tolerance, and a stage is never inferred from the absence of a round.
- A company that is not tracked answers `untracked`. A dormant company is answered from its stored history and says it is dormant.
- The door and the use case return company figures, round types, amounts and days only: no name, domain, investor or person.
- The door reads none of `app.company_facts`, `app.company_headcount_history` and `app.company_funding_rounds`, which the sourcing checklist owns.

## Known gaps

- Nothing calls the use case yet, and no web door exists for a Member.
- A company known only from Exa has points from the day tracking began, so most past days are unknown for it until its funding is enriched.
- The round types Crustdata sends and the shape of its headcount by team are not recorded from a real answer, so a round type this module does not place answers `round_not_staged` and a team answer stays unknown until a team month is stored.
- A round whose type is corrected on the same day is stored under a new key, so both observations are returned and both count toward the total.
