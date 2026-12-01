# Autonomous sourcing automatic start

A Role in the `role_personas` mode starts sourcing without a switch. A cron function starts every new Role that
is ready, and a Member can start any Role by the same path. A start writes the Role's settings, queues its target
list build and, once the build has ended, the same function opens the Role's first persona round. A start row
records each start and what it is waiting for. The switch, the engine tables and the policy row are in
[autonomous-sourcing.md](autonomous-sourcing.md), the round in
[autonomous-sourcing-persona-cycle.md](autonomous-sourcing-persona-cycle.md) and the build in
[autonomous-sourcing-target-list-build.md](autonomous-sourcing-target-list-build.md).

## Flow

1. `enrol-autonomous-sourcing-roles-v1` runs on a five-minute cron with concurrency 1 and 2 retries. While
   `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED` is off it returns `{ enabled: false }` before any step. The function is
   `apps/workflows/src/inngest/enrol-autonomous-sourcing-roles.ts`.
2. Step `enrol-new-roles` runs `enrolAutonomousSourcingRoles` in
   `packages/application/src/autonomous-sourcing/start.ts`. It reads up to 100 Role ids from
   `private.list_autonomous_sourcing_roles_to_enrol`, reads each Role's brief and skips a Role whose brief is not
   ready, the title screen included, then calls `private.enrol_autonomous_sourcing_role` for one Role at a time.
   It stops when 10 Roles have started. A Role whose door throws is counted and logged by Role id and error name.
3. The enrol door runs the start core. The core writes the settings, the client company's exclusion, a `switch_on`
   target list build with `open_cycle_on_finish` false, a pending start and an `autonomous_sourcing.started` audit
   row.
4. `build-autonomous-sourcing-target-list-v1` runs the build. Because the build does not open a cycle, the end of
   the build changes nothing else.
5. Step `open-first-rounds` runs `openAutonomousSourcingFirstRounds`. It reads up to 20 pending starts whose build
   is `completed` or `failed` from `private.list_autonomous_sourcing_role_starts_to_open`, oldest attempt first, and
   calls `startAutonomousSourcingPersonaCycle` for each with the trigger `auto_start` for an automatic start or
   `switch_on` for a Member's, no requester and the start's id as request key.
6. Every answer goes to `private.record_autonomous_sourcing_role_start_attempt`. A round that opened settles the
   start `opened`. An answer that can pass leaves it `pending`, and the next pass tries again.
7. A Member starts a Role through `private.start_autonomous_sourcing_role_personas`, called by
   `startAutonomousSourcingRolePersonasAction` in
   `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-role-personas-start-actions.ts`. Its start row is
   a `member` start and the sweep opens its first round the same way.
8. The web reads where Roles stand through `private.load_autonomous_sourcing_start_state` and
   `loadAutonomousSourcingStartState`.

## Who starts by itself

A Role is listed only when all of these hold:

- The policy's `autostart_roles_created_from` date is set. While it is unset, nothing is listed and the enrol door
  answers `automatic_start_off`.
- The Role was created on or after that date at midnight UTC. An older Role answers `before_go_live`.
- The Role is `active` and unarchived in an `active` unarchived Company.
- The Role has no settings row. A settings row of either mode, on or off, ends automatic starts for the Role for
  good, so a Member's switch-off is never undone.
- None of `role_inactive`, `role_brain_not_approved`, `company_brain_missing`, `seniority_band_missing`,
  `client_stage_unknown` or `monthly_cap_reached` is among the Role's waits. A Role with a reached cap is left out
  so that it cannot hold a place in the batch; the enrol door still refuses it by the build gate.

A Role whose brief is not ready or whose title the screen flags is skipped by the application. The limits of a
pass are constants in `packages/application/src/autonomous-sourcing/start.ts`.

## The start core

`private.start_autonomous_sourcing_role_personas_core` is called with the Company, Role, Role Brain, Company Brain
and settings rows held. It runs these steps in order.

1. In a nested block, insert the settings row in the `role_personas` mode switched on, or switch a disabled
   `role_personas` row on and clear its pause and its Resume mark.
2. Ask `private.autonomous_sourcing_target_list_build_blocker`, the gate every build passes. A refusal
   (`role_inactive`, `role_brain_not_approved`, `company_brain_missing`, `seniority_band_missing` or
   `monthly_cap_reached`) undoes step 1 and is the answer, so a refused start writes nothing.
3. Record the client company's exclusion with `private.record_autonomous_sourcing_client_exclusion`.
4. Queue the build with `private.queue_autonomous_sourcing_target_list_build` as `switch_on`, without the flag that
   opens a cycle when it ends.
5. Cancel the Role's pending start as `restarted`, insert the new start and write the audit row.
6. Track the Role's market companies with `private.track_autonomous_sourcing_market_targets`, the last call, because
   that helper locks rows after the Role's own.

The core does not call `private.set_autonomous_sourcing`, whose build would open a `per_company` cycle that the
cycle pin trigger refuses for a `role_personas` Role, and it does not call `private.open_autonomous_sourcing_cycle`.
The migration's reliance check fails when the live cycle gate, the build gate or the Beta switch stops containing
the calls this page relies on.

## Doors

| Door                                                    | Runtime  | Purpose                                                                                                                                                                                                                                                            |
| ------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private.list_autonomous_sourcing_roles_to_enrol`       | `worker` | Up to 500 Role ids the sweep may start, oldest first. A limit outside 1 to 500 raises `22023`.                                                                                                                                                                     |
| `private.enrol_autonomous_sourcing_role`                | `worker` | Start one Role. Takes every lock with `skip locked` and never locks the settings row. Outcomes `started`, `busy`, `invalid_request`, `role_not_found`, `has_settings`, `automatic_start_off`, `before_go_live`, the five gate refusals and `client_stage_unknown`. |
| `private.list_autonomous_sourcing_role_starts_to_open`  | `worker` | Up to 100 pending starts whose build ended, a start never attempted first.                                                                                                                                                                                         |
| `private.record_autonomous_sourcing_role_start_attempt` | `worker` | Record an attempt. Outcomes `recorded`, `already_settled`, `not_found`, `invalid_request`.                                                                                                                                                                         |
| `private.start_autonomous_sourcing_role_personas`       | `web`    | A Member's start of a Role with no settings or a switched-off `role_personas` Role. No go-live check.                                                                                                                                                              |
| `private.load_autonomous_sourcing_start_state`          | `web`    | Where up to 500 Roles stand. Locks nothing.                                                                                                                                                                                                                        |
| `private.autonomous_sourcing_start_waits`               | none     | Helper. Every reason a Role is not running.                                                                                                                                                                                                                        |
| `private.start_autonomous_sourcing_role_personas_core`  | none     | Helper. The core above.                                                                                                                                                                                                                                            |

The Member door has the shape of the switch: the active `(member_id, auth_user_id)` pair, the same lock order, an
idempotency record for scope `autonomous_sourcing.start_role_personas:<role>` and a lock version compare. A Role in
the `per_company` mode answers `not_role_personas`, a Role already on `unchanged`, and a stale lock version
`state_conflict`. Every refusal of the build gate passes through. The application adds `feature_disabled` before
the database is reached.

## Start row

`app.autonomous_sourcing_role_starts` holds one row for each start. A generated `active_role_id` and its unique
index keep one pending start for each Role. The runtime roles have no table privilege, and the backup role reads it.

| Status       | Meaning                                                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| `pending`    | The first round is not open yet. The row keeps the last answer, the missing brief parts and the attempt count. |
| `opened`     | A round is open. `first_cycle_id` and `opened_at` are set.                                                     |
| `superseded` | Another round was already open (`cycle_active`).                                                               |
| `cancelled`  | `not_enabled`, `not_role_personas`, `role_not_found`, or `restarted` by a newer start.                         |

The record door settles a start `opened` when a job run of `run-autonomous-sourcing-persona-cycle-v1` exists under
the start's id as key for a cycle of the Role, whatever the attempt answered. That heals a crash between the open
and the record. Settling writes one `autonomous_sourcing.start_settled` audit row. Every other answer keeps the
start pending, including `paused`, `brief_stale`, `not_ready`, `role_inactive`, `monthly_cap_reached`,
`sourcing_search_active` and `no_target_companies`.

## Waits

`private.autonomous_sourcing_start_waits` returns every reason in this order. The cycle gate returns only the first,
so each reason is its own check.

| Code                      | What it checks                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `role_inactive`           | The Role or its Company is not active, or either is archived.                               |
| `role_brain_not_approved` | The current Role Brain version is not the latest approved one.                              |
| `company_brain_missing`   | The Company has no current Company Brain version.                                           |
| `seniority_band_missing`  | An approved Role Brain version has no band.                                                 |
| `client_stage_unknown`    | `private.client_company_stage_known` is false.                                              |
| `role_title_screened`     | Added by the application: the Role's title is blank or the brief's title screen flags it.   |
| `before_go_live`          | The Role has no settings and the date is unset or later than the Role's creation.           |
| `no_target_companies`     | No build is active and the cycle gate's list of target companies is empty.                  |
| `monthly_cap_reached`     | The month's spend and one five-result Exa lookup exceed the Role's cap or the policy's cap. |
| `sourcing_search_active`  | A normal search of the Role is `queued`, `running`, `evaluating` or `partially_completed`.  |

The read reports `running` when a cycle is open, or the Role is switched on, not paused and has no wait. It adds the
Role's switch, mode, pause reason, open cycle and newest start with its build's status. The Role's title is read
only to be screened and is never returned.

## Components

| Layer       | File                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/start.ts`                                             |
| Application | `packages/application/src/autonomous-sourcing/start.ts`                                        |
| Adapter     | `packages/database/src/autonomous-sourcing/start-repository.ts`                                |
| Function    | `apps/workflows/src/inngest/enrol-autonomous-sourcing-roles.ts`                                |
| Web action  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-role-personas-start-actions.ts` |
| Migration   | `supabase/migrations/20261129235314_autonomous_sourcing_auto_start.sql`                        |
| pgTAP       | `supabase/tests/370_autonomous_sourcing_auto_start.test.sql`                                   |
| Catalogue   | `scripts/database/autonomous-sourcing-start-catalogue.test.ts`                                 |
| Integration | `apps/workflows/testkit/verify-autonomous-sourcing-auto-start-integration.ts`                  |
| Lane        | `scripts/local/verify-autonomous-sourcing-advance-concurrency.ts`                              |

The catalogue test fails when a table check, a door's outcomes or the wait list differs between SQL and the domain,
when the core stops calling the helpers the switch calls or stops ending with the market tracking, and when a door
names the per-company open door or the Beta switch.

## Known gaps

- Nothing renders the start row, the waits or the Member's start. The server action has no button, and no Home read
  shows the start as a notice.
- The waits count the month's spend and one lookup, as the cycle gate does. The start is refused by the build gate,
  which also counts spend in flight and the build reserve. A Role can show no wait and still be refused
  `monthly_cap_reached` at its start.
- A pending start never expires. A start whose round stays refused is attempted every pass.
- An automatic start names the Role's creator on the settings row, because the column needs a Member. The start row
  and the system audit row are the record that no Member asked.
- Only the first round of a start is opened. The rounds after it have no caller.
