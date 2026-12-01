# Autonomous sourcing activity

The Activity page of a Role shows what each cycle did and cost, what the Role has spent this UTC
month by source, and the form that sets the Role's monthly cap. The cap door applies the engine's
own pause decision, so a cap below the month's spend pauses the Role and a raised cap clears the
pause. The switch and the policy row are in [autonomous-sourcing.md](autonomous-sourcing.md), the
pause decision in [autonomous-sourcing-advance.md](autonomous-sourcing-advance.md).

## Flow

1. A Member opens `/beta/autonomous-sourcing/[roleId]/activity`. The page is
   `apps/web/src/app/(workspace)/beta/autonomous-sourcing/[roleId]/activity/page.tsx`. The loader
   `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-activity-data.ts` calls
   `private.load_autonomous_sourcing_activity` through the web runtime.
2. The repository decodes the answer with exact keys and closed sets, and checks the sums below.
   A result that fails a check is a failed read. The page then says the activity is unavailable and
   draws no table, never a smaller number.
3. The cap form posts the Role, the cap in whole dollars or `default`, the lock version the page
   was drawn from and an idempotency key. `setAutonomousSourcingMonthlyCapAction` calls
   `private.set_autonomous_sourcing_monthly_cap` and refreshes the Role layout and the list.
4. Run next cycle now stays in the Role's cycle panel, which the layout shows on every page.

## Spend accounting

Every cost carries three numbers. `charged` is what the monthly cap counts: the cost the provider
reported or the application calculated, else an estimate, a search's reserve, a lookup's standard
price or an agent call's reserve. `known` is the part whose real cost is known. `unknown` counts the
paid calls whose cost is not known. The domain file
`packages/domain/src/autonomous-sourcing/spend.ts` turns three numbers into what the page says:

| Situation                        | The page shows                                                |
| -------------------------------- | ------------------------------------------------------------- |
| No unknown call, nothing spent   | The amount, zero.                                             |
| No unknown call                  | The exact amount.                                             |
| Unknown calls and a known amount | The known amount, the number unknown, and the amount counted. |
| Unknown calls and nothing known  | Unknown, the number, and the amount counted.                  |

A cost with an unknown part is never drawn as zero or as an exact amount. The cost of an approval
is the cycle's counted cost divided by its approvals, marked as an estimate while any cost is
unknown.

### One cycle

`private.autonomous_sourcing_cycle_spend` splits a cycle's cost into two kinds.

- Search cost is the cost on the cycle's searches of either kind (per-company and persona) and its company lookups. A row with
  `cost_reported` false is unknown. A row never sent has no flag and is neither.
- Agent cost is the cost on its persona rows, judgement batches, persona writer runs and willingness reads. The AI runs are found through
  `private.autonomous_sourcing_ai_attempt_costs`, which names attempt `n` of a row by its
  deterministic key and counts a settled run that was not calculated as unknown, a run refused
  before it was billed included. A run still processing is neither.
- Every paid door adds the same amount to its own row and to `cycles.cost_micro_usd` in one
  transaction, so the two kinds add up to the cycle's cost. The repository fails the read when they
  do not.
- A Role's in-flight reserve also counts a dispatched role_personas search at its stored reserve
  (`app.autonomous_sourcing_persona_searches`). See
  [autonomous-sourcing-persona-searches.md](autonomous-sourcing-persona-searches.md).
- It also counts each open willingness read at the reserve of `private.autonomous_sourcing_move_read_reserve_micro_usd`,
  for a round that has not ended. See [autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).
- `callsInFlight` counts the dispatching lookups, dispatched searches of either kind, drafting personas,
  claimed batches and persona writer attempts that are processing, which are paid for and not yet
  recorded.

### One month

`private.autonomous_sourcing_month_spend_parts` attributes each source by its own `created_at`, as
`private.autonomous_sourcing_month_spend_micro_usd` does, and the four add up to that number.

| Source               | Counted                                                                             |
| -------------------- | ----------------------------------------------------------------------------------- |
| `cycles`             | Cycles created this month, search and agent cost.                                   |
| `target_list_builds` | The agent cost of this month's builds and the lookups of their proposals.           |
| `company_checks`     | Lookups with no cycle and no proposal, a Member's company checks. Search cost only. |
| `learning_runs`      | The agent cost of this month's learning runs, a superseded run's included.          |

The page shows `spentMicroUsd` as the month's total and never sums it itself. In-flight cost and
`capReached` are the helpers' own, `private.autonomous_sourcing_role_inflight_micro_usd` and
`private.autonomous_sourcing_monthly_cap_reached`. The remaining amount is the effective cap less
the spend and the in-flight cost, at least zero. A cycle created last month is listed but not
counted in this month.

### Lists

The read lists at most 100 cycles, newest first by cycle number, and says whether there are more. A
cycle has its stored counts, the results it showed (queued plus reject samples), the results a
Member can still decide, and its current approvals and rejections. A superseded decision is not
counted. Spend outside cycles lists at most 100 rows of this month, newest first: one per build
with its proposals' lookups, per company check and per learning run.

## Cap door

`private.set_autonomous_sourcing_monthly_cap` runs in this order.

1. Check the active `(member_id, auth_user_id)` pair, else `actor_forbidden`.
2. Refuse a missing field, a negative lock version, or a cap that is not null and not a whole
   number of dollars from 1 to 10,000 as `invalid_request`.
3. Find the Role, else `role_not_found`. Lock the Company for share, the Role for no key update,
   the Role Brain and the Company Brain for share, then the settings row for update. The door
   waits for each lock. This is the switch's order.
4. Look up scope `autonomous_sourcing.monthly_cap:<role>` and the request hash of the actor, Role,
   cap and lock version. The same hash replays the stored answer. Another hash is
   `idempotency_conflict`.
5. A Role with no settings row answers `not_switched_on`. The door does not invent a row, because
   the row names who switched the Role on.
6. The cap already stored answers `unchanged`, before the lock version is compared. A different
   lock version answers `state_conflict`.
7. Write the cap, one added to `lock_version`, one `autonomous_sourcing.monthly_cap_changed` audit
   row and a 24 hour idempotency record. The audit documents hold amounts and a lock version; the
   after document adds the month's spend.
8. For a Role that is switched on, read `private.autonomous_sourcing_advance_state` and apply only
   its pause and clear branch, as the sweep does, with the Member as actor. A pause condition that
   differs from the stored pause is written with one added to `lock_version` and one
   `autonomous_sourcing.paused` row. A stored pause whose cause is gone is cleared with one
   `autonomous_sourcing.unpaused` row. Nothing opens a cycle or writes an outbox event.

Closed outcomes: `saved`, `paused`, `unpaused`, `unchanged`, `replayed`, `not_switched_on`,
`state_conflict`, `idempotency_conflict`, `actor_forbidden`, `invalid_request`, `role_not_found`.
A cap below the month's spend answers `paused`, never an error. `pause_deferred` is true when the
cap is reached but a cycle or a build is open: the decision pauses nothing while work is in flight,
so the next paid call is refused and the next sweep pauses the Role when the work ends. The Resume
mark is never written. It covers `queue_full` and `low_approval` only, and the decision reads it as
the sweep does, so the sweep that follows the door writes nothing.

## Doors and authority

| Door                                          | Runtime | Purpose                                                                                       |
| --------------------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_activity`   | web     | The page's read, in one snapshot with no lock. `loaded`, `actor_forbidden`, `role_not_found`. |
| `private.set_autonomous_sourcing_monthly_cap` | web     | The cap form.                                                                                 |

Four helpers have no grant. Any active Member may change any Role's cap, as any may switch any
Role. A Role that does not exist is `not_found`, and nothing is written for it.

## Components

| Layer       | File                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/spend.ts`                                             |
| Application | `packages/application/src/autonomous-sourcing-activity.ts`                                     |
| Repository  | `packages/database/src/autonomous-sourcing-activity-repository.ts`                             |
| Migration   | `supabase/migrations/20261122125555_autonomous_sourcing_activity.sql`                          |
| Web action  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-cap-actions.ts`                 |
| Screen      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-activity-screen.tsx` |
| Catalogue   | `scripts/database/autonomous-sourcing-activity-catalogue.test.ts`                              |
| Race proof  | `scripts/local/verify-autonomous-sourcing-advance-concurrency.ts`                              |

## Concurrency

The door holds the switch's locks, so it meets the cron's visit, the Role Brain suggestion sweep,
Resume, the switch and a second cap change without a deadlock. The visit and the sweep take the same
locks with `skip locked` and answer `busy` while the door holds them. A door that meets a visit
waits and then reads the committed state. The lane
`scripts/local/verify-autonomous-sourcing-advance-concurrency.ts` runs each meeting in both orders.

A search dispatch locks the Role, so it waits behind the door and then reads the new cap. The
lookup, persona, judgement and build doors read the settings without a lock. A call admitted before
the cap commits settles and is charged once, and each call was checked against the cap in force when
it was admitted.

## Known gaps

- A paid call in flight can pass a cap that was just lowered, by at most its reserve.
- Spend outside cycles is listed for the current month only. Cycles of every month are listed.
- A build's lookup row counts in the month the lookup was made, so a build that spans midnight at
  the end of a month can show a lookup in the next month's total and in no row.
- Each list stops at 100.
