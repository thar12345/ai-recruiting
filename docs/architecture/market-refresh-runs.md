# Market refresh runs

A refresh of the market tracker is a run: the scheduled run the 03:37 UTC cron opens, or a manual run a Member asks for after reading what it would cost. Every run is one row that says who started it, when it started and ended, what it counted and spent, and how it ended, and a Member can load what it changed. A manual run reuses the tracker's own jobs and reservations under the tracker's daily cap and never has a budget of its own. The jobs are in [market-company-snapshots.md](market-company-snapshots.md) and [market-news-research.md](market-news-research.md). The tables and the cap are in [market-signals.md](market-signals.md).

## Flow

### A Member asks for a manual run

1. A Member reads `private.estimate_market_refresh`: the companies in scope, the news tasks the day could still queue, the cost upper bound, the day's cap with what is spent and held, the manual runs requested today and the limit, the active run that is not past its deadline, whether the day's scheduled run is pending and the decision. The use case is `estimateMarketRefresh` in `packages/application/src/talent-intelligence/market-refresh.ts`. It derives the decision again with `decideMarketRefreshRequest` and throws `market_refresh_estimate_mismatch` when the database answered another.
2. The Member calls `private.request_market_refresh` with a key. The door checks the active Member pair, takes the Member row for share and the advisory lock every request and open takes, replays a stored key, closes overdue runs, and recomputes the estimate. It never compares it with the one the Member read.
3. The decision is made in a fixed order: `already_running`, then `scheduled_run_pending`, then `rate_limited`, then `nothing_to_refresh`, then `cap_too_low`. `scheduled_run_pending` holds from 03:37 UTC until the day has a scheduled run, so a manual run never starts under the cron that is about to open the day. Any answer but `admissible` writes nothing and spends nothing, and returns the estimate it was held to.
4. An admitted request writes the run `queued` with its estimate and deadline, its job run and an ids-only `provena/market-refresh.requested.v1` event in one transaction, and one `market_signals.refresh_requested` audit row with ids, the trigger and the estimate.

### The run

1. `run-market-refresh-request-v1` claims the job. The run becomes `running` with its start.
2. Without the refresh gate the run is settled `failed` with `configuration_unavailable`: nothing is queued and nothing is spent.
3. `private.queue_market_refresh_snapshots` queues the snapshot jobs in batches of at most 250 (up to 24 calls, three times what 2,000 companies need, because a retried step can use a call), up to the companies the request admitted and what the rest of the day's cap pays for. Each job and event is the one the daily door writes, plus a link row.
   If 24 calls leave the queue unfinished the function fails, so the run is dead-lettered as `retries_exhausted` at once instead of idling to its deadline.
4. The function reads progress every minute until every linked job has ended, the deadline passes or a door has closed the run.
5. `private.queue_market_refresh_news` asks the day's news door once and links the tasks it queued. Without the news gate it records `configuration_unavailable` and calls nothing. A day whose news was already asked records `already_enqueued`, so the 05:13 cron answers the same.
6. The function waits for the linked tasks, then runs the daily scoring pass that the 03:37 cron runs. It is `runMarketSignalRecomputePass` in `apps/workflows/src/inngest/market-signal-recompute-pass.ts`.
7. `private.settle_market_refresh_request` ends the run. A manual run whose queue deferred a company for the cap, or whose linked job or task ended `cap_reached`, is `stopped_at_cap`; the scheduled run is when the day's door deferred a company or an unlinked job or task of the day ended `cap_reached`, and a manual run's linked jobs never count toward it. Any other is `completed`. A run past its deadline is `failed` with `deadline_passed`.

### The scheduled run

1. The 03:37 cron calls `private.open_scheduled_market_refresh` first, when the refresh is available. A manual run that is running keeps the cron waiting: it sleeps a minute at a time, and the 05:13 cron waits the same way through `private.load_active_market_refresh`. If the 160 waits run out the cron stops waiting, leaves the day's scheduled run unopened and still queues and scores, so a manual run cannot cost the day its work. Because the database refuses a manual request from 03:37 UTC until the day has a scheduled run, a manual run cannot start under the cron.
2. The door writes the day's row `running` with a job and event, and the same function claims it. The cron queues and scores as it always did. The function only watches the day's snapshot queue, news queue and the jobs and tasks no manual run linked, every ten minutes, and settles when they end or the deadline passes.
3. Without the refresh gate the cron opens no row.

### What a run changed

1. A Member calls `private.load_market_refresh_changes` for a run. It returns the run, its window, the three thresholds of the current policy and six lists, each cut at the limit with its total.
2. `loadMarketRefreshChanges` reads the lists as changes with `classifyMarketRefreshChanges` in `packages/domain/src/talent-intelligence/market-refresh.ts`: companies added, signals gained and lost, companies gone dormant, new funding, headcount moves past the thresholds, and openness moves, each with the company and its before and after values.

## Components

| Layer         | File                                                                             |
| ------------- | -------------------------------------------------------------------------------- |
| Domain        | `packages/domain/src/talent-intelligence/market-refresh.ts`                      |
| Vectors       | `packages/domain/src/talent-intelligence/market-refresh.vectors.json`            |
| Application   | `packages/application/src/talent-intelligence/market-refresh.ts`                 |
| Adapter       | `packages/database/src/talent-intelligence/market-refresh-repository.ts`         |
| Event         | `packages/contracts/src/outbox-events.ts`                                        |
| Function      | `apps/workflows/src/inngest/run-market-refresh-request.ts`                       |
| Scoring pass  | `apps/workflows/src/inngest/market-signal-recompute-pass.ts`                     |
| 03:37 cron    | `apps/workflows/src/inngest/enqueue-market-data-refresh.ts`                      |
| 05:13 cron    | `apps/workflows/src/inngest/enqueue-market-news-research.ts`                     |
| Migration     | `supabase/migrations/20261130133855_talent_intelligence_market_refresh_runs.sql` |
| Database test | `supabase/tests/396_talent_intelligence_market_refresh_runs.test.sql`            |
| Catalogue     | `scripts/database/talent-intelligence-market-refresh-catalogue.test.ts`          |
| Lane          | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts`            |

The domain tuples are also literals in the migration, and the catalogue test fails when one differs. The estimate and decision vectors are run by the domain test and by pgTAP.

## Data

| Table                                 | Purpose                                                                                                                                 | Status                                                       |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `app.market_refresh_requests`         | One row per run: trigger, who asked, key, job, times, deadline, estimate, queue counters, news outcome, result counts and spend.        | `queued`, `running`, `completed`, `stopped_at_cap`, `failed` |
| `app.market_refresh_request_jobs`     | The snapshot jobs and news task jobs a manual run queued. The scheduled run's work is the day's work with no row here.                  | none                                                         |
| `app.market_company_openness_changes` | A company's openness score before and after, one row for each change including its first score. It has no immutable trigger on purpose. | none                                                         |

- A failed run holds `configuration_unavailable`, `deadline_passed` or `retries_exhausted`. Checks pair the status with the start, the end, the result code, the estimate and the counts.
- A unique index allows one `queued` or `running` row, and another allows one scheduled row for a day.
- `app.market_refresh_runs` stays the day's spend row. A run's spend is the settled cost of the reservations of its snapshots, news tasks and their candidates.
- No runtime holds a privilege on a table. Row-level security is on and the only policy is `backup_select`. All three tables are exported.

## Policy settings

| Setting                              | Meaning                                                                              |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| `manual_refresh_daily_limit`         | Manual runs requested in a UTC day, whatever became of them. 0 stops manual refresh. |
| `manual_refresh_max_companies`       | The most companies one manual run snapshots.                                         |
| `refresh_headcount_move_min_percent` | The smallest headcount change, in percent, that lists as a move.                     |
| `refresh_headcount_move_min_people`  | The smallest headcount change, in people. A move must reach both.                    |
| `refresh_openness_move_min_points`   | The smallest score change that lists as a move. A first score counts at it.          |

The first two are read when a request is made. The three thresholds are read when a run's changes are loaded.

## Attribution

- A manual run's work is its linked jobs and tasks. The scheduled run's work is the run date's work that no manual run linked.
- Signals gained and lost, openness changes, companies added and companies gone dormant belong to the run whose window holds them: from its start, up to but not including its end. Only one run is active at a time, so windows never overlap.
- Funding and headcount pair each observed, matched snapshot of the run with the company's latest earlier observed, matched snapshot.
- Counts are stored when a run ends and read live while it is active.

## Deadline and expiry

A manual run's deadline is the least of 120 minutes after the request and 15 minutes into the next UTC day. The scheduled run's is 30 minutes into the next UTC day. `private.expire_market_refresh_requests` closes every active run past its deadline as `failed` with `deadline_passed`, from the request, open and settle paths, and ends it at its deadline. A claim or a queue door that finds its run past the deadline closes it the same way and answers `stale`, so an event delivered late queues no paid lookup. A dead function therefore blocks refreshes only until its deadline. `private.estimate_market_refresh` and the request door ignore a run past its deadline, so an overdue row never answers `already_running`. `private.load_active_market_refresh` reads a run past its deadline as none, so a cron's wait is bounded.

## Doors and authority

| Function                                       | Runtime | Purpose                                                     |
| ---------------------------------------------- | ------- | ----------------------------------------------------------- |
| `private.estimate_market_refresh`              | web     | What a request costs and would be answered now.             |
| `private.request_market_refresh`               | web     | Ask for a manual run.                                       |
| `private.load_market_refresh_runs`             | web     | A page of runs, newest first, with live counts when active. |
| `private.load_market_refresh_changes`          | web     | What a run changed.                                         |
| `private.open_scheduled_market_refresh`        | worker  | Open the day's run, or wait for a manual one.               |
| `private.load_active_market_refresh`           | worker  | The active run that is not past its deadline.               |
| `private.claim_market_refresh_request`         | worker  | Claim the run's job.                                        |
| `private.queue_market_refresh_snapshots`       | worker  | Queue a manual run's snapshot jobs.                         |
| `private.queue_market_refresh_news`            | worker  | Ask for the day's news once.                                |
| `private.read_market_refresh_request_progress` | worker  | What the run still waits for.                               |
| `private.settle_market_refresh_request`        | worker  | End a running run.                                          |
| `private.dead_letter_market_refresh_request`   | worker  | The retries-exhausted state.                                |

Eleven helpers are granted to no role. Every function is `security definer` with an empty search path. Each web door starts with the active Member pair and answers `actor_forbidden` without writing. `packages/database/src/client.ts` refuses a web method on the worker runtime and the reverse. `private.apply_market_company_signals` appends one openness change row when it changes a company's score, while it holds the company row.

## Locks

The request and open doors take the advisory lock, then close overdue runs (the job run, then the request), then write. The claim, settle and dead-letter doors take the job run, then the request, and never the advisory lock. The two queue doors take the job run, then the request, then the day's run row, which the daily doors take first, so a manual and a daily queue serialize. No refresh door takes a market company row. `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` proves each wait with `pg_blocking_pids`.

## Invariants

- At most one run is queued or running.
- A refusal writes nothing and spends nothing.
- A company has one refresh job a day, whoever queued it.
- A manual run spends only through the existing jobs' reservations, under the day's cap.
- A run ends once. A repeat settle, a late settle and a dead-letter after another door closed it change nothing.
- An event, a step output and a log line carry identifiers, codes and counts only.
- No function of this slice names `company_facts`.

## Known gaps

- No screen calls the web doors.
- `scheduled_run_pending` holds until the cron opens the day. If the cron never runs, or the refresh gate is off so that it opens no row, manual refresh waits until the next UTC day.
- The web cannot see the worker's gate. With the refresh gate off an admitted run is recorded `failed` with `configuration_unavailable` and no spend.
- The headcount backfill is not part of a manual run.
- A change that happens between two runs belongs to neither.
