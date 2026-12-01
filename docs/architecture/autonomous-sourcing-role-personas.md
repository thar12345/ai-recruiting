# Autonomous sourcing Role personas

A Role in the `role_personas` mode searches with a few personas, each a kind of person across companies:
titles, current and past employers, places, years of experience, minimum tenure and an education level. A
persona is never edited. A change is a new version, and the persona points at its newest one. This page covers
the store, its four doors, the persona writer (one model call per run that writes a Role's whole set) and a
Member's edits: edit, add, retire, restore and hand back. The round that runs the upkeep, waits for the
writer and then plans is in [autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md). The upkeep that decides before each round whether the writer runs and which personas retire is in
[autonomous-sourcing-persona-upkeep.md](autonomous-sourcing-persona-upkeep.md).

## Flow

1. A caller opens a run through `private.begin_autonomous_sourcing_persona_run`. It pins the brief snapshot,
   the policy version and the lessons version, and returns every input the writer reads. One run per Role is
   open at a time.
2. The writer's answer is handed to `private.complete_autonomous_sourcing_persona_run` with the AI run that
   produced it. Every refusal is decided before the first write.
3. A completion writes new personas, new versions of active personas, the company rows of each new version,
   the retirements and the uncovered companies, in one transaction, and ends the run as `completed`.
4. A run that cannot finish ends through `private.fail_autonomous_sourcing_persona_run` with a closed reason.
   The personas stay as they were, so the previous ones stay in force.
5. The web reads a Role's active personas through `private.load_autonomous_sourcing_role_personas`.
6. A Member changes the set through the Member doors below. Their edit, add or restore holds the persona, so
   the writer's completion refuses to write or retire it until the Member hands it back.

## The persona writer

`write-autonomous-sourcing-personas-v1` works a run in at most two attempts. Both attempts read the inputs the
store's begin door built for the first, which the run keeps in `inputs_json`, so the refs of the repair turn
are the first attempt's.

1. `private.request_autonomous_sourcing_persona_writing` opens the store's run through its begin door and,
   in the same transaction, writes a pending job run and the outbox event
   `provena/autonomous-sourcing-role-personas.write.requested.v1`. It needs a cycle and refuses a round that
   ended. A repeat of a request key returns the run, or says how it ended. Only the persona upkeep calls it, and
   nothing calls the upkeep yet.
2. The function claims the run's job run, which takes a 660-second lease. A lapsed lease charges the reserve for
   an attempt it left open and never resends it.
3. With `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED` off the run ends `not_enabled` before any other step.
4. The hints port answers title variants, feeder companies and a usual time in role. The default adapter
   `noAutonomousSourcingPersonaSearchHints` returns none, and a port that answers `unavailable` means empty
   hints.
5. `private.begin_autonomous_sourcing_persona_writing_attempt` refuses, writing nothing, when the switch is off
   or paused, the Role or Company is inactive, the round ended, no prompt is active, or the reserve would pass
   the round's cap or the Role's monthly cap. Otherwise it writes the AI run as `processing`, with the manifest
   key `personaRunId`, before the call.
6. The model is called once. Its answer lists `keep` refs of unchanged agent personas and `personas`, each new
   or replacing one. An agent persona named by neither is retired. A Member-held persona is fixed context and
   never named.
7. `resolveAutonomousSourcingRolePersonaWriterAnswer` checks the answer with the Role persona validators and
   the offered companies. The first attempt refuses the whole answer on any problem and lists each refusal by
   reason and path. The second attempt drops what fails, and the run fails `output_invalid` when no persona of
   the model remains.
8. `private.record_autonomous_sourcing_persona_writing_attempt` settles a refused or failed attempt, and
   `private.complete_autonomous_sourcing_persona_writing` settles an accepted one and calls the store's
   complete door in the same transaction. A store refusal ends the run `completion_refused` with the cost kept.

The input holds refs `t1`, `p1` and `l1`, never an id or a source key. Texts outside the brief pass the age
and gender screen first. A write equal to the persona's current version is a keep, so a run that changes
nothing writes no version. Companies no persona covers are recorded on the run. A persona's `numbers` and
`rejectReasons` are the feedback its run's upkeep froze, when it has one, and the stored counters and no
reasons otherwise.

The call's cost is charged to the run and to its cycle in one helper, so the round's cap, the Role's month
spend and the activity read count it. The reserve is 400,000 millionths of a dollar. An attempt that is
`processing` adds the reserve to `private.autonomous_sourcing_role_inflight_micro_usd` and one to the cycle's
`callsInFlight`.

## Components

| Layer             | File                                                                            |
| ----------------- | ------------------------------------------------------------------------------- |
| Domain            | `packages/domain/src/autonomous-sourcing/role-persona-store.ts`                 |
| Spec rules        | `packages/domain/src/autonomous-sourcing/role-persona.ts`                       |
| Vectors           | `packages/domain/src/autonomous-sourcing/role-persona.vectors.json`             |
| Application       | `packages/application/src/autonomous-sourcing/role-personas.ts`                 |
| Adapter           | `packages/database/src/autonomous-sourcing/role-persona-repository.ts`          |
| Client            | `packages/database/src/client.ts`, read on web, run doors on worker             |
| Migration         | `supabase/migrations/20261129130512_autonomous_sourcing_role_personas.sql`      |
| pgTAP             | `supabase/tests/363_autonomous_sourcing_role_personas.test.sql`                 |
| Catalogue         | `scripts/database/autonomous-sourcing-role-persona-catalogue.test.ts`           |
| Writer            | `packages/application/src/autonomous-sourcing/persona-writer.ts`                |
| Hints port        | `packages/application/src/autonomous-sourcing/persona-search-hints.ts`          |
| Answer            | `packages/contracts/src/autonomous-sourcing-role-persona-writer.ts`             |
| Model             | `packages/integrations/src/autonomous-sourcing/openai-role-persona-writer.ts`   |
| Writer doors      | `packages/database/src/autonomous-sourcing/persona-writing-repository.ts`       |
| Function          | `apps/workflows/src/inngest/write-autonomous-sourcing-personas.ts`              |
| Writer migration  | `supabase/migrations/20261129133957_autonomous_sourcing_persona_writer.sql`     |
| Writer pgTAP      | `supabase/tests/364_autonomous_sourcing_persona_writer.test.sql`                |
| Writer catalogue  | `scripts/database/autonomous-sourcing-persona-writer-catalogue.test.ts`         |
| Member commands   | `packages/application/src/autonomous-sourcing/role-persona-edits.ts`            |
| Member vocabulary | `packages/domain/src/autonomous-sourcing/role-persona-edits.ts`                 |
| Member adapter    | `packages/database/src/autonomous-sourcing/role-persona-edit-repository.ts`     |
| Member migration  | `supabase/migrations/20261129145229_autonomous_sourcing_role_persona_edits.sql` |
| Member pgTAP      | `supabase/tests/365_autonomous_sourcing_role_persona_edits.test.sql`            |
| Member catalogue  | `scripts/database/autonomous-sourcing-role-persona-edit-catalogue.test.ts`      |
| Member lane       | `scripts/local/verify-autonomous-sourcing-role-persona-edit-concurrency.ts`     |

The catalogue test fails when a list, limit or outcome in SQL differs from the domain value. The vectors test
fails when the vector literal in the pgTAP suite differs from the domain JSON.

## Data

| Table                                                     | Purpose                                                                                               | Status                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------- |
| `app.autonomous_sourcing_persona_runs`                    | One run of the writer: trigger, pins, cost, counts and failure reason. Unique `request_key`.          | `writing`, `completed`, `failed` |
| `app.autonomous_sourcing_role_personas`                   | One persona: status, hold, pointer to its newest version, seven counters, exhaustion, `lock_version`. | `active`, `retired`              |
| `app.autonomous_sourcing_role_persona_versions`           | Immutable version: spec, label, rationale, origin and the run, AI run, prompt, brief and lessons.     | none                             |
| `app.autonomous_sourcing_role_persona_companies`          | The source and past-employer companies of a version, each a target company of the same Role.          | none                             |
| `app.autonomous_sourcing_persona_run_uncovered_companies` | The offered companies no persona of a completed run covered.                                          | none                             |
| `app.autonomous_sourcing_role_persona_actions`            | One immutable row per Member action, with the persona's lock version after it and a retire note.      | none                             |

Every key carries the Role, and every foreign key restricts deletes. Row-level security is on, and the only
policy is `backup_select` for `provena_backup`. No application login holds a table privilege.

A run trigger is `first`, `brief_changed`, `feedback`, `lessons` or `member_request`, and only a
`member_request` names its Member. A version `origin` is `agent` or `human_edit`. A persona retire reason is
`writer_dropped`, `member_retired` or `low_approval`, and only `writer_dropped` is written by these doors. The
upkeep door writes `low_approval`. The
failure reasons are the learning run's provider and attempt codes plus `cycle_cap_reached`, `cycle_ended` and
`completion_refused`. The last two are written only by the writer's finish helper, so the store's fail door
refuses them. The writer adds the job run, the attempt count, the current AI run, the pinned prompt, the first
attempt's inputs and the refusals of the last attempt to the run row.

The spec is the schema version 2 value of `packages/domain/src/autonomous-sourcing/role-persona.ts`. The label
and rationale are model text: one line a person reads, never searched or checked for meaning, and screened for
age and gender by the application before a door. A Member can also type them, and then they can name people.

## Member edits

A Member never edits a version. An edit or an add writes a version with origin `human_edit` and the Member's
id, and the persona is then held by that Member. A hold is only ever on an active persona
(`autonomous_sourcing_role_personas_held_active_check`).

| Action  | Door suffix                                | Effect                                                                                          |
| ------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Edit    | `edit_autonomous_sourcing_role_persona`    | New version of an active persona, held by the Member. Needs the lock version viewed.            |
| Add     | `add_autonomous_sourcing_role_persona`     | New persona at version 1, held, while fewer than `personas_per_role_max` are active.            |
| Retire  | `retire_autonomous_sourcing_role_persona`  | Status `retired` with reason `member_retired`, the Member and a one-line note. Clears the hold. |
| Restore | `restore_autonomous_sourcing_role_persona` | Active again at its last version, held by the restoring Member.                                 |
| Release | `release_autonomous_sourcing_role_persona` | Clears the hold, so the writer may rewrite the persona. The version stays.                      |

Retire, restore and release share `private.change_autonomous_sourcing_role_persona`. Every door takes the
Member pair for share, the Company for share, the Role for no key update and the persona for update. That is
the order of the writer's complete door, so a Member action and a completion meet on the Role row. The
loser answers `member_held` (the run), `persona_not_found` after a retirement, or `stale` (the Member).

Each write door re-checks the structure and ranges of the spec, the label and rationale lengths, the company
rule, the active count and the label rule, then answers a repeated idempotency key before it changes
anything, `unchanged` for a persona already as asked and `stale` for another lock version. Every success
writes the persona, one action row, one audit row with ids and counts and no text, and one idempotency
record, and adds one to the persona's `lock_version`.

- An edit may keep a company its current version names after it was removed. Every other company, and every
  company of an add, must be offered.
- Retire refuses `last_persona`, so a Role keeps at least one active persona. Add and restore refuse
  `persona_count` at the maximum, and restore refuses `label_duplicate`. Labels compare case-insensitively
  among active personas.
- A version a Member writes pins the brief of the Role's newest persona run. The read door marks a held
  persona `possiblyOutOfDate` when its version's brief is not that brief.
- `private.guard_autonomous_sourcing_role_persona` allows one change of a retired persona: a restore, with every
  retirement column cleared, a hold taken in the same transaction, the same pointer and a higher lock version.

The commands in `packages/application/src/autonomous-sourcing/role-persona-edits.ts` run before the doors.
They parse the persona with the validators the writer's output meets and the age and gender screen. They
refuse titles or years the Role's seniority band would change, naming the path, instead of clamping them. They
check the offered companies and the resulting set's labels, specs and count. They have no model port. A lock
version that is no longer current is left to the door.

## Doors and authority

| Door                                                           | Caller           | Purpose                                                                                |
| -------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `private.begin_autonomous_sourcing_persona_run`                | `provena_worker` | Open a run for a `role_personas` Role and return the writer's inputs.                  |
| `private.complete_autonomous_sourcing_persona_run`             | `provena_worker` | Write every version, company row, retirement and uncovered row, or nothing.            |
| `private.fail_autonomous_sourcing_persona_run`                 | `provena_worker` | End a writing run with a closed reason.                                                |
| `private.request_autonomous_sourcing_persona_writing`          | `provena_worker` | Queue a writer run for a round: the run, a job run and an outbox event.                |
| `private.claim_autonomous_sourcing_persona_writing`            | `provena_worker` | Take the job run's lease and return the Role.                                          |
| `private.begin_autonomous_sourcing_persona_writing_attempt`    | `provena_worker` | Refuse or write the AI run before the call, and return the prompt, inputs and repair.  |
| `private.record_autonomous_sourcing_persona_writing_attempt`   | `provena_worker` | Settle a refused or failed attempt and its cost.                                       |
| `private.complete_autonomous_sourcing_persona_writing`         | `provena_worker` | Settle the cost and hand an accepted answer to the store's complete door.              |
| `private.fail_autonomous_sourcing_persona_writing`             | `provena_worker` | End a claimed run with a closed reason.                                                |
| `private.dead_letter_autonomous_sourcing_persona_writing`      | `provena_worker` | End a run whose retries are exhausted, after waiting out a live lease.                 |
| `private.load_autonomous_sourcing_role_personas`               | `provena_web`    | Read the active personas, the newest run and the uncovered companies.                  |
| `private.edit_autonomous_sourcing_role_persona`                | `provena_web`    | Write a Member's version of an active persona and hold it.                             |
| `private.add_autonomous_sourcing_role_persona`                 | `provena_web`    | Add a persona as a Member and hold it.                                                 |
| `private.retire_autonomous_sourcing_role_persona`              | `provena_web`    | Retire a persona with a note.                                                          |
| `private.restore_autonomous_sourcing_role_persona`             | `provena_web`    | Restore a retired persona and hold it.                                                 |
| `private.release_autonomous_sourcing_role_persona`             | `provena_web`    | Hand a held persona back to the writer.                                                |
| `private.load_autonomous_sourcing_role_persona_edit_context`   | `provena_web`    | Read the band, limits, offered companies and every persona, retired ones included.     |
| `private.change_autonomous_sourcing_role_persona`              | none             | The body behind retire, restore and release.                                           |
| `private.autonomous_sourcing_persona_run_inputs`               | none             | Build the writer's inputs from a run's pins.                                           |
| `private.autonomous_sourcing_role_persona_spec_is_valid`       | none             | SQL twin of the domain's structure and range checks, run by the version's table check. |
| `private.autonomous_sourcing_role_persona_company_is_skipped`  | none             | The one rule for a company skipped when searches are planned.                          |
| `private.autonomous_sourcing_role_persona_offerable_companies` | none             | The target companies a new version may name, in target order.                          |
| `private.guard_autonomous_sourcing_role_persona`               | none             | Trigger that keeps a persona's changes forward only.                                   |

The begin door answers `opened`, `replayed`, `ended`, `run_open`, `idempotency_conflict`, `invalid_request`,
`role_not_found`, `role_inactive` or `not_role_personas`. It takes the Company for share and the Role for no
key update, answers a repeat of a request key before it judges the Role, and checks the Role, its Company, its
mode, the requesting Member, the brief and the cycle. It checks no switch, pause, prompt or cap.

The inputs hold the brief, the lessons of the pinned version numbered `l1`, `l2`, each against the persona it is about when it has one (see [autonomous-sourcing-persona-lessons.md](autonomous-sourcing-persona-lessons.md)), the pinned limits, the first
`persona_company_pool` offered companies with their reasons, the active personas with their numbers and the
companies the latest completed run left uncovered.

The complete door answers `completed`, `replayed`, `stale`, `not_found`, `invalid_request`, `ai_run_invalid`,
`persona_not_found`, `member_held`, `company_not_offered`, `spec_invalid`, `persona_count` or `label_duplicate`.
It takes the Company, the Role, the run and the Role's active personas in id order, and requires a succeeded
AI run whose manifest key `personaRunId` names the run. A write equal to the persona's current version writes
nothing. A persona a Member holds is never written or retired. The resulting set has between one persona and
the pinned `personas_per_role_max`, with distinct labels. The audit rows hold ids and counts only.

The read door answers `loaded`, `actor_forbidden` or `role_not_found`. A Role that is not in `role_personas`
mode loads an empty list. Each company carries `skipped`, true when a Member has removed it or an exclusion
covers it.

## Invariants

- A version, a company row and an uncovered row are never updated or deleted.
  `private.reject_immutable_product_row` raises `55000`.
- A persona is never deleted. It goes from `active` to `retired`, and a retired persona changes only its
  counters until a Member restores it.
- A persona's pointer moves only to a newer version of the same persona. The foreign key names the Role and
  the guard trigger names the persona.
- At most one run per Role is `writing`: `autonomous_sourcing_persona_runs_one_active_key` is a unique index on
  the generated column `active_role_id`.
- A company row and an uncovered row name a target company of the same Role through a composite key.
- A completed run wrote all its versions, company rows, retirements and uncovered rows in one transaction.
- A company a Member removes or excludes stays in old versions and is skipped when searches are planned.

## Known gaps

- Only the persona upkeep calls the request door and nothing calls the upkeep, so no run is queued and the
  writer never runs. The prompt is seeded inactive.
  No web page reads a persona and no server action calls a Member command.
- The search plan reads only active personas at their current version and pins that version for the cycle, see
  [autonomous-sourcing-persona-searches.md](autonomous-sourcing-persona-searches.md). Nothing calls the plan doors
  or the doors that send a planned search. Those doors settle the planned search of a retired persona as
  `persona_retired`, see
  [autonomous-sourcing-persona-search-run.md](autonomous-sourcing-persona-search-run.md).
- The writer's input carries `rejectReasons` for each persona only when an upkeep asked for the run. A run
  no upkeep asked for, such as a Member's, sends empty reasons and the stored counters.
- The persist door of a persona search raises `found_count` by the people the search returned and
  `code_passed_count` by the people it stored as results, on any persona and without a new lock version. No
  door writes `strong_count`, `maybe_count`, `no_count`, `approved_count` or `rejected_count`. They stay 0.
- Two personas with equal specs are refused by the domain only, in `checkAutonomousSourcingRolePersonaSet`.
