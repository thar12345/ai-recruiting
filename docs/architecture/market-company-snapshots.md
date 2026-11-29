# Market company snapshots

Once a UTC day the market refresh asks Exa about each tracked market company, once, and keeps the answer:
a headcount, the total funding and the latest round when Exa knew the company, or a miss when it did not.
The market companies, the spend ledger and the dormancy pass are in [market-signals.md](market-signals.md).
The Crustdata headcount backfill shares the day's cap and the headcount points, as described in
[market-headcount-backfill.md](market-headcount-backfill.md).

The refresh is off unless `MARKET_REFRESH_ENABLED` is exactly `1` and `EXA_API_KEY` is set. Without both,
the daily function answers `configuration_unavailable` for its queue without calling the queue door, so the
dormancy pass does not run either and nothing is queued. A job already queued ends the same way without a
lookup. The daily function still evaluates the market signals, which calls no provider and spends nothing. See
[market-openness-score.md](market-openness-score.md).

## Flow

1. `enqueue-market-data-refresh-v1` runs at 03:37 UTC. When the refresh is available it first opens the day's
   scheduled run with `private.open_scheduled_market_refresh`, and waits a minute at a time while a manual run is
   running. It then calls `private.enqueue_market_data_refresh` in batches of 250 until the door says it has no
   more, at most thirty times. See [market-refresh-runs.md](market-refresh-runs.md).
2. The door locks the day's run row, settles the dormancy pass once, and queues one job run and one
   `provena/market-company.refresh.requested.v1` event for each tracked company that has no job today.
3. `refresh-market-company-v1` runs one job. `private.claim_market_company_refresh` leases it for 660
   seconds and returns the company's Exa id and the text to send.
4. The step refuses text that mentions a protected attribute, then waits for the shared Exa gate.
5. `private.begin_market_company_refresh` reserves the lookup under the day's cap and writes the snapshot as
   `dispatching`, in one transaction, before the call.
6. The step sends one lookup and accepts only the entity whose Exa id is the company's.
7. `private.complete_market_company_refresh` settles the reservation, writes the answer, updates the
   company and ends the job. A lookup that never reached Exa is handed back for another round.
8. A step that cannot end the job without a lookup uses `private.fail_market_company_refresh`. The failure
   handler uses `private.dead_letter_market_company_refresh`.
9. After a recorded answer, matched or a miss, a step of its own evaluates the company's market signals. See
   [market-openness-score.md](market-openness-score.md).

## Components

| Layer             | File                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| Domain vocabulary | `packages/domain/src/market-signals/snapshots.ts`                     |
| Event contract    | `packages/contracts/src/outbox-events.ts`                             |
| Migration         | `supabase/migrations/20261123020601_market_company_snapshots.sql`     |
| Database tests    | `supabase/tests/342_market_company_snapshots.test.sql`                |
| Catalogue test    | `scripts/database/market-signals-snapshots-catalogue.test.ts`         |
| Concurrency lane  | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` |
| Use cases         | `packages/application/src/market-company-refresh.ts`                  |
| Repository        | `packages/database/src/market-company-refresh-repository.ts`          |
| Daily function    | `apps/workflows/src/inngest/enqueue-market-data-refresh.ts`           |
| Company function  | `apps/workflows/src/inngest/refresh-market-company.ts`                |
| Availability      | `apps/workflows/src/lib/market-refresh.ts`                            |
| Provider fake     | `packages/testkit/src/exa-fakes.ts`                                   |

The domain file holds the closed lists only. The catalogue test fails when a literal in the migration
differs from a list in the domain file, and when the worker's result code differs from the one the database
derives.

## Data

| Table                                 | Purpose                                                                                              | Status                                                       |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `app.market_company_snapshots`        | One row per intent to ask Exa about one company on one day, written before the call.                 | `dispatching`, `observed`, `not_sent`, `uncertain`, `failed` |
| `app.market_refresh_runs`             | Gains `snapshot_enqueued_at`, `snapshots_queued`, `snapshots_cap_deferred` and `snapshot_stop_code`. | none                                                         |
| `app.job_runs`                        | A company's job: type `refresh-market-company-v1`, subject `market_company`, bulk lane.              | the shared work statuses                                     |
| `app.market_company_headcount_points` | Gains `snapshot_id`. A matched snapshot with a headcount adds one `exa` point for its day.           | none                                                         |

- A snapshot names its company, its day, its job run and its reservation. `snapshot_on` is the day the job was
  queued for. Each reservation belongs to one snapshot, keyed by the snapshot's id.
- An `observed` snapshot is a hit (`matched` true, with whichever of headcount, funding total, round token and
  round day Exa reported) or a miss (`matched` false, every figure null). A headcount is at least 1, because a
  zero would read as a company that shrank to nothing.
- `error_code` is a closed provider code, or `lookup_interrupted` for a row a crash left `dispatching`. No
  provider text is stored.
- `job_runs_market_company_refresh_day_key` allows one job per company per day. The shape check
  `job_runs_market_company_refresh_shape_check` fixes the lane, the subject, the attempt and a bucket. For this
  job type `refresh_bucket` is the UTC day, where a Company Brain refresh uses the first day of a month.
- A point is `crust` with a fetch and no snapshot, or `exa` with a snapshot and no fetch. The unique key
  stays one point per company, provider and day, and the points stay immutable.
- No application login holds a privilege on the snapshot table. Row-level security is on, and the only policy is
  `backup_select` for `provena_backup`. The table is exported.

## One lookup per company per day

The provider has no idempotency key, so the snapshot row is the fence.

- `market_company_snapshots_company_day_key` allows one snapshot per company and day whose status is not
  `not_sent`. A lookup that never reached Exa is history, and a later attempt may follow it.
- A row left `dispatching` by a lapsed claimant becomes `uncertain` with `lookup_interrupted` at the next claim
  or the dead letter. It is charged the reserve with the cost not reported, no miss is counted, and the job ends
  `lookup_interrupted`.
- An answer recorded after the claim lapsed is kept, because the provider was paid. The record answers `stale`
  and the next claim ends the job from the recorded answer. A record that arrives after the interrupt is
  `unchanged` and charges nothing again.
- A record the database refuses throws. The row stays `dispatching` and is never sent again.

## The daily door

`private.enqueue_market_data_refresh(batch, correlation)` queues the day in batches.

- It answers `already_enqueued` once a call has ended the queue, so a retry or a second run queues nothing.
- Companies are ordered by their latest snapshot day that was not `not_sent`, oldest first, a company with none
  first, then by Exa id. A dormant company is never queued.
- A call queues the least of the batch, the companies left, and what the rest of the cap pays for at
  `market_lookup_reserve_micro_usd`: the room under the cap, less the jobs already queued today that hold no
  reservation yet.
- The call that ends the queue stamps `snapshot_enqueued_at` and counts the companies it left out in
  `snapshots_cap_deferred`. They come first the next day.
- Each event carries identifiers only: the eight envelope keys, a null company, Role and candidacy, and the job
  as its record.
- A manual refresh is a second producer. `private.queue_market_refresh_snapshots` writes the same job and event for the
  tracked companies a Member's run admitted that have no job today, and a link row for each. It takes the day's run row
  as the daily door does, so the two queues serialize and a company never has two jobs. It never stamps the run row. A
  company a manual run queued is skipped by the daily door, and one the daily door queued is skipped by the run.

## Recording an answer

| Status          | Reservation                        | Company                                                                 | Job result                             |
| --------------- | ---------------------------------- | ----------------------------------------------------------------------- | -------------------------------------- |
| `observed` hit  | settled at the reported cost       | misses reset, latest headcount, stage and day set from what Exa carried | succeeded `observed`                   |
| `observed` miss | settled at the reported cost       | one more miss, at most 32767                                            | succeeded `not_matched`                |
| `uncertain`     | settled at the cost or the reserve | unchanged                                                               | failed `uncertain`                     |
| `failed`        | settled at the cost or nothing     | unchanged                                                               | failed `provider_failed`               |
| `not_sent`      | given back                         | unchanged                                                               | pending again, or failed with the code |

A figure the answer does not carry keeps its earlier value on the company. A hit with a headcount also adds one
`exa` point. A refusal of the account (authentication, credits or entitlement) sets `snapshot_stop_code` on the
day's run row, and the rest of the day's jobs end `provider_refused_today` without a lookup.

## The worker step

`runMarketCompanyRefreshStep` runs one claim of the job.

- The query is the company's name and website cut at 200 characters, with `numResults` 10, which Exa prices
  the same as five. The Exa id and the text never leave the step.
- A 429 records one shared cooldown through `SourcingChatExaAdmission`, hands the job back, and the function
  sleeps for what Exa asked, from 5 seconds to 15 minutes. A retryable failure is handed back the same way.
- The function runs at most three rounds. The last ends the job `provider_rate_limited` or `provider_unavailable`.
- A busy gate hands the job back, and ends it `provider_rate_limited` on the last round. An unavailable gate
  ends it `gate_unavailable`.
- A cap that is reached, a job not begun on its own day (`expired`) and a refused day end the job with no row.
- A step result and a log record carry identifiers, codes and counts. No name, website, Exa id or figure leaves
  the step.

## Doors and authority

| Function                                      | Runtime | Purpose                                                  |
| --------------------------------------------- | ------- | -------------------------------------------------------- |
| `private.enqueue_market_data_refresh`         | worker  | Settle the dormancy pass once and queue the day's jobs.  |
| `private.claim_market_company_refresh`        | worker  | Lease a job, settle what a lapse left, name the company. |
| `private.begin_market_company_refresh`        | worker  | Reserve the lookup and write the dispatching snapshot.   |
| `private.complete_market_company_refresh`     | worker  | Record the answer, then end or release the job.          |
| `private.fail_market_company_refresh`         | worker  | End or release a job that sent no lookup.                |
| `private.dead_letter_market_company_refresh`  | worker  | End a job whose retries are exhausted.                   |
| `private.interrupt_market_company_refresh`    | no role | Settle the lookup a lapsed claimant left in flight.      |
| `private.end_market_company_refresh_job`      | no role | End a job with a result code.                            |
| `private.market_company_snapshot_result_code` | no role | The result code a snapshot implies.                      |

Every function is `security definer` with an empty search path. A worker door fences on the claim token and a
live lease, except the record, which the provider's payment makes unconditional.

## Locks

Every worker door locks the job run first, then the day's run row, then the market company last. A snapshot is
locked only by a door that holds its job run. The daily door locks the run row, then the market rows in ascending
Exa id order through the dormancy pass, and only inserts after that. No door here takes a pacing gate: the worker
admits a lookup through the shared Exa gate in its own transaction before it calls begin, and the Crustdata
backfill takes its gate before the run row. The concurrency lane proves each wait with `pg_blocking_pids`.

## Invariants

- A company has at most one snapshot a day that was not left unsent.
- A snapshot's reservation is settled once, and the day's held amount and cost equal the sums of its
  reservations.
- A miss never carries a figure, and a headcount is never zero.
- A job is queued within the day's cap, ends on the day it was queued for or expires, and ends only with a code
  from the domain's list.
- Events carry identifiers only.
- No private function names both the snapshots and `company_facts`.

## Known gaps

- No screen, signal or score reads the snapshots or the `exa` points, and nothing acts on `consecutive_misses`.
- A company tracked after the daily door ran is first asked the next day.
- The daily function queues at most 7,500 companies a day. The cap pays for fewer.
- Snapshots are kept forever. No job prunes them.
