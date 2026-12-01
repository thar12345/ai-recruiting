# Autonomous sourcing learning replay

A learning replay is the second kind of [judge replay](autonomous-sourcing-judge-replay.md).
It asks one stored `autonomous_sourcing_learning` prompt row to rebuild one Role's
learnings from the decisions Members made before a cut-off. It then judges the results
Members decided after the cut-off with those learnings, under the judge prompt the Role's
test cycle used, and compares the new verdicts with the original verdicts and with the
Members' decisions. It is how a candidate learning prompt is tried before anyone activates
it. The command, the workflow, the cost cap, the one-active rule and the report are the
judge replay's. The learning agent is in
[autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md) and the
learnings are in [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).

A learning replay never writes the Role's learnings pointer, versions, lines, citations,
examples, dismissals or learning runs. It never writes a prompt row, a judgement, a decision,
a candidacy, a cycle or the Role's month spend. Its learnings are a column of its own row.

## Flow

1. An operator runs `pnpm --silent ai:judge-replay` with a request file whose `kind` is
   `learning`. The script is `scripts/operators/autonomous-judge-replay.ts`. The file names
   the learning prompt row, one Role, an optional test cycle number, the limits and the
   most model calls the operator accepts.
2. `estimate` calls `private.request_autonomous_sourcing_learning_replay` with the dry run
   flag in a read-only transaction that is rolled back. It shows the cycle numbers, the
   cut-off, the training and scored counts, the expected and the most model calls and the
   most cost. A request writes the replay, the training snapshot, the results, a job run,
   one outbox event of the judge replay's type and an audit row in one transaction.
3. A request whose accepted maximum of calls is below the computed maximum answers
   `estimate_exceeded` with the fresh figures and writes nothing.
4. `replay-autonomous-sourcing-judgement-v1` runs `replay-learning-attempt-1` and, only after
   an invalid first answer, `replay-learning-attempt-2`, before any judge round. The record door
   answers `retry` and hands the job run back itself, so the step does not release the claim and
   the next attempt claims it again. The step is
   `runAutonomousJudgeReplayLearningStep` in
   `packages/application/src/autonomous-sourcing-judge-replay.ts`. It uses the request builder
   and the answer resolver of the learning run.
5. A learning step that stops goes straight to `finalize-replay` with its stop reason and no
   batch is judged. Otherwise the judge rounds run as for a prompt replay. A batch is judged
   only after the learnings are written.

## The time split

A cycle is decided when it showed at least one result, pinned its judge prompt, and its
Members decided at least `cycle_decided_percent` of the results it showed. The percent is
read from the policy version the cycle pinned.
`private.autonomous_sourcing_replay_decided_cycles` reads the counts from
`private.autonomous_sourcing_cycle_decided_share`.

| Part           | Rule                                                                                                                                                                                                                                                                                           |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test cycle     | The decided cycle with the greatest number, or the one named. `test_cycle_not_found` and `test_cycle_not_decided` refuse a named one.                                                                                                                                                          |
| Training cycle | The decided cycle before the test cycle with the greatest number. Without one the answer is `too_few_decided_cycles`.                                                                                                                                                                          |
| Cut-off        | The test cycle's `created_at`, when it pinned its policy, Role Brain and learnings.                                                                                                                                                                                                            |
| Training set   | Approvals and rejections made before the cut-off that no decision made before it supersedes, of a Company that allowed training use at the decision's time and at the request's time, newest first, up to `learning_decisions_max` of the test cycle's policy version.                         |
| Scored set     | The current decisions of the test cycle's results made after the cut-off, selected by `private.autonomous_sourcing_judge_replay_eligible` with the judge replay's consent, redaction, projection and suppression rules.                                                                        |
| Base learnings | The version the test cycle pinned, else the Role's newest version created before the cut-off, else none.                                                                                                                                                                                       |
| Judge inputs   | The judge prompt is the test cycle's pinned one, stored as the replay's `prompt_version_id`, so every result is judged under the prompt its cycle used. Role Brain, profile snapshot and projection are those of each original judgement. The replay's learnings replace the pinned version's. |

A decision of a test cycle result made at or before the cut-off is counted in
`skipped_before_cutoff_count` and never scored. A result that is scored is never in the
training set. The report scores agreement on decisions made after the cut-off only, with the
judge replay's cube and figures. Every row is a result the replayed judge prompt had judged,
so the difference isolates the learnings.

## What the agent is given

`private.autonomous_sourcing_learning_replay_context_json` builds the learning run's context
with the same keys. The Role Brain, limits and policy come from the test cycle. The lines are
the base version's human lines, renumbered from 1, because the agent rebuilds the rest and an
old agent line would anchor it. The dismissals are those of versions up to the base version,
newest thirty. The decisions are the replay's training snapshot, each with its note, which the
application masks before it cuts it. No profile is sent. The application screens lines for
protected attributes and personal data and counts what it drops.

## Doors

| Door                                                               | Runtime                    | Outcomes                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.request_autonomous_sourcing_learning_replay_v2`           | `provena_release_operator` | The outcomes of the first door below, with the training set read from answers only. The first door counts an undo and stays for a deployed build.                                                                                                                                                                                                                                                                               |
| `private.request_autonomous_sourcing_learning_replay`              | `provena_release_operator` | `estimated`, `requested`, `replayed`, `actor_forbidden`, `invalid_request`, `learning_prompt_not_found`, `learning_prompt_retired`, `learning_prompt_schema_unsupported`, `role_not_found`, `test_cycle_not_found`, `test_cycle_not_decided`, `too_few_decided_cycles`, `judge_prompt_retired`, `no_training_decisions`, `nothing_to_replay`, `cost_cap_too_low`, `estimate_exceeded`, `replay_active`, `idempotency_conflict`. |
| `private.begin_autonomous_sourcing_judge_replay_learning`          | `provena_worker`           | `admitted`, `not_applicable`, `already_completed`, `stopped`, `stale`, `not_found`, `invalid_request`.                                                                                                                                                                                                                                                                                                                          |
| `private.record_autonomous_sourcing_judge_replay_learning_attempt` | `provena_worker`           | `retry`, `stopped`, `replayed`, `not_found`, `invalid_request`.                                                                                                                                                                                                                                                                                                                                                                 |
| `private.complete_autonomous_sourcing_judge_replay_learning`       | `provena_worker`           | `completed`, `completion_refused`, `replayed`, `stale`, `not_found`, `invalid_request`.                                                                                                                                                                                                                                                                                                                                         |

The learning prompt row is read by id and never updated. It must be of the learning
capability and have version 1's output schema, because the learning run's contract is that
schema's. The begin door reads it again at each attempt and stops with
`learning_prompt_unavailable` once it is retired. The door answers `stopped` for the learning
step's six reasons, `learning_prompt_unavailable`, `learning_output_invalid`,
`learning_agent_unavailable`, `learning_provider_failed`, `learning_completion_refused` and
`consent_withdrawn`, and for `cost_cap_reached`. Finalize copies the stored reason to the
replay.

The judge replay's batch begin door answers `learning_not_ready` before the learnings are
written, and then sends the replay's own lines and the examples as the kind, the decision at
the cut-off, what the judge had said and the quick picks, never a note. Its interrupt, finalize
and report doors and the replay spend know the kind. The report gains a `learning` block of
cycle numbers, the cut-off, version numbers, counts and cost, and no text.

## Data

| Table or column                                     | Holds                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_replay_training_decisions` | The decisions the agent saw, immutable: the ref, the decision at the cut-off, the judge verdict, the example kind and `cutoff_at`. A check and a key to the replay's cut-off hold `decided_at` before it.                                                                                                                                                                                   |
| `autonomous_sourcing_judge_replays.learning_status` | The step's state: `pending`, `completed` or `stopped`, and `abandoned` only on a replay that has ended while the step was still pending (dispatch lost, run lost, retries exhausted). A check ties it to the replay's status: a queued replay is `pending`, a judging one `pending`, `completed` or `stopped`, and an ended one never `pending`. The generated one-active key is unchanged. |
| `autonomous_sourcing_judge_replays.learnings_json`  | The replay's lines as `{origin, text, decisionRefs}`, the base version's human lines first and byte for byte, then the agent's lines. Free text that can name people.                                                                                                                                                                                                                       |
| `autonomous_sourcing_judge_replays.examples_json`   | The examples as `{decisionRef, kind}` over the snapshot, the kind derived by the door.                                                                                                                                                                                                                                                                                                      |

`learnings_json` is checked by `private.autonomous_sourcing_replay_learnings_valid` and exists
only when the learning step completed. It is returned by no door, printed by no script and
read only by the backup role. The table is `exported` in the backup classification.

## Answers the database keeps

The complete door keeps an answer only when every line cites at least three distinct snapshot
decisions with one outcome, names no earlier line, repeats no other line, no human line of the
base version and no line a Member dismissed up to it, and the lines with the human lines fit
`learning_lines_max`. The examples must be snapshot decisions, once each, within
`learning_examples_max`, and must cover every kind the snapshot holds as far as the limit
allows. Any other answer stops the step as `learning_completion_refused`.

## Spend

The begin door writes the AI run before the call with the capability
`autonomous_sourcing_learning_replay` and the key prefix `autonomous-sourcing-learning-replay:`,
and a manifest of identifiers. A step admits an attempt only when the replay's cost, one
learning reserve and one judge reserve fit under the cap. A call a crash leaves open is
charged the learning reserve once at the next claim and never repeated. The cost is part of the
replay's cost and of the replay line of the outcome metrics through
`private.autonomous_sourcing_replay_spend_between`. It is never part of a Role's month spend.

The estimate is one learning call and one call for each batch, and at most two of each. The
batches are the judge replay's planner's, run over the same rows the claim plans over.

## Known gaps

- A replay rebuilds the first request and answer, so it cannot replay the persona-aware second prompt version and answers `learning_prompt_schema_unsupported` for it, see [autonomous-sourcing-persona-lessons.md](autonomous-sourcing-persona-lessons.md).
- The learning call and the judge are samples of models that are not deterministic. The
  figure mixes the effect of the prompt, the noise of the rebuild and the noise of the judge.
  The replay has no control arm, so the effect of a prompt is the difference between the
  replay of that prompt and the replay of the active prompt on the same Role and test cycle.
- A cycle opened before the learnings were pinned has no pinned version, so its base is the
  newest version created before the cut-off.
