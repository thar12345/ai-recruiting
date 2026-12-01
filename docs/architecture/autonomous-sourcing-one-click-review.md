# Autonomous sourcing one-click review

A Member decides a card of a Role in the persona mode with one call: an approval needs no reason and a rejection needs exactly one.
The Member who decided can take the decision back while the policy's window is open. The queue the cards come from is in
[autonomous-sourcing-review.md](autonomous-sourcing-review.md), and the Beta review form for the per-company mode keeps its own
doors there. Nothing here sends anything, calls a provider or writes an outbox event.

A decision is never edited or erased. An undo is a new row that supersedes the decision it takes back, so a result's decisions
form one chain and the newest row, the head, is what counts. The head is an answer only when it is an approval or a rejection.
The head of an undone result is an undo, which reads as no decision, and the card waits again.

## Flow

1. The screen sends the card's judgement, the willingness read it showed and the sort of the queue with the decision. The
   action is `decideAutonomousSourcingResultAction` in
   `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-decision-actions.ts`. It applies the reason rules first, so a form
   the Member can fix is refused before a database is opened.
2. `private.decide_autonomous_sourcing_result` checks the active Member pair, the inputs, the Role and its Company, replays a
   finished request, refuses an inactive Role and a Role that is not in the persona mode (`mode_mismatch`), and applies the reason
   rules. It then locks the person, for an approval the company's contact safety subjects, and the result.
3. With the locks held it answers, in this order: `already_decided` when the head is an answer, `not_reviewable`, and
   `stale_card` when the judgement is not the result's newest judged one or the read is not a settled read of that judgement.
4. A rejection stores the decision and marks the result `rejected`. An approval is refused as `employer_excluded` (a target an
   exclusion covers, or an employer above the client), `suppressed` or `already_in_pipeline`. Otherwise it opens a Ready pool
   candidacy of origin `autonomous_sourcing`, or reopens the one an undone approval closed, and moves it to `cpl_approved`
   through `private.transition_candidate`. The result becomes `approved`.
5. Every answer after the locks is stored under the key, a refusal included. A repeat of the request returns the first outcome
   with `was_replayed` set, even after the state that caused a refusal has changed. Errors before the locks are not stored.
6. `undoAutonomousSourcingReviewDecisionAction` calls `private.undo_autonomous_sourcing_review_decision`. After the same
   first checks it locks the person, the result and the candidacy, in the order the publish door locks the person and the
   candidacy, and asks `private.autonomous_sourcing_review_decision_undo_refusal`.
7. An undo writes a row of kind `approval_undone` or `rejection_undone` that supersedes the decision. For an approval it moves the
   candidacy to `cpl_rejected` through `private.transition_candidate`, with the reason `autonomous_sourcing_review_undone`
   and the undo row as the source. The result returns to `queued`, or to `hidden` when it is a drawn judge rejection.
8. A second approval after an undone approval reopens that candidacy, because a Role holds one candidacy per person.
   `private.autonomous_sourcing_undone_candidacy` names it while nothing has moved it since.

## Components

| Layer       | File                                                                                         |
| ----------- | -------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/review-decision.ts`, `review-decision.vectors.json` |
| Application | `packages/application/src/autonomous-sourcing/review-decisions.ts`                           |
| Adapter     | `packages/database/src/autonomous-sourcing/review-decision-repository.ts`, web runtime only  |
| Migration   | `supabase/migrations/20261130074140_autonomous_sourcing_one_click_review.sql`                |
| Actions     | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-decision-actions.ts`          |
| State       | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-decision-action-state.ts`     |

The domain file holds the four decision kinds, the queue sorts, the closed outcome lists of both doors, the one-click reason
rule, the answer rule, the head of a chain and the undo window. The repository reads each row with exact keys and the
identifiers each outcome may carry, and checks every input before the call.

## Data

| Object                                                  | What it holds                                                                                                                                             |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_review_decisions.decision`     | `approved`, `rejected`, `approval_undone` or `rejection_undone`, checked by `autonomous_sourcing_review_decisions_decision_check`.                        |
| `move_read_id` on the same table                        | The willingness read the Member saw, or null. The foreign key `autonomous_sourcing_review_decisions_move_read_fkey` names `(move_read_id, judgement_id)`. |
| `queue_sort` on the same table                          | `fit` or `willingness`, or null.                                                                                                                          |
| `autonomous_sourcing_move_reads_id_judgement_key`       | The key that foreign key points at, so a decision can only name a read of its own judgement.                                                              |
| `autonomous_sourcing_review_decisions_undo_shape_check` | An undo supersedes a decision and carries no note, time, read or sort. `..._picks_check` allows it no pick.                                               |
| `autonomous_sourcing_review_decisions_candidacy_check`  | An approval and its undo carry a candidacy, and no other decision does.                                                                                   |
| `autonomous_sourcing_review_decisions_chain_guard`      | A before-insert trigger. An undo takes back the kind it names, and an approval after an undone approval carries that approval's candidacy.                |

The older checks keep their names. A pair of answers is left to the doors, as before. Decisions stay immutable, one original
decision per result, and a decision is superseded at most once.

## Doors and authority

| Door or helper                                              | Caller                     | Purpose                                                                                          |
| ----------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------ |
| `private.decide_autonomous_sourcing_result`                 | `provena_web`              | Decide one card. Outcomes are the list `autonomousSourcingDecideOutcomes`.                       |
| `private.undo_autonomous_sourcing_review_decision`          | `provena_web`              | Take a decision back. Outcomes are `autonomousSourcingUndoOutcomes`.                             |
| `private.begin_autonomous_sourcing_learning_attempt_v3`     | `provena_worker`           | The learning attempt, reading answers only. The earlier doors stay for a deployed build.         |
| `private.request_autonomous_sourcing_learning_replay_v2`    | `provena_release_operator` | The learning replay, training on answers only. The first door stays.                             |
| `private.autonomous_sourcing_review_decision_is_answer`     | none                       | True for an approval or a rejection.                                                             |
| `private.autonomous_sourcing_review_undo_open`              | none                       | True strictly before the decision time plus the hours. The domain runs the same vectors.         |
| `private.autonomous_sourcing_review_decision_undo_refusal`  | none                       | Why an undo is refused now, or null. The order is the domain's `autonomousSourcingUndoRefusals`. |
| `private.autonomous_sourcing_undone_candidacy`              | none                       | The candidacy a result's undone approval closed, while nothing has moved it.                     |
| `private.autonomous_sourcing_candidacy_switch_source_valid` | none                       | Whether a switch names an autonomous decision of the candidacy that replaces an earlier one.     |

Both web doors check the active `(member, auth user)` pair first and refuse by outcome. The scope of their idempotency records,
`autonomous_sourcing.review:<member>`, is the one the Beta doors use, and the request hash names the command, so one key cannot
serve two commands.

## The undo window and its refusals

The window is `review_undo_hours` of the current policy, read when the undo is asked. It is at most 168 hours and 24 by default.
An undo is refused in this order, and the door stores the answer under the key.

| Answer                | Meaning                                                                              |
| --------------------- | ------------------------------------------------------------------------------------ |
| `not_found`           | No such decision in the Role.                                                        |
| `not_undoable`        | The row is an undo.                                                                  |
| `superseded`          | A later row replaced it.                                                             |
| `not_decider`         | Another Member decided it.                                                           |
| `undo_window_closed`  | The time has reached the decision time plus the hours.                               |
| `candidate_published` | An approval whose candidacy left `cpl_approved` or has a campaign membership.        |
| `outreach_started`    | An approval whose candidacy has a message draft, a message or a sequence enrollment. |
| `state_conflict`      | An approval whose candidacy's newest state event is not that approval's.             |

## The pipeline guard

`private.transition_candidate` accepts `cpl_approved` to `cpl_rejected` and back only from a source that replaces an earlier
decision. The review action rule is unchanged. One term asks `private.autonomous_sourcing_candidacy_switch_source_valid` first:
an `approval_undone` of the candidacy for `cpl_rejected`, or an approval that replaces an `approval_undone` for `cpl_approved`.
Any other source meets the review action rule and answers `source_conflict`.

## What counts

A reader chooses the head of each result's chain first and then keeps it only when it is an answer, so an undone result is
undecided and a decision made again counts once.

| Reader                                                    | What it counts or lists                                          |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| `private.autonomous_sourcing_cycle_review_counts`         | Decided and approved results of a cycle, the start rule's input. |
| `private.autonomous_sourcing_waiting_results`             | Waiting cards. The candidacy of an undone approval is exempt.    |
| `private.autonomous_sourcing_decisions_since_cycle`       | Answers since the newest cycle.                                  |
| `private.autonomous_sourcing_learning_new_decision_count` | Answers past the learnings watermark, which trigger a run.       |
| `private.autonomous_sourcing_company_approval_stats`      | Decided and approved per company, the sample left out.           |
| `private.autonomous_sourcing_review_metric_rows`          | `current_decision` is null for an undo head.                     |
| `private.autonomous_sourcing_judge_replay_eligible`       | The answers a replay scores or trains on.                        |

The weekly approval count, the weekly target hold, the persona version figures and the cycle decision counts already read only
approvals and rejections that no later row replaced, so an undone approval is in none of them and they are not replaced.

## Web mapping

The decide action accepts exactly `roleId`, `resultId`, `decision`, `judgementId`, `willingnessReadId`, `queueSort`, `quickPicks`, `note`,
`dwellMs` and `idempotencyKey`, and the undo action exactly `roleId`, `decisionId` and `idempotencyKey`. Any other, repeated or
missing field is `invalid` before a database is opened. The posted field names are in the state file.

| Outcome                                                                                       | Result                                                        |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `approved`, `rejected`, `undone`                                                              | Success. The success of a repeat carries `wasReplayed`.       |
| `actor_forbidden`                                                                             | Redirect to `/not-authorized`.                                |
| `suppressed`, `already_in_pipeline`, `employer_excluded`, `already_decided`, `not_reviewable` | The matching code with `cardLeaves` true. The pages refresh.  |
| `stale_card`, `state_conflict`, `idempotency_conflict`                                        | The code `stale_card` or `state_conflict`. The pages refresh. |
| `reason_required`, `reason_invalid`, `note_too_long`, `invalid_request`, `not_found`          | The matching code. No refresh.                                |
| An undo refusal                                                                               | The matching code. The pages refresh after a state refusal.   |
| An unknown outcome, a thrown error                                                            | `unavailable`, never success.                                 |

A page that cannot be refreshed never hides a stored write.

## Known gaps

- No screen calls the two actions yet.
- The Beta queue read of a persona Role still lists a card whose chain ends in an undo, and the Beta doors refuse it with
  `state_conflict`, `not_reviewable` or `already_decided`. The Beta parser in
  `packages/database/src/autonomous-sourcing-review-repository.ts` drops an undo entry from its list of decisions.
- The refusal of an undo reads campaign memberships, drafts, messages and sequence enrollments. Another table that names a
  candidacy does not stop an undo.
- The decide door serves persona Roles only. A per-company Role answers `mode_mismatch`.
