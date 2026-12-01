# Autonomous sourcing policy

An operator changes the autonomous sourcing engine's tuning numbers without a release. A change is one append-only row that a backup exports, and a trigger writes the policy version the engine reads from it. The numbers and the version table are described in [autonomous-sourcing.md](autonomous-sourcing.md).

## Flow

1. An operator runs `pnpm autonomous-sourcing:policy show` to read the current version, its settings and its history. The command is `scripts/operators/autonomous-sourcing-policy.ts`.
2. The operator runs the same command with `set`, the version they read, an active Member who answers for the change, a file that holds the reason and the settings to change. Production runs it only through `.github/workflows/autonomous-sourcing-policy-production.yml`.
3. The command checks the request shape with `packages/contracts/src/autonomous-sourcing-policy.ts`, then calls `private.set_autonomous_sourcing_policy` as `provena_migrator` in one transaction with a lock timeout of 2 seconds and a statement timeout of 10 seconds.
4. The door takes the lock order below, compares the version, checks every setting and its limits, and inserts one row of `app.autonomous_sourcing_policy_changes` and one audit row.
5. An after-insert constraint trigger on the change table writes the matching row of `app.autonomous_sourcing_policy_versions` with the same id, version number and settings. `private.current_autonomous_sourcing_policy` now returns it.
6. A cycle that opens after the change pins the new version. A cycle already running keeps the version it pinned.
7. A Member who opens `/beta/autonomous-sourcing` sees the version in force in the Current settings panel. The panel is read-only, and no web path changes a setting.

## Components

| Layer        | File                                                                                                            |
| ------------ | --------------------------------------------------------------------------------------------------------------- |
| Domain       | `packages/domain/src/autonomous-sourcing/policy.ts`                                                             |
| Contract     | `packages/contracts/src/autonomous-sourcing-policy.ts`                                                          |
| Command      | `scripts/operators/autonomous-sourcing-policy.ts` prints a switch as `on` or `off`, a date as itself or `unset` |
| Port         | `packages/application/src/autonomous-sourcing-policy.ts`                                                        |
| Adapter      | `packages/database/src/autonomous-sourcing-policy-repository.ts`                                                |
| Web loader   | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-policy-data.ts`                                  |
| Panel        | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-policy-panel.tsx`                     |
| Workflow     | `.github/workflows/autonomous-sourcing-policy-production.yml`                                                   |
| Local trial  | `scripts/local/autonomous-sourcing-trial.ts` writes its caps through the same door                              |
| Catalogue    | `scripts/database/autonomous-sourcing-policy-catalogue.test.ts`                                                 |
| Literal test | `scripts/architecture/autonomous-sourcing-policy-literals.test.ts`                                              |
| Restore test | `scripts/backup/autonomous-sourcing-policy-recovery-fixture.ts`                                                 |

## Data

| Table                                     | Purpose                                                                                                                                               | Backup                |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- |
| `app.autonomous_sourcing_policy_changes`  | One row per operator change: the version number, the version before, the complete settings, the keys that changed, the reason and the actor Member.   | `exported`            |
| `app.autonomous_sourcing_policy_versions` | The versions the engine reads. Version 1 is the migration seed. Every other row was written by the trigger above from a change row, with the same id. | `migration-recreated` |

The change table is append-only, and a trigger refuses an update or a delete. Its checks hold the version above 1, the base version one below it, the keys to be in the snapshot, and every setting the snapshot names to be known and inside its limits. A snapshot may lack a setting that a later migration added, so an older change stays valid, and the version row takes the seeded default for the missing one.

The reason is free text an operator typed. The runbook forbids personal data in it. The command reads it from a file, so it is never in a command line that pnpm would print, and no command output prints it. It is in the change row and in the audit row.

## Doors and authority

| Door                                                    | Caller        | Purpose                                                                                             |
| ------------------------------------------------------- | ------------- | --------------------------------------------------------------------------------------------------- |
| `private.set_autonomous_sourcing_policy`                | none          | Change some settings. Outcomes: `changed`, `unchanged`, `version_conflict`, `invalid_request`.      |
| `private.describe_autonomous_sourcing_policy`           | none          | The current version with its settings, and the changes newest first with each key before and after. |
| `private.load_autonomous_sourcing_policy`               | `provena_web` | The current version, its reason and its settings for an active Member. Never returns the actor.     |
| `private.autonomous_sourcing_policy_limits`             | none          | The limits of each setting, in the table's column order.                                            |
| `private.autonomous_sourcing_policy_setting_problems`   | none          | Every problem in a settings document, with the setting, a code and the limits.                      |
| `private.autonomous_sourcing_policy_settings_are_valid` | none          | The change table's check.                                                                           |
| `private.autonomous_sourcing_policy_settings`           | none          | A version's settings keyed by column name.                                                          |
| `private.materialize_autonomous_sourcing_policy_change` | none          | The trigger function that writes the version row.                                                   |

The set and describe doors run only as the table owner over the direct connection. No web or workflow code names them, and `scripts/operators/autonomous-sourcing-policy.test.ts` fails if any does. No login holds a privilege on the change table. Row-level security is on and the only policy is `backup_select` for `provena_backup`.

## The settings panel

The Beta home reads the settings in force on its own, apart from the Roles, so a failure to read, decode or show either one leaves the other. Both reads rely on the current policy row, so a database that has none fails both. `loadAutonomousSourcingPolicyData` calls `private.load_autonomous_sourcing_policy` through the port as the active Member. A refused actor, a thrown read or a document the page cannot show is `unavailable` and draws an alert. The panel never shows default or empty values for a read that failed.

The adapter reads the settings document by exact keys: the catalogue's keys and no others, whole numbers for every integer setting, a boolean for every switch, a day or null for every date, and the market signal rules through `parseMarketSignalRules`, the reader the engine uses. The seeded version has no reason, and an operator's version has one of 1 to 1000 characters with no space (U+0020) at either end, counted in code points, the same checks as the table's. Any other whitespace at an end is valid. The document must also pass `checkAutonomousSourcingPolicySettings`, so every value lies inside its limits and the rules between settings hold, as the database's validator holds them. Any other shape throws the adapter's error.

The view model groups the settings by the group the catalogue gives each, in the catalogue's order, with the catalogue's takes-effect label. Money is shown in dollars, a switch as On or Off, and a date as written, or as not set. The seeded version shows as "Default settings", and any other version shows its number, the day it was written in UTC and the reason as plain text. The rules appear as the fade of each signal kind and the weight of each strength. The thresholds of the three data rules are not listed.

The panel also states that approval weeks run Monday to Sunday in the sending policy's time zone, which `loadAutonomousSourcingWeekRule` reads through `private.load_autonomous_sourcing_week_rule` beside the settings, so either read failing is `unavailable`. The panel adds no route and no action. Its only controls are the disclosure buttons of the groups. The web build that reads the document needs the revision that gave it its last key, so `WEB_MIN_SCHEMA_REVISION` is that revision and an older database fails the web readiness probe.

## The set door

1. A request with no active actor, a reason that is not one trimmed text of 1 to 1000 characters, an expected version below 1, no changes or an unknown setting is `invalid_request` with each problem named. This step writes nothing and takes only a share lock on the actor's Member row.
2. The door takes the policy's advisory lock. Only this door takes it.
3. It reads the current version. When every named setting already has its value the outcome is `unchanged`, whatever the expected version, and nothing is written.
4. When the expected version is not the current one the outcome is `version_conflict`, with the current version.
5. It checks the whole new settings document. Any problem is `invalid_request` with the setting, the code and the limits.
6. It inserts the change row and the trigger inserts the version row. A unique violation on the version number is `version_conflict`.
7. It writes one `autonomous_sourcing.policy_changed` audit row with the changed settings before and after, and counts the switched-on Roles whose month spend is over their cap now.

Lock order: the actor's Member row for share, the advisory lock, then the unique keys of the change row and the version row. A second set waits on the advisory lock and then compares the version it sees. A Member row update and a set wait on that one row in either order. A cycle that opens reads the current version without a lock and a version is immutable, so a set and a cycle open wait for nobody. `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` proves each with `pg_blocking_pids`.

## Limits

Each numeric setting has an inclusive minimum and maximum. A setting has one of four kinds: `integer`, `rules`, `switch`
(a boolean) and `date` (a calendar day as `YYYY-MM-DD`, or null while unset). A switch and a date have no limits.
The problem codes `not_a_boolean` and `not_a_date` name a value of the wrong kind. A date is valid when it names a
real day, which the database checks with `pg_catalog.make_date`.

Eighteen settings belong to the `role_personas` group, the numbers of the Role personas mode. Sixteen are
integers, `autostart_roles_created_from` is the date that is unset by default, and `move_read_enabled` is the
switch that is on by default. The integers use the unit `hours` for `review_undo_hours`. The limits of each are in
`packages/domain/src/autonomous-sourcing/policy.ts`, and one check on the policy table,
`autonomous_sourcing_policy_versions_role_personas_check`, holds the integers to the same range. The willingness read
reads `move_read_enabled` through `private.load_autonomous_sourcing_move_read_stage` and the web read. See
[autonomous-sourcing-move-read.md](autonomous-sourcing-move-read.md).

Each numeric setting has an inclusive minimum and maximum. `private.autonomous_sourcing_policy_limits` and `autonomousSourcingPolicySettings` in the domain file hold the same table, and the catalogue test fails when a limit differs or lies outside the column's own check. A number is a whole number written without a fraction or exponent. Money is in millionths of a US dollar.

The change table's check reads the same limits, and a restore checks every stored row again. Widening a limit is safe. Narrowing one needs a migration that first handles the change rows already written and the version rows they mirror, or an older backup no longer restores. The migration that limited `learning_examples_max` to 10, the number of examples the active learning prompt's output schema accepts, takes the set door's advisory lock, refuses to run when a stored version or change holds more, and rewrites nothing. The column check still allows 50. `learning_lines_max` keeps 50, because it caps a Role's whole list and only the agent's share of one run is held to 15 by the schema.

Rules between two settings are checked when both are valid. Each names the lower setting and gives the other's value as its maximum.

| Code                                 | Rule                                                                                                        |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `cycle_cap_above_monthly_cap`        | The cycle cap is at most the monthly Role cap.                                                              |
| `backfill_limit_above_market_cap`    | The market backfill limit is at most the market day's cap.                                                  |
| `reserve_above_market_cap`           | Neither market reserve is above the market day's cap.                                                       |
| `market_targets_per_cycle_above_max` | The market group's per-cycle number is at most its maximum, unless the maximum is 0, which switches it off. |

The market backfill limit has a minimum of 1, because the column's check requires a positive number.

## When a change starts to count

| `applies`            | Starts to count                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------- |
| `at_once`            | At the next read. The monthly cap blocks a new cycle at once. A running cycle keeps the cap it opened with. |
| `next_cycle`         | In the next cycle that opens.                                                                               |
| `next_sweep`         | At the next visit of the cron that advances Roles.                                                          |
| `next_scan`          | At the next Role Brain suggestion scan.                                                                     |
| `next_learning_run`  | In the next learning run.                                                                                   |
| `next_utc_day`       | When the next UTC day's market refresh row is created.                                                      |
| `next_tracking_pass` | At the next market tracking pass.                                                                           |
| `next_recompute`     | At the next daily evaluation of each market company.                                                        |

Lowering the monthly cap below a Role's month spend never raises an error. The cycle blocker answers `monthly_cap_reached` at once, the sweep writes the pause at its next visit, and the door reports how many switched-on Roles are over the new cap.

## Restore

A backup exports the change table and leaves the version table to the migrations, which seed version 1. `pg_restore --data-only` loads the change rows with the foreign keys deferred. The snapshot restore suspends ordinary insert triggers, but this one is a constraint trigger and stays enabled, so it writes each operator version again before the commit-time foreign-key check. Every row that names a version keeps pointing at its id. No restore command passes `--disable-triggers`, and the tests of the local and hosted restore arguments refuse it.

`private.current_autonomous_sourcing_policy` raises `55000` when a change row has a higher version than every version row. Answering with an older version would undo the operator's change quietly.

A full restore for staging maintenance (`scripts/backup/staging-maintenance-restore.ts`) loads both tables from the dump. `pg_restore` creates triggers after it loads data, so the trigger does not run and does not write a second copy.

The recovery smoke (`scripts/backup/verify-production-backup-recovery.smoke.ts`) makes a change, pins its version with a market refresh run, restores, and checks that the operator version is current with the same values.

## Invariants

- Each change row has exactly one version row with the same id, version number and settings, and every operator version row has a change row.
- A version row with origin `operator` is accepted only when a change row with the same id and version number exists. An after-insert constraint trigger on `app.autonomous_sourcing_policy_versions` refuses any other writer with `55000`, because only the change table is exported. Being a constraint trigger, it stays enabled through a snapshot restore and does not make the restore require the seeded version table to be empty.
- Version 1 is never written again.
- A policy column without a limit makes every change refuse with `unknown_setting` or `missing_setting`, and the catalogue test fails first.
- A running cycle reads the version it pinned. Target list builds, Member company checks and the cycle blocker read the current one.

## Known gaps

- The panel does not list the thresholds of the three data rules, only the fades and weights of the rules document.
- `private.load_autonomous_sourcing_home` still returns the policy numbers, and the home decoder still requires them, but no web code reads them now. Removing them needs a migration.
- A change to the market signal rules waits for the next daily evaluation of each company, and the market numbers wait for the next UTC day's run row. Nothing recomputes sooner.
- A running cycle can spend up to the caps it opened with after a cap is lowered.
- The minimum citations of a learning line is a constant in code and a literal in the completion door, not a setting, because the active learning prompt states it in words. A setting needs a new prompt version.
- These constants in the domain package still write a default that the catalogue also holds: `autonomousSourcingAdvanceDefaults`, `autonomousSourcingLearningTriggerDefaults`, `autonomousSourcingLearningLinesDefault`, `autonomousSourcingLearningExamplesDefault`, `autonomousSourcingRoleBrainSuggestionDefaults`, `autonomousSourcingCompanyApprovalDefaults`, `autonomousSourcingRejectClusterDefaults` and `marketFitDefaults`. No door reads them. `scripts/architecture/autonomous-sourcing-policy-literals.test.ts` lists each and fails on any other engine literal of a policy default.
- `defaultMarketSignalRules` in `packages/domain/src/market-signals/signal-kinds.ts` is the default of the market signal rules, and the catalogue imports it instead of writing it.
