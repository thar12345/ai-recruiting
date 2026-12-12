# Database access

Runtime roles hold no table privileges. Every read and write goes through
`security definer` functions in schema `private`, called the doors. Table shape
is in [data-model.md](data-model.md).

## Roles and logins

Group roles are `NOLOGIN`, `NOINHERIT` and `NOBYPASSRLS`, with no passwords.
`supabase/migrations/20260827114317_create_database_foundations.sql` creates
them.

| Group role                 | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provena_migrator`         | Owns schemas `app` and `private` and every object in them. Every migration runs `set role provena_migrator`.                                                                                                                                                                                                                                                                                                                     |
| `provena_web`              | `usage` on schemas, `execute` on the Member and web doors it is granted.                                                                                                                                                                                                                                                                                                                                                         |
| `provena_worker`           | Same shape, with the worker doors.                                                                                                                                                                                                                                                                                                                                                                                               |
| `provena_backup`           | `select` on exported tables through RLS policies and `app.current_backup_schema_state()`. No `private` access.                                                                                                                                                                                                                                                                                                                   |
| `provena_release_operator` | Non-login. May execute granted sending-authority, send-history-correction, Company Brain regeneration, headcount backfill (`private.prepare_market_headcount_backfill`) and AI spend read doors (`read_ai_spend_by_member_day`, read-only, read by `scripts/operators/ai-spend.ts`). Operator scripts assume it with `set local role`. Created in `supabase/migrations/20260913160100_sending_release_capability_authority.sql`. |
| `provena_dataset_reader`   | Non-login. Column-level `select` on the columns the training dataset export reads, and `execute` on exactly three functions. Only `postgres` may assume it. Created in `supabase/migrations/20261012220000_training_dataset_reader.sql`.                                                                                                                                                                                         |

Each runtime connects through its own login role that inherits one group:
`provena_web_login`, `provena_worker_login`, their `_blue` and `_green` slot
variants on hosted databases, and `provena_backup_login`. The foundations
migration refuses to run when an unexpected member exists or when a role has
`SUPERUSER`, `REPLICATION` or `BYPASSRLS`. It also revokes `PUBLIC` execute on
functions and the automatic Supabase grants to `anon`, `authenticated` and
`service_role` in `app` and `private`.

Provisioning:

- Local: `provisionRuntimeLogins()` in `scripts/local/health.ts`, run by
  `pnpm local:setup`. The health check connects as each login and verifies role
  attributes, timeouts, and that a direct select on `app.schema_revisions` fails
  with `42501`.
- Hosted: `hostedRuntimeProvisioningSql` in
  `scripts/database/provision-hosted-database.ts`. The slot comes from the login
  suffix in `WEB_DATABASE_URL` and `WORKER_DATABASE_URL`, and both must match
  (`packages/config/src/internal/release-env.ts`). Passwords travel through
  transaction-local settings, never SQL text.
- Backup: `scripts/backup/provision-database-login.ts`.
- Training dataset: `scripts/dataset/provision-database-login.ts`
  (`pnpm dataset:database:provision -- production`) creates
  `provena_dataset_reader_login` on production only.
  `packages/config/src/internal/dataset-env.ts` refuses any `APP_ENV` other
  than `production` and any project other than the pinned production project.
  The login inherits `provena_dataset_reader`, has `connection limit 1` and
  expires four hours after it is provisioned. The script then connects as the
  login, checks its attributes, membership, function authority, timeouts and
  schema revision, requires a select on `app.people` to fail with `42501`,
  requires the reader's column grants and policies to equal the training dataset
  classification, and requires a second session to be refused. `--revoke` removes the login
  attribute, password and membership, and refuses while the login has a
  session. `pnpm local:health` fails when the login exists locally.

Per-login timeouts: web has short statement, lock and idle limits. Worker has a
longer statement limit and no lock timeout. The client repeats them in
`packages/database/src/client.ts` as pool settings per runtime: `web`, `worker`,
`web-readiness`, `worker-readiness`, and the `slack-interaction` profile with
one connection and a server-enforced transaction timeout.

## The doors pattern

A Member door:

1. Takes `p_actor_member_id` and `p_actor_auth_user_id`.
2. Locks the actor row `for share`, matching both ids and `status = 'active'`.
3. Returns `actor_forbidden` as an outcome when the check fails. It does not
   raise.
4. Validates input. Malformed input raises errcode `22023`.
5. Claims `app.idempotency_records(scope, key)` and compares `request_hash`.
6. Locks rows in a documented order and compares an expected `lock_version` or
   state.
7. Writes history, `app.audit_events` and any `app.outbox_events` row in the same
   transaction.
8. Returns a closed `outcome` such as `created`, `replayed`, `conflict`,
   `illegal_transition`, `idempotency_conflict`, `not_found`.

Member door, shown in part from
`supabase/migrations/20260901120000_create_role_draft.sql`:

```sql
create function private.create_role_draft(
  p_actor_member_id uuid, p_actor_auth_user_id uuid, p_company_id uuid,
  p_title text, ..., p_idempotency_key uuid, p_correlation_id uuid)
returns table (outcome text, role_id uuid, ..., was_replayed boolean)
language plpgsql volatile security definer set search_path = ''
...
  select member_row.* into actor_record from app.members as member_row
  where member_row.id = p_actor_member_id
    and member_row.auth_user_id = p_actor_auth_user_id
    and member_row.status = 'active'::app.member_status
  for share;
  if actor_record.id is null then return query select 'actor_forbidden'::text, ...
-- grant execute on function private.create_role_draft(...) to provena_web;
```

Worker door: `private.claim_company_brain_generation(p_job_id, p_outbox_event_id,
p_claim_token, p_lease_seconds, p_inngest_run_id)` in
`supabase/migrations/20260903230000_activate_company_brain_generation.sql`. It
is granted to `provena_worker`. It returns outcomes such as `claimed`, `replayed`,
`already_terminal`, `not_found`, `busy` and `company_inactive`. Worker doors check
an exact claim token and a live lease instead of an actor.

A report door is a read-only worker door with no actor and no claim. It is a
stable function that validates its page arguments with errcode `22023`, pages by
keyset and returns identifiers only. `private.load_candidate_decision_lineage`,
described in [data-model.md](data-model.md), and
`private.load_protected_attribute_rule_usage`, described in
[sourcing.md](sourcing.md), are report doors.

The training dataset reader has one write door,
`private.record_training_dataset_release`. It appends one
`app.training_dataset_releases` row per manifest checksum and one audit event.
It raises `22023` for malformed input, including any source environment but
`production`. Its outcomes are `recorded`, `replayed`, `conflict`,
`actor_forbidden` and `schema_mismatch`, the last when the release names a
revision other than the current head. The reader may also execute
`app.current_backup_schema_state()` and
`private.company_training_use_allowed_at`.
`scripts/dataset/export-training-dataset.ts` is its only caller, through
`provena_dataset_reader_login`, after it writes a release bundle; a dry run
never calls it. A production export connects only while
`scripts/dataset/export-sign-off.ts` names the legal sign-off.

Agent attribution is not a door argument. A web host that runs a tool call or a
confirmed proposal's executor sets the transaction-local setting
`provena.agent_context` for the doors it calls. The before-insert trigger
`private.stamp_audit_agent_context` on `app.audit_events` reads it and fills the
agent columns of each audit row a Member acted:

- Unset or empty: the row is untouched, so every other door writes what it
  always wrote.
- Malformed: it raises `22023`. A turn context must name a running turn with an
  unexpired lease that holds that runner token and was requested by the row's Member, and a running
  tool call of that turn. A proposal context must name a `confirming` proposal
  that holds that confirm key and was confirmed by the row's Member. Anything
  else raises `42501`. The raise aborts the door's transaction, so the write
  rolls back with it.
- A row whose actor is not a Member stays unstamped.
- The trigger reads the turn and the proposal without locks, so a write that
  commits within milliseconds of a Stop keeps its attribution. Taking a lock
  here would reverse the runner doors' lock order.

Door rules:

- Functions are owned by `provena_migrator`, set `search_path = ''`, are revoked
  from everyone and granted to exactly one runtime role.
- Authenticated storage helpers such as `private.authorize_intake_transcript_object`
  are the only grants to Supabase `authenticated`.
- A grant to a runtime role names the function and its argument types.

## Row-level security

- The baseline enables RLS on every product table, revokes all access from
  runtime and API roles, and creates one `<table>_backup_select` policy for
  `provena_backup`. Later migrations repeat this per new table.
- Runtime roles have no policies. RLS is defence in depth: a stray table grant
  would still return no rows.
- `provena_dataset_reader` holds no table-level privilege. Each table it reads
  has a column grant and one `<table>_dataset_reader_select` policy, so
  `select *` fails wherever a column is unclassified. The policies on
  `review_actions`, `ai_runs`, `ai_run_sources` and `ai_prompt_versions` filter
  rows to Approve and Reject decisions and to the sourcing profile judge, so the
  role never reads a Skip or sourcing chat output. The rest use `true`.
  `supabase/tests/201_training_dataset_reader.test.sql` pins the exact column
  set and the filters.
- `storage.objects` policies for `authenticated` key on `auth.uid()` and call
  `private.authorize_intake_transcript_object`. Buckets are listed in
  [operations-and-infrastructure.md](operations-and-infrastructure.md).
- pgTAP asserts RLS and grants per table in
  `supabase/tests/03_v1_product_schema_baseline.test.sql` and per feature in the
  numbered suites. `scripts/backup/classification.ts` requires backup
  readability for exported tables.

## Concurrency and idempotency primitives

| Primitive                                                       | Use                                                                                                                                                                                                                |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `for update`, `for no key update`, `for share`, `for key share` | Row locks in a documented order.                                                                                                                                                                                   |
| `skip locked`                                                   | Outbox and queue claims.                                                                                                                                                                                           |
| `pg_advisory_xact_lock(hashtextextended('<scope>:' ‖ id, 0))`   | Scope locks such as `campaign-role:` and `sending-observation:`.                                                                                                                                                   |
| `lock_version` compare-and-swap                                 | The caller passes `p_expected_lock_version`. A mismatch returns `conflict`.                                                                                                                                        |
| `app.idempotency_records`                                       | Insert with `on conflict (scope, idempotency_key) do nothing`, then reread `for update`. The unique claim is the lock. A different hash is `idempotency_conflict`. A completed record replays its stored response. |
| Claim token and lease on `app.job_runs`                         | Claim locks the row. A live lease returns `busy`. Heartbeat and complete require the token and an unexpired lease, otherwise `claim_lost`. The same columns fence outbox rows and provider effects.                |
| Partial unique indexes                                          | "One active" rules such as `ai_prompt_versions_one_active_idx`, `sequence_enrollments_one_active_idx`, `sourcing_runs_one_active_search_idx`, `review_actions_one_terminal_idx`.                                   |

No migration uses `serializable` or `repeatable read`. Prisma runs at
`ReadCommitted`. `retryPublicationSerialization` in
`packages/database/src/publication-values.ts` retries only `40001` and `40P01`,
and never retries a lost commit. Concurrency is tested with real parallel
connections in `scripts/local/verify-*-concurrency.ts`. See
[testing-and-quality-gates.md](testing-and-quality-gates.md).

## TypeScript client and repositories

- `createDatabase(url, { runtime, ... })` in `packages/database/src/client.ts`
  composes the `create*Repository` factories into one `Database` facade over a
  `pg` pool, a `PrismaPg` adapter and a `PrismaClient`. The caller must
  `close()` the facade.
- The `web` runtime without an execution profile shares one pool and one
  `PrismaClient` per server instance. `packages/database/src/shared-database-runtime.ts`
  keeps them in a registry on `globalThis`, keyed by runtime, profile and
  connection string, so hot reloads reuse them. The first call builds the pool.
  A failed construction is not retained. The shared pool takes its size from
  the web pool settings in `packages/database/src/client.ts`, keeps none open
  at rest and sets `statement_timeout`, `lock_timeout` and `application_name` on each
  connection. It holds no session state, so it fits Supavisor transaction mode.
  An idle connection error is counted, never logged or surfaced.
  Idle connections close on the pool idle timeout. Nothing registers with the
  Vercel runtime to keep a function alive for them, so no invocation outlives
  its response because of the pool.
- Closing a shared facade makes that facade refuse further calls and leaves the
  pool open. Other facades keep working. The `worker`, readiness and
  `slack-interaction` runtimes build a private pool and client per facade, and
  `close()` disconnects them. Only those runtimes honour `onError`.
- `Database.withAgentContext(context, run)` sets that context for the queries
  `run` causes, through an `AsyncLocalStorage` scope that belongs to one facade.
  `executeMemberAccessQuery` in `packages/database/src/client.ts` is the one
  executor every repository's SQL passes through. Inside a scope it sends
  `pg_catalog.set_config('provena.agent_context', ..., true)` and the query as
  one batch `$transaction`, so a context lasts for one door call and never
  reaches another handle on the shared pool. The context has exactly the keys
  of its kind and lowercase uuids. A malformed one, a nested one, a worker
  handle and a closed handle are refused with `RuntimeDatabaseError` before
  `run` starts. `createAgentTurnToolbox` in `packages/agent-tools/src/turn-toolbox.ts`
  wraps every tool call, and `executeProposedAction` in
  `packages/agent-tools/src/confirmation/execute-proposed-action.ts` wraps the
  executor only. A write that bypasses the executor would be unattributed, so
  `packages/database/test/client.test.ts` pins the direct uses of the client.
- Each method checks the handle's runtime and throws a content-free
  `RuntimeDatabaseError` otherwise. A web handle cannot call worker doors, and
  the reverse. This mirrors the SQL grants.
- All I/O is `$queryRaw` tagged SQL of the form `select ... from
private.<door>(${x}::pg_catalog.uuid, ...)` with every parameter cast. No
  Prisma model API and no `$queryRawUnsafe` is used. Prisma serves as driver and
  generated types.
- One file per port: `packages/database/src/<feature>-repository.ts` exports
  `create<Feature>Repository(execute, createError)` returning a frozen object
  that satisfies an `@provena/application` port. A small example is
  `packages/database/src/member-access-repository.ts`.
- Hand-written decoders validate every column and check identity. Anything
  unexpected throws and the method maps it to `RuntimeDatabaseError`. Shared
  parsers live in `*-values.ts` files.
- `ReadDiagnosticPool` in `packages/database/src/read-diagnostic-pool.ts` times
  pool checkout apart from query time and labels each query by door name only.
  The reporter travels with the query through `AsyncLocalStorage`, so concurrent
  requests on the shared pool each report to their own sink. A checkout outside
  a reported query reports nothing.
- Apart from the agent context batch, the only `$transaction` is a read-only
  repeatable-read snapshot used by the campaign members reader.

## Schema revisions and runtime compatibility

- `app.schema_revisions(revision, applied_at, release_sha,
minimum_runtime_revision)` gets exactly one row per migration. The minimum
  must not exceed the revision and references an applied revision.
- `private.current_schema_state()` returns the current revision and the floor. It
  is granted to web and worker.
- A migration that raises the floor to its own revision is a contract change.
  One that keeps the floor lower is expand-only.
- `packages/database/src/schema-compatibility.ts` holds the runtime window:
  `MIN_SCHEMA_REVISION`, `MAX_SCHEMA_REVISION`,
  `MINIMUM_RUNTIME_SCHEMA_REVISION`, `WEB_MIN_SCHEMA_REVISION` and
  `WORKER_MIN_SCHEMA_REVISION`.
- `evaluateSchemaCompatibility` is pure. A runtime is compatible when the
  database floor is at most the database revision, the runtime minimum is at
  most the database revision, and the runtime maximum is at least the floor.
- Readiness reads the state through `database.checkSchemaCompatibility()` and
  answers 503 when incompatible.
- `scripts/database/verify-schema-revision.ts` requires `MAX_SCHEMA_REVISION` to
  equal the newest checked migration.
- Hosted release runs `verifyHostedReleaseCompatibility` in
  `scripts/database/provision-hosted-database.ts` before `supabase db push`, and
  `verifyRuntime` per login afterwards. A floor-raising release fails unless a
  reviewed bridge flag applies. See
  [operations-and-infrastructure.md](operations-and-infrastructure.md).

The active candidate-compensation prompt enables an outbox event that the
dispatcher registry and estimate worker must both understand. Its schema floor
covers that runtime contract. A build without the event and worker support is
incompatible with the schema that activates the prompt. See
[compensation.md](compensation.md).

## Migrations and verifiers

New migrations come from `pnpm db:migration:new`
(`scripts/database/create-migration.ts`). Each file runs `begin`, sets local
lock and statement timeouts, `set role provena_migrator`, `set search_path = ''`,
inserts its revision row and commits.

| Verifier                                            | Checks                                                                                                                 |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `scripts/database/verify-migration-authority.ts`    | No `prisma migrate`, `db push`, `db execute`, `db pull` or `db seed` except one pinned introspection call.             |
| `scripts/database/verify-schema-revision.ts`        | Compatibility constants against checked migrations.                                                                    |
| `scripts/database/verify-pg-catalog-names.ts`       | Every `pg_catalog.<name>` in SQL is listed in `scripts/database/proven-pg-catalog-names.ts`.                           |
| `scripts/database/verify-drift.ts`                  | Migration ledger against inventory, `supabase db diff` empty, Prisma introspection equals the checked `schema.prisma`. |
| `scripts/database/checked-migration-inventory.ts`   | Reads only git-tracked, non-ignored migration files. Feeds the other verifiers.                                        |
| `scripts/database/verify-migration-writers.ts`      | Flags columns a migration declares but never writes.                                                                   |
| `scripts/database/verify-outbox-event-producers.ts` | Compares SQL outbox producers with the event registry.                                                                 |
| `scripts/database/verify-prisma-generation.ts`      | Generated Prisma output is reproducible.                                                                               |

Prisma is a query-only projection with `schemas = ["app"]`. It is generated by
introspection inside an isolated workspace
(`scripts/database/local-prisma-introspection.ts`). It is never migrated.

pgTAP suites live in `supabase/tests/`. `00_harness` checks the Postgres major
version. `01_foundations_structure` and `02_foundations_privileges` check role
attributes, `prosecdef`, `proconfig` and grants. Feature suites assert door
outcomes, grants and RLS.

## Backup classification

`infrastructure/backups/production-classification.json` lists every `app` table
with a disposition: `exported`, `migration-recreated` or `excluded`. It also
lists Storage buckets. `scripts/backup/classification.ts` requires the list to
equal the live set of tables and checks backup read policies. `pnpm local:health`
runs the check. An exported table can re-create the rows of a migration-recreated
one: the insert constraint triggers on `app.autonomous_sourcing_policy_changes`
and `app.talent_intelligence_policy_changes` write the rows of
`app.autonomous_sourcing_policy_versions` and
`app.talent_intelligence_policy_versions` while the restore loads the change rows. The snapshot restore suspends only ordinary insert triggers, and no
restore passes `--disable-triggers`. Recovery design is in
[operations-and-infrastructure.md](operations-and-infrastructure.md).

## Training dataset classification

`infrastructure/training-dataset/column-classification.json` lists every column
`provena_dataset_reader` may read, with a disposition: `include`,
`pseudonymize`, `coarsen`, `gate`, `audit-only`, `read-for-scrub` or
`selection-only`. It also names each table's release file and its policy row
filter as Postgres renders it. `read-for-scrub` and `selection-only` columns are
granted but never written to a release. `scripts/dataset/classification.ts`
requires the live column grants and `<table>_dataset_reader_select` policies to
equal the file, and refuses any table-level grant to the role. `pnpm local:health`
runs the check.

The export reads only classified columns, in one repeatable-read snapshot, and
fails loudly rather than export what it does not recognise:

- A decision judged under a projection version outside
  `trainingDatasetAcceptedProjectionVersions` (`[1]`) fails the export with a
  count, unless `--accept-projection-mismatch` is passed. The manifest
  (`formatVersion 2`) records `projectionVersions` and `acceptProjectionMismatch`,
  and the ledger's `selection_json` carries both, so no column was added.
  Manifest format 1 bundles still parse and verify.
- `rootCompletenessSql` counts terminal decisions by `as_of` whose result, run,
  strategy version, Candidacy or Role is missing. The root query and
  `private.load_candidate_decision_lineage` both inner join, so parity cannot
  show such a decision. A non-zero count fails a production export and a dry
  run, and is recorded as `rootIncompleteDecisions`.
- A decision-context version, strategy `filters_json` top-level key, checklist
  evidence version or profile schema version the redaction rules do not know
  throws an `unrecognized_*` code, which the failure line names.
- `pnpm check:training-export` seeds the local stack with Crust-era and Exa-era
  decisions through the production doors, dry-runs the export as the dataset
  reader, verifies the bundle and reads the coverage report per run source. It
  runs in the Database workflow after `pnpm db:test`, takes no connection option
  and refuses anything but the pinned local database.

## Known gaps

- No single catalog-wide pgTAP check covers RLS for every current `app` table.
  Per-feature suites cover it.
- `scripts/database/verify-outbox-event-producers.ts` and
  `scripts/database/verify-migration-writers.ts` are not part of any gate. Their
  unit tests run, and running them over real migrations is a manual step.
- No script that provisions `provena_migrator_login` was found, although the
  foundations migration allowlists it.
