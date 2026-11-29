# Autonomous sourcing Role personas

A Role in the `role_personas` mode searches with a few personas, each a kind of person across companies:
titles, current and past employers, places, years of experience, minimum tenure and an education level. A
persona is never edited. A change is a new version, and the persona points at its newest one. This page covers
the store and its four doors. The persona writer, the Member edit door and the search planner that fill and
read it are not wired yet.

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

## Components

| Layer       | File                                                                       |
| ----------- | -------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/role-persona-store.ts`            |
| Spec rules  | `packages/domain/src/autonomous-sourcing/role-persona.ts`                  |
| Vectors     | `packages/domain/src/autonomous-sourcing/role-persona.vectors.json`        |
| Application | `packages/application/src/autonomous-sourcing/role-personas.ts`            |
| Adapter     | `packages/database/src/autonomous-sourcing/role-persona-repository.ts`     |
| Client      | `packages/database/src/client.ts`, read on web, run doors on worker        |
| Migration   | `supabase/migrations/20261129130512_autonomous_sourcing_role_personas.sql` |
| pgTAP       | `supabase/tests/363_autonomous_sourcing_role_personas.test.sql`            |
| Catalogue   | `scripts/database/autonomous-sourcing-role-persona-catalogue.test.ts`      |

The catalogue test fails when a list, limit or outcome in SQL differs from the domain value. The vectors test
fails when the vector literal in the pgTAP suite differs from the domain JSON.

## Data

| Table                                                     | Purpose                                                                                           | Status                           |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------- |
| `app.autonomous_sourcing_persona_runs`                    | One run of the writer: trigger, pins, cost, counts and failure reason. Unique `request_key`.      | `writing`, `completed`, `failed` |
| `app.autonomous_sourcing_role_personas`                   | One persona: status, hold, pointer to its newest version, seven counters, `lock_version`.         | `active`, `retired`              |
| `app.autonomous_sourcing_role_persona_versions`           | Immutable version: spec, label, rationale, origin and the run, AI run, prompt, brief and lessons. | none                             |
| `app.autonomous_sourcing_role_persona_companies`          | The source and past-employer companies of a version, each a target company of the same Role.      | none                             |
| `app.autonomous_sourcing_persona_run_uncovered_companies` | The offered companies no persona of a completed run covered.                                      | none                             |

Every key carries the Role, and every foreign key restricts deletes. Row-level security is on, and the only
policy is `backup_select` for `provena_backup`. No application login holds a table privilege.

A run trigger is `first`, `brief_changed`, `feedback`, `lessons` or `member_request`, and only a
`member_request` names its Member. A version `origin` is `agent` or `human_edit`. A persona retire reason is
`writer_dropped`, `member_retired` or `low_approval`, and only `writer_dropped` is written by these doors. The
failure reasons are the learning run's provider and attempt codes plus `cycle_cap_reached`.

The spec is the schema version 2 value of `packages/domain/src/autonomous-sourcing/role-persona.ts`. The label
and rationale are model text: one line a person reads, never searched or checked for meaning, and screened for
age and gender by the application before a door.

## Doors and authority

| Door                                                           | Caller           | Purpose                                                                                |
| -------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------- |
| `private.begin_autonomous_sourcing_persona_run`                | `provena_worker` | Open a run for a `role_personas` Role and return the writer's inputs.                  |
| `private.complete_autonomous_sourcing_persona_run`             | `provena_worker` | Write every version, company row, retirement and uncovered row, or nothing.            |
| `private.fail_autonomous_sourcing_persona_run`                 | `provena_worker` | End a writing run with a closed reason.                                                |
| `private.load_autonomous_sourcing_role_personas`               | `provena_web`    | Read the active personas, the newest run and the uncovered companies.                  |
| `private.autonomous_sourcing_persona_run_inputs`               | none             | Build the writer's inputs from a run's pins.                                           |
| `private.autonomous_sourcing_role_persona_spec_is_valid`       | none             | SQL twin of the domain's structure and range checks, run by the version's table check. |
| `private.autonomous_sourcing_role_persona_company_is_skipped`  | none             | The one rule for a company skipped when searches are planned.                          |
| `private.autonomous_sourcing_role_persona_offerable_companies` | none             | The target companies a new version may name, in target order.                          |
| `private.guard_autonomous_sourcing_role_persona`               | none             | Trigger that keeps a persona's changes forward only.                                   |

The begin door answers `opened`, `replayed`, `ended`, `run_open`, `idempotency_conflict`, `invalid_request`,
`role_not_found`, `role_inactive` or `not_role_personas`. It takes the Company for share and the Role for no
key update, answers a repeat of a request key before it judges the Role, and checks the Role, its Company, its
mode, the requesting Member, the brief and the cycle. It checks no switch, pause, prompt or cap.

The inputs hold the brief, the lessons of the pinned version numbered `l1`, `l2`, the pinned limits, the first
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
- A persona is never deleted. It goes from `active` to `retired` once, and a retired persona changes only its
  counters.
- A persona's pointer moves only to a newer version of the same persona. The foreign key names the Role and
  the guard trigger names the persona.
- At most one run per Role is `writing`: `autonomous_sourcing_persona_runs_one_active_key` is a unique index on
  the generated column `active_role_id`.
- A company row and an uncovered row name a target company of the same Role through a composite key.
- A completed run wrote all its versions, company rows, retirements and uncovered rows in one transaction.
- A company a Member removes or excludes stays in old versions and is skipped when searches are planned.

## Known gaps

- No code calls the doors outside tests. Nothing writes a persona, and no web page reads one.
- No door writes `strong_count`, `maybe_count`, `no_count`, `approved_count` or `rejected_count`. They stay 0.
- `app.autonomous_sourcing_persona_runs.ai_cost_micro_usd` is never written, and the Role's month spend does
  not count it.
- Two personas with equal specs are refused by the domain only, in `checkAutonomousSourcingRolePersonaSet`.
