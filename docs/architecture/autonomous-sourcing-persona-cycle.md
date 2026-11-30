# Autonomous sourcing persona round

A Role in the `role_personas` mode gets its rounds from a second function, `run-autonomous-sourcing-persona-cycle-v1`.
It runs the same stages as the per-company round in [autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md),
with the persona upkeep, the persona writer, the persona search plan and the persona searches in place of one persona
for each company, and the fit judge in place of the batch judge. A round ends with the people found stored and judged,
and each person who goes to review read for willingness to move.
The pieces it runs are in [autonomous-sourcing-brief.md](autonomous-sourcing-brief.md),
[autonomous-sourcing-persona-upkeep.md](autonomous-sourcing-persona-upkeep.md),
[autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md),
[autonomous-sourcing-persona-searches.md](autonomous-sourcing-persona-searches.md) and
[autonomous-sourcing-persona-search-run.md](autonomous-sourcing-persona-search-run.md),
[autonomous-sourcing-fit-judge.md](autonomous-sourcing-fit-judge.md) and
[autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

## Flow

1. `startAutonomousSourcingPersonaCycle` in `packages/application/src/autonomous-sourcing/persona-cycle.ts`
   answers `feature_disabled` while `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED` is off, before any door is called.
   It refuses a bad id, an unknown trigger and a `manual` trigger without a Member, then snapshots the Role's brief.
   A brief that is not ready answers `not_ready` with its missing parts. A snapshot that went stale is taken again
   once, then answers `brief_stale`.
2. `private.open_autonomous_sourcing_persona_cycle` writes, in one transaction, the `queued` cycle, its job run,
   the outbox event `provena/autonomous-sourcing-persona-cycle.requested.v1` and an
   `autonomous_sourcing.cycle_requested` audit row. The request key is the job run's idempotency key.
3. `dispatch-outbox-v1` publishes the event, and
   `apps/workflows/src/inngest/run-autonomous-sourcing-persona-cycle.ts` runs the round.
4. The web reads the newest cycle of a Role through `private.load_autonomous_sourcing_cycle_panel`.

The automatic start calls the start command for the first round of a Role, see
[autonomous-sourcing-auto-start.md](autonomous-sourcing-auto-start.md). No rule calls it for a later round.

## Opening a round

The open door refuses, in order: a null argument, an unknown trigger and a `manual` trigger without an active
Member (`invalid_request`); an unknown Role (`role_not_found`); a repeated request key (`replayed` for the same
Role, brief and trigger, else `idempotency_conflict`); a Role in another mode (`not_role_personas`); the start
blockers of `private.autonomous_sourcing_cycle_blocker`; and a brief that is not the Role's or that names a Role
Brain version, Company Brain version or client stage lock version that is no longer current (`brief_stale`). A
refusal writes nothing.

It locks the Company for share, the Role for no key update, the Role Brain and Company Brain for share and the
settings row for share. The cycle pins the brief, the current policy, the Role Brain's latest approved version and
the current lessons version. `autonomous_sourcing_cycles_one_open_key` keeps one open cycle for each Role across
both modes.

## Stages

Each stage is one or more `step.run` steps. A stage that works claims the cycle's job run, works and releases.

| Step                             | Stage                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------- |
| `read-gate`                      | Reads the gate once, so a replay cannot change what the round does.                         |
| `pin-fit-judge-prompt`           | Pins the active fit judge prompt before anything is spent. None active skips the stages.    |
| `build-target-list-<round>`      | The per-company target step with the persona claim. Up to four rounds.                      |
| `resolve-target-stage-<round>`   | The per-company stage step, scope `targets`. Up to four rounds.                             |
| `apply-persona-upkeep`           | The persona upkeep, once for the cycle.                                                     |
| `wait-for-persona-writing-<n>`   | A one minute sleep, then `check-persona-writing-<n>`, up to fifteen times.                  |
| `plan-persona-searches`          | Saves the plan, then moves the cycle to `searching` when the plan holds a search.           |
| `run-persona-searches-<round>`   | One round of persona searches. Up to twenty rounds, and up to twelve five minute waits.     |
| `resolve-employer-stage-<round>` | The per-company stage step, scope `employers`. Up to six rounds.                            |
| `hand-over-to-judging`           | Moves the cycle to `judging`.                                                               |
| `judge-fit-<round>`              | One step of the fit judge. Up to sixty rounds, with `fit-judge-backoff-<n>` sleeps.         |
| `close-fit-judge-stage`          | Settles the batches the round did not reach, so the next round plans them.                  |
| `read-moves-<round>`             | One step of the willingness read. Up to thirty rounds, with `move-read-backoff-<n>` sleeps. |
| `close-move-read-stage`          | Interrupts open calls and skips the results no call reached.                                |
| `finalize-cycle`                 | Closes the cycle `completed` with a stop reason.                                            |

The limits are constants of the function file. A step that is `busy` throws `RetryAfterError` until the lease
ends. A cycle that is `stale` or `not_found` ends the run without a close. The function has 3 retries and
concurrency 2 overall and 1 for each Role. `onFailure` waits out a live lease through
`settleAutonomousSourcingCycleFailure` and then dead-letters the cycle.

With the gate off the round runs `read-gate` and `finalize-cycle` only. With no active fit prompt it runs `read-gate`,
`pin-fit-judge-prompt` and `finalize-cycle`, and closes with `judge_prompt_unavailable`. Its claim holds the lease and writes
nothing, so no target is written, no build is queued and no market company is chosen. The cycle closes
`completed` with `not_enabled` from `queued`.

The willingness stage runs whenever the round is handed to judging. It reads after the fit judge's final step, once every
verdict is saved. With the policy's `move_read_enabled` switch off or no active prompt it reads nobody. See
[autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

## Waiting for the writer

The upkeep asks for the persona writer in its own transaction. The round does not call the writer's request door.
`autonomousSourcingPersonaCycleUpkeepNext` reads the answer:

- `reused` and `already_planned` plan at once.
- `writing_requested`, `writer_busy` and a replayed decision to write wait for the run.
- `not_enabled` and `not_role_personas` stop with `not_enabled`, and `role_inactive` stops with `role_inactive`.
- `cycle_ended` and `not_found` end the run. `invalid_request` throws.

The wait reads `private.load_autonomous_sourcing_persona_cycle_writer`, which reports `writing` while any run of
the Role is open, `completed` or `failed` for the newest run linked to the cycle, or `none`, with the number of
active personas. A function cannot wait for another function's event, so the round polls.

| After the wait                                         | The round                                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `completed` or `none`                                  | Plans.                                                                                  |
| `failed` for `not_enabled`, `role_inactive` or a cap   | Stops with that reason, skips the plan and the searches.                                |
| `failed` for another reason, with active personas      | Plans with the personas the Role has and keeps no stop.                                 |
| `failed` with no active persona                        | Stops with `persona_prompt_unavailable` or `persona_agent_unavailable`, skips the plan. |
| `writing` after fifteen checks, with active personas   | Plans with them.                                                                        |
| `writing` after fifteen checks, with no active persona | Stops with `persona_budget_exhausted`.                                                  |

## Stops

A stop ends the round `completed` and keeps what was found. A hard stop skips the paid stages that come after
it. The sets are constants of the function file.

| Stop reason                                                                | Skips after it                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `not_enabled`, `role_inactive`, `cycle_cap_reached`, `monthly_cap_reached` | Every later paid stage, including the employer lookups.       |
| `persona_prompt_unavailable`                                               | The plan, the searches and the employer lookups.              |
| `judge_prompt_unavailable` at the pin                                      | Every stage, since the pin runs before the first.             |
| Every other stop reason                                                    | Nothing: companies and searches that remain are still worked. |

A round is handed to judging unless its stop reason is `role_inactive`, and the profiles it paid for are judged after a
cap or a switch-off, because `begin` refuses a call a cap would not allow. A stop from the judge replaces a soft stop
and never a hard one, and a round that uses its sixty judge rounds ends with `judge_budget_exhausted`. No stop reason
is added for this mode. The willingness stage never sets a stop reason: a cap or a spent budget there leaves the
remaining reads `skipped` and the round closes with the reason it already had.
A round fails only when the provider refuses the engine itself in the target lookups, through the per-company fail
door, and when its retries are exhausted. A plan with no search ends with a null stop reason.

## Claims

The persona round and the per-company round never claim one cycle. Each claim door filters on its own job type
and the cycle's `persona_mode`.

| Door                                                             | Purpose                                                                                        |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `private.claim_autonomous_sourcing_persona_cycle(uuid, boolean)` | Claims a persona round under a 660 second lease. The first claim refreshes the target list.    |
| `private.claim_autonomous_sourcing_persona_cycle_stage_lookups`  | The same lease and fence for a stage lookups step, scope `targets` or `employers`.             |
| `private.move_autonomous_sourcing_persona_cycle_stage`           | Moves to `searching` after the plan and to `judging`, settling planned searches `not_reached`. |
| `private.finalize_autonomous_sourcing_persona_cycle`             | Closes the round and freezes its counts, cost and pins on the job run and the audit row.       |
| `private.dead_letter_autonomous_sourcing_persona_cycle`          | Fails the round with `workflow_retries_exhausted` after the lease.                             |

A claim settles what a dead holder left: dispatching lookups and stage lookups, every dispatched persona search
(`ambiguous`, `search_interrupted`, its reserve charged) and claimed judgement batches. The first claim of a
`queued` round copies the per-company claim's refresh of the target list: mentioned companies, their sources,
an `inputs_changed` build when the inputs are stale and the market companies. The migration's reliance check
fails when the live per-company claim stops containing those calls. Passing `false` for the refresh holds the
lease and writes nothing else.

The lookup, release and fail doors of the per-company round check the claim token and the lease, not the job
type, so `autonomousSourcingPersonaCycleTargetDoors` and `autonomousSourcingPersonaCycleStageDoors` hand the shared
steps the persona claims and leave every other door as it is.

## Counts and the panel

`private.autonomous_sourcing_persona_cycle_counts` computes the round's counts from rows: personas used, searches
planned (a refused text is not one), sent, not sent and skipped, people returned, drops by reason, people stored
and the newest writer run. Finalize writes them with `costMicroUsd`, `stopReason` and the pins to
`app.job_runs.output_summary_json` and to the audit row. The panel read returns one shape for both modes, with
`counts.mode` set to the cycle's mode, and null for a Role with no cycle.

## Components

| Layer       | File                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/persona-cycle.ts`                       |
| Contract    | `packages/contracts/src/outbox-events.ts`                                        |
| Application | `packages/application/src/autonomous-sourcing/persona-cycle.ts`                  |
| Adapter     | `packages/database/src/autonomous-sourcing/persona-cycle-repository.ts`          |
| Function    | `apps/workflows/src/inngest/run-autonomous-sourcing-persona-cycle.ts`            |
| Migration   | `supabase/migrations/20261129214437_autonomous_sourcing_persona_cycle.sql`       |
| pgTAP       | `supabase/tests/369_autonomous_sourcing_persona_cycle.test.sql`                  |
| Catalogue   | `scripts/database/autonomous-sourcing-persona-cycle-catalogue.test.ts`           |
| Integration | `apps/workflows/testkit/verify-autonomous-sourcing-persona-cycle-integration.ts` |
| Lane        | `scripts/local/verify-autonomous-sourcing-advance-concurrency.ts`                |

The catalogue test fails when a door's outcomes, a closed list, a stop reason, the job type or an event name
differs between SQL, the domain, the contract and the application type.

## Known gaps

- Only the automatic start calls the start command, for a Role's first round. Nothing opens a later round.
- `private.finalize_autonomous_sourcing_cycle` and `private.dead_letter_autonomous_sourcing_cycle` do not filter
  on the job type. A persona cycle is kept from them by the claim doors, which answer `not_found` for it, so no
  function holds a claim token for it.
- A persona writer run that ends after its round closed charges the closed cycle.
