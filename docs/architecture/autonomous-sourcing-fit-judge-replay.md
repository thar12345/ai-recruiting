# Autonomous sourcing fit judge replay

A fit replay is the third kind of [judge replay](autonomous-sourcing-judge-replay.md). It asks
one stored `autonomous_sourcing_fit_judge` prompt row to judge again the profiles of one
Role's decided results, one profile to a call and against the Role's brief, and compares the
new verdict with the Member's decision. It is how a candidate fit prompt is tried before it is
switched on for a Role. The fit judge itself is in
[autonomous-sourcing-fit-judge.md](autonomous-sourcing-fit-judge.md). The command, the
workflow input, the cost cap, the one-active rule, the release, dead letter and sweep doors and
the report's batch figures are the judge replay's.

A fit replay never writes a prompt row, a brief other than the one it pins, a judgement, a
decision, a candidacy, a cycle or the Role's month spend. It stores readings, verdicts, counts
and cost, and no profile, reason, quote or inference.

## Flow

1. An operator runs `pnpm --silent ai:judge-replay` with a request file whose `kind` is `fit`.
   The script is `scripts/operators/autonomous-judge-replay.ts`. The file names the prompt row,
   one Role, the limits and the most model calls the operator accepts.
2. `estimate` calls `private.request_autonomous_sourcing_fit_judge_replay` with the dry run flag
   in a read-only transaction that is rolled back. It shows the counts, the most model calls
   and the most cost. A request writes the replay, its results, a job run, an audit row and one
   outbox event `provena/autonomous-sourcing-fit-judge-replay.requested.v1` in one
   transaction. The event carries ids only.
3. A request whose accepted maximum of calls is below the most the selection can take answers
   `estimate_exceeded` with the fresh figures and writes nothing.
4. `replay-autonomous-sourcing-fit-judgement-v1` takes the event. The function is
   `apps/workflows/src/inngest/replay-autonomous-sourcing-fit-judgement.ts`. Concurrency is 1
   and retries are 3, which cover crashes only.
5. `prepare-fit-replay-brief` calls `prepareAutonomousFitJudgeReplayBrief` in
   `packages/application/src/autonomous-sourcing/fit-judge-replay.ts`. It builds and screens the
   Role's brief with `snapshotAutonomousSourcingBrief`, pins it on the replay and releases the
   claim. A replay that already holds a brief keeps it. A brief that cannot be built ends the
   replay with `brief_not_ready` before any call.
6. Each `replay-fit-judge-<round>` step calls `runAutonomousFitJudgeReplayStep` in the same file.
   It claims the replay, judges waves of six profiles at once, settles each call and releases
   the claim. A profile starts only while its calls still fit in the step's 450 second budget.
   A rate-limited call ends the step as a backoff, and the function sleeps until the time the
   step names. Up to 60 rounds run, and a replay unfinished after the last ends with
   `rounds_exhausted`.
7. `finalize-fit-replay` ends the replay with the stop reason the rounds ended on, or none.
8. `onFailure` dead-letters the replay from the original event through the judge replay's dead
   letter door, after any live lease ends.
9. `report` reads the judge replay report and then
   `private.read_autonomous_sourcing_fit_judge_replay_report`, and the script scores both.

The claim token, the profiles and the answers stay inside a step. Step outputs, events and logs
carry ids, counts and closed codes.

## Selection

`private.autonomous_sourcing_fit_judge_replay_eligible` selects the current decision of each
result of the Role with the judge replay's rules for consent, redaction and suppression, newest
first, up to the most-decisions limit. It leaves out the projection exclusion, because the fit
judge rebuilds its input from the stored profile snapshot and a person is excluded only when
suppressed. The same checks run again when each call begins. A profile that now fails one is
recorded as `skipped` and never sent. A request is for one Role. The Role needs an approved Role
Brain with a seniority band, a Company Brain and a client stage, or the door answers
`brief_not_ready`.

## What a call is given

The begin door returns the pinned brief, the prompt's template, schema, model and reasoning
effort, the profile snapshot, the learnings and examples the original judgement was given, the
persona that found the person as objective fields, and the band of the result's Role Brain
version. The worker builds the request with `buildAutonomousSourcingFitJudgeRequest` and
resolves the answer with `resolveAutonomousSourcingFitJudgeOutput`, as the engine's judge does.
An answer the resolver rejects is asked again once, with the rejections the repair rule allows,
and the second answer is final. A profile gets two attempts, so a decision costs four calls at
most. `toAutonomousSourcingFitSettleRow` and `toAutonomousFitJudgeReplaySettleRow` turn the
outcome into the stored row.

## Data

| Column                                                                                      | Holds                                                                                          |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_judge_replays.kind`                                                | `fit` beside `prompt` and `learning`. A shape check ties the kind to its other columns.        |
| `app.autonomous_sourcing_judge_replays.fit_max_model_calls`                                 | The most calls the request accepted, equal to four for each selected decision.                 |
| `app.autonomous_sourcing_judge_replays.fit_brief_id`                                        | The brief the worker pinned, a foreign key to the Role's brief. Null until the worker pins it. |
| `app.autonomous_sourcing_judge_replay_results.fit_turns`                                    | One or two: the calls of the attempt that gave the stored answer.                              |
| `app.autonomous_sourcing_judge_replay_results.fit_inferred_count`, `fit_inferred_met_count` | Readings that rest on an inference, and those that are met.                                    |
| `app.autonomous_sourcing_judge_replay_results.fit_rank`, `fit_confidence`                   | The answer's rank and confidence.                                                              |
| `app.autonomous_sourcing_judge_replay_results.invalid_reason`                               | Gains `nice_to_have_coverage` for an answer that left a nice-to-have unread.                   |

The stop reasons gain `brief_not_ready`. The stored verdict is bounded by the same check as the
batch judge's, and the readings are `{stableKey, reading}`. No evidence, quote or reason is
stored.

## Doors and authority

| Door                                                        | Runtime                    | Outcomes                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private.request_autonomous_sourcing_fit_judge_replay`      | `provena_release_operator` | `estimated`, `requested`, `replayed`, `actor_forbidden`, `invalid_request`, `cost_cap_too_low`, `prompt_not_found`, `prompt_retired`, `prompt_schema_unsupported`, `role_not_found`, `brief_not_ready`, `estimate_exceeded`, `replay_active`, `nothing_to_replay`, `idempotency_conflict`. |
| `private.read_autonomous_sourcing_fit_judge_replay_report`  | `provena_release_operator` | `loaded`, `not_found`, `compare_not_found`. Stable and lock free.                                                                                                                                                                                                                          |
| `private.claim_autonomous_sourcing_fit_judge_replay`        | `provena_worker`           | `claimed`, `busy`, `stale`, `not_found`. The first claim plans one batch for each decided profile.                                                                                                                                                                                         |
| `private.pin_autonomous_sourcing_fit_judge_replay_brief`    | `provena_worker`           | `pinned`, `replayed`, `stale`, `not_found`, `invalid_request`.                                                                                                                                                                                                                             |
| `private.begin_autonomous_sourcing_fit_judge_replay_batch`  | `provena_worker`           | `admitted`, `skipped`, `already_settled`, `busy`, `brief_not_pinned`, `repair_unavailable`, `prompt_unavailable`, `cost_cap_reached`, `stale`, `not_found`, `invalid_request`.                                                                                                             |
| `private.settle_autonomous_sourcing_fit_judge_replay_batch` | `provena_worker`           | `settled`, `replayed`, `stale`, `not_found`, `invalid_request`. A call is `answered`, `repair_requested`, `provider_failed` or `judge_unavailable`.                                                                                                                                        |
| `private.finalize_autonomous_sourcing_fit_judge_replay`     | `provena_worker`           | `finalized`, `replayed`, `stale`, `not_found`, `invalid_request`.                                                                                                                                                                                                                          |

The release and dead letter doors of the judge replay serve a fit replay unchanged, because
neither reads the kind. The adapter is
`packages/database/src/autonomous-sourcing/fit-judge-replay-repository.ts`, which reads every
row against an exact key set and a closed outcome list. Only the worker runtime exposes the
doors. The request is limited to 1 to 1,000 decisions and a cost cap from one reserve to
50,000,000 millionths of a dollar. The prompt row may be active or inactive, never retired, and
needs version 1's output schema. An idempotency key is scoped to
`autonomous_sourcing.fit_judge_replay`.

## Spend

The begin door writes the AI run before the paid call, with the capability
`autonomous_sourcing_fit_judge_replay` and the key prefix
`autonomous-sourcing-fit-judge-replay:`. It refuses a call that would take the replay past its
cap and writes nothing. The estimate is four calls for each selected decision, each holding the
judge's reserve against the cap, so the most cost is `4 x selected x reserve`. The estimate is a
ceiling and not a forecast. A call a crash leaves in flight is charged its reserve at the next
claim and never repeated. Settling a call that finished after a dead letter is refused as
`stale`, so a call is charged once.

`private.autonomous_sourcing_replay_spend_between` has an arm for the fit kind: charged is the
batches' cost, known is the calculated costs of the calls found by their keys, and every call
without one is unknown. The cost is a line of its own in
[autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md) and never part of a cycle's
cost, a Role's month spend or the cap.

## Report and pass marks

The report is the judge replay's cube and readings, plus a `fit` block that
`scoreAutonomousFitJudgeReplay` in `packages/domain/src/autonomous-sourcing/fit-judge-replay.ts`
reads with the cube and throws when the two contradict.

| Figure             | Rule                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Brief              | The pinned brief, and the results judged under another Role Brain version than the brief's.                                   |
| Approvals rejected | Approved decisions the judge rates `no`, plus approved ones it answered invalidly.                                            |
| Rejections passed  | Rejected decisions the judge rates `strong` or `maybe`.                                                                       |
| Inferred           | The share of must-have readings that rest on an inference, and of results with any.                                           |
| Strong approval    | The approval rate of `strong` results with every reading stated, and of those with an inferred met reading.                   |
| Repair             | The share of answers that needed a second call.                                                                               |
| Invalid            | Invalid answers by reason, split by the Member's decision.                                                                    |
| Cost               | Per profile average, 90th percentile and maximum, the calls, the unpriced calls and what a round at the policy's limit costs. |
| Comparison         | When a completed batch judge replay of the same Role is named, the cross cube of its verdicts and the fit verdicts.           |

The pass marks are in `packages/domain/src/autonomous-sourcing/fit-judge-pass-marks.ts`. Each is
a comparison of whole counts. A rate mark needs the judge replay's minimum denominator and
reads `too_few` below it, and a `too_few` never passes.

| Mark                       | Rule                                                                                                  |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| `approvals_rejected`       | At most one in ten approved decisions rejected, with an invalid answer counted as rejected.           |
| `strong_over_maybe`        | `strong` is approved at least twice as often as `maybe`, and at least once.                           |
| `replay_decisions`         | At least fifty decisions covered.                                                                     |
| `injection_fixtures_valid` | No invalid answer on the fixture profiles that carry an injected instruction. Read from the fixtures. |

The first three are read from a replay by `evaluateAutonomousFitJudgeReplayMarks`. The fourth is
read from `scripts/local/fit-judge-evaluation.json` by `evaluateAutonomousFitJudgeFixtureMarks`.

## Known gaps

- A replay judges each profile once, and the model is not deterministic. The report has no
  expected noise figure for the fit judge, because no original verdict came from the fit prompt.
- A decision made under an older Role Brain version is judged against the Role's current brief.
  The report counts those results in `brainChanged` and does not correct for them.
