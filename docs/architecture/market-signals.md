# Market signals

The market is every company a switched-on Role lists, kept once however many Roles name it. A
company is tracked the moment Exa confirms it on such a Role's list and becomes dormant only after
the policy's number of quiet days. A daily ledger caps what the market refresh may spend. The
switch, the target list and the policy row are in [autonomous-sourcing.md](autonomous-sourcing.md).

The tracking runs from existing doors. The headcount backfill doors and the daily snapshot doors call the
spend doors, as described in [market-headcount-backfill.md](market-headcount-backfill.md) and
[market-company-snapshots.md](market-company-snapshots.md). Only the backfill function, once a release operator
has confirmed a request, and the daily refresh and news research functions, behind `MARKET_REFRESH_ENABLED`, call them, through
their repositories. The daily door calls the dormancy pass. The daily function also evaluates every company's
signals and openness score, as described in [market-openness-score.md](market-openness-score.md). The daily news
research function queues one task for each industry and top company and stores sourced news signals, as described in
[market-news-research.md](market-news-research.md). No other
TypeScript code, Inngest function, adapter or screen calls the tracking or spend doors, and none reads these tables.

## Flow

1. Exa confirms a company. A lookup of a Role Brain company or a Member's company settles through
   `private.record_autonomous_sourcing_target_lookup`, a recommended company through
   `private.merge_autonomous_sourcing_target_list_build`, and a switched-on Role's existing list
   through `private.set_autonomous_sourcing`.
2. Each of the three calls `private.track_autonomous_sourcing_market_targets` once, for the
   companies it just confirmed, merged or listed.
3. The helper asks `private.autonomous_sourcing_market_targets` which of them a Role points at, and
   calls `private.track_market_company` for each, in ascending Exa company id order.
4. A caller reserves room under the day's cap with `private.reserve_market_refresh_spend` before a
   paid call, and settles the call with `private.settle_market_refresh_spend`.
5. The daily snapshot door, `private.enqueue_market_data_refresh`, runs
   `private.settle_market_company_tracking` once for the UTC day, inside its own transaction.

## Components

| Layer             | File                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| Domain vocabulary | `packages/domain/src/market-signals/tracking.ts`                      |
| Migration         | `supabase/migrations/20261122154202_market_company_tracking.sql`      |
| Database tests    | `supabase/tests/340_market_company_tracking.test.sql`                 |
| Catalogue test    | `scripts/database/market-signals-tracking-catalogue.test.ts`          |
| Concurrency lane  | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` |

The signals and the score are in [market-openness-score.md](market-openness-score.md). The domain file
holds the closed lists only. The numbers are in the policy row. The catalogue test fails when a literal in the migration differs from a list in the domain file.

## Data

| Table                                   | Purpose                                                                                                                             | Status                            |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `app.market_companies`                  | One row per Exa company id. The entry reason, the tracking state, the quiet day and the later columns.                              | `tracked`, `dormant`              |
| `app.market_refresh_runs`               | One row per UTC day: the cap copied from the policy, what is held, what was spent, the pass counts and what the snapshot queue did. | none                              |
| `app.market_refresh_spend_reservations` | One row per paid call: its purpose, its key, its held price and its cost once settled.                                              | `reserved`, `settled`, `not_sent` |

- `exa_company_id` is unique and at most 64 characters, as on a target company. The name and the
  website carry the target table's checks, and a website is at most 253 characters.
- The entry reason is `role_target`, `peer` or `news_event`. It is set on insert and never changed.
  Only `role_target` is written by any door.
- The headcount backfill doors write `crust_company_id`, the industries, the backfill status, its reason
  code, the match confidence and the settled time. The snapshot doors write the latest headcount, the latest
  stage, the latest snapshot day and the miss count. Only `private.apply_market_company_signals` writes the
  openness score, its day and the policy and rule versions of the evaluation, together. The backfill status
  starts `pending`.
- A dormant row always has a quiet day.
- A run row names the policy version it was created under. A reservation names its run row and
  optionally a market company. Both foreign keys restrict deletion.
- No application login holds a privilege on any table. Row-level security is on, and the only
  policy is `backup_select` for `provena_backup`. All three tables are exported.

## Policy columns

Seven columns on `app.autonomous_sourcing_policy_versions` carry the numbers. They were added with
defaults, so version 1 holds them with no new row. An eighth,
`market_backfill_daily_limit_micro_usd`, is the share of the day's cap the Crustdata backfill may hold
and spend. See the table in [autonomous-sourcing.md](autonomous-sourcing.md).

## A Role points at a company

`private.autonomous_sourcing_market_targets` is the one predicate, for one Role or, given null, every
Role. A target points when all of these hold.

- The Role's switch is on. A paused Role still points.
- The Role is active and not archived, and so is its Company.
- The target is in `private.autonomous_sourcing_listed_target_ids` for the Role.
- Its provider is Exa and it has a provider company id.
- Its status is `queued`, `searching` or `exhausted`. A company still to be looked up, one Exa did not
  know and one the engine dropped, for any reason, never points.
- It is not removed by a Member and `private.autonomous_sourcing_target_is_excluded` is false.
- It is on the list for a reason other than the market: its own group, or one of its source rows, is
  not `market`. A market target cannot keep its own company alive.

The relation is derived from the target list every time and never stored.

## One company

`private.track_market_company` takes the Exa id, a name, a website and an entry reason. It never raises.

1. An input that fails the table's own checks answers `invalid_request` and writes nothing. This
   keeps the record door, which runs after a paid call, from losing the answer.
2. An insert with `on conflict do nothing` adds the row as `tracked`. It waits on a concurrent
   insert of the same company, so two Roles confirming one company leave one row and no unique
   violation. The answer is `tracked`.
3. Otherwise one update locks the row. A dormant row becomes `tracked`, answer `revived`. A tracked
   row with a quiet day has the day cleared, answer `already_tracked`. A tracked row with none is
   not written, answer `already_tracked`.

Closed outcomes: `tracked`, `revived`, `already_tracked`, `invalid_request`.
`private.track_autonomous_sourcing_market_targets` returns how many companies it added or revived.

## Dormancy pass

`private.settle_market_company_tracking(run_date)` settles one UTC day, once. A second call for the
day answers `already_settled`. A null day raises.

1. Ensure the day's run row, locked for update.
2. In one ascending sweep of Exa ids, lock every market row, and insert a company a Role points at that
   has no row.
3. In new statements, so they read what the sweep waited for: revive a dormant company that a Role
   points at or that is live, clear the quiet day of a tracked one that is, make dormant a tracked
   company with neither whose quiet day is at least `market_dormant_after_days` old, and set the quiet
   day to the run day for a tracked company with neither and none.
4. Write the four counts and `tracking_settled_at` on the run row.

A company is live when its openness score is above zero, which the apply door guarantees means one of its
signals is live as of the score's day. The pass runs before the day's evaluation, so it reads the previous
score. The days come from the policy version the run row was created under. A company that is quiet for 89
days stays tracked, and goes dormant on the
ninetieth. Closed outcomes: `settled`, `already_settled`.

## Spend ledger

`private.reserve_market_refresh_spend(key, purpose, market company)` answers `admitted`,
`cap_reached` or `invalid_request`.

1. Validate the key (1 to 200 characters), the purpose and the company.
2. A key that holds a reservation answers `admitted` with `was_replayed` true and holds nothing more. A
   key reused for another purpose or company is `invalid_request`.
3. A day with no run row is created only when the price fits the current policy's cap, so a request
   over the cap writes no row.
4. `private.ensure_market_refresh_run` creates the row from the current policy and locks it. The
   price comes from the run row's own policy version: the lookup reserve, the news reserve, or the
   backfill credits times the credit price.
5. When cost plus held plus the price is above the cap, the answer is `cap_reached` and nothing is
   written. A price that brings the day exactly to the cap is admitted.
6. Otherwise insert the reservation and add to `reserved_micro_usd` and `admitted_count`.

`private.settle_market_refresh_spend(reservation, outcome, cost, reported)` ends a reservation. It
locks the run row of the day the reservation was admitted, then the reservation, the order reserve
takes. `settled` swaps the held price for the cost, which may be higher than the reserve, and counts a
settled call. `not_sent` gives the price back and requires a cost of zero. A reservation that is no
longer reserved answers `unchanged`. `reported` is false when a caller settles an estimate after a
crash. Closed outcomes: `settled`, `not_sent`, `unchanged`, `not_found`, `invalid_request`.

## Doors and authority

| Function                                           | Runtime | Purpose                                                |
| -------------------------------------------------- | ------- | ------------------------------------------------------ |
| `private.reserve_market_refresh_spend`             | worker  | Admit a paid call at its worst-case price.             |
| `private.settle_market_refresh_spend`              | worker  | End a reservation with its cost, or release it unsent. |
| `private.enqueue_market_data_refresh`              | worker  | Run the pass once a day and queue the day's lookups.   |
| `private.autonomous_sourcing_market_targets`       | no role | The predicate above.                                   |
| `private.track_market_company`                     | no role | Track one company.                                     |
| `private.track_autonomous_sourcing_market_targets` | no role | Track the companies a Role points at, in order.        |
| `private.market_refresh_reserve_micro_usd`         | no role | The price of one call for a purpose under a policy.    |
| `private.ensure_market_refresh_run`                | no role | The day's run row, created and locked.                 |
| `private.settle_market_company_tracking`           | no role | The daily dormancy pass.                               |

Every function is `security definer` with an empty search path. Tracking writes no audit row and no
outbox event, because its actor is always the system.

## Locks

Market rows are the last locks a door takes, in ascending Exa company id order. The record door tracks
one company. The merge tracks after its loop. The switch, the one-time fill and the pass track many
and take them in order, so two callers that overlap cannot wait on each other. The run row is locked
before a market row and before a reservation, by reserve, settle and the pass alike. The headcount
backfill doors take the Crustdata pacing gate before the run row, so a market row stays last. See
[market-headcount-backfill.md](market-headcount-backfill.md).
`scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` proves each wait with
`pg_blocking_pids`.

## Invariants

- A company appears once however many Roles name it (`market_companies_exa_company_key`).
- On a run row, `reserved_micro_usd` is the sum of its `reserved` reservations and `cost_micro_usd` the
  sum of its settled costs. The doors keep it, and `supabase/tests/340_market_company_tracking.test.sql`
  checks it.
- A reservation is admitted only when cost plus held plus the price is at most the day's cap.
- A run row's cap never changes after the row is created, so a later policy version changes neither
  the cap nor the prices of a day that has begun.
- A company is dormant only after the policy's quiet days with no Role pointing at it and no live
  signal, and any tracking brings it back.
- No private function names both a market table and `company_facts`. The market tables never read the
  evaluator cache in [sourcing-runs.md](sourcing-runs.md), a 30 day cache whose misses overwrite a row
  with nulls, and it never reads them.

## Known gaps

- The reserve and the settle are called by the headcount backfill, for a request an operator confirmed, and by
  the daily snapshot refresh, behind `MARKET_REFRESH_ENABLED`. With the gate off the pass does not run, so no
  company is judged quiet.
- The pass reads the score the previous day's evaluation wrote, so a signal that went live today keeps a company
  from going dormant only from the next pass.
- A run row that names a policy version added after the seed cannot be restored, because
  `app.autonomous_sourcing_policy_versions` is migration-recreated and a restore replays migrations
  only. See [autonomous-sourcing.md](autonomous-sourcing.md).
- A company is tracked only when a door confirms it or a Role is switched on. A company a Member
  removed and restored, a lifted exclusion and a reactivated Role are picked up by the next dormancy
  pass, not at once.
