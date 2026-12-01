# Autonomous sourcing persona upkeep

Before a `role_personas` round plans its searches, one worker door decides what the Role's personas need.
It counts what the Members decided about each persona, retires a persona they keep turning away, marks a
persona with nothing new to find as exhausted, and asks for the persona writer when a reason holds. The
persona store and the writer are in
[autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md). The plan that reads the result
is in [autonomous-sourcing-persona-searches.md](autonomous-sourcing-persona-searches.md).

## Flow

1. `runAutonomousSourcingRolePersonaUpkeep` in
   `packages/application/src/autonomous-sourcing/role-persona-upkeep.ts` refuses bad ids, answers
   `not_enabled` when `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED` is off, and calls
   `private.apply_autonomous_sourcing_role_persona_upkeep`. Nothing calls the command yet.
2. The door locks the Company for share, the Role for no key update and the cycle for share, then the Role's
   active personas for update in id order. A repeat for the same cycle returns the stored row and writes
   nothing.
3. It refuses a cycle that is not `role_personas`, a Role or Company that is inactive, a cycle that ended and
   a cycle whose plan is saved. A refusal writes nothing.
4. It reads the numbers of every active persona's current version, retires, flags or keeps each persona, and
   marks the exhausted ones.
5. It names every reason the writer must run. When one holds, it calls
   `private.request_autonomous_sourcing_persona_writing` in the same transaction with the upkeep's id as the
   request key, so a retirement never lands without the run it forces.
6. It writes one upkeep row and one row for each persona that was active. The round plans at once when no
   reason held, and otherwise waits for the run to end.
7. The writer step reads the frozen rows of its run through `private.load_autonomous_sourcing_persona_run_feedback`
   before its AI run is written.

## When the writer runs

The reasons are listed in this order. The run records the trigger of the first one, and the upkeep row
records them all.

| Reason                | Holds when                                                                                      | Run trigger     |
| --------------------- | ----------------------------------------------------------------------------------------------- | --------------- |
| `first`               | No persona is active, or no persona run of the Role ever completed.                             | `first`         |
| `brief_changed`       | The latest completed run read another brief snapshot than the cycle's.                          | `brief_changed` |
| `retire_floor`        | Every persona was below the bar and none was held, so the best was kept.                        | `feedback`      |
| `all_exhausted`       | Every active persona is exhausted at its current version.                                       | `feedback`      |
| `feedback`            | A non-held persona has a reject cluster that the writer has not answered.                       | `feedback`      |
| `lessons`             | The latest completed run read another lessons version than the cycle's.                         | `lessons`       |
| `uncovered_companies` | A company of the target list's top pool is named by no active persona and the last run left it. | `feedback`      |

With no reason the decision is `reuse` and nothing is spent. A company counts as uncovered after the
retirements, so retiring the only persona that named it asks for a run. No company counts while `first`
holds. A request that finds another run writing, such as a Member's, is recorded as `run_open` with no link.

A reject cluster uses the rule of `findAutonomousSourcingRejectClusters` in
`packages/domain/src/autonomous-sourcing/reason-clusters.ts`: at least the minimum of current rejects, and at
least the share of them carrying one of `wrong_level`, `wrong_background`, `job_hopper` or `location`. A
cluster asks again only when its version's rejects have grown by the minimum since the last completed run
that answered it.

## Retirement

A persona is below the bar when its current version has at least `persona_retire_min_decisions` decisions and
fewer than `persona_retire_max_approval_percent` percent of them are approvals. The test is strict and in
integers, through `private.autonomous_sourcing_company_low_approval`.
`private.retire_low_approval_autonomous_sourcing_role_personas` applies it.

- A non-held persona below the bar is retired with reason `low_approval`, its lock version rises and one audit
  row records the ids and counts.
- A held persona below the bar is flagged and stays active and held.
- When every persona is below the bar and none is held, the best stays as `floor_kept`: the highest approval
  rate by cross multiplication, then more decisions, then the newest, then the smallest id. The writer may
  still drop it by omission in the run the floor forces.

A new version starts with no decisions, so an edited or rewritten persona is not retired on its old numbers.

## Exhaustion

A persona is exhausted when its newest earlier round at its current version planned nothing because every pair
was exhausted, or every search it sent persisted and stored nobody new. A failed, ambiguous or unfinished
search is not evidence, and a round the plan never reached is not either.
`private.autonomous_sourcing_role_persona_round_exhausted` holds the rule.

The door writes `exhausted_version_id`, `exhausted_at` and `exhausted_cycle_id` on the persona. A persona is
exhausted exactly while that version is its current one, so a new version ends it and nothing clears the
columns. `private.guard_autonomous_sourcing_role_persona_exhaustion` allows a change only at the current
version of an active persona. The plan's load door reports the flag, the planner gives the persona no search,
and `private.refuse_exhausted_autonomous_sourcing_persona_search` refuses a `planned` search for the version
with `55000`.

## Numbers

`private.autonomous_sourcing_role_persona_version_stats` is the one place the numbers are computed, one row
for each persona version, each person counted once.

| Number                             | Counts                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------- |
| `found`                            | People returned by the version's persisted searches, before any check.       |
| `codePassed`                       | Results of the version, one for each person by the key of the results table. |
| `strong`, `maybe`, `no`            | The newest judged verdict of each result.                                    |
| `approved`, `rejected`             | The current decision of each result, a superseded decision not counted.      |
| `sampleApproved`, `sampleRejected` | Current decisions on the reject sample, which measures the judge.            |

The sample never enters `approved`, `rejected`, a rate or a cluster. A reject carries its quick picks into
`reject_reason_counts` and the cluster rule. Notes are never read. The persona's own counters from the persona
search doors are not used, because a changed mind and an undo must not survive in them.

## Frozen feedback

The upkeep writes the numbers, the reject reason counts and the clusters of each persona to
`app.autonomous_sourcing_persona_upkeep_personas`. The writer step turns them into its input in
`packages/application/src/autonomous-sourcing/persona-writer.ts`: a persona's seven numbers without the
sample, and the rewrite reasons that were given, most frequent first, each marked when it clusters. A held
persona gets numbers only. A persona the feedback names at another version keeps the stored counters. A run
no upkeep asked for has no feedback.

## Components

| Layer       | File                                                                             |
| ----------- | -------------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/role-persona-upkeep.ts`                 |
| Vectors     | `packages/domain/src/autonomous-sourcing/role-persona-upkeep.vectors.json`       |
| Application | `packages/application/src/autonomous-sourcing/role-persona-upkeep.ts`            |
| Adapter     | `packages/database/src/autonomous-sourcing/role-persona-upkeep-repository.ts`    |
| Client      | `packages/database/src/client.ts`, upkeep and feedback on worker, stats on web   |
| Migration   | `supabase/migrations/20261129200342_autonomous_sourcing_role_persona_upkeep.sql` |
| pgTAP       | `supabase/tests/368_autonomous_sourcing_role_persona_upkeep.test.sql`            |
| Catalogue   | `scripts/database/autonomous-sourcing-role-persona-upkeep-catalogue.test.ts`     |
| Vectors     | `scripts/database/autonomous-sourcing-role-persona-upkeep-vectors.test.ts`       |
| Lane        | `scripts/local/verify-autonomous-sourcing-role-persona-edit-concurrency.ts`      |

The catalogue test fails when a list, outcome, trigger map or threshold source in SQL differs from the domain,
and when the plan's load door loses a term. The vectors test fails when the literal in the pgTAP suite differs
from the domain JSON.

## Data

| Table                                             | Purpose                                                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_persona_upkeeps`         | One immutable row for each cycle: decision, reasons, run trigger, linked run, counts.   |
| `app.autonomous_sourcing_persona_upkeep_personas` | One immutable row for each active persona: action, numbers, reject counts and clusters. |
| `app.autonomous_sourcing_role_personas`           | Gains the exhaustion columns. The upkeep door is their only writer.                     |

The tables hold ids, codes and counts only. Their unique keys on the cycle and the run carry the Role, as
their composite foreign keys do. Row-level security is on, and the only policy is `backup_select`.

## Doors and authority

| Door                                                          | Caller           | Purpose                                                             |
| ------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------- |
| `private.apply_autonomous_sourcing_role_persona_upkeep`       | `provena_worker` | Decide a cycle's upkeep and ask for the writer when a reason holds. |
| `private.load_autonomous_sourcing_persona_run_feedback`       | `provena_worker` | Return the feedback frozen for a run, or `none`.                    |
| `private.load_autonomous_sourcing_role_persona_stats`         | `provena_web`    | Return each persona's numbers by version for an active Member.      |
| `private.load_autonomous_sourcing_persona_search_plan_inputs` | `provena_worker` | The plan's load door, with an `exhausted` key for each persona.     |

The upkeep door answers `applied`, `replayed`, `invalid_request`, `not_found`, `not_role_personas`,
`role_inactive`, `cycle_ended` or `already_planned`. The feedback door answers `loaded`, `none`, `not_found` or
`invalid_request`. The stats door answers `loaded`, `actor_forbidden`, `role_not_found` or `not_role_personas`,
and reads the current policy for its flags. Every threshold of the upkeep comes from the cycle's pinned policy
row: `persona_retire_min_decisions`, `persona_retire_max_approval_percent`, `persona_rewrite_min_rejects`,
`persona_rewrite_share_percent` and `persona_company_pool`.

## Invariants

- A cycle has at most one upkeep, and a run has at most one upkeep that names it.
- An upkeep never edits a version. It retires, marks exhaustion or asks for a run.
- A held persona is never retired by the upkeep.
- A Role with an active persona before an upkeep has one after it.
- A persona is exhausted exactly while `exhausted_version_id` is its current version.
- A person counts once for each version, and the reject sample is never in a rate or a cluster.
- No note, profile text or person identifier is in an upkeep row, an audit row or the feedback.

## Known gaps

- Nothing calls the upkeep command, so no round runs it. No web page reads the stats.
- Nothing in the upkeep writes a verdict or a decision. The numbers read
  `app.autonomous_sourcing_judgements` and `app.autonomous_sourcing_review_decisions` through the version a
  result links, so they stay zero for a persona result until those rows exist.
- A Member's restore does not clear an exhaustion at the version the persona keeps.
