# Autonomous sourcing review

A Member reviews the Role's queue of judged results, strongest first, and approves
or rejects each person. A few of the people the judge turned away are drawn into
the queue when a cycle ends, so a person it got wrong can be found. They are cards
like the others, labelled "AI rejected". An approval opens a normal Ready pool
candidacy marked as autonomously sourced. A rejection opens none and is never
shown for the Role again. Neither sends anything. The judge that fills the queue is in
[autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md) and the tables
are in [autonomous-sourcing.md](autonomous-sourcing.md). A Role in the persona mode is
decided in one call and a decision can be taken back, see
[autonomous-sourcing-one-click-review.md](autonomous-sourcing-one-click-review.md). The doors below
are the Beta form of the per-company mode.

## Flow

1. `/beta/autonomous-sourcing/[roleId]/review` is the first page of a Role's
   navigation, and the Role's own address redirects to it. The page is
   `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/review/page.tsx`.
2. The loader `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-review-data.ts`
   calls `private.load_autonomous_sourcing_review_queue_v5` through the application
   port. A failed read is `unavailable` and never draws as an empty queue.
3. The screen shows the person at the front of the queue: the saved profile, the
   judge's verdict and reason, where the judge placed the person against the Role's
   seniority band, a reading with its quoted evidence for every
   must-have, any anti-pattern hit and the company whose search found them.
   The seniority section names the level the current title states (for a title that spans
   levels, the one nearest the band), says in words
   whether the person is below, within or above the band or that the level is
   unknown, and names the band's levels, with an arrow or a mark beside the words.
   It never shows a number of years, and it is absent for a judgement that recorded no fit,
   which every judgement made before the band existed is. A
   person drawn from the judge's rejections carries the label "AI rejected" beside
   the verdict and a visible sentence that says why they are shown. The summary
   adds how many such people are included. The next person takes the front once a
   decision is stored.
4. The profile comes from `apps/web/src/app/api/beta/autonomous-sourcing/[roleId]/profile/route.ts`
   when the card appears. The route reads `private.load_autonomous_sourcing_result_profile`
   and answers `404` for a hidden result that was not drawn, a suppressed one or a
   redacted one.
5. When the card appears the browser calls `private.record_autonomous_sourcing_result_shown`
   once. The database keeps the first time. The browser measures how long the card
   stays and sends it with the decision, clamped to one hour.
6. Approve and Reject open that side's quick picks and a note. A rejection needs a
   pick or a note, and Other needs a note on either side. The server action applies
   the same rules before it opens a database.
7. The action calls the approve or reject door and refreshes the review pages. An
   approval also refreshes the Role's pages, where the Ready pool reads.
8. A rejection in the list of recent decisions offers Approve instead. It is a new
   approval that names the rejection it replaces.

## Components

| Layer       | File                                                                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/review-reason.ts`                                                                                      |
| Application | `packages/application/src/autonomous-sourcing-review.ts`                                                                                        |
| Adapter     | `packages/database/src/autonomous-sourcing-review-repository.ts`, web runtime only                                                              |
| Migration   | `supabase/migrations/20261120060438_autonomous_sourcing_review.sql`, `supabase/migrations/20261121174920_autonomous_sourcing_reject_sample.sql` |
| Actions     | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-review-actions.ts`                                                               |
| Screen      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-review-screen.tsx`                                                    |
| Card        | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-review-card.tsx`, wrapping `CandidateProfileCard`                     |

The repository reads every result with exact keys and closed sets. An unknown
outcome or a row shape the door cannot produce throws the adapter's error, a link
or image that is not https reads as absent, and an identifier that is not a UUID
is refused before any query.

## Data

| Table                                      | What review adds                                                                                                                                                                                                                                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_results`          | `shown_at`, the first time a Member had the card in front of them, and the statuses `approved` and `rejected`. `reject_sample` marks a judge rejection drawn into the sample.                                                                                  |
| `app.autonomous_sourcing_review_decisions` | `judgement_id`, the judgement the Member saw, and `dwell_ms`, 0 to 3,600,000. An approval carries `candidacy_id` and a rejection does not. `reject_sample` is copied from the result. The one-click doors add the undo kinds, `move_read_id` and `queue_sort`. |
| `app.candidacies`                          | `origin`, `sourcing` by default and `autonomous_sourcing` for a candidacy the approve door opened.                                                                                                                                                             |

Constraints that carry the design:

- `autonomous_sourcing_review_decisions_one_original_key` allows one original
  decision per result. A decision that supersedes another is the only kind a result
  can hold beside its first, and `autonomous_sourcing_review_decisions_supersedes_key`
  lets a decision be superseded once.
- The supersedes, judgement and candidacy foreign keys carry `result_id`, or
  `role_id` and `person_id`, so a decision stays inside one result and one person.
- `autonomous_sourcing_review_decisions_id_role_key` makes `(id, role_id)` unique, so a
  learnings line, example or watermark can cite only a decision of its own Role. See
  [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).
- `autonomous_sourcing_review_decisions_candidacy_check` makes a decision
  approved exactly when it has a candidacy.
- `autonomous_sourcing_review_decisions_picks_check` calls
  `private.autonomous_sourcing_review_picks_valid`, which holds the quick picks of
  each side. An approval takes `great_fit`, `strong_company` and `other`. A
  rejection takes `wrong_level`, `wrong_background`, `wrong_company_type`,
  `company_too_strong`, `job_hopper`, `location` and `other`. A cluster of
  `company_too_strong` rejects drops the searched company, see
  [autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md). A catalogue test in
  `scripts/database/autonomous-sourcing-review-reason-catalogue.test.ts` compares
  the literals with the domain lists.
- `autonomous_sourcing_results_shown_check` allows `shown_at` only on a result the
  judge has answered.
- `autonomous_sourcing_results_reject_sample_check` allows `reject_sample` only on
  a `hidden`, `approved` or `rejected` result.

A result moves `queued` to `approved` or `rejected`. A drawn judge rejection moves
`hidden` to `approved` or `rejected` the same way, and keeps `reject_sample`. A
rejected result moves to `approved` by a new decision. An approved result never
moves. A decision is never updated or deleted. A decision of a persona Role can be superseded by an undo row,
and the readers below count only an approval or a rejection at the head of a chain.

## The reject sample

When a cycle ends, `private.finalize_autonomous_sourcing_cycle` and
`private.dead_letter_autonomous_sourcing_cycle` call
`private.draw_autonomous_sourcing_reject_sample` in the transaction that ends the
cycle. No function or schedule is added. The draw takes the results the cycle
judged `no` that are still `hidden` and not drawn, counts them as `n`, and marks
the first `least(max, ceil(percent / 100 * n))` in the order of the md5 of the
cycle id and the result id. `percent` and `max` are
`reject_sample_percent` and `reject_sample_max` of the policy version the cycle
pinned, 10 and 10 for version 1. One `no` in a cycle is drawn at 10 percent, and
no more than ten are drawn from any cycle. A result judged in an earlier cycle is
in that cycle's pool only.

`n` is the judge's count. Suppression, the pipeline, a redacted profile and an
excluded company are applied when the queue is read, so a drawn person who is
left out is counted in the summary like any other. The draw marks the result and
leaves its status `hidden`, so it holds no retention and writes nothing to
`app.sourcing_label_samples`. `app.autonomous_sourcing_cycles.reject_sample_drawn_at`
is set in the same call and makes the draw once-only: a replayed finalize, a
dead-letter after a finalize and a second call of the helper draw nothing. One
`autonomous_sourcing.reject_sample_drawn` audit row holds the Role, the cycle
number, the pool size and the sample size and no person data. A cycle that failed
before it judged anyone is not drawn by a live path. The migration drew every cycle
that had ended before it. A drawn rejection nobody decides is redacted after 30 days
like any other, and is released from the sample when it is; see
[Redacting an unreviewed rejection](#redacting-an-unreviewed-rejection).

The sample is also what lets a Member approve a person the judge read `not_met` on a
must-have. Those approvals, and rejections of strong or maybe people who met every
must-have, feed the Role Brain suggestions, and unlike the approval rate the sample's
decisions are counted there. See
[autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md).

## Redacting an unreviewed rejection

The existing hourly step of `redact-filtered-profile-snapshots-v1` calls a second
door, `private.redact_expired_autonomous_reject_profiles`, after the filtered
snapshot door, in its own window of at most 40 batches of 250 and 20 seconds. No
function is added. The door is granted to `provena_worker` only.

A profile snapshot is due when every autonomous result that references it is
`hidden` and its newest judged judgement is 30 days old or older, to the instant,
and nothing else holds it: no candidate evaluation, candidacy or person highlight,
no calibration sample still retained, no open talent pool entry of the snapshot's person
whose current snapshot it is, and no sourcing result that is not a filtered
one 30 days old. The helper `private.autonomous_sourcing_expired_reject_snapshots`
answers that, oldest judgement first. Results the Member decided are `approved` or
`rejected`, and queued results are `queued`, so neither is ever due. A drawn
rejection has no exemption: it stays `hidden` until it is decided, so it is due
like an undrawn one.

For each due snapshot the door does four things in one transaction.

1. Replaces `profile_json` with the content-free marker and sets
   `profile_redacted_at`, as the filtered snapshot door does. The snapshot's header
   columns stay.
2. Replaces the evidence quote of every reading and hit of the result's judgements
   and the `reason` with `[redacted]`, because the table's checks require a reason
   on a judged row and a quote on a met or not met reading. A reading with no quote
   keeps none. The readings and the verdict stay.
3. Releases a drawn result from the sample by setting `reject_sample` to false.
   The one place the marker is unset is a redacted result nobody decided. The
   draw's audit row still counts it.
4. Writes one `autonomous_sourcing.reject_profiles_redacted` audit row with the
   snapshot, result and released counts when it blanked anything.

The door never waits. It takes the snapshot rows, then every result row that
references them, with `for update skip locked`, reads what is due again under those
locks, and keeps only the snapshots whose every result it holds. A Member's approval
or rejection that holds a result row, and a search that reads the snapshot `for
share` while it stores a result, make the door leave the snapshot for the next hour.

An approval that started waiting on the result row while the door held it finds the
result `hidden` and no longer drawn after the door commits, so it answers
`not_reviewable` and opens no candidacy. That is why the door releases the sample:
the approve door does not check `profile_redacted_at`, and the release is what keeps
a blanked profile out of the Ready pool. The race is proven by
`scripts/local/verify-autonomous-reject-redaction-concurrency.ts`, and the door by
pgTAP file `supabase/tests/331_autonomous_reject_redaction.test.sql`.

The hourly step calls `private.redact_expired_autonomous_reject_profiles_v3`, which runs the earlier doors and then
blanks the score, band, factors, summary and facts of each willingness read whose result's snapshot is blanked, setting
`redacted_at`. The read row stays. The read is for the Client Placement Lead's review alone, and the redaction clock is the
snapshot's. See [autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

## Doors and authority

| Door                                                     | Caller           | Purpose                                                                                                                                                                                     |
| -------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_review_queue_v4`       | `provena_web`    | The third read with a `seniority` key on each card: the level and fit the judge stored and the band of the judgement's own Role Brain version, null together when it stored no fit.         |
| `private.load_autonomous_sourcing_review_queue_v3`       | `provena_web`    | Up to 50 cards, strong, maybe, then drawn judge rejections, the summary and the last 20 current decisions.                                                                                  |
| `private.load_autonomous_sourcing_review_queue_v2`       | `provena_web`    | The third read as a deployed build reads it, with `company_too_strong` read as `wrong_company_type`.                                                                                        |
| `private.load_autonomous_sourcing_review_queue`          | `provena_web`    | The first read: the same without any drawn result, kept for a build that does not read the label.                                                                                           |
| `private.load_autonomous_sourcing_review_queue_v5`       | `provena_web`    | Compensation-aware queue and counts with an explicit above-budget reveal, retaining seniority and decided history.                                                                          |
| `private.load_autonomous_sourcing_target_market_signals` | `provena_web`    | The live signals and score of the companies whose searches found the cards' people, by target id.                                                                                           |
| `private.load_autonomous_sourcing_result_profile`        | `provena_web`    | The saved profile of a queued, drawn or decided result.                                                                                                                                     |
| `private.record_autonomous_sourcing_result_shown`        | `provena_web`    | Sets `shown_at` once. Writes no audit row and no idempotency record.                                                                                                                        |
| `private.approve_autonomous_sourcing_result`             | `provena_web`    | Opens the candidacy and approves it in one transaction.                                                                                                                                     |
| `private.reject_autonomous_sourcing_result`              | `provena_web`    | Stores a rejection. Opens no candidacy.                                                                                                                                                     |
| `private.decide_autonomous_sourcing_result`              | `provena_web`    | The one-call decision of a persona Role, and its undo door. A card whose chain ends in an undo is refused by the two Beta doors above.                                                      |
| `private.load_autonomous_sourcing_role_review_queue`     | `provena_web`    | The queue of a persona Role: a page of cards in three groups, the counts and the Member's recent decisions. See [autonomous-sourcing-review-queue.md](autonomous-sourcing-review-queue.md). |
| `private.autonomous_sourcing_review_picks_valid`         | none             | The quick picks of each side. Called by the decision table's check and the doors.                                                                                                           |
| `private.autonomous_sourcing_result_reviewable`          | none             | True for a `queued` result, or a `hidden` one that was drawn. Every review door asks it.                                                                                                    |
| `private.draw_autonomous_sourcing_reject_sample`         | none             | Draws one ended cycle's sample. Called by the two doors that end a cycle.                                                                                                                   |
| `private.redact_expired_autonomous_reject_profiles`      | `provena_worker` | Blanks the profile and quotes of an unreviewed judge rejection after 30 days.                                                                                                               |
| `private.autonomous_sourcing_expired_reject_snapshots`   | none             | The snapshots due for that door. Read before and after it holds the rows.                                                                                                                   |

Every door checks the active `(member, auth user)` pair first and refuses by
outcome. No application login holds a privilege on any table.

## Queue

The compensation-aware read compares each estimate with the policy pinned to the
judgement's cycle before counting or limiting cards. It returns an above-budget
count and accepts an explicit include flag. The page lets a Member include those
people in the queue, with the same suppression and exclusion checks. Each card
shows the stored pay ranges and component confidence above its decision controls.
See [compensation.md](compensation.md).

The market signals of the company whose search found a person show on its card under the found-by line, read apart
from the queue by the target ids of the cards. A failed read says the signals could not be loaded and leaves the card
whole. See [market-signal-screens.md](market-signal-screens.md).

The queue of a Role in the persona mode is read by `private.load_autonomous_sourcing_role_review_queue`, see
[autonomous-sourcing-review-queue.md](autonomous-sourcing-review-queue.md). A per-company Role keeps the reads below.

The queue is read live and never snapshotted. It lists `queued` results, and
`hidden` ones that were drawn into the reject sample, with a judged judgement and a
profile snapshot that is not redacted. Strong results come first, then maybe, then
the drawn judge rejections, each by the oldest judgement and then the result id.
Each card carries `rejectSample`, true only on a drawn result, whose verdict is
`no`, and the summary adds `rejectSampleCount`. The strong, maybe and drawn counts
add up to `waitingCount`. A hidden result that was not drawn is never listed. The
first queue read lists no drawn result and keeps its keys. A person who is on the
company's do-not-contact list now, or who already has a candidacy for the Role, is
left out and counted in the summary as `suppressedCount` or `inPipelineCount`.
`private.autonomous_sourcing_waiting_results` applies the same rule, the exclusion and redaction checks included, so the start rule counts exactly the results `waitingCount` counts, see [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).
An undecided result of a company an active Role exclusion covers is left out and
not counted, and the summary keeps its keys. A decided card stays listed, but its
`canApprove` is false while its company is excluded. Each card reads the Role Brain
text of the judgement's own pinned version, never a newer draft. Lifting the
exclusion brings the cards back. See [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).

## Approve

`private.approve_autonomous_sourcing_result` runs in this order.

1. Check the Member, the inputs, the Company and the Role, in that lock order.
2. Look up the idempotency record for scope `autonomous_sourcing.review:<member>`.
   A finished record with the same request hash replays. A different hash is
   `idempotency_conflict`.
3. Refuse an inactive Role, a note over 2,000 characters, picks that are not on
   the approval list, and Other with no note.
4. Lock the person, then the company's contact safety subjects in `(kind, key)`
   order, then the result. A suppression locks the same subjects, so an approval
   and a new suppression serialize.
5. Re-read the idempotency record, the current decision and the latest judged
   judgement. The current decision is the one no other decision supersedes.
6. Refuse with `already_approved`, `state_conflict` for a stale expected decision,
   or `not_reviewable`. A first approval needs a reviewable result: `queued`, or
   `hidden` and drawn. A `hidden` result that was not drawn is `not_reviewable`
   before any candidacy is written. A result whose company an active Role exclusion
   covers is `not_reviewable`, for a first approval and a re-approval alike.
7. Refuse with `suppressed` when `private.find_person_suppression` answers, and
   with `already_in_pipeline` when a candidacy exists for the Role and person. A
   refusal removes the subjects it created and stores no idempotency record.
8. Call `private.open_candidacy`. A unique violation of `candidacies_role_person_key`
   is the same `already_in_pipeline`.
9. Set `origin` and `current_profile_snapshot_id` on the candidacy, store the
   decision, and call `private.transition_candidate` to `cpl_approved`.
10. Mark the result `approved`, write one `autonomous_sourcing.result_approved`
    audit row without the note, and a 24 hour idempotency record.

The open event has source type `autonomous_sourcing_result` and the result id. The
approve event has source type `autonomous_sourcing_review_decision` and the
decision id. The door writes no outbox event, campaign, membership, feedback event
or review action.

## Reject

`private.reject_autonomous_sourcing_result` takes the same steps without the
subject locks. It needs a pick or a note, refuses a result that already has a
decision as `already_decided`, refuses a result that is not reviewable, a hidden
one that was not drawn included, as `not_reviewable`, and writes one
`autonomous_sourcing.result_rejected` audit row without the note. Both doors copy
the result's `reject_sample` onto the decision, so a decision on a drawn judge
rejection stays marked, and a changed mind keeps the mark.

## Publish

`private.sourcing_approval_origin_complete` returns true when the candidacy's
current state event is not a `review_action`, so `private.publish_campaign_members`
publishes an autonomous approval and `private.load_ready_pool_v2` lists it as
complete. pgTAP file `supabase/tests/318_autonomous_sourcing_review.test.sql` pins
both.

## Web mapping

The approve action accepts exactly `roleId`, `resultId`, `expectedDecisionId`,
`quickPicks`, `note`, `dwellMs` and `idempotencyKey`, and the reject action the
same without `expectedDecisionId`. Any other, repeated or missing field is
`invalid` before a database is opened.

| Outcome                                                                              | Result                                                     |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `approved`, `rejected`, `replayed`                                                   | Success; the page refreshes.                               |
| `actor_forbidden`                                                                    | Redirect to `/not-authorized`.                             |
| `already_approved`, `already_decided`, `not_reviewable`                              | `already_decided` or `not_reviewable`; the page refreshes. |
| `state_conflict`, `idempotency_conflict`                                             | `state_conflict`; the page refreshes.                      |
| `suppressed`, `already_in_pipeline`, `role_inactive`                                 | The matching refusal; the page refreshes.                  |
| `reason_required`, `reason_invalid`, `note_too_long`, `invalid_request`, `not_found` | The matching refusal; no refresh.                          |
| An unknown outcome, a thrown error                                                   | `unavailable`, never success.                              |

## Origin tag

The stored `candidacies.origin` is read by `private.load_role_candidates_v3`,
`private.load_role_candidate_detail_v3` and `private.load_ready_pool_v2`. Their
readers in `packages/database/src/` refuse any value other than the two in
`packages/domain/src/candidacy-origin.ts`. A candidacy of the `autonomous_sourcing`
origin shows the text tag "Autonomously sourced" in the Found by column of the
Candidates tab, on the Found by line of its slide-over and in its row of the
Publish dialog. A candidacy of the default origin shows no tag. The origin wins over
a search: the Found by cell of an autonomous candidacy never reads "Not from a
search". The tag is words in an outline badge, so colour never carries it.

## Review metrics

`shown_at`, `dwell_ms` and `reject_sample` have a reader. The Metrics pages count what a Member was shown
and decided, the reject sample on its own and the time Members take, from the decisions that have no
superseding decision as of a time. `dwell_ms` of an original decision is the decision time. See
[autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md).

## Approval stats

A company's approval is read from its current decisions and is never stored.
`private.autonomous_sourcing_company_approval_stats` counts, per target company, the
decisions that have no superseding decision and are not `reject_sample`: approved, and
decided. A drawn reject a Member confirms is a rejected decision that does not count,
on either side, because the sample is not a draw of the company's results. The list's
order, the drop and the persona's reject clusters all read these counts. See
[autonomous-sourcing-personas.md](autonomous-sourcing-personas.md).

## Known gaps

- An autonomous rejection opens no candidacy, so normal sourcing can still surface
  the person for the Role.
- `private.load_candidate_decision_lineage` does not read autonomous decisions.
- Slack submission cards and agent pack tools were only spot-checked against a
  candidacy that has no `sourcing_run_results` row. Slack and the candidate detail
  read `candidacies.current_profile_snapshot_id`, which the approve door sets.
- The card shows the company's source group and no market signals.
- Approval does not check whether the person was contacted for another Role. Publish
  keeps its own exclusions. The talent pool's matches do apply a cross-Role recent
  contact rule (see [talent-pool.md](talent-pool.md)).
- The approve door does not check `profile_redacted_at`, for a queued or a drawn
  result alike. The queue and the profile read leave a redacted profile out, and a
  crafted approval of one would succeed.
- The redaction clock starts at the judgement, not at the draw.
- The profile snapshot is blanked as the filtered snapshot door blanks it: the
  person's name, headline, title and company stay on the snapshot row and on the
  person.
- An approval cannot be undone from this page. The undo door is `private.undo_autonomous_sourcing_review_decision`, which serves persona Roles.
- Slack submission cards, the chat pack panel and the agent tools do not read
  `origin`, so they show no tag.
