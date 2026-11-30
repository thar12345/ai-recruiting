# Autonomous sourcing judge replay

A replay asks one stored judge prompt row to judge again the results Members already
decided, with the inputs the original judgement was given, and compares the new verdict
with the original verdict and with the Member's decision. An operator asks for it, a
worker runs it, and the report is counts only. A replay is how a candidate prompt is
tried before anyone activates it. It never changes a prompt row, a verdict, a decision or
any engine figure. The judge is in
[autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md) and the prompt
rules are in [ai-platform.md](ai-platform.md). A second kind of replay rebuilds a Role's
learnings with a stored learning prompt first, see
[autonomous-sourcing-learning-replay.md](autonomous-sourcing-learning-replay.md). A third kind
judges one Role's decided profiles with the fit judge, one profile to a call, see
[autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md).

## Flow

1. An operator runs `pnpm --silent ai:judge-replay` with `estimate`, `request` or
   `report` and a request file. The script is `scripts/operators/autonomous-judge-replay.ts`.
   In production the same command runs from
   `.github/workflows/autonomous-judge-replay-production.yml`, which runs only from
   `production-release` after the typed project ref.
2. `estimate` calls `private.request_autonomous_sourcing_judge_replay` with the dry run
   flag, in a read-only transaction that is rolled back. It answers what a request would
   select, skip and cost, and takes no lock and writes no idempotency record. The request
   file has the same keys as a request, and the dry run ignores its idempotency key.
3. `request` calls the same door without the flag. In one transaction it writes the
   replay, its results, a job run, an audit row and one outbox event
   `provena/autonomous-sourcing-judge-replay.requested.v1` that carries ids only.
4. `replay-autonomous-sourcing-judgement-v1` takes the event. The function is
   `apps/workflows/src/inngest/replay-autonomous-sourcing-judgement.ts`. Concurrency is 1
   and retries are 3, which cover crashes only.
5. Each round is one step that calls `runAutonomousJudgeReplayStep` in
   `packages/application/src/autonomous-sourcing-judge-replay.ts`. It claims the replay,
   begins and judges a wave of up to four batches at once, settles each, and releases the
   claim. A wave starts only while the 200 second budget has room. Up to 60 rounds run.
6. `finalize-replay` ends the replay with the stop reason the rounds ended on, or none.
   A replay still unfinished after the last round ends with `rounds_exhausted`.
7. `onFailure` dead-letters the replay from the original event, through
   `settleAutonomousSourcingCycleFailure`. It waits through a live lease first.
8. `report` calls `private.read_autonomous_sourcing_judge_replay_report`, and the script
   scores the cube with `scoreAutonomousJudgeReplay`.

The claim token, the profiles and the answers stay inside a step. Step outputs, events and
logs carry ids, counts and closed codes.

## Selection and consent

The request selects the current decision of each result, newest first, up to the
most-decisions limit. `private.autonomous_sourcing_judge_replay_eligible` reads them
from `app.autonomous_sourcing_review_decisions`. A decision is current when no later
decision made by the time asked supersedes it, and it is listed only when it is an approval or a rejection: an undo at the
head of a result's chain is no decision. See [autonomous-sourcing-one-click-review.md](autonomous-sourcing-one-click-review.md). The decision must carry a judged
judgement with a stored profile snapshot.

A decision is left out for the first of four reasons, counted by reason on the replay.

| Reason       | Rule                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `consent`    | `private.company_training_use_allowed_at` is false for the Company at the decision time or at the request time.              |
| `redacted`   | The profile snapshot has `profile_redacted_at`.                                                                              |
| `projection` | The judgement was made under another profile projection version than `private.autonomous_sourcing_judge_projection_version`. |
| `suppressed` | `private.find_person_suppression` finds the person for the Company.                                                          |

No current decision can have a redacted snapshot today. `private.redact_expired_autonomous_reject_profiles`
blanks a snapshot only when every autonomous result that references it is still `hidden` and was
judged no at least 30 days ago, a drawn reject-sample result included, and it releases the sample flag of
those results in the same transaction. A Member's decision moves its result to `approved` or `rejected`
and never back to `hidden`, so a decided result keeps its snapshot out of the redaction, and a redacted
result is no longer reviewable. The `redacted` exclusion and skip stay as a guard that fails closed if a
profile is cleaned up another way.

The same checks run again when each batch begins, at the clock time of that moment. A
member that now fails one is skipped, counted and never sent. A skip is a result row, so
the report shows both the counts taken at the request and the skips taken later.

A result is in the `sample` population when its decision is a reject-sample draw and in
the `queue` population otherwise. The two are never pooled in a figure unless the figure
says so.

## Data

| Table                                          | Holds                                                                                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_judge_replays`        | One replay: the kind, the prompt row, the limits, the counts the request selected, cost, stop reason and error code. A generated key allows one active. |
| `app.autonomous_sourcing_judge_replay_batches` | One group of results of one Role, one Role Brain version and one learnings version, with a claim token, a lease, up to two attempts and cost.           |
| `app.autonomous_sourcing_judge_replay_results` | One decision to judge again: what was decided, the original verdict and prompt, the inputs it was given, and the replay's answer.                       |

The one-active rule covers every kind: a fit request and a prompt request answer `replay_active` to each other. A replay row is `queued`, `judging`, `completed` or `failed`. The unique index on the
generated `active_key` allows one `queued` or `judging` replay at a time, and the door
answers `replay_active` for a second. A result is `pending`, `judged`, `invalid`,
`skipped` or `not_reached`. An invalid answer is asked once more, and after the second it
stays `invalid`.

The answer is stored as the final verdict, the model's verdict, one reading for each
must-have as `{stableKey, reading}` and the anti-pattern keys the code accepted. The
database check `private.autonomous_sourcing_replay_verdict_is_bounded` refuses a stored
verdict the judge's rules would not allow without its evidence. No evidence, reason, note
or profile is ever stored. The tables are `exported` in the backup classification and
carry a `backup_select` policy.

## Doors and authority

| Door                                                                               | Runtime                    | Outcomes                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.request_autonomous_sourcing_judge_replay`                                 | `provena_release_operator` | `estimated`, `requested`, `replayed`, `actor_forbidden`, `invalid_request`, `cost_cap_too_low`, `prompt_not_found`, `prompt_retired`, `role_not_found`, `replay_active`, `nothing_to_replay`, `idempotency_conflict`. |
| `private.read_autonomous_sourcing_judge_replay_report`                             | `provena_release_operator` | `loaded`, `not_found`. Stable and lock free.                                                                                                                                                                          |
| `private.claim_autonomous_sourcing_judge_replay`                                   | `provena_worker`           | `claimed`, `busy`, `stale`, `not_found`. The first claim plans the batches.                                                                                                                                           |
| `private.begin_autonomous_sourcing_judge_replay_batch_v2`                          | `provena_worker`           | The first door's outcomes and columns, plus `seniority_band_json`, the band of the batch's Role Brain version or null, which is null on every outcome but `admitted`.                                                 |
| `private.begin_autonomous_sourcing_judge_replay_batch`                             | `provena_worker`           | `admitted`, `already_settled`, `busy`, `prompt_unavailable`, `cost_cap_reached`, `stale`, `not_found`, `invalid_request`.                                                                                             |
| `private.settle_autonomous_sourcing_judge_replay_batch`                            | `provena_worker`           | `settled`, `replayed`, `stale`, `not_found`, `invalid_request`.                                                                                                                                                       |
| `private.release_`, `finalize_` and `dead_letter_autonomous_sourcing_judge_replay` | `provena_worker`           | `released`, `finalized`, `dead_lettered` and their stale and busy answers.                                                                                                                                            |
| `private.request_autonomous_sourcing_learning_replay` and the three learning doors | both                       | The learning kind's own doors, see [autonomous-sourcing-learning-replay.md](autonomous-sourcing-learning-replay.md).                                                                                                  |
| `private.request_autonomous_sourcing_fit_judge_replay` and the fit doors           | both                       | The fit kind's own doors, see [autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md). The release, dead letter and sweep doors above serve it unchanged.                                  |

The helpers have no grant. A request is limited to 1 to 1,000 decisions and a cost cap
from one reserve (200,000 millionths of a dollar) to 50,000,000. The prompt row may be
active or inactive and never retired, and it is read by id and never updated. An
idempotency key is scoped to `autonomous_sourcing.judge_replay`. The same hash replays the
stored answer and another hash is `idempotency_conflict`. A replay still `queued` after
1 hour ends as `dispatch_lost` when the next request is made. A judging replay that
nothing has claimed, released or finished for 1 hour ends the same way as `run_lost`. The
last sign of life is the end of a lapsed lease, or the release that cleared it. The
sweep covers a cancelled run, which does not run `onFailure`, and a worker that was rolled
back after its first claim.

The band is applied as the engine's judge applies it: the worker passes it to
`buildAutonomousJudgeRequest`, a person below or above it gets a replay verdict of
`no`, and the model's verdict stays beside it. The level and fit are not stored, so
the settle door and the replay tables are unchanged, and a `no` is always a verdict
the replay check allows. A replay therefore scores what the engine would decide now,
with the person's months counted to the day of the replay.

The begin door writes the AI run before the paid call, with the idempotency key
`autonomous-sourcing-judge-replay:<replay>:<batch>:<attempt>` and the capability
`autonomous_sourcing_judgement_replay`. It refuses a batch that would take the replay
past its cap and writes nothing. A call a crash leaves in flight is charged its reserve
at the next claim and never repeated.

## Scores

The report is a cube of counts: population, whether the replayed prompt judged the result
originally, the original verdict, the replay verdict and the Member's decision. It also
carries the readings compared and equal. `scoreAutonomousJudgeReplay` in
`packages/domain/src/autonomous-sourcing/judge-replay.ts` reads every figure from that
alone and throws on a cube that contradicts itself.

A verdict shows when it is `strong` or `maybe`. It agrees with a decision when it shows
and the Member approved, or it hides and the Member rejected.

| Figure          | Rule                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------- |
| Human agreement | The share of judged results where the verdict agrees, for the replay and for the original, and the difference. |
| By verdict      | For each verdict, how many results and how many the Member approved.                                           |
| Missed good     | Approved results the verdict hides, with the ones newly hidden and newly shown against the original.           |
| Difference      | The original-by-replay matrix, verdict agreement, the show flip rate and reading agreement.                    |
| Expected noise  | Of the results the replayed prompt had already judged, the share whose verdict changed anyway.                 |

A rate shows only when its denominator reaches 10. Below that it reads too few with the
count. Every figure is given for each population, for both, over all judged results and
over the same-prompt results alone. `wholeReplayIsBaseline` is true when every result was
one the replayed prompt had judged.

## Spend

A replay batch belongs to one Role, so each batch is attributed to that Role.
`private.autonomous_sourcing_replay_spend_between(role, from, to)` counts the replays that
have a batch of the Role and were requested after `from` and up to `to`. A fit replay has an arm of its own, see
[autonomous-sourcing-fit-judge-replay.md](autonomous-sourcing-fit-judge-replay.md). Charged is the
batches' cost and a learning replay's learning attempts. Known and unknown count the
attempts of both capabilities. Known is the calculated AI run costs found by the idempotency key. Unknown
is the attempts without one. The helper always answers one row.

A replay over every Role splits its cost by Role. The per-Role figures of the outcome
metrics door are the helper's. The all-Roles cost is their sum, because each batch is in
one Role's figures. The all-Roles count is not: it is
`private.autonomous_sourcing_replay_count_between`, the distinct replays with a batch of
any Role in scope, so a replay that spans several Roles counts once in the total and once
in each Role's own line. The cost is a line of its own in the Engine side of
[autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md). It is never part of
`cycles.cost_micro_usd`, of a judgement batch, of a Role's month spend or of the cap.

## Prompt sequence

A new judge prompt row, a new learning prompt row or a new fit judge prompt row is seeded inactive. It is replayed, and
the report decides whether the row is activated. Activation and retirement are separate data
migrations that no part of a replay performs, see [ai-platform.md](ai-platform.md).

## Known gaps

- A wave of four batches is one sample of a model that is not deterministic. The
  expected noise figure is the only baseline, and a replay does not repeat a batch.
- The reject sample is a draw and the replay does not weight it, so figures over both
  populations are not an estimate for all results.
