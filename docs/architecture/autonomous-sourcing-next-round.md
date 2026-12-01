# Autonomous sourcing next round

Two holds keep the engine from opening the next round of a Role: a Member's pause, and a weekly
approval target that the week's approvals have reached. Both apply to either persona mode. Neither is
stored as the Role's `pause_reason`, so a hold stops no round in flight, no review decision and no
lesson. Every door that opens a round asks one gate, and the gate answers `paused` while a hold is on.
The stored pauses, the decided share and the visit are in
[autonomous-sourcing-advance.md](autonomous-sourcing-advance.md). The round a `role_personas` Role runs is in
[autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md).

## Holds

| Hold                | Stored in                                                                                                      | Holds when                                                                                    | Clears when                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `member_paused`     | `member_paused_at` and `member_paused_by_member_id` on `app.autonomous_sourcing_settings`, set together or not | A Member paused the Role. It survives switching sourcing off and on.                          | A Member resumes it. Nothing else clears it.                                    |
| `weekly_target_met` | Nothing. It is computed from `app.roles.weekly_approval_target` and the review decisions                       | The approvals of the current week are at least the Role's target, and no extra round is open. | The week turns over, the target is raised, or a Member asks for an extra round. |

A pause comes first. `private.autonomous_sourcing_hold_decision` makes the choice and
`private.autonomous_sourcing_next_round_hold` reads one Role: the hold, since when, the week, the
approvals, the target and whether an extra round is open. `private.autonomous_sourcing_displayed_pause`
picks what a Member sees, the stored reason or the hold that is first in the order of
`autonomousSourcingPauseReasons`, so `role_inactive` and `monthly_cap_reached` come before a hold and
`queue_full` and `low_approval` after it. The domain file
`packages/domain/src/autonomous-sourcing/weekly-target.ts` holds the same rules. The vector file
`packages/domain/src/autonomous-sourcing/weekly-target.vectors.json` is run by TypeScript and by
`supabase/tests/372_autonomous_sourcing_next_round.test.sql`.

## The week

A week runs from Monday 00:00 to the next Monday 00:00 on the clock of `app.sending_policy.send_time_zone`.
`private.autonomous_sourcing_week_start` and `private.autonomous_sourcing_week_resets_at` give the Monday and
the instant the next week begins, so a week is one hour short or long across a daylight saving change. The
policy panel states the zone, and a missing policy time zone makes the helpers raise, so a read fails instead
of guessing one.

An approval counts when it is a Member's current decision: `decision = 'approved'`, made inside the week, with
no later decision that supersedes it. An approval of a rejected sample counts. A rejection never does.
`private.autonomous_sourcing_week_approvals` reads them through the index on `(role_id, decided_at)`. The
weekly target is `app.roles.weekly_approval_target`, 1 to 50, and
`private.update_role_weekly_approval_target` is the one door that writes it after creation.

## Extra round

A Member can ask for one more round in a week whose approvals reached the target.
`private.request_autonomous_sourcing_extra_round` records the week, the time and the Member in
`extra_round_week_start`, `extra_round_requested_at` and `extra_round_requested_by_member_id`. The request is
open while it was made this week and no cycle of the Role was created at or after it, so it lifts the target
for exactly one round. The 80 percent rule and every other pause still apply. It is refused while a Member's
pause is on, while an earlier request is unused, and when the target does not hold the Role.

## Where a hold is read

| Place                                                   | What it does with a hold                                                                                                                                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.autonomous_sourcing_cycle_blocker`             | Answers `paused` after the stored pause. The per-company open door, a Member's manual cycle, the first cycle of a finished build and the persona open door all ask it, so none of them raises. |
| `autonomous_sourcing_cycles_member_pause_guard`         | A before-insert trigger. It reads the settings row for share and raises 55000 while a Member's pause is on, whatever the trigger of the cycle. It never reads the target.                      |
| `private.advance_autonomous_sourcing_persona_role`      | Answers `held` once every other rule allows a round.                                                                                                                                           |
| `private.open_autonomous_sourcing_next_persona_cycle`   | Asks again under the Role's locks and answers `held`.                                                                                                                                          |
| The learning sweep, review decisions, a round in flight | Never asked. They read `pause_reason`, and a hold is not one.                                                                                                                                  |

The gate reads the target too, so a manual round on a Role the target holds is refused as `paused`, and a
Member's extra round is how it is allowed. A pending start of a `role_personas` Role stays pending while a
hold is on: the open door answers `paused`, and the start is attempted again by the next sweep.

## Persona sweep

`advance-autonomous-sourcing-personas-v1` is in `apps/workflows/src/inngest/advance-autonomous-sourcing-personas.ts`.
It has two triggers, a five-minute cron and `provena/autonomous-sourcing-persona-advance.requested.v1`, runs
one at a time with two retries, and does nothing while `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED` is off.
The event carries the Company and the Role. A Resume or an extra round of an enabled `role_personas` Role
writes it in the same transaction, through `private.request_autonomous_sourcing_persona_advance`, so the next
round does not wait for the cron.

1. `private.list_autonomous_sourcing_persona_roles_to_advance` lists the switched-on `role_personas` Roles in
   id order, at most 500. A held Role is listed, so its stored pause is kept up to date.
2. `private.advance_autonomous_sourcing_persona_role` takes the Company, the Role, the Brains and the settings
   row with `skip locked`. It writes a pause condition and clears one whose cause is gone, as the per-company
   visit does, and opens nothing. It answers `waiting` for any state but `starting`, for a Role whose first
   round has not ended since the switch, and for a Role with a pending start, since the first round belongs to
   its start. Then `held`, or `ready` with the trigger `threshold`.
3. `advanceAutonomousSourcingPersonaRole` in `packages/application/src/autonomous-sourcing/next-round.ts` reads a
   ready Role through its brief and calls `private.open_autonomous_sourcing_next_persona_cycle` with a fresh
   request key. The door takes the Brains for share and waits for the settings row, asks the state and the hold
   again, and opens through `private.open_autonomous_sourcing_persona_cycle`.

A repeat of a step opens nothing twice: a round already open turns the next visit into a wait, since the state
is no longer a threshold start. The per-company cron is not changed. It visits a held Role, its open attempt is
refused by the gate, and it answers `waiting`.

## Member doors

| Door                                              | Purpose                                                                                                               |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `private.pause_autonomous_sourcing_by_member`     | Pause. Needs sourcing on. Audit `autonomous_sourcing.member_paused`.                                                  |
| `private.resume_autonomous_sourcing_v2`           | Lift a Member's pause, or pass a stored `queue_full` or `low_approval` pause to `private.resume_autonomous_sourcing`. |
| `private.request_autonomous_sourcing_extra_round` | The extra round. Audit `autonomous_sourcing.extra_round_requested`.                                                   |
| `private.update_role_weekly_approval_target`      | Set the target against an expected one. Audit `role.weekly_approval_target_updated`.                                  |
| `private.load_autonomous_sourcing_role_summary`   | Cycle, results waiting, week against target, spend against cap, the pause shown and what happens next.                |
| `private.load_autonomous_sourcing_advance_v3`     | The Role page's read with a hold laid over the stored pause, and the week's reset and time zone.                      |
| `private.load_autonomous_sourcing_week_rule`      | The time zone the week runs on, for the policy panel.                                                                 |

The write doors take the actor's Member row, the Company for share, the Role for no key update and the settings
row for update. Each answers a repeat of a finished request first, keeps a 24 hour idempotency record and a
lock version compare-and-set, and answers a closed outcome without raising. A key the existing Resume has
finished goes back to it, so a retry never lifts a pause set in between. The monthly cap door is
`private.set_autonomous_sourcing_monthly_cap`, unchanged: a cap is never empty, because no cap means the
policy's.

What happens next is one of `not_scheduled`, `paused`, `when_reviewed`, `starting_shortly` or
`held_until_next_week`, from `private.autonomous_sourcing_next_round_kind`. The web adapter refuses a summary
whose value differs from the domain rule applied to its own facts.

## Components

| Layer       | File                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/weekly-target.ts`                                  |
| Application | `packages/application/src/autonomous-sourcing/next-round.ts`                                |
| Repository  | `packages/database/src/autonomous-sourcing/next-round-repository.ts`                        |
| Migration   | `supabase/migrations/20261130041901_autonomous_sourcing_next_round.sql`                     |
| Event       | `packages/contracts/src/outbox-events.ts`                                                   |
| Workflow    | `apps/workflows/src/inngest/advance-autonomous-sourcing-personas.ts`                        |
| Notice      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-pause-banner.tsx` |
| Catalogue   | `scripts/database/autonomous-sourcing-next-round-catalogue.test.ts`                         |
| Race proof  | `scripts/local/verify-autonomous-sourcing-advance-concurrency.ts`                           |

## Invariants

- A hold is never written to `pause_reason`, and no round, build, review decision or lesson is stopped by one.
- No door opens a round for a Role a hold applies to, unless an extra round is open. An extra round is used up
  by the first cycle created after it.
- A pause committed before a door opens a round is seen by it. A pause that waits for an open lets the round
  run on.
- A Member's pause survives switching sourcing off and on, and only a Resume clears it.
- Audit rows, events and step outputs carry ids, codes and numbers.

## Known gaps

- The per-company visit answers `waiting` with a placeholder state for a Role a hold refuses, because its
  mapping of a refused open does not know `paused`. Only its counts show it.
- `private.load_autonomous_sourcing_start_state` reports a Role as running from its stored pause alone, so a
  Role a hold applies to reads as running there. The summary read has the hold.
- The Beta Role page of a `per_company` Role shows a hold as the pause and offers no Resume or extra round for
  it, and a `role_personas` Role has no pause banner there.
