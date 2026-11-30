# Autonomous sourcing willingness read

The willingness read scores how likely a person is to move, from 0 to 100, with the facts that explain the score. It runs
inside the persona round in [autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md), after the fit
judge in [autonomous-sourcing-fit-judge.md](autonomous-sourcing-fit-judge.md) has settled its verdicts. It is an extra
signal for the Client Placement Lead. It never changes a verdict, hides anyone or reaches outreach, submission or a client.

A call carries a closed list of facts with short ids and nothing else. The model answers a score, up to five factors that
each cite one supplied fact, and a one-line summary. Code works out the band and decides what the answer is worth.

## Flow

1. After `close-fit-judge-stage` is reached, `read-moves-<n>` calls `runAutonomousSourcingMoveReadStep` in
   `packages/application/src/autonomous-sourcing/move-read.ts`. The first step claims the round and reads the stage through
   `private.load_autonomous_sourcing_move_read_stage`.
2. The door answers `disabled` while the policy's `move_read_enabled` switch is off, and `prompt_unavailable` while no
   `autonomous_sourcing_move_read` row is active. Otherwise it pins that row on the cycle and lists up to fifty results
   still to read, with a projection of each profile's employment.
3. `private.autonomous_sourcing_move_read_eligible` lists what a round reads: the cycle's own judged fit results that are
   `queued`, then the `hidden` ones the reject sample will draw. Each group is ordered by fit rank, so a cap spends on the
   best first. `private.autonomous_sourcing_reject_sample_preview` copies the draw's pool, size and order.
4. For each result the step builds the facts. The employer's market facts come from
   `private.read_autonomous_sourcing_move_signals` through the signal port.
5. `private.begin_autonomous_sourcing_move_read` checks both caps and the Role, writes the AI run and the read row, and
   claims the call. A fact list with nothing beyond tenure ends the result as `not_enough_data` with no call.
6. The adapter calls the model. `private.settle_autonomous_sourcing_move_read` stores the outcome once.
7. Results run in waves of eight inside a time budget of the step. A step that runs out of time answers `moves_yielded`,
   and a rate limit answers `moves_backoff` with a time, which the round sleeps in `move-read-backoff-<n>`.
8. `close-move-read-stage` calls `private.close_autonomous_sourcing_move_read_stage`. It interrupts calls still open and
   writes a `skipped` row for each result no call reached. The round then runs `finalize-cycle`.

The stage never sets the round's stop reason. A cap or a spent budget only leaves the remaining results skipped.

## The facts

Code builds the list with `buildAutonomousSourcingMoveFacts` in `packages/domain/src/autonomous-sourcing/move-read.ts`.
A fact with no input is left out and never guessed. A list holds at most 22 facts.

| Ids          | Kind                                           | Source                                            |
| ------------ | ---------------------------------------------- | ------------------------------------------------- |
| `t1`, `t2`   | `employer_tenure_months`, `role_tenure_months` | The profile's own current employment.             |
| `p1` to `p3` | `past_job_months`                              | The profile's three latest past jobs.             |
| `v1`         | `vesting_estimate`                             | Code, from `t1`. It is labelled an estimate.      |
| `h1`, `h2`   | `headcount_change`                             | The employer's market rows, over 12 and 6 months. |
| `f1`         | `months_since_funding`                         | The employer's last round.                        |
| `e1` to `e5` | `company_event`                                | The employer's market signals.                    |
| `o1`         | `openness_score`                               | The employer's market openness score.             |
| `r1` to `r6` | `readiness_score`, `readiness_factor`          | The signal port's `talent` part.                  |
| `u1`         | `typical_title_tenure_months`                  | The signal port's `talent` part.                  |

A headcount change needs a latest point at most ninety days old and a base of at least twenty people. Events and the
openness score count only when the score is as fresh as the market rules need. See
[market-signals.md](market-signals.md) and [market-openness-score.md](market-openness-score.md).

The model never sees a name, link, photo, school, age proxy, total career length, the verdict, a reading or the brief. The
employer is the one the profile names by its provider id. The door returns figures and dates, never a company name,
domain or evidence. A list with no fact beyond the tenure kinds and `v1` has no signal.

## Answer checks

`resolveAutonomousSourcingMoveReadOutput` in `packages/contracts/src/autonomous-sourcing-move-read.ts` applies
`checkAutonomousSourcingMoveFactors`. It keeps the factors that cite a supplied fact no earlier factor cited, at most five.
The band is computed by `private.autonomous_sourcing_move_band`: 0 to 33 is `low`, 34 to 66 `medium`, 67 to 100 `high`.

| Read status       | Meaning                                                                                                 |
| ----------------- | ------------------------------------------------------------------------------------------------------- |
| `reading`         | A call is open, or the first attempt failed and a second may follow.                                    |
| `scored`          | Score, band, at least one valid factor and a summary of one line.                                       |
| `not_enough_data` | The facts hold nothing beyond tenure. No call was made.                                                 |
| `invalid`         | Code refused the answer: `output_invalid`, `no_valid_factor`, `protected_attribute` or `personal_data`. |
| `skipped`         | No answer was read. The reason is one of the skip reasons below.                                        |

A protected attribute or personal data in the summary or a factor note makes the answer `invalid`. An answer is never
asked again. Only a provider failure gets a second call, so a result has at most two attempts.

## Data

| Table or column                                              | What it holds                                                               |
| ------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `app.autonomous_sourcing_move_reads`                         | One row per judged result, unique on `(result_id, role_id)`. Never deleted. |
| `app.autonomous_sourcing_cycles.move_read_prompt_version_id` | The prompt the round pinned when its stage first loaded.                    |
| `app.autonomous_sourcing_cycles.move_reads_closed_at`        | When the stage was closed. Only a `role_personas` cycle has one.            |
| `app.ai_prompt_versions`                                     | The inactive row `autonomous_sourcing_move_read` version 1.                 |

The row keeps the facts the model was given in `facts_json` and the day they were read in `signals_as_of`. Table checks hold
every status's shape, so a `scored` row always has a band equal to its score and factors that cite its own facts.
`private.autonomous_sourcing_move_facts_are_valid` and `private.autonomous_sourcing_move_factors_are_valid` are the SQL
twins of the domain checks, and `packages/domain/src/autonomous-sourcing/move-read.vectors.json` pins both.

Two triggers hold the order. `autonomous_sourcing_move_reads_guard` refuses an insert without a saved, judged fit judgement
of the same result and round, holds a settled row's shape and refuses a delete. A read is therefore written after its
verdict, never before. `autonomous_sourcing_judgements_move_read_lock` refuses a change to a judgement once a read names it,
except for the text the 30 day redaction blanks.

## Doors

Every worker door checks the round's claim and takes locks in the order Company, Role, cycle, job run, read row, AI run.

| Door                                                   | Caller           | Outcomes                                                                                                                                                             |
| ------------------------------------------------------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_move_read_stage`     | `provena_worker` | `loaded`, `disabled`, `prompt_unavailable`, `stale`, `not_found`, `invalid_request`                                                                                  |
| `private.read_autonomous_sourcing_move_signals`        | `provena_worker` | `read`, `untracked`, `stale`, `not_found`, `invalid_request`                                                                                                         |
| `private.begin_autonomous_sourcing_move_read`          | `provena_worker` | `admitted`, `not_enough_data`, `already_read`, `ineligible`, `busy`, `attempts_exhausted`, `role_inactive`, `prompt_unavailable`, `disabled`, a cap, `stale`, others |
| `private.settle_autonomous_sourcing_move_read`         | `provena_worker` | `settled`, `replayed`, `stale`, `invalid_request`, `not_found`                                                                                                       |
| `private.close_autonomous_sourcing_move_read_stage`    | `provena_worker` | `closed`, `replayed`, `stale`, `not_found`, `invalid_request`                                                                                                        |
| `private.redact_expired_autonomous_reject_profiles_v3` | `provena_worker` | Wraps the v2 door and blanks reads whose profile snapshot was blanked.                                                                                               |
| `private.load_autonomous_sourcing_move_reads`          | `provena_web`    | `loaded`, `actor_forbidden`, `role_not_found`, `invalid_request`                                                                                                     |

The web door takes an active Member and up to 200 result ids. It returns a settled read only for a result of that Role that is
reviewable now, with the facts its factors cite and no prompt, cost or run. With the switch off it answers `loaded` with
`enabled` false and no read. A read whose snapshot was redacted says `redacted`. The application wrapper is
`loadAutonomousSourcingMoveReads` in `packages/application/src/autonomous-sourcing/move-read.ts`.

The review queue door of a persona Role reads the table of reads in one more place: it orders each verdict group by the score, and
it names the settled read of a card's judgement so a decision can post it back. It takes the content of a card's willingness from
this door. The score orders inside a group and never filters, see
[autonomous-sourcing-review-queue.md](autonomous-sourcing-review-queue.md).

## Caps and cost

`begin` checks the cycle cap and the monthly Role cap, counting each open call at the reserve of
`private.autonomous_sourcing_move_read_reserve_micro_usd`. The AI run key of a call is
`autonomous-sourcing-move-read:<row>:<n>`, so no key is sent twice. A crash leaves the row `reading`. The next claim's
`begin` settles it as interrupted and charged the reserve, and the Role's next stage load ends rows of rounds that died.
`private.autonomous_sourcing_cycle_spend` and `private.autonomous_sourcing_role_inflight_micro_usd` each have one term
for these reads, so charged amounts still add up to the cycle's `cost_micro_usd`. See
[autonomous-sourcing-activity.md](autonomous-sourcing-activity.md).

| Skip reason                                | Cause                                                        |
| ------------------------------------------ | ------------------------------------------------------------ |
| `cycle_cap_reached`, `monthly_cap_reached` | `begin` refused a call.                                      |
| `provider_failed`                          | Two attempts failed, or the first failed and none followed.  |
| `reader_unavailable`                       | Configuration, authentication, credits or permission failed. |
| `prompt_unavailable`, `role_inactive`      | The pinned prompt was retired, or the Role is inactive.      |
| `budget_exhausted`                         | The thirty read rounds of the function are used.             |
| `interrupted`                              | A crash left a call open.                                    |

## Gates and authority

| Gate or rule                      | What it guards    | Fail-closed behaviour                                                              |
| --------------------------------- | ----------------- | ---------------------------------------------------------------------------------- |
| `move_read_enabled` in the policy | The whole stage   | The door answers `disabled`, and the web read shows nothing.                       |
| An active prompt row              | The calls         | The stage answers `prompt_unavailable` and skips every read.                       |
| `OPENAI_API_KEY`                  | The adapter       | A twin answers `configuration_unavailable`, so reads skip as `reader_unavailable`. |
| Worker role only                  | Every worker door | Execute is granted to `provena_worker` alone.                                      |

## Components

| Layer       | File                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/move-read.ts`                           |
| Contract    | `packages/contracts/src/autonomous-sourcing-move-read.ts`                        |
| Application | `packages/application/src/autonomous-sourcing/move-read.ts`                      |
| Adapter     | `packages/integrations/src/autonomous-sourcing/openai-move-reader.ts`            |
| Repository  | `packages/database/src/autonomous-sourcing/move-read-repository.ts`              |
| Function    | `apps/workflows/src/inngest/run-autonomous-sourcing-persona-cycle.ts`            |
| Migration   | `supabase/migrations/20261130055611_autonomous_sourcing_move_read.sql`           |
| pgTAP       | `supabase/tests/373_autonomous_sourcing_move_read.test.sql`                      |
| Catalogue   | `scripts/database/autonomous-sourcing-move-read-catalogue.test.ts`               |
| Isolation   | `scripts/database/autonomous-sourcing-move-read-isolation.test.ts`               |
| Integration | `apps/workflows/testkit/verify-autonomous-sourcing-persona-cycle-integration.ts` |

The isolation test fails when a function outside this stage names the table, when a fit door names a market table or a
read, when an outbox event names a willingness field, and when outreach, sending, submission, Slack, agent or client code
names the read. The catalogue test fails when a closed list or a door's outcomes differ between SQL, the domain and the
application.

## Invariants

- A call is never sent twice under one AI run key. Intent is saved before a call: `begin` writes the AI run and the row
  before the model is asked, and no model call runs inside a database transaction.
- A read follows a saved judged verdict and never changes it. The verdict columns are frozen once a read names them.
- A result has at most one read. A replayed settle writes nothing and adds nothing to a cost.
- A step output and a log line carry ids, codes and counts. A fact, factor, summary, profile or employer never leaves a
  step.
- The prompt row is seeded inactive. Nothing activates it, and `scripts/local/ai-prompts.ts` pins its digests.
- The 30 day redaction blanks the score, band, factors, summary and facts with the profile snapshot it follows.

## Known gaps

- The signal port's `talent` part is always null. `createAutonomousSourcingMarketMoveSignalSource` in
  `packages/database/src/autonomous-sourcing/move-read-repository.ts` fills only the market part, so `r1` to `r6` and `u1`
  are never built.
- No screen calls `private.load_autonomous_sourcing_move_reads`. Only the application wrapper reads it.
