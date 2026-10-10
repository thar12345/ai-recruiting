# Compatibility model

Contents: the ledger, the compiled constants, the evaluation rule, where it runs, the floor rules, the hosted release gates, reading the current values, and traps.

## The ledger

`app.schema_revisions` has one row per applied migration that declares a revision. Its columns come from `supabase/migrations/*_create_database_foundations.sql` and `supabase/migrations/*_add_staged_schema_compatibility.sql`:

| Column                     | Meaning                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `revision`                 | 14 digit migration version. Primary key.                                                      |
| `minimum_runtime_revision` | The oldest build revision the database still supports. Not null.                              |
| `release_sha`              | Optional release commit. Migrations write `null`.                                             |
| Constraints                | Floor has the 14 digit format, is at most `revision`, and is a foreign key to an applied row. |

`private.current_schema_state()` returns `max(revision)` as `current_revision` and `max(minimum_runtime_revision)` as `minimum_runtime_revision`. Only `provena_web` and `provena_worker` may execute it. Because both values are maxima, a later row with a lower floor changes nothing. Never rewrite a historical row to "fix" a floor. `supabase/migrations/*_reconcile_slack_intro_runtime_floor.sql` shows the rule: append a row at the effective floor.

Every migration appends a row. Most keep the floor of the previous row. Read the pairs with:

```sh
rg -n "insert into app.schema_revisions" -A1 supabase/migrations | tail -30
```

## The compiled constants

`packages/database/src/schema-compatibility.ts` exports five values. Read the live ones from the file, never from memory.

| Constant                          | Meaning                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| `MIN_SCHEMA_REVISION`             | Default runtime minimum inside the rule. Not a release floor.                         |
| `MAX_SCHEMA_REVISION`             | The head this build was compiled against. It must equal the newest checked migration. |
| `MINIMUM_RUNTIME_SCHEMA_REVISION` | The database floor this build expects the newest ledger row to carry.                 |
| `WEB_MIN_SCHEMA_REVISION`         | Oldest database head the web build accepts.                                           |
| `WORKER_MIN_SCHEMA_REVISION`      | Oldest database head the worker build accepts.                                        |

`scripts/database/verify-schema-revision.ts` (`pnpm lint:schema-compatibility`) checks that all five are real checked migrations and ordered. It does not check that the floor reasoning is right. That is the author's job.

## The evaluation rule

`evaluateSchemaCompatibility(state, runtimeMinimumRevision)` in the same file performs no I/O. It returns `incompatible` when any of these holds:

| Condition                                         | Plain meaning                                                         |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| a state value is `null` or not 14 digits          | The ledger is missing or unreadable.                                  |
| database floor is above the database head         | The ledger is corrupt.                                                |
| the runtime minimum is above the database head    | The build is newer than the database. Migrate first.                  |
| `MAX_SCHEMA_REVISION` is below the database floor | The build is older than the database allows. This is the floor raise. |

Otherwise it returns `compatible`. The test file `packages/database/test/schema-compatibility.test.ts` pins the behavior and holds one comment per revision that explains why the head and each floor moved. Add yours there.

On the floor test alone, a build becomes incompatible only when the database floor passes the build's own compiled `MAX_SCHEMA_REVISION`. Before that, an old build keeps working against a newer head. That is why additive changes need no coordination.

## Where the rule runs

| Place                                                            | What it does                                                                                                                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/database/src/client.ts`, `checkSchemaCompatibility`    | Reads `private.current_schema_state()` and calls the rule with `WEB_MIN_SCHEMA_REVISION` for the web runtimes and `WORKER_MIN_SCHEMA_REVISION` for the others.                              |
| `apps/web/src/app/api/ready/route.ts`                            | Returns `503` with reason `schema_incompatible`. On success it reports `schemaRevision`, `minimumRuntimeSchemaRevision`, `runtimeMinimumSchemaRevision` and `runtimeMaximumSchemaRevision`. |
| `apps/workflows/src/app/api/ready/route.ts`                      | Same, using the worker minimum, plus the worker gate flags.                                                                                                                                 |
| `scripts/local/health.ts` (`pnpm local:health`)                  | Requires the local head and floor to equal `MAX_SCHEMA_REVISION` and `MINIMUM_RUNTIME_SCHEMA_REVISION`. A stale constant fails here.                                                        |
| `scripts/database/provision-hosted-database.ts`, `verifyRuntime` | After a hosted migration, requires the same equality for both runtime logins.                                                                                                               |

Backup and restore tooling also reads the constants: `scripts/backup/staging-maintenance-restore.ts` requires the newest checked migration to equal `MAX_SCHEMA_REVISION`, so a bump needs no extra edit there. Only readiness and release checks consume the compatibility result. No checked application code pauses worker claims when the schema is incompatible. Do not rely on that in a plan.

## Floor rules

1. The head always moves. Every migration appends a revision and `MAX_SCHEMA_REVISION` follows.
2. The database floor and the runtime minimums rise only when a runtime now depends on the revision. Pure addition (a new nullable column, a new door, a new index) keeps the floor.
3. Web and worker minimums can differ. A revision that only the worker calls raises `WORKER_MIN_SCHEMA_REVISION` alone. The source profiles in `scripts/backup/staging-maintenance-source-profile.ts` carry separate `webMinimum` and `workerMinimum` values for this reason. The database floor is one value and applies to both.
4. A floor raise needs a reason from the decision list in `SKILL.md`: a dropped or renamed object, a changed result shape, a tighter constraint, or data an old build cannot read.
5. The floor never drops below an earlier floor. The ledger is append only.

## Hosted release gates

These explain why a floor raise cannot ride the ordinary release.

1. Serving window overlap. Before migrating, `.github/workflows/deploy-staging.yml` and `.github/workflows/deploy-production.yml` read `/api/ready` from the serving web and workflow deployments. They require `serving minimum <= target head` and `serving maximum >= target floor`. An old build fails the second test when the target floor passes its maximum.
2. Hosted floor equality. `verifyHostedReleaseCompatibility` in `scripts/database/provision-hosted-database.ts` rejects a hosted database whose floor differs from `MINIMUM_RUNTIME_SCHEMA_REVISION` unless a reviewed bridge mode admits the exact source pair. The tests in `scripts/database/provision-hosted-database.test.ts` pin this, including the refusals for unreviewed targets.
3. Post-migration equality. `verifyRuntime` requires head and floor to match the constants.
4. Candidate and canonical readiness. The jq expectations in the deploy workflows require `.schemaRevision == head` and the web and worker minimums from the constants.

A bridge replaces gate 1 with a maintenance hold and gate 2 with an exact, pinned source list. It never replaces gates 3 and 4.

## Traps

- Do not change a constant, a ledger row or a jq expectation only to make a check green.
- Do not keep a wrapper and call the floor "not raised" when the new read door returns extra keys. The old decoder rejects them.
- Do not cite the old Operations runbook. It is deleted. The mechanics it held live in the workflows and scripts named in this skill.
