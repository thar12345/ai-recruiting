# Market headcount backfill

A market company's headcount history is fetched from Crustdata once. A release operator confirms one
bulk request for the companies tracked so far, and a daily door queues an automatic request for the
companies tracked after the first bulk request. The market companies, the spend ledger and the policy
row are in [market-signals.md](market-signals.md).

`backfill-market-headcount-v1` calls the worker doors through the database repository and the Crustdata
adapter. `scripts/operators/market-headcount-backfill.ts` calls the operator door. Until an operator confirms
a request, the daily door queues nothing and no company is identified or paid for.

## Flow

1. The operator inspects with the script. `private.prepare_market_headcount_backfill` counts the pending
   tracked companies, prices them at the current policy and writes nothing.
2. The operator confirms with the inspected count, a credit ceiling and a key. The door writes the
   request, its job run, the `provena/market-headcount.backfill.requested.v1` event and an audit row in
   one transaction.
3. The function claims the job with `private.claim_market_headcount_backfill`, which names the next
   companies of the request's scope.
4. For each company the function asks `private.admit_market_backfill_fetch` for the free identify, calls
   Crustdata, judges the candidates and records the answer with `private.record_market_company_identity`.
   A company with no confident match ends `not_found` and is never paid for.
5. For an identified company the function asks the same door for the paid fetch. The door reserves the
   price under the day's cap and writes the fetch as `dispatching` in one step.
6. The function calls Crustdata and settles with `private.settle_market_headcount_fetch`, which stores the
   points, charges the cost and ends the company.
7. The function hands the job back with `private.release_market_headcount_backfill` between steps and ends
   it with `private.complete_market_headcount_backfill`. The daily door, `private.queue_market_headcount_backfill_runs`,
   continues a request that waited for the cap and queues the automatic request. The function runs it
   from a cron step at 04:07 UTC, after the daily Exa snapshot queue (03:37 UTC), so the snapshots the day
   needs hold their share of the cap first.

## Components

| Layer             | File                                                                  |
| ----------------- | --------------------------------------------------------------------- |
| Domain vocabulary | `packages/domain/src/market-signals/headcount-backfill.ts`            |
| Event contract    | `packages/contracts/src/outbox-events.ts`                             |
| Migration         | `supabase/migrations/20261122204847_market_headcount_backfill.sql`    |
| Database tests    | `supabase/tests/341_market_headcount_backfill.test.sql`               |
| Catalogue test    | `scripts/database/market-headcount-backfill-catalogue.test.ts`        |
| Concurrency lane  | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` |
| Step and ports    | `packages/application/src/market-headcount-backfill.ts`               |
| Crustdata adapter | `packages/integrations/src/crust/market-headcount-history.ts`         |
| Repository        | `packages/database/src/market-headcount-backfill-repository.ts`       |
| Operator script   | `scripts/operators/market-headcount-backfill.ts`                      |
| Operator workflow | `.github/workflows/market-headcount-backfill.yml`                     |
| Function          | `apps/workflows/src/inngest/backfill-market-headcount.ts`             |
| Adapter selection | `apps/workflows/src/lib/market-headcount-history.ts`                  |
| Provider fake     | `packages/testkit/src/market-headcount-history-fake.ts`               |

The domain file holds the closed lists only. The catalogue test fails when a literal in the migration
differs from a list in the domain file.

## Data

| Table                                    | Purpose                                                                                                                  | Status                                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `app.market_headcount_backfill_requests` | One request: its kind, the expected count, the credit ceiling, the credits committed and reported, and the run counters. | `queued`, `running`, `waiting_for_cap`, `completed`, `ceiling_reached`, `failed`        |
| `app.market_headcount_backfill_fetches`  | One row per intent to pay for one company, written before the call, with its reservation.                                | `dispatching`, `completed`, `refused`, `failed`, `ambiguous`, `interrupted`, `not_sent` |
| `app.market_company_headcount_points`    | One headcount a provider observed on a day, immutable, with its provider and its source.                                 | none                                                                                    |

- A request is `bulk` when an operator confirms it and `automatic` when the daily door queues it. A bulk
  request names its Member. An automatic one names none.
- At most one request is active. `queued`, `running` and `waiting_for_cap` are active, and the unique index
  `market_headcount_backfill_requests_one_active_key` refuses a second.
- A fetch names its request, its job run, its company, its reservation and the Crustdata id it sent. The
  credits it held are stored with it, so the request's committed credits are always the sum over its sent
  fetches of the reported credits or, when none were reported, the credits held.
- A fetch that was sent has a cost: the reported credits at the credit price rounded up, or the reserve when
  none were reported. A refused or unsent fetch costs nothing and releases its reservation.
- A point is unique per company, provider and day, and `provider` is `crust` or `exa`. Update and delete raise
  `55000`. A `crust` point names its fetch and no snapshot, and its fetch and company are one composite foreign
  key, so a point belongs to the company of its fetch. An `exa` point comes from a daily snapshot, as described in
  [market-company-snapshots.md](market-company-snapshots.md).
- `app.market_companies` gains `backfill_reason_code`, `crust_match_confidence` and `backfill_settled_at`,
  and its backfill status gains `uncertain`. A company that was paid for or may have been has a Crustdata id.
  An id and its confidence are set together, and the id is unique.
- No application login holds a privilege on any table. Row-level security is on, and the only policy is
  `backup_select` for `provena_backup`. All three tables are exported.

## One paid fetch per company

The provider has no idempotency key, so the fetch row is the fence.

- `market_headcount_backfill_fetches_one_paid_key` allows one fetch per company whose status is not
  `not_sent` or `refused`, ever.
- A fetch left `dispatching` by a lapsed claimant becomes `interrupted` at the next claim, the end of the
  request or the dead letter. It is charged the reserve with the cost not reported, and its company becomes
  `uncertain` with `fetch_interrupted`.
- An answer nobody could read settles `ambiguous`. It is charged the same and the company becomes `uncertain`
  with `fetch_ambiguous`.
- A company that is `completed`, `not_found`, `failed` or `uncertain` is not pending, so no request covers it.

## Settling a fetch

| Result      | Points | Reservation                        | Company     | Request counters                        |
| ----------- | ------ | ---------------------------------- | ----------- | --------------------------------------- |
| `completed` | stored | settled at the cost                | `completed` | fetched, committed and reported credits |
| `refused`   | none   | released                           | `pending`   | refused, credits given back             |
| `failed`    | none   | settled at the cost                | `failed`    | failed, committed and reported credits  |
| `ambiguous` | none   | settled at the cost or the reserve | `uncertain` | uncertain                               |
| `not_sent`  | none   | released                           | `pending`   | credits given back                      |

A refused fetch with a retry-after also records a cooldown on `app.crust_token_rate_gate`. The points are
checked whole before anything is written, so a bad answer is refused with `invalid_request` and no money is
recorded against nothing.

## Admission

`private.admit_market_backfill_fetch` answers one of its closed outcomes. A refusal that is known without a
write comes first and spends none of the account's Crustdata pacing: a stale claim, an unknown company, a
company already paid for or out of scope, and the request's ceiling.

1. The pacing gate admits the call at 30 a minute for the identify and 15 a minute for the paid fetch, or
   answers `waiting` with the time.
2. The day's run row is ensured and locked, and the company is locked and checked again.
3. The request's ceiling is checked under the run row's policy version: committed credits plus the reserve
   at most the ceiling. The answer is `ceiling_reached`.
4. The backfill's own daily limit is checked: the day's backfill reservations, at their cost when settled and
   their hold otherwise, plus this reserve at most `market_backfill_daily_limit_micro_usd` of the run row's
   policy version. The answer is `daily_limit_reached`.
5. `private.reserve_market_refresh_spend` holds the price under the day's cap, or answers `cap_reached`.
6. The fetch is written as `dispatching`.

Equal to the ceiling, the limit or the cap is admitted. `cap_reached` and `daily_limit_reached` write no
reservation and no fetch, and the request waits for the next UTC day. The limit is checked on its own, so a
policy version with a smaller cap need not repeat it: the reserve door refuses first.

## The worker step

`runMarketHeadcountBackfillStep` in `packages/application/src/market-headcount-backfill.ts` runs one claim of
the job. It takes the companies the claim names one at a time, because the account's pacing admits one call
after another, and releases the claim at the end so the claim token never leaves the step.

- The function runs rounds until the job ends. A round yields before a company it could not finish inside the
  step's time budget, and the next round claims after the last company handled.
- A pacing wait of five seconds or less is slept inside the step, at most twice. A longer one releases the
  claim and the function sleeps until the time the door gave, then claims after the company before it.
- The ceiling, the backfill's daily limit and the day's cap end the job with that reason. The last two leave the
  request waiting for the next UTC day, the same way.
- An account-level provider failure ends the job as failed: a missing key, a rejected key, exhausted credits, a
  missing entitlement or a retired endpoint. A company that met it without a reported charge stays pending.
- Three provider failures in a row, with no good answer between, throw after each was recorded. The lease the
  step holds is the pause before Inngest retries it.
- A function run that uses every round it may take with companies left completes the job as the day's work
  ending, so the request waits and the daily door continues it.
- A step result and a log record carry identifiers, codes and counts. No company name, domain, industry or
  headcount point leaves the step.

## Identifying a company

The adapter returns every named candidate with its industries and does not judge them. The step does.

- A company is identified when exactly one distinct candidate reaches a confidence of 0.8. Nameless
  candidates are dropped by the adapter, and one Crustdata id named twice counts once at its best confidence.
- When several candidates reach 0.8 and the company's website is known, the one whose primary domain is that
  website decides it, and only if exactly one does. The domain never promotes a candidate below 0.8 and never
  overrides a lone confident one.
- A name the wire literal rule refuses is never sent. The company ends `not_found` with `name_refused`.
- An id another market company holds ends the company `not_found` with `crust_company_duplicate`, which the
  identity door decides.
- A failed identify records nothing and leaves the company pending.
- The monthly enrichment in [market-company-enrichment.md](market-company-enrichment.md) may also set
  `crust_company_id` through its own identify. The backfill's fence, index and limit are unchanged.

## Reading the paid answer

| Answer                                                   | Settled as  | Why                                                  |
| -------------------------------------------------------- | ----------- | ---------------------------------------------------- |
| 2xx whose envelope names the requested id                | `completed` | Points stored, credits as reported or the reserve.   |
| 4xx or 5xx with no reported charge, 404 and 410 included | `refused`   | Nothing was charged. A 429 carries its cooldown.     |
| 4xx or 5xx with a reported charge                        | `failed`    | The charge is recorded and the company ends.         |
| Timeout, reset, non-JSON, malformed or oversized 2xx     | `ambiguous` | It may have been charged. The company is never sent. |
| No request left the process                              | `not_sent`  | The reservation is released.                         |

The step drops points the settle door cannot store, outside 1990 to tomorrow or a headcount outside 0 to
10,000,000 or a repeated day, keeps the latest 5,000, and counts what it dropped. A settlement the door still
refuses ends the company `uncertain` at the reserve price instead of leaving the fetch `dispatching`.

## Request scope

`private.market_headcount_backfill_scope` is the one predicate, for a kind and an instant. A company is in
scope when its backfill is pending, it is tracked, it was tracked no later than the instant, and it has no
fetch that was sent.

- A bulk request covers every such company.
- An automatic request covers only companies tracked after the first bulk request ever created. It covers
  none while there has been no bulk request.
- The claim names the next ten companies after the one the caller last handled, in ascending Exa company id
  order. A company that stays pending after a transient failure is reached again by a later bulk request.

## Doors and authority

| Function                                        | Runtime                    | Purpose                                                    |
| ----------------------------------------------- | -------------------------- | ---------------------------------------------------------- |
| `private.prepare_market_headcount_backfill`     | `provena_release_operator` | Inspect, or confirm a bulk request.                        |
| `private.claim_market_headcount_backfill`       | worker                     | Lease the job, settle what a lapse left, list companies.   |
| `private.admit_market_backfill_fetch`           | worker                     | Admit the identify or the paid fetch.                      |
| `private.record_market_company_identity`        | worker                     | Record the identify answer of a company.                   |
| `private.settle_market_headcount_fetch`         | worker                     | Settle a fetch with its points and cost.                   |
| `private.release_market_headcount_backfill`     | worker                     | Hand the job back between steps.                           |
| `private.complete_market_headcount_backfill`    | worker                     | End the job, completed, at the ceiling, waiting or failed. |
| `private.dead_letter_market_headcount_backfill` | worker                     | End a request whose retries are exhausted.                 |
| `private.queue_market_headcount_backfill_runs`  | worker                     | Continue a waiting request, queue the automatic one.       |
| `private.market_headcount_backfill_scope`       | no role                    | The scope predicate.                                       |
| `private.interrupt_market_headcount_fetches`    | no role                    | Settle what a lapsed claimant left in flight.              |
| `private.market_headcount_claim_job`            | no role                    | The fence every worker door opens with.                    |
| `private.finish_market_headcount_backfill`      | no role                    | End a request and its job run.                             |

Every function is `security definer` with an empty search path. A worker door fences on the claim token
and a live lease, and a stale claim answers `stale` and writes nothing. The operator door checks the active
Member pair first, then validates, and records a refusal after the key on its idempotency row.

## The operator path

`scripts/operators/market-headcount-backfill.ts` is the only caller of `private.prepare_market_headcount_backfill`.
It assumes `provena_release_operator` with `set local role` and reads one request file of at most 4 KiB with
exact keys, checked before any database is reached.

- `inspect` takes the Member pair and runs read only, always rolled back. It answers the company count, the
  projected credits and dollars, the companies a day fits, the days that takes, the count of `uncertain`
  companies and the ids of the first hundred of them by Exa company id. This is the only way an `uncertain`
  company reaches an operator. No operator task is raised and no mode retries one.
- `confirm` adds `expectedCompanyCount` (1 to 10,000), `creditCeiling` (1 to 20,000 whole credits),
  `idempotencyKey` and `correlationId`. It commits whatever the door answered, so a refusal that follows the key
  answers the same on a repeat. A repeat of a confirmed key answers `replayed` with the same request, job and
  event ids.
- The script checks the receipt against the one shape its outcome has before it commits or prints, and prints ids,
  codes and counts only. The exit code is 0 for `inspected`, `created` and `replayed` and 1 otherwise.
- `.github/workflows/market-headcount-backfill.yml` is manual. It requires a release candidate whose CI and
  Database runs succeeded and the typed production project ref, shares the release lane, holds `DIRECT_URL` as
  its only secret and uploads no artifact.

## Locks

Every worker door locks the request, then its job run. Where it needs the pacing gate it takes the gate next,
then the day's run row, then the market company, then the fetch, and the reservation last. The gate comes
ahead of the run row so a market row stays the last lock a door takes. The dormancy pass and the reserve
and settle doors take the run row and then market rows and never the gate, so no circle of waits can form.
The concurrency lane proves each wait with `pg_blocking_pids` and runs the admission against the dormancy
pass in both orders.

## Invariants

- A company has at most one fetch that was sent.
- A request's committed credits equal the sum over its fetches of the reported credits, or the credits held
  when none were reported, and its reported credits never exceed its committed credits.
- On a run row, the held amount is the sum of its `reserved` reservations and the cost the sum of its settled
  costs. The backfill doors keep it through the reserve and settle doors.
- A company that was not found has no fetch and no reservation.
- Events carry identifiers only. No company name, industry or point leaves PostgreSQL in an event.

## Known gaps

- A company tracked before the first bulk request, or one that stayed pending after a transient failure, is
  covered only by a later bulk request.
- A company that is dormant while a request runs is not covered, because the scope reads tracked companies.
- A company whose identify failed, or whose paid fetch was refused, stays pending and is not retried by the
  request that met it. A later bulk request covers it.
- An `uncertain` company is never fetched again, and no door requeues it.
