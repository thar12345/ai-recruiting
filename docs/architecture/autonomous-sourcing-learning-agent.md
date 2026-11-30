# Autonomous sourcing learning agent

After a batch of Member decisions on a Role's results, the learning agent reads the
decisions beside the Role's learnings and drafts the next version of the list. A
cron queues one run for each Role that is due. A worker drafts it in at most two paid
attempts. A version is written only when the code checks and the database checks both
accept the answer. The list and its Member edit door are in
[autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).

## Flow

1. `advance-autonomous-sourcing-v1` runs on a five-minute cron with concurrency 1.
   Its first step, `enqueue-due-learning-runs`, calls
   `private.enqueue_due_autonomous_sourcing_learning_runs` and returns a count. The
   function is `apps/workflows/src/inngest/advance-autonomous-sourcing.ts`. Its second
   step visits each switched-on Role to start the next cycle, see
   [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md). Its third step raises
   Role Brain suggestions from the same decisions and reads no prompt, see
   [autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md). A Role's next cycle
   waits while a run it queued is queued or drafting, so the cycle reads what the run
   learns. A failed or superseded run does not make it wait.
2. The enqueue door writes one run, one job run, one audit row and one outbox event
   `provena/autonomous-sourcing-learnings.update.requested.v1` for each due Role. It
   queues nothing while no learning prompt version is active.
3. `update-autonomous-sourcing-learnings-v1` takes the event. The function is
   `apps/workflows/src/inngest/update-autonomous-sourcing-learnings.ts`. Concurrency
   is 4 overall and 1 for each Role. Retries are 3 and cover crashes only.
4. Step `draft-learnings-attempt-1` calls `runAutonomousSourcingLearningAttemptStep`
   in `packages/application/src/autonomous-sourcing-learning-run.ts`. Step
   `draft-learnings-attempt-2` runs only when the first step ends as `retry`.
5. An attempt claims the run, begins it, calls the agent, resolves the answer in code,
   and settles with the complete door or the record door. A busy lease throws a
   `RetryAfterError` one second after the lease ends.
6. `onFailure` dead-letters the run from the original event. It waits through a live
   lease and tries again, like the cycle's handler.

The claim token, the decisions, the notes and the answer stay inside one step. Step
outputs, events and logs carry ids, codes and counts.

## Due rules

The enqueue door picks a Role when either trigger holds. `trigger_kind` records which.

| Trigger          | Rule                                                                                                                                                                                                                                                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `decision_batch` | At least `decision_batch_min` current answers are past the learnings watermark, the pair `(decided_at, id)`. A superseded decision does not count, and neither does an undo.                                                                                                                                                                         |
| `cycle_decided`  | The Role's latest ended cycle is decided to at least `cycle_decided_percent`, and no completed or failed run carries that cycle. A superseded run does not count as having run it. Shown is what a Member can still decide plus the current decisions, from `private.autonomous_sourcing_cycle_decided_share`, the definition the start rule shares. |

A Role is skipped when the switch is off, the Role or Company is inactive, the Role Brain
has no approved version, a run is queued or drafting, a run failed in the last 6 hours,
or the monthly cap has no room for one reserve. Candidates are read
`for update of settings skip locked`, so two ticks never wait on one Role. The generated
column `active_role_id` and its unique index allow one active run for a Role and are the
last guard. A run still queued after 1 hour ends as `dispatch_lost`.

## Components

| Layer       | File                                                                                  |
| ----------- | ------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/learning-runs.ts`                            |
| Contract    | `packages/contracts/src/autonomous-sourcing-learning-agent.ts`                        |
| Event       | `packages/contracts/src/outbox-events.ts`                                             |
| Application | `packages/application/src/autonomous-sourcing-learning-run.ts`                        |
| Adapter     | `packages/integrations/src/autonomous-sourcing/openai-learning-agent.ts`              |
| Fake        | `packages/testkit/src/autonomous-sourcing-fakes.ts`                                   |
| Repository  | `packages/database/src/autonomous-sourcing-learning-run-repository.ts`                |
| Client      | `packages/database/src/client.ts`, worker runtime only                                |
| Prompt seed | `supabase/migrations/20261121232126_autonomous_sourcing_learning_prompt.sql`          |
| Activation  | `supabase/migrations/20261123161238_activate_autonomous_sourcing_learning_prompt.sql` |
| Runs        | `supabase/migrations/20261121232130_autonomous_sourcing_learning_runs.sql`            |
| Catalogue   | `scripts/database/autonomous-sourcing-learning-run-catalogue.test.ts`                 |
| Race proof  | `scripts/local/verify-autonomous-sourcing-learnings-concurrency.ts`                   |

The catalogue test keeps the SQL statuses, triggers, error codes, attempt limit, citation
minimum, backoff hours and policy defaults equal to the domain file.

## Prompt and adapter

The capability is `autonomous_sourcing_learning`. The prompt migration seeds one version
for `openai` with `gpt-6-sol` and medium reasoning, inactive and never retired.
`20261123161238_activate_autonomous_sourcing_learning_prompt.sql` is data only. It locks the
row, re-checks its version, provider, model, effort, stored and recomputed schema digest
and template digest, checks the seven learning doors exist, and sets `activated_at` once.
A retired row is an operator's stop and is refused, never turned back on, and so is a
second active version. A rerun over the active row changes nothing. Retirement is one-way,
so a rollback ends with no active row: the enqueue door queues nothing and a begin door
ends a run `prompt_unavailable`.
Activation spends nothing by itself. A run is queued only for a switched-on Role with an
approved Role Brain and a trigger, and each attempt holds its reserve against the Role's
monthly cap before the model is paid for.
`apps/workflows/src/app/api/inngest/route.ts` gives the worker the real adapter when
`OPENAI_API_KEY` is set and `unavailableAutonomousSourcingLearningAgent` otherwise. The
unavailable twin answers `configuration_unavailable` and never calls a provider, so a run
queued where the key is missing fails at no cost and its Role waits 6 hours.

The adapter sends the stored template and schema as strict structured output, treats the
input as untrusted quoted data, and returns an outcome with a closed failure code. It
never throws. The model sees short refs, not ids: `d1`, `d2` for decisions and `l1`, `l2`
for lines.

A second prompt version reads personas and per-decision facts, writes lessons that can be about one persona and
has the database drop a line that names a person. Code then picks the examples. It is described in
[autonomous-sourcing-persona-lessons.md](autonomous-sourcing-persona-lessons.md). The worker begins attempts through
`private.begin_autonomous_sourcing_learning_attempt_v4` and completes them through
`private.complete_autonomous_sourcing_learning_run_v2`. This page describes the first version's request and answer.

## What the agent reads

The begin door returns the stored text of the inputs the run pinned. Application code
masks and cuts it before the call in `buildAutonomousSourcingLearningRequest`.

- The approved Role Brain items: at most 20 for each section, each cut to a whole word.
- The base version's lines in order, with their origin. A Member's line is kept by the
  database and is not rewritten.
- The lines Members deleted, newest first, at most 30.
- The snapshot: the Role's newest current answers, at most `learning_decisions_max`,
  each with its outcome, the judge's verdict, the example kind, the quick picks, the
  note and the target company's name and group.

No profile, person name, title or judge reason is read. A note is Member-typed and can
name people, so the application screens it before it is sent. The run keeps the
snapshot in `app.autonomous_sourcing_learning_run_decisions`, so a second attempt reads
the same decisions with the same refs.

## Code checks on the answer

`resolveAutonomousSourcingLearningAnswer` validates the answer against the contract and
drops a line, counting each drop, when it:

- cites fewer than 3 distinct decisions that were sent, or a ref that was never sent;
- cites decisions with mixed outcomes;
- mentions a protected attribute or personal data;
- repeats a Member's line or a kept line, or rewrites a Member's line;
- repeats a line a Member deleted;
- is past the line limit.

An example kind the answer misses is filled with the newest decision of that kind and
counted. An answer that does not parse against the contract, or has a blank line, is
`output_invalid`, and the run asks once more. The counts go to the complete door as
`droppedDismissed`, `droppedDuplicate`, `droppedMixedOutcome`, `droppedOverLimit`,
`droppedPersonalData`, `droppedProtected`, `droppedUncited` and `examplesFilled`.

## Data

Both tables are in `app`, are reached only through doors, have row-level security with
the `backup_select` policy and are exported in
`infrastructure/backups/production-classification.json`.

| Table                                            | Purpose                                                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_learning_runs`          | One run: trigger, status, closed error code, the pinned base version, lock, Role Brain version, policy and prompt, attempts, cost and counts. No text. |
| `app.autonomous_sourcing_learning_run_decisions` | The snapshot: ref number, decision id, outcome, judge verdict, example kind and decision time. Immutable. No text.                                     |

Statuses are `queued`, `drafting`, `completed`, `superseded` and `failed`. A failed run
carries an error code and no other status does. A completed run names its version. A run
makes at most 2 attempts, and an attempt in flight at a crash is never sent again.

`app.autonomous_sourcing_policy_versions` gains `decision_batch_min`,
`cycle_decided_percent` and `learning_decisions_max`, defaulted so the immutable row
reads 10, 80 and 150. Checks keep each inside its range.

## Doors and authority

All doors are `private` functions granted to `provena_worker` alone. Helpers are
granted to no role.

| Door                                                    | Purpose                                                                                                                                                               |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.enqueue_due_autonomous_sourcing_learning_runs` | Queue a run for each due Role, write its job run, audit row and event.                                                                                                |
| `private.claim_autonomous_sourcing_learning_run`        | Take the lease, 660 seconds. A lapsed lease settles whatever the last claimant left in flight as interrupted and charges a reserve.                                   |
| `private.begin_autonomous_sourcing_learning_attempt`    | Pin the inputs on the first attempt, write the AI run as processing, and return the prompt and the bounded context. The worker calls `_v3`, which reads answers only. |
| `private.record_autonomous_sourcing_learning_attempt`   | Settle an attempt with no usable answer. Not fenced by the claim, because the provider was paid.                                                                      |
| `private.complete_autonomous_sourcing_learning_run`     | Check the answer again, write the version or discard it as superseded, and settle the cost.                                                                           |
| `private.fail_autonomous_sourcing_learning_run`         | End the run with a closed code that costs nothing.                                                                                                                    |
| `private.dead_letter_autonomous_sourcing_learning_run`  | End the run when retries are exhausted. Waits through a live lease.                                                                                                   |

A begin refusal is `not_enabled`, `role_inactive`, `role_brain_not_approved`,
`prompt_unavailable`, `monthly_cap_reached`, `no_decisions` or `attempts_exhausted`. The
first six fail the run at no cost. Complete answers `completed`, `superseded`,
`completion_refused`, `replayed`, `stale`, `invalid_request` or `not_found`.

## Completion

The complete door locks in the order run, job run, AI run, learnings pointer. It locks the
pointer only after the answer validates, and inserts an empty pointer row only then.

1. A repeat finds the AI run closed and answers `replayed` without charging again.
2. The door re-checks what it can: at least 3 cited decisions that were sent, all with one
   outcome, no citation of a Member's line as the base, the line and example limits, the
   example kinds, and that the Member's lines are carried over unchanged. It cannot run
   the protected-attribute screen and trusts the application. A failed check ends the
   run as `completion_refused` and keeps the cost.
3. A pointer whose version or lock differs from the one the run began on means a Member
   saved first. The answer is discarded, the run is `superseded`, and the AI run is
   cancelled with its cost kept.
4. Otherwise the door writes an `agent` version: the Member's lines first, byte for byte
   and in their order, then the agent's lines, each with its citations. It writes the
   examples and the decision watermark, moves the pointer, and records the version on the
   run. It writes one audit row with ids and counts only.

The Member edit door takes the same pointer lock, so a save and a completion meet on it.
`scripts/local/verify-autonomous-sourcing-learnings-concurrency.ts` proves both orders,
two ticks on one Role, and a completion against a dead letter in both orders.

## Cycle pin and judge input

`private.request_autonomous_sourcing_cycle` and `private.open_autonomous_sourcing_cycle`
write the Role's current learnings version to `app.autonomous_sourcing_cycles`. A cycle
therefore reads one version throughout, whatever is saved while it runs.

`private.begin_autonomous_sourcing_judgement_batch_v2` wraps the first door, records the
version id in the batch's AI run manifest, and returns the version's lines and examples.
It returns no note and no profile. The settle door writes `learnings_version_id` on each
judgement from that manifest. The judge input is built in
`packages/application/src/autonomous-sourcing-judgement.ts`, which screens every line
and sends none that fails. A worker that still calls the first door sends no learnings
and stores a null version.

## Cost

A learning attempt holds a reserve of 250000 millionths of a US dollar against the Role's
monthly cap until its cost is known, and is charged the reserve when the cost is unknown
or the attempt was lost to a crash. Month spend and in-flight spend for a Role include
its learning runs.

## Known gaps

- A note and a line are free text that can name people. The code masks and screens them
  with word lists, and the database trusts that screen because it cannot run it.
- A run that ends as `superseded` does not move the watermark, so a Role can be due again
  at the next tick while the Member's version stands.
