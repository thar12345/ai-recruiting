# Market news research

Once a UTC day the market refresh asks a research model what happened to the industries switched-on Roles
recruit from and to the highest-scoring tracked companies, and keeps each event that code can ground as a
sourced, dated signal. The market companies, the spend ledger and the dormancy pass are in
[market-signals.md](market-signals.md). The signal kinds, their fade and the score are in
[market-openness-score.md](market-openness-score.md). The model call, its request and its grounding are in
[ai-platform.md](ai-platform.md).

The research is off unless `MARKET_REFRESH_ENABLED` is exactly `1` and `OPENAI_API_KEY` is set.
`apps/workflows/src/lib/market-refresh.ts` decides. Without both, the daily function answers
`configuration_unavailable` without calling its door, so no subject is chosen and the day is not stamped. A task
already queued ends `configuration_unavailable` through `private.fail_market_news_research` without a call.
A task already past research begins no Exa lookup either: the route hands the function an unavailable lookup, the
confirmation step stops as `configuration_unavailable` before it begins or reserves anything, and the task
completes with its candidates unsent. The prompt row is seeded inactive and activated by
`supabase/migrations/20261123113000_activate_market_news_research_prompt.sql`, a data-only migration that
re-checks the model, effort and both digests first. Version 2 replaces it: `supabase/migrations/20261130133856_talent_intelligence_news_signal_kinds.sql`
retires version 1 and activates version 2 in one transaction, on the same model and effort. The daily door reads the
active row and, when none is active, queues nothing. Retirement is one-way, so a rollback is a new version that carries an
earlier template and schema byte for byte.
`EXA_API_KEY` is not part of the gate: without it a strong event for an untracked company ends unconfirmed.

## Flow

1. `enqueue-market-news-research-v1` runs at 05:13 UTC. When the research is available it waits a minute at a time while a
   manual refresh is running, which `private.load_active_market_refresh` reports. It then calls
   `private.enqueue_market_news_research` once.
2. The door locks the day's run row. With no active `market_news_research` prompt, a retired row or a database
   that missed the activation, it stamps the day `prompt_unavailable` and queues nothing. Otherwise it queues
   one task, one job run and one
   `provena/market-news.research.requested.v1` event for each subject, and stamps the day `queued`.
3. `research-market-news-v1` runs one task. `private.claim_market_news_research` leases the job for 660 seconds
   and says whether the call is still to be made or its answer is stored.
4. `private.begin_market_news_research` reserves the call under the day's cap and writes the processing AI run,
   in one transaction, before the call. It returns the stored prompt, the research window, the market rules in
   force (see [market-openness-score.md](market-openness-score.md)), the limits and the companies grounding
   matches against.
5. The step makes one research call and grounds each event on its own with `groundMarketNewsEvents`.
6. `private.record_market_news_research` settles the cost, stores each kept event as a signal under its
   company's lock, queues each strong event for an untracked company as a candidate and sets a listing day.
7. Up to three confirmation rounds follow. Each candidate gets one Exa lookup through
   `private.begin_market_news_company_lookup`, then `private.settle_market_news_company_lookup`.
8. A step evaluates the companies the task changed, at most twenty, as described in
   [market-openness-score.md](market-openness-score.md).
9. `private.complete_market_news_research` ends the task `recorded`. The failure handler uses
   `private.dead_letter_market_news_research`.

## Components

| Layer             | File                                                                                                                    |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Grounding, lists  | `packages/domain/src/market-signals/news-grounding.ts`                                                                  |
| Event contract    | `packages/contracts/src/outbox-events.ts`                                                                               |
| Migration         | `supabase/migrations/20261123082723_market_news_research.sql`                                                           |
| Prompt migration  | `supabase/migrations/20261123072852_market_news_research_prompt.sql`                                                    |
| Kinds migration   | `supabase/migrations/20261130133856_talent_intelligence_news_signal_kinds.sql`                                          |
| Database tests    | `supabase/tests/345_market_news_research.test.sql`, `supabase/tests/397_talent_intelligence_news_signal_kinds.test.sql` |
| Catalogue test    | `scripts/database/market-news-research-catalogue.test.ts`                                                               |
| Concurrency lane  | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts`                                                   |
| Use cases         | `packages/application/src/market-news-research.ts`                                                                      |
| Repository        | `packages/database/src/market-news-research-repository.ts`                                                              |
| Model adapter     | `packages/integrations/src/market-news/openai-market-news.ts`                                                           |
| Daily function    | `apps/workflows/src/inngest/enqueue-market-news-research.ts`                                                            |
| Research function | `apps/workflows/src/inngest/research-market-news.ts`                                                                    |
| Availability      | `apps/workflows/src/lib/market-refresh.ts`                                                                              |
| Provider fakes    | `packages/testkit/src/market-signals-fakes.ts`                                                                          |

The domain file holds the closed lists. The catalogue test fails when a strength, a leader role, a function detail,
a status, a result code, an outcome, a drop-count key, the dedupe key or an evidence key in the migrations differs from
the domain value. It reads each helper from the newest migration that defines it.

## The nine kinds

The model names one of nine news kinds, with a closed detail for each. Code maps the pair to a strength.

| Kind                 | Details and strengths                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `layoffs`            | `scale_major` high, `scale_notable` medium, `scale_small` low                            |
| `hiring_freeze`      | `freeze_company_wide` medium, `freeze_partial` low                                       |
| `down_round`         | `valuation_cut` high, `share_price_fall` medium                                          |
| `leadership_exits`   | `exit_ceo` high, `exit_founder` high, `exit_function_head` medium                        |
| `acquired`           | `deal_completed` high, `deal_announced` medium                                           |
| `rto_mandate`        | `mandate_full_office` medium, `mandate_relocation` medium, `mandate_hybrid_increase` low |
| `strategy_change`    | `strategy_pivot` medium, `strategy_scandal` medium, `strategy_restructuring` low         |
| `leadership_arrival` | `arrival_ceo` high, `arrival_function_head` medium                                       |
| `tender_offer`       | `tender_completed` medium, `tender_announced` low                                        |

`company_listed` and `other` are two more kinds the model may name. Neither makes a signal.

An arrival stores a role and, for `arrival_function_head`, the function the new leader heads, one of the
`talentFunctionKeys` without `other`. The model names it in the `function` field of the answer. Grounding drops a
function-head arrival whose function is missing, unknown or `other` as `detail_mismatch`, and ignores `function` on every other
detail. Only a high event can become a candidate, and no high detail takes a function, so a candidate never has one.

## Data

| Table                                     | Purpose                                                                                                    | Status                                                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `app.market_news_tasks`                   | One row per subject and day: an industry or one tracked company. Counts and drop counts of what it kept.   | `queued`, `researching`, `confirming`, `recorded`, `failed`, `cap_reached`, `expired`, `interrupted`, `dead_lettered` |
| `app.market_news_company_candidates`      | One row per strong event for an untracked company. Holds the model's name and domain until settled.        | `pending`, `dispatching`, `confirmed`, `unconfirmed`, `uncertain`, `not_sent`, `refused`, `cap_reached`, `expired`    |
| `app.market_refresh_runs`                 | Gains `news_enqueued_at`, `news_enqueue_outcome`, `news_industry_tasks` and `news_company_tasks`.          | none                                                                                                                  |
| `app.market_companies`                    | Gains `listed_on_source_url` and `listed_on_ai_run_id`, written once with `listed_on` and the news origin. | none                                                                                                                  |
| `app.autonomous_sourcing_policy_versions` | Gains four news columns, described in [autonomous-sourcing.md](autonomous-sourcing.md).                    | none                                                                                                                  |
| `app.job_runs`                            | A task's job: type `research-market-news-v1`, subject `market_news_task`, bulk lane.                       | the shared work statuses                                                                                              |

- A task names its run row, its day, its job and, once begun, its AI run, prompt version and reservation. A
  task is an industry with a label or a company with a market company id, never both.
- A news signal is a `market_signals` row with origin `news_research`, a source link, the AI run and the
  dedupe key `news:<kind>:<day>`, or `news:<kind>:<function>:<day>` when it has a function. Its `function_key` is set only
  on an arrival that heads a function and is null for every other signal. Its evidence holds exactly `schemaVersion`,
  `taskId`, `scope`, `detail`, `leaderRole` and `publisher`. No title, name, quote or person has a column or a key.
- A leadership exit or arrival is stored as a role (`ceo`, `founder` or `function_head`) and never as a person.
- A task keeps one count for each of the domain's drop reasons, plus `company_unconfirmed`. Every event the model
  returned is a signal, a candidate, a listing or one drop.
- No application login holds a privilege on either table. Row-level security is on, and the only policy is
  `backup_select` for `provena_backup`. Both tables are exported.

## Choosing subjects

`private.enqueue_market_news_research` reads the run row's pinned policy version.

- Industries are the labels of tracked companies that switched-on Roles point at, ordered by the Roles that
  point, then by companies, then by label. At most `market_news_industry_limit` are queued.
- Companies are the tracked companies ordered by a score under two days old (an older score counts as zero),
  then by the Roles that point at them, then by the day they were last researched, then by Exa id. At most
  `market_top_companies` are queued. Only a task that reached a research call counts as researched.
- The door answers `already_enqueued` once the day is stamped, and `nothing_to_research` when no subject exists.
- A manual refresh may call the same door before the 05:13 cron does, through `private.queue_market_refresh_news`. It links the tasks
  the call queued to the run, and the cron then answers `already_enqueued`. A day whose news was already asked adds no task, so a
  manual refresh never researches a subject twice in a day. See [market-refresh-runs.md](market-refresh-runs.md).

## Grounding and recording

The worker grounds first. `private.record_market_news_research` checks every element against the same rules
with `private.market_news_payload_item_is_valid`, so the database refuses what code could not have produced.

- The strength comes from a table of kind and detail, and the model never sets one. The leader role comes from
  the detail. Both are recomputed in SQL and must equal the payload.
- The event day is a real day inside the research window and not after today. The publisher is the host of the
  source link, which is an `https` page of at most 2,048 characters.
  A host is lowercase letters, digits, dots and hyphens, up to 253 characters, starting and ending with a letter
  or digit. Grounding drops a source on any other host (an underscore, a trailing dot or an IPv6 literal) as
  `source_invalid`, with `marketNewsPublisherPattern`, so the database never refuses an answer over one citation.
- A signal is stored not live. A news signal of the same company, kind and function whose day is within the dedupe
  days of the new one, on either side and inclusive, is a duplicate, and the first stored is kept. Two heads of
  different functions on one day are two signals, and an exit and an arrival are two kinds.
- An event in the payload may carry `functionKey`, read as null when it is absent. A detail that names a function needs a
  known one that is not `other`, and every other detail needs none, so a task begun before the function existed still records.
- A candidate is a strong event only. An event of a tracked company is stored directly.
- A listing sets `listed_on` on a company whose listing day nobody has decided, with its source page, its AI run and the
  news origin, and never overwrites it. A company whose day a Member set or cleared is never written. See
  [market-signal-screens.md](market-signal-screens.md).
- A failed call stores none of this. Its cost is the measured usage, or the reserve when none was reported, and
  nothing for the four codes that mean the provider never accepted the call.
- The record is not claim-fenced, because the provider was paid either way. It answers `replayed` for a call
  that already settled.

## Confirming a company

A candidate names a company the market does not track. `runMarketNewsCompanyConfirmationStep` looks it up with
the same confirmation step a Member's company uses, with kind `news`, three lookups at a time.

- `private.begin_market_news_company_lookup` refuses text that mentions a protected attribute, reserves the
  lookup under the day's cap and writes `dispatching` before the lookup.
- Without the gate or the key the step begins nothing, whatever the claim lists, and stops as
  `configuration_unavailable`; the candidates are dropped unsent when the task completes.
- The step waits for the shared Exa gate before it begins. A rate limit records the shared cooldown and the
  function sleeps for at most 60 seconds before the next round.
- `private.settle_market_news_company_lookup` settles the reservation. A resolved company is tracked with entry
  reason `news_event` and its event becomes a signal. Every other answer drops the event as `company_unconfirmed`.
- A candidate is confirmed only up to `market_news_confirmations_per_task`. The rest are dropped as
  `confirmation_limit` by grounding.
- Settling clears the model's name and domain. A task that completes with a candidate still pending sends it
  nowhere and clears it.

## The worker steps

- `runMarketNewsResearchStep` sends the call with at most four tool calls. Unreadable stored rules end the task
  `configuration_unavailable` before the call.
- A throw from the record door propagates. The AI run stays open, and the next claim after the lease charges
  the reserve, ends the task `interrupted` and never calls the model again.
- A step result and a log record carry identifiers, codes and counts. No name, domain, page address or model
  text leaves the step.
- The function runs two tasks at once with three crash retries. The cap and the Exa gate bound spend and rate.
- The failure handler waits out a live lease before it dead-letters, then settles any call or lookup the last
  claim left in flight.

## Doors and authority

| Function                                                                           | Runtime | Purpose                                                               |
| ---------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------- |
| `private.enqueue_market_news_research`                                             | worker  | Choose the day's subjects and queue a task for each.                  |
| `private.claim_market_news_research`                                               | worker  | Lease a job, settle what a lapse left, name pending lookups.          |
| `private.begin_market_news_research`                                               | worker  | Reserve the call and write the AI run.                                |
| `private.record_market_news_research`                                              | worker  | Settle the cost and store what grounding kept.                        |
| `private.begin_market_news_company_lookup`                                         | worker  | Reserve a candidate's lookup and write it dispatching.                |
| `private.settle_market_news_company_lookup`                                        | worker  | Record the answer and confirm or drop the event.                      |
| `private.release_market_news_research`                                             | worker  | Give the claim back between steps.                                    |
| `private.complete_market_news_research`                                            | worker  | End the task recorded and the job succeeded.                          |
| `private.fail_market_news_research`                                                | worker  | End a task that sent no call.                                         |
| `private.dead_letter_market_news_research`                                         | worker  | End a task whose retries are exhausted.                               |
| `private.interrupt_market_news_research`                                           | no role | Settle the call or lookup a lapsed claimant left in flight.           |
| `private.end_market_news_job`, `end_market_news_task`, `insert_market_news_signal` | no role | End a job or task, and store one signal.                              |
| the pure `market_news_*` helpers                                                   | no role | Strength, leader role, function, dedupe key, payload and drop counts. |

Every function is `security definer` with an empty search path. A worker door fences on the claim token and a
live lease, except the record and the settle, which the provider's payment makes unconditional.

## Locks

Every worker door locks the task, then the job run, then the AI run, then the run row and the reservation, and
the market companies last in ascending Exa id order. Two answers for one company wait for the day's run row or
the company's row, never for each other in a cycle. The concurrency lane proves each wait with
`pg_blocking_pids`: two daily doors, two answers with one event, an answer against a signals apply and against
the dormancy pass, and a confirmation against a Role's confirmation of the same Exa id.

## Invariants

- A subject has at most one task a day, and a task ends on the day it was queued for or expires.
- A task's call is reserved before it is made and is never sent twice. The day's held amount and cost equal the
  sums of its reservations.
- A stored news signal has a source page, a day inside its window, a code-derived strength and closed evidence.
- A company is tracked from news only after Exa returns it.
- The model's company text exists only while a candidate is `pending` or `dispatching`.
- Events carry identifiers only: the envelope keys, a null company, Role and candidacy, and the job as its record.

## Known gaps

- A company whose evaluation the task skips, because its inputs or the rules moved on, keeps its earlier score
  until the next day. The daily evaluation runs at 03:37 UTC, before the news research, so it does not run again
  the same day, and nothing retries the skipped company.
- A tender offer is found only when the press reports it. Small or internal tender offers are often missed, and the
  screens that list one say so.
- The news keeps no dropped event. A kind outside the nine, `other` included, is counted as `kind_unknown` and the model's
  answer is not stored, so how often the model reports an event that fits no kind cannot be audited.
- No screen shows a task or a candidate.
- Tasks and candidates are kept forever. No job prunes them.
