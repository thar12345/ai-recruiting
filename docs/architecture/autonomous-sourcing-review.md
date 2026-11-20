# Autonomous sourcing review

A Member reviews the Role's queue of judged results, strongest first, and approves
or rejects each person. An approval opens a normal Ready pool candidacy marked as
autonomously sourced. A rejection opens none and is never shown for the Role
again. Neither sends anything. The judge that fills the queue is in
[autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md) and the tables
are in [autonomous-sourcing.md](autonomous-sourcing.md).

## Flow

1. `/beta/autonomous-sourcing/[roleId]/review` is the first page of a Role's
   navigation, and the Role's own address redirects to it. The page is
   `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/review/page.tsx`.
2. The loader `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-review-data.ts`
   calls `private.load_autonomous_sourcing_review_queue` through the application
   port. A failed read is `unavailable` and never draws as an empty queue.
3. The screen shows the person at the front of the queue: the saved profile, the
   judge's verdict and reason, a reading with its quoted evidence for every
   must-have, any anti-pattern hit and the company whose search found them. The
   next person takes the front once a decision is stored.
4. The profile comes from `apps/web/src/app/api/beta/autonomous-sourcing/[roleId]/profile/route.ts`
   when the card appears. The route reads `private.load_autonomous_sourcing_result_profile`
   and answers `404` for a hidden, suppressed or redacted result.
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

| Layer       | File                                                                                                                        |
| ----------- | --------------------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/review-reason.ts`                                                                  |
| Application | `packages/application/src/autonomous-sourcing-review.ts`                                                                    |
| Adapter     | `packages/database/src/autonomous-sourcing-review-repository.ts`, web runtime only                                          |
| Migration   | `supabase/migrations/20261120060438_autonomous_sourcing_review.sql`                                                         |
| Actions     | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-review-actions.ts`                                           |
| Screen      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-review-screen.tsx`                                |
| Card        | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-review-card.tsx`, wrapping `CandidateProfileCard` |

The repository reads every result with exact keys and closed sets. An unknown
outcome or a row shape the door cannot produce throws the adapter's error, a link
or image that is not https reads as absent, and an identifier that is not a UUID
is refused before any query.

## Data

| Table                                      | What review adds                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_results`          | `shown_at`, the first time a Member had the card in front of them, and the statuses `approved` and `rejected`.                             |
| `app.autonomous_sourcing_review_decisions` | `judgement_id`, the judgement the Member saw, and `dwell_ms`, 0 to 3,600,000. An approval carries `candidacy_id` and a rejection does not. |
| `app.candidacies`                          | `origin`, `sourcing` by default and `autonomous_sourcing` for a candidacy the approve door opened.                                         |

Constraints that carry the design:

- `autonomous_sourcing_review_decisions_one_original_key` allows one original
  decision per result. A decision that supersedes another is the only kind a result
  can hold beside its first, and `autonomous_sourcing_review_decisions_supersedes_key`
  lets a decision be superseded once.
- The supersedes, judgement and candidacy foreign keys carry `result_id`, or
  `role_id` and `person_id`, so a decision stays inside one result and one person.
- `autonomous_sourcing_review_decisions_candidacy_check` makes a decision
  approved exactly when it has a candidacy.
- `autonomous_sourcing_review_decisions_picks_check` calls
  `private.autonomous_sourcing_review_picks_valid`, which holds the quick picks of
  each side. An approval takes `great_fit`, `strong_company` and `other`. A
  rejection takes `wrong_level`, `wrong_background`, `wrong_company_type`,
  `job_hopper`, `location` and `other`. A catalogue test in
  `scripts/database/autonomous-sourcing-review-reason-catalogue.test.ts` compares
  the literals with the domain lists.
- `autonomous_sourcing_results_shown_check` allows `shown_at` only on a result the
  judge has answered.

A result moves `queued` to `approved` or `rejected`. A rejected result moves to
`approved` by a new decision. An approved result never moves. A decision is never
updated or deleted.

## Doors and authority

| Door                                              | Caller        | Purpose                                                                           |
| ------------------------------------------------- | ------------- | --------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_review_queue`   | `provena_web` | Up to 50 queued cards, the summary and the last 20 current decisions.             |
| `private.load_autonomous_sourcing_result_profile` | `provena_web` | The saved profile of a queued or decided result.                                  |
| `private.record_autonomous_sourcing_result_shown` | `provena_web` | Sets `shown_at` once. Writes no audit row and no idempotency record.              |
| `private.approve_autonomous_sourcing_result`      | `provena_web` | Opens the candidacy and approves it in one transaction.                           |
| `private.reject_autonomous_sourcing_result`       | `provena_web` | Stores a rejection. Opens no candidacy.                                           |
| `private.autonomous_sourcing_review_picks_valid`  | none          | The quick picks of each side. Called by the decision table's check and the doors. |
| `private.autonomous_sourcing_result_reviewable`   | none          | True for a `queued` result. Every review door asks it.                            |

Every door checks the active `(member, auth user)` pair first and refuses by
outcome. No application login holds a privilege on any table.

## Queue

The queue is read live and never snapshotted. It lists `queued` results with a
judged judgement and a profile snapshot that is not redacted. Strong results come
first, then the oldest judgement, then the result id. A person who is on the
company's do-not-contact list now, or who already has a candidacy for the Role, is
left out and counted in the summary as `suppressedCount` or `inPipelineCount`.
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
   or `not_reviewable`. A result whose company an active Role exclusion covers is
   `not_reviewable`, for a first approval and a re-approval alike.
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
decision as `already_decided`, and writes one `autonomous_sourcing.result_rejected`
audit row without the note.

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

## Known gaps

- An autonomous rejection opens no candidacy, so normal sourcing can still surface
  the person for the Role.
- `private.load_candidate_decision_lineage` does not read autonomous decisions.
- Slack submission cards and agent pack tools were only spot-checked against a
  candidacy that has no `sourcing_run_results` row. Slack and the candidate detail
  read `candidacies.current_profile_snapshot_id`, which the approve door sets.
- The card shows the company's source group and no market signals.
- Approval does not check whether the person was contacted for another Role. Publish
  keeps its own exclusions.
- An approval cannot be undone from this page.
- Slack submission cards, the chat pack panel and the agent tools do not read
  `origin`, so they show no tag.
