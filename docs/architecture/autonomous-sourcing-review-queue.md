# Autonomous sourcing review queue

The review queue of a Role in the persona mode is what a Member reads to decide cards: the order, the counts and everything on a
card. One web door returns a page of it and the Member's recent decisions, and writes nothing. The decision doors are in
[autonomous-sourcing-one-click-review.md](autonomous-sourcing-one-click-review.md), and the queue of a per-company Role keeps its
own doors in [autonomous-sourcing-review.md](autonomous-sourcing-review.md).

The read carries the willingness score on every card, so it is for the Client Placement Lead alone. A client-facing, outreach,
submission, Slack or agent surface never reads it.

## Flow

1. The caller sends the Role, a sort, a page size, an offset and, from its second read, the `readAt` of the previous read. The
   application function `loadAutonomousSourcingRoleReviewQueue` refuses a request the database would refuse before it asks.
2. `private.load_autonomous_sourcing_role_review_queue` checks the active `(member, auth user)` pair, the request, the Role and
   its mode. A Role that is not in the persona mode answers `not_role_personas`.
3. `private.autonomous_sourcing_role_review_queue_entries` lists the Role's reviewable results once, with the group of each and
   whether the person is held back now.
4. The door orders the listed entries, counts the whole list, cuts the page and builds the cards of the page.
5. The willingness of the page comes from `private.load_autonomous_sourcing_move_reads`, so what a card shows of it and when it
   is hidden are decided in the willingness read's own door.
6. The adapter reads the one row with exact keys and refuses a page it was not written for. Nothing is logged or cached.

## Order and groups

There are three groups and they never mix: `strong`, then `maybe`, then `second_look`. A second look is a drawn judge rejection,
whose verdict is `no`, and only a drawn rejection is one. A rejection that was not drawn is never listed.

| Sort          | Order inside a group                                                                                                        |
| ------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `fit`         | Fit rank, the most nice-to-haves met first, with a judgement that has no rank last. Then the oldest judgement, then the id. |
| `willingness` | The score first, an unscored card last. Then the same order as `fit`.                                                       |

The group leads both orders, so a score never moves a card to another group. A score never hides a card, and the cards and every
count are the same under both sorts. Only a settled, unredacted score orders. A card with no read, a read with too little to
score and a skipped read are unscored.

The willingness sort is applied only while `move_read_enabled` of the current policy is on. With it off the summary says
`appliedSort` is `fit` and `willingnessEnabled` is false, and no card carries a willingness or a read id. A decision records the
applied sort.

## Counts and what was dropped

The summary counts the whole list: `totalCount` and the three group counts, which add up to it. `suppressedCount` and
`inPipelineCount` count the waiting people held back now, a person who is on the company's do-not-contact list and a person who
has a candidacy for the Role. A person who is both counts as suppressed.

The read writes nothing, so it cannot remember the last read. It returns `readAt`, and the caller sends it back as the
`droppedSince` of its next read. The summary then says how many of the people held back began to be held after that time: a
suppression or a candidacy created after it. The time itself is given back. A suppression that now matches through an identifier
added later, but was created earlier, is not counted as dropped.

## The recheck on read

The list is read live. A result is listed when all of these hold.

| Rule                                                                                                                   | Helper or column                                             |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| It is `queued`, or `hidden` and drawn.                                                                                 | `private.autonomous_sourcing_result_reviewable`              |
| It has a judged judgement, and the newest one is the card.                                                             | The newest `judged` row of the result.                       |
| Its profile snapshot is not redacted.                                                                                  | `profile_redacted_at`                                        |
| Its chain of decisions does not end in an approval or a rejection.                                                     | `private.autonomous_sourcing_review_decision_is_answer`      |
| The person is not suppressed for the Company.                                                                          | `private.find_person_suppression`                            |
| The person has no candidacy for the Role, except the one the result's own undone approval closed.                      | `private.autonomous_sourcing_undone_candidacy`               |
| No exclusion covers the target company, the current employer is not blocked, and the employer is not above the client. | `private.autonomous_sourcing_review_queue_employer_excluded` |

A chain that ends in an undo means no decision, so the card is back in the queue. A person behind an exclusion is left out and not
counted. The blocked employers are the client itself and every active exclusion of the Role, matched as the persona search matches
them when it stores a person.

## Paging

A page is `pageSize` cards, 1 to 50, from `pageOffset`, 0 to 10,000. Each card carries its 1-based `position` in the whole list, and
the summary carries the total, so a caller can tell when the list moved between two reads. An offset beyond the total is an empty
page with the true total.

## The card

| Part           | What it holds                                                                                                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ids            | The result, the judgement and the settled willingness read of that judgement. A decision posts the last two back with the applied sort.                         |
| Profile        | Name, headline, place, the public profile link, and the experience and education the profile decoder reads. Never a photo or the profile text.                  |
| Judgement      | Group, verdict, one-sentence reason, confidence, the round that judged it, `shownAt`, and the fit rank.                                                         |
| Readings       | Each must-have with its reading, quotes, and the basis stated or inferred with what was inferred. Each nice-to-have with reading and quotes.                    |
| Anti-patterns  | Each hit with its quotes. Seniority is the level, the fit and the band the judge read. `stillToCheck` is what a recruiter should confirm.                       |
| Found by       | A persona by its label with the search scope, and the company a company search looked at. A market search names none. An older result names its company search. |
| Employer       | The current employer's name and, when the market tracks it, the openness score and up to five live signals.                                                     |
| Willingness    | The read with score, band, factors and the fact each cites, or why there is none: `not_read`, `not_enough_data`, `invalid`, `redacted` or a skip.               |
| `earlierBrief` | True when the judgement read another brief than the Role's newest persona round pinned, or none.                                                                |

The text of a reading comes from the brief the judgement read, by the item's key, so a changed brief never rewrites an old card. A
judgement made before the fit judge shows its readings in the same shape: the basis is stated, the evidence is the one quote, and
it has no nice-to-haves, no confidence, no rank and nothing still to check.

## Recent decisions

The read lists the Member's own 20 newest current decisions on the Role: a decision whose chain head it is, and an approval or a
rejection. An undone decision is not listed. Each carries `canUndo` and `undoUntil`.

`canUndo` is true when `private.autonomous_sourcing_review_decision_undo_refusal` answers null, which is the test the undo door
applies. `undoUntil` is the decision time plus `review_undo_hours` of the current policy, set exactly when `canUndo` is true.

## Components

| Layer       | File                                                                                          |
| ----------- | --------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/review-queue.ts`                                     |
| Application | `packages/application/src/autonomous-sourcing/review-queue.ts`                                |
| Adapter     | `packages/database/src/autonomous-sourcing/role-review-queue-repository.ts`, web runtime only |
| Migration   | `supabase/migrations/20261130123050_autonomous_sourcing_role_review_queue.sql`                |

The domain file holds the groups, the outcomes, the found-by kinds, the search scopes, the reading bases and the page limits. The
catalogue test `scripts/database/autonomous-sourcing-role-review-queue-catalogue.test.ts` holds the door's literals equal to them.

## Doors and authority

| Door or helper                                               | Caller        | Purpose                                                                                       |
| ------------------------------------------------------------ | ------------- | --------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_role_review_queue`         | `provena_web` | The page, the counts and the decisions. Outcomes are `autonomousSourcingReviewQueueOutcomes`. |
| `private.autonomous_sourcing_role_review_queue_entries`      | none          | The listed results of a Role with group, rank and hold.                                       |
| `private.autonomous_sourcing_review_queue_employer_excluded` | none          | Whether a person is behind an exclusion.                                                      |

The door checks the active Member pair first and refuses by outcome with no JSON. A Member needs no link to the Role or its
Company, as with the Beta queue door and the willingness read. The isolation test
`scripts/database/autonomous-sourcing-move-read-isolation.test.ts` names this door as a reader of the table of reads, grants it to
the web login alone, and keeps the queue read out of every client, outreach, submission, Slack, agent and web file until a screen
that draws it is named there.

## Invariants

- The read is stable and writes, locks and caches nothing.
- Every strong card precedes every maybe card, which precedes every second look, on every page and across pages. The adapter
  refuses a page that breaks it.
- A listed person is not suppressed, has no candidacy for the Role apart from the one an undone approval closed, is not behind an
  exclusion, and has an unredacted profile at the moment of the read.
- The score orders inside a group only, and is read only while the policy switches the willingness read on.
- The summary's groups add up to the total, the page is the positions from the offset on, and each card's group is the one its
  position falls in.

## Known gaps

- No screen calls the door, and the web minimum schema revision does not require it.
- `readAt` is a time with microseconds that the application type carries as a date. A hold created within the millisecond before
  the previous read can be counted as dropped on the next.
- A card has no skills, because no profile or provider contract field holds them.
