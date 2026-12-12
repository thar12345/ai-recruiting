# Autonomous sourcing advance

A cron visits every Role whose switch is on. For each one it pauses the Role for a
reason, clears a pause whose cause is gone, waits for something, or opens the next
cycle. A cycle starts when enough of the last one is decided, and a Member can start
one sooner after a batch of decisions. Two of the six pauses can be resumed by a
Member. The switch and the policy row are in
[autonomous-sourcing.md](autonomous-sourcing.md), the cycle it opens in
[autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md). The visit does not see a `role_personas` Role:
a second cron starts new ones and opens their first round, see
[autonomous-sourcing-auto-start.md](autonomous-sourcing-auto-start.md), and a third visits them and opens the next
round. A Member's pause and a weekly approval target hold the next round of either mode, see
[autonomous-sourcing-next-round.md](autonomous-sourcing-next-round.md).

## Flow

1. `advance-autonomous-sourcing-v1` runs on a five-minute cron with concurrency 1. Its
   second step, `advance-autonomous-sourcing`, runs after `enqueue-due-learning-runs`
   and returns counts only. A third step raises Role Brain suggestions, see
   [autonomous-sourcing-role-brain-suggestions.md](autonomous-sourcing-role-brain-suggestions.md). The function is
   `apps/workflows/src/inngest/advance-autonomous-sourcing.ts`.
2. `advanceAutonomousSourcing` in `packages/application/src/autonomous-sourcing-advance.ts`
   calls `private.list_autonomous_sourcing_roles_to_advance`, which lists the switched-on
   Roles in the `per_company` persona mode in id order, at most 500, and then calls `private.advance_autonomous_sourcing_role`
   once per Role. Each call is its own transaction, so one Role's error is counted and
   logged by Role id and error class and the sweep goes on.
3. The visit takes the Company for share, the Role for no key update, the Role Brain, the
   Company Brain and the settings row, each with `skip locked`. A Role a Member holds
   answers `busy` and nothing is written. This is the order of the switch and the request
   door.
4. The visit reads `private.autonomous_sourcing_advance_state`. A pause condition is
   written by `private.pause_autonomous_sourcing_role`. A stored pause whose cause is gone
   is cleared, and the visit goes on with the state.
5. A state of `starting` calls `private.open_autonomous_sourcing_cycle` with the trigger
   `switch_on` or `threshold`. The cycle, its job run, its outbox event and its audit row
   are written there, as for a Member's request. `dispatch-outbox-v1` publishes the event
   within a minute.

## States

`private.autonomous_sourcing_advance_state` is the one decision. The cron reads it under
the Role's locks. `private.load_autonomous_sourcing_advance_v3` reads it without them for the
Role page. `decideAutonomousSourcingAdvance` in
`packages/domain/src/autonomous-sourcing/cycle-triggers.ts` holds the same order.

| Order | State                           | Holds when                                                                                                                                       |
| ----- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | `not_enabled`                   | No settings row, or the switch is off.                                                                                                           |
| 2     | `waiting_for_cycle`             | A cycle is open. No pause is read.                                                                                                               |
| 3     | `waiting_for_target_list_build` | A target list build is queued, researching or confirming. No pause is read.                                                                      |
| 4     | `paused`                        | A pause condition below holds.                                                                                                                   |
| 5     | `company_brain_missing`         | The Company has no current Company Brain version.                                                                                                |
| 6     | `client_stage_unknown`          | The Company has no recorded headcount, round or total funding. See [autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md). |
| 7     | `seniority_band_missing`        | The approved Role Brain version has no seniority band.                                                                                           |
| 8     | `waiting_for_sourcing_run`      | A normal search run is queued, running, evaluating or partially completed on the Role.                                                           |
| 9     | `starting`, `switch_on`         | No cycle has ended since the switch was last turned on. This retries a first start that was refused.                                             |
| 10    | `waiting_for_decisions`         | The newest ended cycle's reject sample is not drawn, or fewer of its results are decided than required.                                          |
| 11    | `waiting_for_learning`          | A learning run is queued or drafting.                                                                                                            |
| 12    | `starting`, `threshold`         | None of the above.                                                                                                                               |

A Role with no seniority band waits and is never paused for it: a Member enters the band on the
Role Brain and approves it, as for any other edit. `run_now_blocker` is the cycle gate's answer, so
the page also disables Run next cycle now with `seniority_band_missing`. A cycle in flight is still
waited for first, and a stored pause whose cause is gone is cleared while the Role waits. The old-name doors a deployed build calls read `seniority_band_missing`, as they read `client_stage_unknown`, as `company_brain_missing`.

A cycle or a build in flight is waited for before any pause is read. A pause makes the
lookup, persona, search and proposal doors answer `not_enabled`, which would waste the
research already paid for. A cycle that judged nobody keeps no sample marker, so it does not
wait for one. A failed or superseded learning run does not wait: the next cycle reads the
learnings already in force.

## Pauses

The reasons are the eight codes of `autonomous_sourcing_settings_pause_reason_check`, and the
domain lists them in precedence order in `packages/domain/src/autonomous-sourcing/cycle-triggers.ts`.
Six are produced by the decision below. `member_paused` and `weekly_target_met` are holds that are computed and
never stored, so nothing writes them and the table leaves them out. The cycle gate answers `paused` for them, see
[autonomous-sourcing-next-round.md](autonomous-sourcing-next-round.md).
The first that holds is stored. The visit rewrites a stored pause only when the reason changes, with a
new lock version and one `autonomous_sourcing.paused` audit row. A stored pause whose cause
is gone is cleared with one `autonomous_sourcing.unpaused` row.

| Precedence | Reason                    | Holds when                                                                                                                          | Clears when                                  | Resume |
| ---------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------ |
| 1          | `role_inactive`           | The Role is not active, or the Role or its Company is archived.                                                                     | The Role and Company are active again.       | No     |
| 2          | `role_brain_not_approved` | The Role Brain has no current version, or it differs from the latest approved one.                                                  | The current version is approved.             | No     |
| 3          | `monthly_cap_reached`     | UTC month spend, what is in flight and one lookup price are over the Role's cap. A cap below the spend reads as reached.            | The month turns, or the cap is raised.       | No     |
| 4          | `targets_exhausted`       | No queued company, none still to look up, no market company a cycle could add and no approved Role Brain company no cycle has read. | A company is queued, pinned, or approved in. | No     |
| 5          | `queue_full`              | More results wait for a decision than `pause_queue_undecided_max`, over every cycle of the Role.                                    | The queue is back at the limit.              | Yes    |
| 6          | `low_approval`            | The `low_approval_cycle_count` newest counted ended cycles, two by default, are all low approval.                                   | One of them stops being low approval.        | Yes    |

Resume of a stored pause never lifts either hold. A cycle trigger has a fourth value, `auto_start`, which nothing writes
either, so `start` decisions carry only `switch_on` or `threshold`.

The cap door `private.set_autonomous_sourcing_monthly_cap` applies this same decision after it
writes a Member's cap, under the switch's locks: a cap below the month's spend writes
`monthly_cap_reached`, and a raised cap clears it by the rule above, with the Member as the actor
of the audit row. It opens no cycle and leaves the Resume mark alone. See
[autonomous-sourcing-activity.md](autonomous-sourcing-activity.md).

A cycle is low approval when it queued nobody, or it has at least
`pause_low_approval_min_decisions` current non-sample decisions and fewer than
`pause_low_approval_max_percent` percent are approvals. The sample is left out because it
measures the judge. Only cycles created since the switch was last turned on count, and a
Role with fewer counted cycles than `low_approval_cycle_count` is never paused for approval. The
sweep reads the count from the policy version in force, as it reads the other thresholds, so a
change counts from the next visit.

This rule is not the per-company drop. `company_drop_min_decisions` and
`company_drop_max_approval_percent` take one company off the list in the persona plan, see
[autonomous-sourcing-personas.md](autonomous-sourcing-personas.md), and the rest of the list
keeps being searched. The two sets of columns are named apart so they cannot be confused.

## Start rule

A cycle starts when `decided * 100 >= cycle_decided_percent * (waiting + decided)` for the
newest ended cycle, so 79 of 100 waits and 80 of 100 starts. A cycle that showed nothing
passes. `private.autonomous_sourcing_cycle_review_counts` counts one cycle:

| Count      | Definition                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| waiting    | `private.autonomous_sourcing_waiting_results`: the results a Member can decide now, by the review queue's rule, the reject sample included. |
| decided    | Current answers on the cycle's results, the sample included. A decision a later one supersedes is not counted, and neither is an undo.      |
| non-sample | The same without the sample, and the approvals among them. These feed the low approval rule.                                                |

A person who is suppressed or in the pipeline, a redacted profile and a company an exclusion
covers leave the waiting count and the denominator. The candidacy an undone approval closed
does not count as the pipeline, so that card waits again; see
[autonomous-sourcing-one-click-review.md](autonomous-sourcing-one-click-review.md). The waiting count equals the review
queue's `waitingCount`. `private.autonomous_sourcing_cycle_decided_share` returns the same
numbers to the learning trigger, so one definition serves both.

## Run next cycle now

`private.request_autonomous_sourcing_cycle_v2` wraps `private.request_autonomous_sourcing_cycle`.
A repeat of a finished request is answered by the first door. Otherwise it refuses with the
start gate's reason, then `too_few_decisions`, then `waiting_for_learning`, and writes
nothing. A request that passes reaches the first door, which stays the one writer of a
manual cycle.

- `too_few_decisions` holds when fewer current answers, the sample included, were made since
  the newest cycle was created than `decision_batch_min`. It does not apply before the first
  cycle since the switch, so a Member can start the first one.
- The button reads Start cycle until a cycle has run since the switch, then Run next cycle now.
  It is disabled with the reason, and the number of decisions still needed, while refused.

## Resume

`private.resume_autonomous_sourcing` lifts a `queue_full` or `low_approval` pause. It checks
the Member, takes the Company and Role locks, then the settings row, and answers a repeat
before any check. It answers `not_enabled`, `not_paused`, `not_overridable` and
`state_conflict` in that order. It clears the pause and stores the reason and the newest
ended cycle number, 0 when none, in `pause_override_reason` and `pause_override_cycle_number`.
It opens no cycle and writes one `autonomous_sourcing.resumed` audit row.

- A `queue_full` override holds while the newest ended cycle is no newer than the stored
  number, so one more cycle runs and the pause returns if the queue is still over the limit.
- A `low_approval` override leaves out the cycles up to the stored number, so the pause returns
  only after two new low cycles.
- Switching the engine on or off clears the override, in the same write as the pause.

## Components

| Layer       | File                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/cycle-triggers.ts`                                 |
| Vectors     | `packages/domain/src/autonomous-sourcing/cycle-triggers.vectors.json`                       |
| Application | `packages/application/src/autonomous-sourcing-advance.ts`                                   |
| Repository  | `packages/database/src/autonomous-sourcing-advance-repository.ts`                           |
| Migration   | `supabase/migrations/20261122060829_autonomous_sourcing_advance.sql`                        |
| Workflow    | `apps/workflows/src/inngest/advance-autonomous-sourcing.ts`                                 |
| Web loader  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-role-data.ts`                |
| Web action  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-cycle-actions.ts`            |
| Notice      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-pause-banner.tsx` |
| Catalogue   | `scripts/database/autonomous-sourcing-advance-catalogue.test.ts`                            |
| Race proof  | `scripts/local/verify-autonomous-sourcing-advance-concurrency.ts`                           |

The catalogue test keeps the SQL pause codes, overridable codes, states, outcomes, refusals
and policy defaults equal to the domain file. The vector file is run by TypeScript and by
`supabase/tests/337_autonomous_sourcing_advance.test.sql`.

## Doors and authority

| Door                                                | Runtime | Purpose                                                                                                      |
| --------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `private.list_autonomous_sourcing_roles_to_advance` | worker  | The switched-on `per_company` Roles, no lock.                                                                |
| `private.advance_autonomous_sourcing_role`          | worker  | One visit. Outcomes `started`, `paused`, `waiting`, `not_enabled`, `busy`, `not_found`.                      |
| `private.load_autonomous_sourcing_advance_v3`       | web     | The Role page's read with a hold shown as the pause. Outcomes `loaded`, `actor_forbidden`, `role_not_found`. |
| `private.request_autonomous_sourcing_cycle_v2`      | web     | Run next cycle now.                                                                                          |
| `private.resume_autonomous_sourcing`                | web     | Resume.                                                                                                      |

The helpers have no grant. The first request door keeps its grant and has no decision
threshold. Audit rows, events and step outputs carry ids, codes and counts. The Role page
shows the pause on every Role Beta page through the layout, and a failed read of the state
is unavailable, never an empty page.

## Thresholds

| Column                             | Default | Meaning                                                           |
| ---------------------------------- | ------- | ----------------------------------------------------------------- |
| `cycle_decided_percent`            | 80      | Share of the newest ended cycle that must be decided.             |
| `decision_batch_min`               | 10      | Decisions since the last cycle before Run next cycle now.         |
| `pause_queue_undecided_max`        | 150     | Waiting results above which the Role pauses.                      |
| `pause_low_approval_max_percent`   | 5       | A cycle is low approval under this share of approvals.            |
| `pause_low_approval_min_decisions` | 10      | Non-sample decisions a cycle needs before it can be low approval. |
| `low_approval_cycle_count`         | 2       | Newest counted cycles, in a row, that must all be low approval.   |

The first two belong to the learning trigger and are read by the sweep too.

## Invariants

- A visit never waits for a lock, and a Role has at most one open cycle, by
  `autonomous_sourcing_cycles_one_open_key`.
- A pause is written only when the reason changes, and every change moves `lock_version`,
  so a Resume that read the page before it is refused as `state_conflict`.
- A Role is never paused while a cycle or a build is in flight.
- A Member's Resume covers the cycles already ended and never the next ones, so a Role needs
  `low_approval_cycle_count` new low cycles to pause for approval again.

## Known gaps

- The first request door has no decision threshold, so a web build that still calls it is not
  held to one.
- A failed cycle counts as a cycle that queued nobody. Per-company exhaustion is not tracked:
  a queued company stays queued after its search.
- The sweep visits at most 500 Roles in id order.
