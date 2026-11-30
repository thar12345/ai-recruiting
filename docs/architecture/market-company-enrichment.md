# Market company enrichment

Each tracked market company is enriched from Crustdata about once a calendar month. One paid call asks for its funding rounds, its headcount by function and its open jobs, and the answer is stored as append-only history. Every call is reserved from the talent intelligence cap before it is made and is fenced in PostgreSQL, so a company is not paid for twice in a month. The one-time headcount backfill, its ledger and its limit are separate and are described in [market-headcount-backfill.md](market-headcount-backfill.md). The cap and the policy are in [talent-intelligence.md](talent-intelligence.md). The tracked companies are in [market-signals.md](market-signals.md).

## Flow

### One daily run

1. `refresh-market-company-enrichment-v1` runs at 01:47 UTC. Without `TALENT_INTELLIGENCE_ENABLED` and `CRUSTDATA_API_KEY` it answers `configuration_unavailable` and calls no door.
2. A round is one step. `runMarketCompanyEnrichmentStep` calls `private.claim_market_company_enrichments` for at most five companies, leaving out the companies the run has finished with. A step that ends in a pacing wait is not a round, because the gate admits a paid call every four seconds and most steps would otherwise end after one call. A run ends with `round_limit` after forty rounds or after 400 waits, so it is at most 440 steps, and in practice the daily limit ends it first.
3. The claim first interrupts any paid call that has been `dispatching` for 15 minutes. Its reservation is settled at the reserve as an estimate and the row ends `interrupted`.
4. The claim then names tracked companies that are not blocked, in three bands: a company on an active Role's target list, a company with no completed fetch, and the rest. Within a band the company whose latest attempt is oldest comes first, a company never attempted before any, then by id. A company is named by id, band and the state of its Crustdata id, never by name.
5. A company is blocked when it is dormant, when it has a fetch of this UTC month that is not `refused` or `not_sent`, or when it was found `not_found` less than `company_enrichment_not_found_retry_days` ago.

### A company with no Crustdata id

1. The state of the id is `identify` when neither `app.market_companies.crust_company_id` nor a `crust_id` identifier holds one, `known` when exactly one distinct id is held, and `conflict` otherwise.
2. `private.begin_market_company_enrichment` with the stage `identify` takes the company's advisory key, checks eligibility and the state, passes the account's Crustdata pacing at 30 a minute and answers with the company's name and domain. It writes nothing.
3. The free `/company/identify` runs outside any transaction. `decideMarketCompanyIdentity` accepts a candidate only when it is the one distinct candidate at or above the confidence floor, or the one of several whose domain is the company's.
4. `private.record_market_company_enrichment_identity` stores a resolved id, its confidence and, only when the company has none, its industries. The tracking trigger attaches the identifier. An id the company already holds changes nothing, a different id or an id another company holds writes an `unresolved` identify row, and no match, an ambiguous match or a name that cannot be sent write a `not_found` or `unresolved` identify row.
5. A company in state `conflict` is recorded `unresolved` with `identity_conflict` and is never paid for.

### The paid call

1. `private.begin_market_company_enrichment` with the stage `enrich` checks eligibility, then that the company holds the id it is asked about, then reads the day's room without a lock so that a call the daily limit or the cap would refuse takes no pacing slot, then passes the pacing at 15 a minute.
2. Under the day's row lock it adds what enrichment holds and has settled today to the reserve. Over `company_enrichment_daily_limit_micro_usd` it answers `daily_limit_reached`, and over the room the cap leaves it answers `cap_reached`. Neither writes anything.
3. Otherwise it reserves `company_enrichment_reserve_micro_usd` under the purpose `company_enrichment` with the key `market-company-enrichment:<fetch id>` and inserts the fetch row as `dispatching`, with the reserve and the credit price fixed on it. The reservation and the row commit before the call.
4. The adapter sends one `POST /company/enrich` with `fields` of `headcount`, `funding` and `hiring`, under a 30 second deadline, a 4 MiB limit and no retry.
5. `selectStorableEnrichment` bounds the answer. `private.record_market_company_enrichment` settles the spend first, at the credits reported times the fixed credit price rounded up, or at the reserve when none were reported. A refusal that carries a retry-after also sets the cooldown of the account's pacing.
6. A completed answer is checked whole. A payload the database refuses settles the spend, stores no row and ends `completed` with `payload_refused`. A valid one adds a row only where it differs from the newest stored observation of its key.
7. A call that is `dispatching` after a crash is not sent again: the next claim after 15 minutes ends it `interrupted`. The company is retried the next month.

### What each outcome blocks

| Status        | Meaning                                                   | Blocks                               |
| ------------- | --------------------------------------------------------- | ------------------------------------ |
| `dispatching` | The call is in flight.                                    | The month.                           |
| `completed`   | The answer was read and its rows stored, or refused.      | The month.                           |
| `not_found`   | Crustdata does not know the company.                      | The retry days.                      |
| `unresolved`  | The identity is uncertain or in conflict.                 | The month.                           |
| `failed`      | An error that reported a charge.                          | The month.                           |
| `ambiguous`   | The call may have been charged and the answer is unknown. | The month.                           |
| `interrupted` | A crash left the call in flight.                          | The month.                           |
| `refused`     | Crustdata rejected the call before any charge.            | Nothing: the company is tried again. |
| `not_sent`    | The call never left the process.                          | Nothing: the company is tried again. |

A partial unique index on `app.market_company_enrichment_fetches` allows one row of a company and month whose status is not `refused` or `not_sent`.

## What is stored

| Series                | Shape read from the answer                                                                       | When it is not stored                                     |
| --------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Funding rounds        | `funding.milestones`, skipping a milestone marked `is_fund`.                                     | `absent` when missing, `unrecognized` when not an array.  |
| Headcount by function | `headcount.by_function_timeseries` as an object of team name to `{date, employee_count}` points. | `absent` when missing, `unrecognized` in any other shape. |
| Open jobs             | `hiring.open_jobs_timeseries` as `{date, open_jobs}` points, company totals only.                | `absent` when missing, `unrecognized` in any other shape. |

A round is keyed by its day and round type. A headcount point is keyed by the team name and the month, and the function is the team name's own in the closed role function list, or `other` with the name kept. An open jobs point is keyed by its month. Each series keeps the last point of each month, from 2000-01 to the current month and at most the last 120 months.

Lead investors are firms only. A name is kept when `investors_detailed` marks the same name with a firm type, and `crustFirmInvestorTypes` in `packages/integrations/src/crust/market-company-enrichment.ts` is empty, so every round stores its lead investors as unknown. A person is never stored. News, people, recent openings and any valuation are not requested or not read. Total headcount from this call is not stored, because the backfill and the daily snapshots own it.

## Components

| Layer                | File                                                                            |
| -------------------- | ------------------------------------------------------------------------------- |
| Domain               | `packages/domain/src/talent-intelligence/company-enrichment.ts`                 |
| Application          | `packages/application/src/talent-intelligence/company-enrichment.ts`            |
| Database adapter     | `packages/database/src/talent-intelligence/company-enrichment-repository.ts`    |
| Crustdata adapter    | `packages/integrations/src/crust/market-company-enrichment.ts`                  |
| Provider composition | `apps/workflows/src/lib/market-company-enrichment.ts`                           |
| Function             | `apps/workflows/src/inngest/refresh-market-company-enrichment.ts`               |
| Migration            | `supabase/migrations/20261129142623_talent_intelligence_company_enrichment.sql` |
| Database tests       | `supabase/tests/366_talent_intelligence_company_enrichment.test.sql`            |
| Catalogue test       | `scripts/database/talent-intelligence-company-enrichment-catalogue.test.ts`     |
| Concurrency lane     | `scripts/local/verify-talent-intelligence-spend-concurrency.ts`                 |

## Data

| Table                                          | Purpose                                                                                                                 | Status                                                                                                             |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `app.market_company_enrichment_fetches`        | One row per attempt: the free identify or the paid call with its reservation, price, cost, credits and series statuses. | `dispatching`, `completed`, `not_found`, `unresolved`, `refused`, `failed`, `ambiguous`, `interrupted`, `not_sent` |
| `app.market_funding_rounds`                    | One immutable observation of a round: the amount and the lead investors when proven firms.                              | none                                                                                                               |
| `app.market_company_function_headcount_points` | One immutable observation of a team's headcount in a month.                                                             | none                                                                                                               |
| `app.market_company_open_jobs_points`          | One immutable observation of a company's open jobs in a month.                                                          | none                                                                                                               |

The three history tables are append-only and carry the instant they were recorded from the clock. A later fetch that disagrees about a key adds a newer row. `private.latest_market_funding_rounds`, `private.latest_market_company_function_headcount` and `private.latest_market_company_open_jobs` return the newest row of each key, and `private.read_market_company_enrichment` returns them with the last fetch and the time of the last stored answer. No runtime role holds a privilege on any table. None holds personal data. They are exported in the backup. These tables are separate from `app.company_facts`, `app.company_headcount_history` and `app.company_funding_rounds`, which the sourcing checklist owns.

## Doors

| Door                                                | Caller           | Outcomes                                                                                                                         |
| --------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `private.claim_market_company_enrichments`          | `provena_worker` | `claimed`, `empty`, `invalid_request`.                                                                                           |
| `private.begin_market_company_enrichment`           | `provena_worker` | `admitted`, `waiting`, `cap_reached`, `daily_limit_reached`, `not_eligible`, `identity_changed`, `not_found`, `invalid_request`. |
| `private.record_market_company_enrichment_identity` | `provena_worker` | `identified`, `conflict`, `duplicate`, `recorded`, `not_eligible`, `not_found`, `invalid_request`.                               |
| `private.record_market_company_enrichment`          | `provena_worker` | `recorded`, `unchanged`, `not_found`, `invalid_request`.                                                                         |
| `private.read_market_company_enrichment`            | `provena_worker` | `loaded`, `not_found`.                                                                                                           |

The lock order of begin is the company's advisory key, the pacing gate, the day row and the reservation; its first look at the day's room takes no lock, so the day row is never taken before the gate. Record takes the pacing gate only to record a retry-after, then the fetch row, the day row and the reservation. Claim takes each stale fetch row with skip locked, then the day row and the reservation. No door takes a market refresh run, a tracking request or a job row.

## Invariants

- A company has at most one fetch of a UTC month whose status is not `refused` or `not_sent`.
- Every `enrich` fetch row is written in the transaction that writes its reservation, before the call.
- A `dispatching` row is settled once: by the record door, or by the claim as `interrupted` and charged its reserve. A record of a settled row is `unchanged` and charges nothing.
- A dormant company is never claimed. A `not_found` company is not claimed within the retry days.
- No history row is changed or deleted. A row is added only when it differs from the newest stored observation of its key.
- An identity conflict is never paid for.

## Known gaps

- The shapes of `headcount.by_function_timeseries`, of `hiring.open_jobs_timeseries` and of a firm in `investors_detailed`, the existence of a valuation field and the real price of a credit are not recorded from a real answer. Each fails closed until a recorded answer settles it.
- Three market signals read the stored history. `recent_raise` reads the funding rounds, `function_shrinking` the headcount by
  function and `hiring_slowdown` the open jobs, as described in [market-openness-score.md](market-openness-score.md). `private.read_market_signal_inputs`
  returns them through `private.market_signal_enrichment_json`, which reads the newest observation of each key through the three
  latest helpers and, for each series, the UTC day of the newest completed answer whose status for that series was `stored`. A
  `payload_refused` answer, an `absent` series and an `unrecognized` one give a series no day, and a rule over such a series is
  `unknown`. The funding rounds and the team headcount are also read by `private.load_market_company_as_of`, which returns the stored observations around a day for the questions in [company-as-of.md](company-as-of.md). No screen reads the history yet, and no TypeScript port calls `private.read_market_company_enrichment`; the signals read it through the helper above.
