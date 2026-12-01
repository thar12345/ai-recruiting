# Autonomous sourcing Role Brain suggestions

When the Members keep disagreeing with the judge in the same way, the engine raises a
suggestion for the Role Brain. A suggestion is a note for a Member. The engine never writes a
Role Brain row: a Member edits the Role Brain on the Role Overview through the doors that
already exist and approves the edit like any other. The decisions it reads are in
[autonomous-sourcing-review.md](autonomous-sourcing-review.md), the judge that made the
readings in [autonomous-sourcing-judgement.md](autonomous-sourcing-judgement.md), and the
screen it sits on in [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).

## Flow

1. `advance-autonomous-sourcing-v1` runs `raise-role-brain-suggestions` as its last step. It
   returns `roles_checked`, `raised_count` and `out_of_date_count`. The function is
   `apps/workflows/src/inngest/advance-autonomous-sourcing.ts`.
2. `raiseAutonomousSourcingRoleBrainSuggestions` in
   `packages/application/src/autonomous-sourcing-role-brain-suggestions.ts` calls
   `private.raise_autonomous_sourcing_role_brain_suggestions` for a batch of 25 Roles and sums
   the counts it answers.
3. The door looks at Roles that have a switch row and something new to read, takes the cron's
   locks without waiting, closes stale open suggestions, then opens a suggestion for each
   subject that reached the threshold or adds decisions to the open one.
4. The Learnings page shows the open suggestions and the ten newest closed ones. A Member
   follows the link to the Role Overview, edits the Role Brain there, and presses Dismiss or
   Mark done.
5. The next approved Role Brain version turns every open suggestion out of date.

The step reads decisions, judgements and the Role Brain. It reads no prompt, so it runs
whether or not the learning prompt is active, and it makes no provider call.

## Detection rule

`findAutonomousSourcingRoleBrainDisagreements` in
`packages/domain/src/autonomous-sourcing/role-brain-suggestions.ts` is the rule.
`private.autonomous_sourcing_role_brain_disagreements` runs it in SQL. Both read the same
vectors, `packages/domain/src/autonomous-sourcing/role-brain-suggestions.vectors.json`.

| Kind                         | Subject                    | A decision counts when                                                                                          |
| ---------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `approved_missing_must_have` | The must-have's stable key | A Member approved a person whose judgement read that must-have `not_met`. The reject sample is included.        |
| `rejected_meeting_all`       | One of five reject picks   | A Member rejected a person the judge called strong or maybe with every must-have `met`, giving that quick pick. |

The five picks are every reject pick but `other`, which means nothing without its note. A
decision with several `not_met` must-haves or several picks counts once on each.

A decision counts only when all of these hold:

- No later decision superseded it.
- Its judgement is a judged one pinned to the Role's approved Role Brain version, so an edit is
  never second-guessed by evidence gathered under the old version.
- No suggestion of the same kind and subject has cited it. A dismissed suggestion therefore
  never comes back from the same decisions.

A subject opens a suggestion at `role_brain_suggestion_min_disagreements` uncited decisions.
The policy column defaults to 5, within 2 to 100, and each suggestion records the threshold
and policy version it was raised at. While a suggestion is open on a subject, every later
decision on it joins that suggestion's evidence, however few. The rule reads each reading's
code-kept `reading` and never its `evidence`, which is a profile excerpt and can be redacted.

## Data

| Table                                                    | Purpose                                                                  | Status                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------ |
| `app.autonomous_sourcing_role_brain_suggestions`         | A note against one approved version, with kind, subject and threshold.   | `open`, `dismissed`, `done`, `out_of_date` |
| `app.autonomous_sourcing_role_brain_suggestion_evidence` | The decision ids a suggestion cites, by decision and Role together.      | none                                       |
| `app.autonomous_sourcing_role_brain_suggestion_checks`   | What the sweep last read for a Role: the decision count and the version. | none                                       |

- At most one suggestion is open per Role, kind and subject, by
  `autonomous_sourcing_role_brain_suggestions_one_open_key`.
- A guard trigger lets a suggestion change once, from `open` to another status with the lock
  version moved by one. It refuses any change to the Role, kind, subject, version or threshold
  and any delete. The evidence table is immutable.
- The evidence holds ids. No name, profile link or reading evidence is copied.
- A Role is due when it has no check, its decision count differs, its approved version
  differs, or an open suggestion no longer matches the approved version. The count only
  grows, so it is robust to decisions that commit out of order.
- The threshold is the column `role_brain_suggestion_min_disagreements` of
  `app.autonomous_sourcing_policy_versions`. Policy version 1 reads it as 5 with no new row.

## Doors and authority

| Door                                                        | Runtime | Purpose                                                                  |
| ----------------------------------------------------------- | ------- | ------------------------------------------------------------------------ |
| `private.raise_autonomous_sourcing_role_brain_suggestions`  | worker  | The sweep. Answers one row per Role looked at, with counts.              |
| `private.load_autonomous_sourcing_role_brain_suggestions`   | web     | The page's read. Outcomes `loaded`, `actor_forbidden`, `role_not_found`. |
| `private.resolve_autonomous_sourcing_role_brain_suggestion` | web     | Dismiss or Mark done. Ten outcomes, see below.                           |

The helper `private.autonomous_sourcing_role_brain_disagreements` and the guard function have
no grant. The worker cannot execute `private.edit_role_brain_v2` or `private.approve_role_brain`,
and the sweep writes no Role Brain table.

`resolve` checks the Member, the shape and the Role, then locks the suggestion by id and Role
together, so another Role's suggestion answers `not_found`. A repeat of a finished call is
answered under that lock. Then it answers `already_resolved` for a closed suggestion, `stale`
for an old lock version and `out_of_date` when the approved version moved on, which it also
closes as `out_of_date`. Otherwise it answers `resolved` and writes the Member, the time and
one audit row. The other outcomes are `replayed`, `role_not_found`, `invalid_request`,
`idempotency_conflict` and `actor_forbidden`. Audit rows, events and step outputs carry ids, codes and counts, never a note.

The read carries the Member's note on a cited decision for the Members the page is for. It is
never sent to an agent or written to an event, log or audit row.

## Out of date

A suggestion is raised against one approved version. When the approved version changes, the
read reports an open suggestion as out of date at once, the next sweep stores `out_of_date`,
and `resolve` refuses to act on it. Evidence gathered under the new version raises a new
suggestion. The `out_of_date` suggestion keeps its evidence cited, so those decisions are not
reused.

## Screen

The Suggestions section is above the learnings on `/beta/autonomous-sourcing/[roleId]/learnings`.
It loads on its own, so a failed read leaves the learnings usable.

- The sentence is ICU copy built from the kind, the count and the must-have text or the pick.
  No agent writes it.
- A card discloses its cited decisions: outcome, quick picks, note, date, the judge's verdict,
  `AI rejected` for a reject sample, and `Changed later` for a superseded one.
- An open card links to `/roles/[roleId]` and offers Dismiss and Mark done. An out of date or
  closed card has no action. Earlier suggestions are a disclosure of at most ten.
- A Role Brain edit that waits for approval is said in a banner. It pauses the engine with
  `role_brain_not_approved`, see [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).

## Components

| Layer       | File                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/role-brain-suggestions.ts`                                           |
| Application | `packages/application/src/autonomous-sourcing-role-brain-suggestions.ts`                                      |
| Repository  | `packages/database/src/autonomous-sourcing-role-brain-suggestion-repository.ts`                               |
| Migration   | `supabase/migrations/20261122093950_autonomous_sourcing_role_brain_suggestions.sql`                           |
| Workflow    | `apps/workflows/src/inngest/advance-autonomous-sourcing.ts`                                                   |
| Web loader  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestions-data.ts`                |
| Web action  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-role-brain-suggestion-actions.ts`              |
| Section     | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-role-brain-suggestions-section.tsx` |
| Catalogue   | `scripts/database/autonomous-sourcing-role-brain-suggestion-catalogue.test.ts`                                |
| Race proof  | `scripts/local/verify-autonomous-sourcing-learnings-concurrency.ts`                                           |

## Concurrency

The sweep takes the Company for share, the Role for no key update and the Role Brain for share,
each with `skip locked`, which is the order of the cron's visit. A Role one of them holds is
left for the next tick, so the sweep and a visit never wait for each other. It locks the check
row and each suggestion it writes with `skip locked` too. A suggestion a Member is resolving
is skipped and the Role is kept due. `resolve` takes only the suggestion row after the Member
row, and never a lock the sweep holds. Two sweeps on one Role raise one suggestion. The races
are in `scripts/local/verify-autonomous-sourcing-learnings-concurrency.ts`.

## Invariants

- The engine writes no Role Brain row, and the worker cannot call the edit or approve doors.
- A decision is cited at most once per kind and subject, by the evidence key and the helper's
  filter.
- A subject has at most one open suggestion.
- A suggestion of one Role never reads or cites another Role's decision, by the composite keys. The one deliberate cross-Role reader is the outcome stats of [talent-intelligence-outcomes.md](talent-intelligence-outcomes.md), which reads the outcome record only, under the client data-use rule, and returns counts.

## Known gaps

- `approved_missing_must_have` arises only from the reject sample, because a `not_met` person
  is hidden from the queue. Five sampled approvals on one must-have can take many cycles.
- No agent words a suggestion, so the sentence is a template.
- The rule reads each reading's value and relies on the redaction of an unreviewed reject
  keeping it. A redaction that dropped a reading would remove the evidence.
