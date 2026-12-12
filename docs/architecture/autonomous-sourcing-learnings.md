# Autonomous sourcing learnings

A Role keeps a short numbered list of learnings: lessons the engine holds for the
Role, each written by the learning agent or by a Member. A Member reads the list
on the Role's Learnings page and saves it again with a line added, changed or
deleted. Every save writes one immutable version and moves one pointer. The learning
agent writes versions from the Role's decisions, described in
[autonomous-sourcing-learning-agent.md](autonomous-sourcing-learning-agent.md). Its prompt is
active in every environment, set by a data-only migration, so a Role's list is whatever
Members saved until a run completes. A cycle pins the current version and the judge, and
the persona and target company agents, read it.

## Flow

1. `/beta/autonomous-sourcing/[roleId]/learnings` is the fourth page of a Role.
   The page is `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/learnings/page.tsx`.
   It calls `requireMember()` and renders the screen from
   `loadAutonomousSourcingLearningsData`.
2. The loader calls `private.load_autonomous_sourcing_learnings`. A failed read is
   `unavailable` and never draws as an empty list. A Role with no learnings is a
   ready view with no lines.
3. A Member adds a line in the form, changes one in place, or deletes one after a
   confirmation. Each of the three sends the whole list as it would be, the version
   and lock version the page shows, and a new idempotency key, to
   `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-learning-actions.ts`.
4. The action re-checks the active Member and calls `editAutonomousSourcingLearnings`.
   The command normalizes every line, refuses a blank, an over-long or a repeated
   line, and screens every line for protected attributes. A refused list never
   reaches the database.
5. `private.edit_autonomous_sourcing_learnings` stores the version, or answers
   `stale`, `unchanged` or another outcome and stores nothing. A stored save, and a
   stale one, refresh the page. A stale save leaves the text the Member typed in the
   form.
6. The edit does not read the engine's switch or the Role Brain's approval. A Member
   can edit while the engine is off or the Role Brain is not approved.
7. A Suggestions section above the list shows where the Members keep disagreeing with the
   judge, from `loadAutonomousSourcingRoleBrainSuggestionsData`. It loads on its own, so a
   failed read of it leaves the learnings usable. A Member dismisses a suggestion or marks
   it done there, and edits the Role Brain on the Role Overview. See
   [autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md).

## Components

| Layer       | File                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/learnings.ts`                                                        |
| Screen      | `packages/contracts/src/autonomous-sourcing-protected-attribute.ts`                                           |
| Application | `packages/application/src/autonomous-sourcing-learnings.ts`                                                   |
| Adapter     | `packages/database/src/autonomous-sourcing-learnings-repository.ts`                                           |
| Client      | `packages/database/src/client.ts`, web runtime only                                                           |
| Migration   | `supabase/migrations/20261121201241_autonomous_sourcing_learnings.sql`                                        |
| Web loader  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-learnings-data.ts`                             |
| Web action  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-learning-actions.ts`                           |
| Web screen  | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-learnings-screen.tsx`               |
| Web edits   | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-learning-edits.tsx`                 |
| Web line    | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-learning-line.tsx`                  |
| Suggestions | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-role-brain-suggestions-section.tsx` |

The repository reads every door result with exact keys and closed sets. A cited
decision carries no person, candidacy or link, and the reader refuses a result that
does. Identifiers that are not UUIDs and a malformed list are refused before any
query.

## Data

All tables are in `app`, are reached only through doors, have row-level security
with the `backup_select` policy, and are `exported` in
`infrastructure/backups/production-classification.json`. Every child key carries the
Role, so a row stays inside one Role. The line text is Member-typed or agent-written
free text and can name people.

| Table                                             | Purpose                                                                                                                        |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `app.autonomous_sourcing_learnings`               | One pointer row per Role: `current_version_id` and `lock_version`. Created by the first version. Holds no text.                |
| `app.autonomous_sourcing_learning_versions`       | One immutable version. Its source is `agent` or `human_edit`. Holds no text.                                                   |
| `app.autonomous_sourcing_learning_lines`          | The numbered lines of a version, with origin, stable key, the line it was edited from, its author and the persona it is about. |
| `app.autonomous_sourcing_learning_line_decisions` | The review decisions a line cites.                                                                                             |
| `app.autonomous_sourcing_learning_examples`       | Decisions a version keeps as examples for the judge: `reject`, `approval` or `overrule`.                                       |
| `app.autonomous_sourcing_learning_dismissals`     | A line a Member deleted, with the version that deleted it. Holds ids and the stable key, not the text.                         |

The five version tables carry `private.reject_immutable_product_row`, which raises
`55000` on update or delete. Only the pointer is updated.

Constraints that carry the design:

- A version of source `agent` needs an AI run, an approved Role Brain version and no
  Member. A version of source `human_edit` needs a Member and no run.
- A version's decision watermark is a pair: `decisions_through_id` and
  `decisions_through_at` are both set or both null. A Member edit copies both from
  its parent.
- A line is 1 to 300 characters and stored trimmed. A version holds at most 50
  lines and a line sits at position 0 to 49. A line's stable key is unique in its
  version.
- A line's origin is `agent` exactly when it has no author. A line a Member changes
  becomes `human` and keeps the stable key.
- The pointer has a version exactly when its lock version is above 0.
- `app.autonomous_sourcing_review_decisions` has a unique `(id, role_id)` key, so a
  citation, an example or a watermark can name only a decision of its own Role.
- `app.autonomous_sourcing_cycles` and `app.autonomous_sourcing_judgements` name the
  learnings version they read through `(learnings_version_id, role_id)`. The cycle
  doors write the version in force and the judge settle door writes the one it read,
  and both are null for a Role with no version.
- Every constraint, index and function name is under 60 characters, so no name is cut
  at 63.

## Limits

`app.autonomous_sourcing_policy_versions` holds `learning_lines_max` and
`learning_examples_max`. They were added with defaults, which leaves the immutable
row unchanged, so version 1 holds 15 and 10. A check keeps lines between 1 and 50
and examples between 0 and 50. An operator may set lines up to 50 but examples only up to
10, because examples come only from the agent's run and the active learning prompt's output schema
accepts at most 10. `learning_lines_max` caps the whole list, a Member's lines and the
agent's together, and the agent adds at most the smaller of the setting less the Member's
lines and 15, the most lines its output schema accepts in one run. The edit door reads the
current policy and refuses a longer list as `too_many_lines`. The read door returns the same limits and the
screen disables Add at the limit. A version written under an earlier limit is read
whole.

`scripts/database/autonomous-sourcing-learnings-catalogue.test.ts` keeps the SQL
vocabulary, line length, ceilings and defaults equal to
`packages/domain/src/autonomous-sourcing/learnings.ts`.

## Edit door

`private.edit_autonomous_sourcing_learnings` takes the active Member pair, the Role,
the expected version and lock version, the whole list, an idempotency key and a
correlation id. Each entry of the list is exactly `{sourceLineId, text}`: the line of
the current version it comes from, or null for a new line, and its trimmed text.

1. Check the active Member pair, shared with `for share`.
2. Validate the shape: an array of at most 50 entries, each with exactly the two
   keys, a UUID or null, and a trimmed text of 1 to 300 characters. No source line and
   no lower-cased text repeats.
3. Read the current policy. A longer list is `too_many_lines`.
4. Check the Role exists.
5. Lock the pointer row. A Role with no pointer and an empty list is `unchanged`, and
   a first save inserts the pointer. Two first saves meet on that insert, and the
   second finds the first's version.
6. Under that lock, a request that already finished answers `replayed`, and the same
   key with another list is `idempotency_conflict`.
7. A version or lock version that differs from the expected pair is `stale`. Nothing is
   written.
8. Every source line must belong to the current version of this Role. Otherwise the
   answer is `invalid_request`.
9. A list equal to the current one, in order and text, is `unchanged`.
10. Write the version, then each line: unchanged text keeps the source's origin,
    stable key, author and citations; changed text becomes `human` with the Member as
    author, the same stable key and the source as `edited_from_line_id`, and keeps the
    citations; a new line is `human` with the stable key `human:<line id>`. Copy the
    parent's examples. Record a dismissal for each parent line no new line names. Move
    the pointer and add one to its lock version.
11. Write one audit row `autonomous_sourcing.learnings_edited` and one idempotency
    record with scope `autonomous_sourcing.learnings:<role id>`.

Closed outcomes: `edited`, `replayed`, `unchanged`, `stale`, `too_many_lines`,
`invalid_request`, `role_not_found`, `idempotency_conflict` and `actor_forbidden`.
The audit row holds the Role, version, parent version and counts of lines, added,
edited and deleted lines, never a line's text.

## Read door

`private.load_autonomous_sourcing_learnings` answers `loaded`, `actor_forbidden` or
`role_not_found`. Its view comes from `private.autonomous_sourcing_learnings_json`,
a helper with no runtime grant. A Role with no pointer reads as nulls, lock version 0
and empty lists. Every join carries the Role.

| Part     | Keys                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------- |
| Version  | `versionId`, `versionNumber`, `lockVersion`, `source`, `createdAt`, `createdByName`, `limits`, `lines`, `examples`. |
| Line     | `lineId`, `stableKey`, `ordinal`, `text`, `originKind`, `editedFromLineId`, `createdByName`, `decisions`.           |
| Decision | `decisionId`, `decision`, `quickPicks`, `note`, `decidedAt`, `judgeVerdict`, `superseded`.                          |
| Example  | `decisionId`, `kind`, `ordinal`.                                                                                    |

A decision is `superseded` when a later decision names it in `supersedes_decision_id`.

## Protected-attribute screen

`autonomousSourcingProtectedAttributeCategory` in
`packages/contracts/src/autonomous-sourcing-protected-attribute.ts` names the first
protected category a line mentions, or null. It runs the existing age and gender check
in `packages/contracts/src/sourcing-checklist.ts` first, unchanged, and then word lists
for race and ethnicity, religion, disability, sexual orientation, pregnancy and
marital or family status. The category tuple is in
`packages/domain/src/autonomous-sourcing/learnings.ts`.

- Nationality and language are never matched, so a line can ask for a language or a
  place.
- The screen leans to refusing and has no allow-list. A real requirement that shares a
  word, such as `Disability insurance claims experience`, is refused. The vectors file
  `packages/contracts/test/autonomous-sourcing-protected-attribute.vectors.json`
  records these refusals.
- The command screens every line of a list, including a line the Member did not touch.
  A refusal names each line and its category and stores nothing.
- The database cannot run the screen. The edit door trusts the command.

## Web mapping

The action accepts exactly `roleId`, `expectedVersionId`, `expectedLockVersion`,
`lines` and `idempotencyKey`, each once. `lines` is JSON, parsed with a strict schema.

| Outcome                                               | Result                                                    |
| ----------------------------------------------------- | --------------------------------------------------------- |
| `edited`, `replayed`                                  | `saved`, and the page refreshes.                          |
| `unchanged`                                           | `unchanged`, and the page refreshes.                      |
| a protected attribute, a blank, long or repeated line | An error with the position of each line in the list sent. |
| `too_many_lines`                                      | An error with the limit.                                  |
| `stale`                                               | `stale`, and the page refreshes.                          |
| `idempotency_conflict`, `invalid_request`             | `conflict`, `invalid`.                                    |
| `role_not_found`                                      | `not_found`.                                              |
| `actor_forbidden`                                     | Redirect to `/not-authorized`.                            |
| an unknown outcome, a thrown error                    | `unavailable`, never success.                             |

The screen names a refused line by the number the Member sees it under, not by its
place in the list sent. Lines are found by stable key, so an open form and its draft
survive the page refreshing to a newer version. One status region says what the last
save did. A cited decision shows what was decided, the reasons, the judge's verdict, the
Member's note, the date and whether it was changed later.

## Doors and authority

| Door                                         | Caller        | Purpose                                                       |
| -------------------------------------------- | ------------- | ------------------------------------------------------------- |
| `private.load_autonomous_sourcing_learnings` | `provena_web` | A Role's learnings, limits and the decisions each line cites. |
| `private.edit_autonomous_sourcing_learnings` | `provena_web` | Save the whole list as the next version.                      |
| `private.autonomous_sourcing_learnings_json` | none          | The one view both web doors build.                            |

Both doors check the active Member pair first. No outbox event and no background
function is involved.

## Other readers

While the active target companies prompt is version 2 or later, the target list
build reads the learnings version in force and sends its lines to the agent. The
build does not pin a version, because it belongs to no cycle, and it does not write one. See
[autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).

The trigger of a learning run and the learning attempt read the answers of a Role, an approval or a
rejection at the head of a result's chain, and never an undo. The worker begins an attempt through
`private.begin_autonomous_sourcing_learning_attempt_v4`, which adds the personas that found the people in the decisions.
See [autonomous-sourcing-one-click-review.md](autonomous-sourcing-one-click-review.md) and
[autonomous-sourcing-persona-lessons.md](autonomous-sourcing-persona-lessons.md). The persona writer reads a
line's persona. The fit judge reads the version's examples. Both read the version the cycle or run pinned.

A learning replay reads a version's human lines and the dismissals up to that version, and
keeps what it learns on its own row. It writes no version, line, citation, example or
dismissal and never takes the pointer's lock, so a Member's save is never blocked by it and
never changes a replay that is running. See
[autonomous-sourcing-learning-replay.md](autonomous-sourcing-learning-replay.md).

## Known gaps

- The persona, Role Brain item and judge reason screens use the age and gender check
  only.
- A deleted agent line is recorded as a dismissal. Only the learning agent reads
  them, the newest 30, and the screen does not show them.
- The screen shows only the current version. No page lists earlier versions.
- The fewest decisions an agent line must cite, 3, is a constant in
  `packages/domain/src/autonomous-sourcing/learning-runs.ts` and a literal in the completion
  door, not a policy setting, because the active learning prompt states it in words. A setting
  needs a new prompt version that carries the number.
