# Provena OS Supabase Implementation

**Status:** Accepted design contract; the local database foundation, default-deny V1 relational baseline, and feature-owned protected slices through A3 Company Brain generation/read/recovery/edit/refresh are checked. Hosted Auth/provider activation, production/recovery projects, and the first hosted recovery drill are not available.<br>
**Last updated:** September 17, 2026<br>
**Decisions:** [ADR 0001](./adr/0001-supabase-sql-migrations.md) makes Supabase SQL the sole migration authority; [ADR 0006](./adr/0006-precreated-v1-schema-baseline.md) precreates the dormant V1 relational baseline

[Database Architecture](./DATABASE_ARCHITECTURE.md) defines what is stored and which invariants must hold. This document defines exactly how to create, test, connect to, and release that database.

The reusable platform foundation and default-deny V1 table/enum skeleton are
checked independently of feature activation. Auth and Member administration own
their protected hook and commands, current-Member lookup, atomic binding,
bootstrap, guarded browser flow, editable Settings allowlist, typed
repositories, and recovery behavior. A2 owns transcript intake, grounded Role
Brain generation, immutable edit, exact-current approval, and weekly diffs. A3
owns Company Brain generation/read/recovery/edit/refresh functions and adapters.
Other
protected recruiting commands, providers, workflows, and mutations still ship
with their owning full-stack feature.

## Checked-in layout

The interleaved September 4 sending, campaign, and Role Brain
recovery migrations retain their distinct revision rows.

```text
supabase/
├── config.toml                       # local Auth, Storage, API, mail, and database configuration
├── migrations/
│   ├── 20260827114317_create_database_foundations.sql
│   ├── 20260828111059_add_staged_schema_compatibility.sql
│   ├── 20260828115502_enable_production_backups.sql
│   ├── 20260830020852_create_v1_product_schema_baseline.sql
│   ├── 20260830094041_activate_auth_member_admission.sql
│   ├── 20260830115000_manage_member_allowlist.sql
│   ├── 20260830215826_activate_candidate_pipeline_transitions.sql
│   ├── 20260830224500_add_review_evidence_and_company_facts.sql
│   ├── 20260831071531_activate_sending_infrastructure_readiness.sql
│   ├── 20260831213321_activate_company_suppression.sql
│   ├── 20260831235929_activate_company_page_reads.sql
│   ├── 20260901010242_assign_sending_inboxes_to_roles.sql
│   ├── 20260901011636_expose_inbox_assignment_to_the_loader.sql
│   ├── 20260901090000_activate_role_dashboard_reads.sql
│   ├── 20260901120000_create_role_draft.sql
│   ├── 20260901150000_add_role_jd_url_intake.sql
│   ├── 20260901180000_create_roles_with_inline_companies.sql
│   ├── 20260901205459_provider_reported_daily_cap.sql
│   ├── 20260901213257_free_inbox_local_parts.sql
│   ├── 20260902004107_role_owned_sending.sql
│   ├── 20260902043251_freeze_sent_sender_identity.sql
│   ├── 20260902120000_activate_role_brain_transcript_intake.sql
│   ├── 20260902150000_activate_role_brain_generation.sql
│   ├── 20260902170007_activate_role_brain_review.sql
│   ├── 20260902200000_activate_role_brain_weekly_diffs.sql
│   ├── 20260903000639_generalize_outbox_dispatch.sql
│   ├── 20260903022653_provider_effect_store.sql
│   ├── 20260903031043_mailbox_person_name.sql
│   ├── 20260903045345_instantly_warmup_sync.sql
│   ├── 20260903064156_instantly_provisioning.sql
│   ├── 20260903230000_activate_company_brain_generation.sql
│   ├── 20260904000000_activate_company_brain_reads.sql
│   ├── 20260904010000_activate_company_brain_recovery.sql
│   ├── 20260904020000_activate_company_brain_edits.sql
│   ├── 20260904030000_activate_company_brain_refresh.sql
│   ├── 20260904040000_add_role_sending_mailbox.sql
│   ├── 20260904050000_sending_card_commands.sql
│   ├── 20260904060000_sending_connection_summary.sql
│   ├── 20260904070000_mailbox_title.sql
│   ├── 20260904080000_launch_gate_requires_sequence.sql
│   ├── 20260904100000_campaign_sequence_persistence.sql
│   ├── 20260904110000_campaign_sequence_history.sql
│   ├── 20260904120000_campaign_client_review.sql
│   ├── 20260904130000_activate_campaign_copy_drafting.sql
│   ├── 20260904140000_campaign_redraft_feedback.sql
│   ├── 20260904150000_auto_draft_on_brain_approval.sql
│   ├── 20260904160000_sequence_link_inserts.sql
│   ├── 20260904170000_expand_role_brain_provider_failures.sql
│   ├── 20260904180000_recover_role_brain_generation.sql
│   ├── 20260904190000_add_role_brain_diff_attempt_lineage.sql
│   ├── 20260904200000_fence_role_brain_diff_workers.sql
│   ├── 20260904210000_recover_role_brain_diff_attempts.sql
│   ├── 20260904220000_enforce_company_brain_outbox_causation.sql
│   ├── 20260906070000_project_role_intake_setup.sql
│   ├── 20260907020840_member_blocked_reason.sql
│   ├── 20260907023923_publish_campaign_members.sql
│   ├── 20260907051537_launch_requires_verified_email.sql
│   ├── 20260907053807_contact_enrichment_ledger.sql
│   ├── 20260907085155_provider_connection_probe_crust.sql
│   ├── 20260907103253_heyreach_export.sql
│   ├── 20260907221500_contact_invalidation.sql
│   ├── 20260908010000_sending_policy_and_ledger.sql
│   ├── 20260908020000_provider_campaigns_and_launch_intents.sql
│   ├── 20260908020500_share_crust_capability_controls.sql
│   ├── 20260908021000_contact_enrichment_correctness.sql
│   ├── 20260908022000_campaign_sequence_audit_fixes.sql
│   ├── 20260908023000_recover_inactive_campaign_launch.sql
│   ├── 20260908024000_publish_heyreach_export_count.sql
│   ├── 20260908030000_sequence_release.sql
│   ├── 20260908040000_suppression_cascade_and_triggered_suppression.sql
│   ├── 20260908050000_webhook_intake_and_observations.sql
│   ├── 20260908060000_release_worker_recovery.sql
│   ├── 20260908061000_release_worker_settlement.sql
│   ├── 20260908062000_sending_day_authorization_runtime.sql
│   ├── 20260908063000_sending_history_runtime_ports.sql
│   ├── 20260908064000_inbound_observation_route.sql
│   ├── 20260908065000_member_sending_facets.sql
│   ├── 20260908070000_publish_member_export_lineage.sql
│   ├── 20260908071000_sending_webhook_recovery.sql
│   ├── 20260908072000_sending_provider_state_recovery.sql
├── seeds/
│   ├── 00_reference.sql              # empty until a feature owns reference data
│   └── 90_development.sql            # empty until a feature owns synthetic fixtures
├── tests/
│   ├── 00_harness.test.sql
│   ├── 01_foundations_structure.test.sql
│   ├── 02_foundations_privileges.test.sql
│   ├── ...                           # feature-owned behavioral pgTAP suites
│   ├── 20_company_brain_generation.test.sql
│   ├── 21_company_brain_reads.test.sql
│   ├── 22_company_brain_recovery.test.sql
│   ├── 23_company_brain_edits.test.sql
│   ├── 24_company_brain_refresh.test.sql
│   ├── 25_add_role_sending_mailbox.test.sql
│   ├── 26_sending_card_commands.test.sql
│   ├── 27_sending_connection_summary.test.sql
│   ├── 28_mailbox_title.test.sql
│   ├── 29_launch_gate_requires_sequence.test.sql
│   ├── ...                           # reviewed campaign suites through 36
│   ├── 37_member_blocked_reason.test.sql
│   ├── 38_publish_campaign_members.test.sql
│   ├── 39_launch_requires_verified_email.test.sql
│   ├── 40_contact_enrichment_ledger.test.sql
│   ├── 41_provider_connection_probe_crust.test.sql
└── .gitignore                        # CLI state only; migrations/config/seeds/tests are committed
```

The Prisma projection toolchain is also checked in:

```text
packages/database/
├── package.json
├── prisma.config.ts                  # environment-free generation config, never migration config
├── prisma/schema.prisma              # dormant app table/enum projection; excludes schema_revisions
└── src/
    ├── client.ts                     # bounded web/worker Prisma factory
    ├── company-brain-generation-repository.ts # fenced Company generation adapter
    ├── company-brain-outbox-repository.ts # singleton A3 dispatch adapter
    ├── company-brain-repository.ts   # protected Company Brain/Role reads
    ├── company-brain-recovery-repository.ts # initial Start/Retry adapter
    ├── company-brain-edit-repository.ts # immutable exact-base edits
    ├── company-brain-refresh-repository.ts # due/manual refresh adapter
    ├── generated/prisma/             # generated client; always ignored and rebuilt
    ├── index.ts                       # server-only opaque runtime API
    ├── member-access-repository.ts    # protected Auth Member function adapter
    ├── member-administration-repository.ts # protected list/add/revoke adapter
    ├── schema-compatibility.ts        # compiled inclusive revision range
    └── transport-security.ts          # validated TLS PostgreSQL URL projection

scripts/database/
├── checked-migration-inventory.ts  # Git-backed checked SQL inventory
├── local-database-connection.ts     # inert local owner-role URL contract
├── local-database-state-client.ts   # pinned non-pooled pg adapter
├── local-database-state-reader.ts   # bounded read-only migration snapshot
├── local-supabase-diff.ts           # pure pinned diff-output contract
├── local-prisma-introspection.ts     # isolated pinned local projection reads
├── local-prisma-schema-check.ts      # credential-free temporary schema checks
├── prisma-projection.ts              # pure checked/live projection contract
├── provision-hosted-database.ts     # guarded hosted migration/login provisioning and proof
├── verify-drift.ts                   # locked migration/schema/projection proof
├── verify-migration-authority.ts     # rejects a competing Prisma DDL history
└── verify-schema-revision.ts         # checks compiled bounds against migrations

scripts/members/
└── bootstrap.ts                      # explicit owner-only first-Member command

scripts/local/
├── environment.ts                    # validated ignored local environment projections
├── health.ts                         # local login provisioning and read-only runtime checks
├── setup.ts                          # one-command local reset/provision/bootstrap
└── verify-auth-member-access.ts      # real bind/final-Member races and revocation proof

scripts/backup/
├── classification.ts                 # exact database/Storage coverage gate
├── provision-database-login.ts       # production-only backup login provisioning/proof
├── create-production-backup.ts       # classified PostgreSQL/Storage capture
├── download-production-backup.ts     # exact retained S3-version download
├── manifest.ts                       # strict versioned bundle/sidecar and checksum verification
├── publish-production-backup.ts      # encrypted S3 publication and complete round trip
├── restore-production-backup-hosted.ts # guarded recovery-project database drill
└── verify-production-backup-recovery.ts # isolated local database verification
```

The checked staging and production workflows compose hosted provisioning into
their release sequence. Feature-owned repositories and SQL wrappers live beside
their feature when it is implemented.

```text
scripts/database/
└── snapshot-previous-release.ts
```

The repository-pinned `supabase` CLI, Prisma CLI/client, `@prisma/adapter-pg`, and `pg` packages are the only supported database tool versions. They are installed through pnpm and resolved from `pnpm-lock.yaml`; CI does not download `latest` binaries.

## Migration authority and workflow

Durable DDL—including tables, enums, schemas, extensions, non-login group roles,
grants, RLS, functions, triggers, Auth hooks, Storage policies, and indexes—lives
in ordered `supabase/migrations/*.sql` files. Environment-specific,
credential-bearing `LOGIN` roles and their per-environment defaults are the one
provisioning exception: they live outside migrations and seeds so credentials
never enter migration history.

Create a migration from the repository root:

```sh
pnpm db:migration:new -- create_platform_schemas
```

The wrapper validates the snake-case name and runs the pinned equivalent of `supabase migration new`. Edit the generated SQL, then run:

```sh
pnpm db:reset
pnpm db:test
pnpm db:drift
pnpm db:generate
pnpm typecheck
```

Rules:

1. Migrations are forward-only and immutable after reaching staging. Fix a released mistake with another migration.
2. A migration is transactional unless PostgreSQL forbids the operation. A non-transactional migration is isolated, documented, and has a resumable verification query.
3. Set conservative `lock_timeout` and `statement_timeout` inside potentially blocking migrations.
4. Use expand/backfill/contract. Large backfills run as resumable jobs after an additive migration, not as an unbounded release transaction.
5. Never use the Supabase Table Editor/SQL Editor for undocumented changes. Never run Prisma migration commands; run Supabase `db push` only through the checked hosted provisioner or release workflow.
6. `supabase db reset` is local-only. `--linked` reset is prohibited by release scripts and production runbooks.

`pnpm lint:migration-authority` enforces the static single-authority boundary
without Docker. It rejects Prisma migration directories/lock files, literal
Prisma database commands in recognized execution configuration, and
immutable, statically resolved Prisma `migrate`, `db push`, `db execute`,
`db seed`, or `db pull` arguments passed through recognized ESM/CommonJS Node
and Execa imports or explicit Bun and Deno process APIs.
The only exception is the exact non-force callsite in
`scripts/database/local-prisma-introspection.ts`. The system-bound local runtime
invokes it twice from separate private schemas seeded from the exact checked
schema; the command accepts no database URL argument and never overwrites the
checked file. The authority gate pins the complete reviewed source fingerprint,
so changing any URL validation, CLI provenance, workspace, environment, bound,
or control-flow behavior requires an explicit exception review. The drift
command composes that runtime with the pure projection verifier.

The protected Supabase `db diff` runtime returns JSON only. Its pure output
contract accepts the pinned `pg-delta` engine, the exact ordered `app` and
`private` schema scope, and an empty diff; malformed, unsuccessful, or nonempty
results fail with fixed messages that never replay SQL. `pnpm db:drift`
composes this check with migration-state and Prisma-projection verification
while one local lifecycle lock remains held.

The checked migration adapter reads working-tree SQL only after proving that
the command root is the exact repository root and that every strictly parsed
migration path is Git-tracked and not ignored. Git runs without a shell, with
bounded execution and output, and without ambient `GIT_*` routing or config
selectors. The adapter is read-only and does not acquire the Supabase lifecycle
lock, inspect Docker, or connect to PostgreSQL; the drift composer owns
those checks and rereads the inventory before reporting success.

The local database verification URL is derived without invoking Supabase
`status`, inspecting Docker environment values, or reading ambient variables.
It describes the pinned loopback owner-role connection but does not prove which
process owns that port. Drift tooling may consume it only under the shared
lifecycle lock after the exact worktree-derived topology is verified ready,
must reverify both identity and topology before reporting success, and never
prints the credential-bearing value.

The local migration-state adapter constructs exactly one pure-JavaScript
`pg.Client`, never a pool, and performs no network access during construction.
It accepts only the canonical local connection, passes the driver explicit
loopback credentials and startup settings through a null-prototype frozen
configuration, disables SSL, empties `search_path`, and bounds connection and
query execution. Raw driver results cross a callback boundary before they are
reduced to the state reader's three-field result contract; driver failures are
replaced with one fixed credential-free error. The system constructor also
fails closed if the module-captured `Object.prototype` parent, extensibility,
own keys, or descriptors change before credentials reach the pinned driver.
This is a targeted guard for the dedicated CLI's trusted, repository-pinned
module graph, not arbitrary in-process isolation. Creating this adapter is
still not ownership proof. Only the drift composer may connect it while
holding the shared lifecycle lock after an exact `ready` topology check, and
that composer must recheck identity and topology before success.

Every migration that creates Provena-owned objects assumes the non-login owner,
uses fully qualified names, records its filename timestamp, and restores the
direct connection role before the CLI writes migration history:

```sql
begin;
set role provena_migrator;
set search_path = '';

-- Fully qualified DDL and explicit grants belong here.

insert into app.schema_revisions (
  revision,
  minimum_runtime_revision
)
values (
  'YYYYMMDDHHMMSS',
  '<current-effective-floor-for-an-additive-migration>'
);

reset search_path;
reset role;
commit;
```

Platform administration that cannot run as `provena_migrator`, such as enabling
a reviewed extension, stays narrowly isolated before `SET ROLE` in the same
migration.

An empty `search_path` makes qualification mandatory, and qualifying the wrong
thing fails only when the SQL executes. `least` and `greatest` are expressions
rather than catalog functions, so `pg_catalog.least(...)` does not resolve and
the migration fails on first apply; `boolean`, `integer`, `smallint`, `bigint`
and `decimal` are SQL aliases rather than catalog type names, so
`::pg_catalog.boolean` fails on first call. Both read as correctly-qualified
neighbours. `pnpm lint:pg-catalog-names` needs no database and enforces the
general form instead of a list of traps: every `pg_catalog.<name>` in
`supabase/migrations` and `packages/database/src` must appear in
`scripts/database/proven-pg-catalog-names.ts`, whose entries were seeded from
references that have actually run. A deliberate addition is a one-line edit to
that file, made after confirming the name resolves against a running database.

The floor is never implicit: additive migrations retain the current effective
floor. A contract migration uses its own reviewed revision only through the
separate contract-release process; never lower a recorded floor to make a
rollback appear healthy.

The [empty staging upgrade](../infrastructure/vercel/README.md#empty-staging-contract-upgrade)
implements the specific September 6 worker-contract transition for an unused,
closed staging target. It preserves migration history and requires forward
recovery. Staging fixture tests belong to the exact-SHA Database CI run; hosted
provisioning retains schema, history, runtime-role and connection verification.

The separately reviewed
[non-empty staging contract bridge](../infrastructure/vercel/README.md#non-empty-staging-contract-bridge)
preserves the populated September 14 staging project. Its provisioner flags
accept only the exact recorded source and target head/floor pair, skip the
empty-row assertion, remain staging-only, and run only while the canonical apps
are held by the recorded database-independent artifacts. This is not permission
to reset data, lower a floor, or bypass production compatibility.

## Local `config.toml` and seeds

Initialize once with the pinned CLI and commit the resulting `supabase/config.toml`. Configure:

- local API `54321`, PostgreSQL `54322`, Studio `54323`, Inbucket `54324`;
- the same PostgreSQL major as hosted projects;
- `app` excluded from API exposed schemas and `private` never exposed;
- seed paths in deterministic order: `./seeds/00_reference.sql`, then `./seeds/90_development.sql`.

The repository enables local Auth and Storage services. Local Auth registers the
checked Before User Created hook while configuring no Google provider or durable
seeded Auth user. Its email setting is enabled only so Playwright can obtain a
password grant for an owner-SQL-created synthetic user; a public-key HTTP probe
proves that random password signup is denied by the mandatory Google-only hook
and leaves no matching Auth user or identity. The transcript-intake migration
creates the private `intake-transcripts` bucket and active-Member/Role-scoped
object policies. Hosted provider configuration and future Storage buckets and
policies remain with their owning activation or feature slice.

Commit the order explicitly:

```toml
[db.seed]
enabled = true
sql_paths = ["./seeds/00_reference.sql", "./seeds/90_development.sql"]
```

Both seed files remain intentionally empty in the infrastructure baseline. A
feature may add deterministic synthetic records that it owns; production is
never seeded, and staging fixtures may not contain production exports.

## Schema revision contract

The first migration creates `app.schema_revisions`:

| Column                     | Rule                                                        |
| -------------------------- | ----------------------------------------------------------- |
| `revision`                 | physical migration timestamp; primary key                   |
| `minimum_runtime_revision` | oldest application revision retained by this database shape |
| `applied_at`               | database clock                                              |
| `release_sha`              | nullable in local/CI; set by release workflow               |

Every migration appends its timestamp and an explicit compatibility floor in
the same transaction as its DDL. `private.current_schema_state()` returns the
physical head and the effective floor (the maximum recorded floor) through a
security-definer function. The legacy `private.current_schema_revision()`
returns only that effective floor so the foundation deployment remains ready
after the additive compatibility migration.

Two constraints bind what a migration may record, and neither follows from that
`max()` read. The stored `minimum_runtime_revision` values, ordered by
`revision`, may never decrease: `01_foundations_structure.test.sql` asserts it
directly, because reading the effective floor as a maximum is precisely what
would otherwise conceal a backwards step. The column is also a foreign key onto
an applied `revision`, so a migration cannot name one that has not merged.

Together these decide the value at merge time rather than at authoring time. A
migration authored against a base lacking its predecessor must record the floor
current in that base, since naming the predecessor's revision would leave the
foreign key dangling; once that predecessor merges ahead of it, the same value
steps the floor backwards and the migration must record the highest applied
floor instead. Re-derive it whenever the branch's base changes.

The checked compatibility module compiles the database floor/head plus explicit
deployable floors:

```ts
export const MINIMUM_RUNTIME_SCHEMA_REVISION = "<database-compatibility-floor>";
export const MAX_SCHEMA_REVISION = "<newest-tested-migration>";
export const WEB_MIN_SCHEMA_REVISION = "<oldest-web-migration>";
export const WORKER_MIN_SCHEMA_REVISION = "<oldest-worker-migration>";
```

`MIN_SCHEMA_REVISION` remains the oldest common application baseline used by
schema/release tooling. Each runtime is ready only when its own window
`[WEB_MIN_SCHEMA_REVISION, MAX_SCHEMA_REVISION]` or
`[WORKER_MIN_SCHEMA_REVISION, MAX_SCHEMA_REVISION]` overlaps the database window
`[minimum_runtime_revision, current_revision]`. The release workflow still
requires the exact checked head and floor after `db push`; runtime overlap does
not weaken release verification.

The combined checked head is `20260929000000`. The worker and web runtime
minimums, and the database compatibility floor, are all `20260929000000`,
because the S5a (PRO-303) lineage revision drops and recreates
`claim_sourcing_run_page` (a new trailing `pool_as_of_date` output column;
`RETURNS TABLE` shape changes cannot use `CREATE OR REPLACE`) and
`load_sourcing_workspace` (`latest_run_json` gains lineage keys --
`lineageKind`, `parentRunId`, `lineageScanPoolAsOfDate`,
`lineageScanVersionId`, `resultMatchCount`, `resultNearMissCount`,
`recheckedCount`, `notRecheckedCount`, `findMore` -- inside its existing
JSONB payload, which needed no shape change and so stayed a plain
`CREATE OR REPLACE`) -- the worker and web repository adapters' own
`hasExactKeys`-style checks refuse a row shaped for the wrong build, so an
older build reading either result fails readiness rather than silently
misreading it. `request_sourcing_run` gains a 13-arg overload
(`parentRunId`/`poolAsOfDateUtc`) the web adapter calls unconditionally, and
`complete_sourcing_run`'s existing 6-arg door, `load_unfinished_candidate_
review_runs` and `approve/reject/skip_reviewed_candidate` are patched in
place (carried-row sync, lineage-tip filtering, `run_superseded`) without a
shape change. Before that, the combined checked head was `20260928010000`,
because the S4 (PRO-304) questions/estimate revision (`20260928000000`) drops
and recreates `claim_sourcing_chat_turn` (new `answersJson`/
`baseVersionEstimated` columns) and `load_sourcing_workspace` (each turn gains
`questions`/`answers`/`estimate`, plus a new top-level `latestEstimateJson`
key) -- both adapters' own `hasExactKeys` checks refuse an older or newer
shape they cannot describe, so an older build reading either result fails
readiness rather than silently misreading it. `request_sourcing_chat_turn`
and `complete_sourcing_chat_turn` also gain new overloads (answering a
question bundle; persisting `questions`/`estimate`) the web and worker
adapters call unconditionally. The prompt-v11 revision (`20260928010000`,
same PRO-304) is additive to the prompt row alone and does not move the
floor further, but every S4 door's `schema_version` literal already moved
4 -> 5 in the questions/estimate revision, so the combined head still lands
there. Before that, the combined checked head was `20260927140000`, because
the scan credit-cap/visibility revision (S3 follow-up, PRO-302) widens
`load_sourcing_workspace`'s `latest_run_json` with a new `companyCreditsUsedMilli`
key -- the web repository adapter's `hasExactKeys` check refuses any row with
an unexpected key, so an older build reading a row carrying that new key fails
readiness rather than silently dropping it. `claim_sourcing_run_page`'s
credit-cap comparison is widened in the same migration to include
`company_credits_used_milli` alongside the people-search total, but that
change is worker-internal and does not by itself require a floor bump; the
floor moves because of the `load_sourcing_workspace` key. Before that, the
combined checked head was `20260927130000`, because the prompt-v10 revision
(S3, PRO-302) bumps `claim_sourcing_chat_turn`'s own returned `schema_version`
from 3 to 4 for the definitions envelope, patching `request_sourcing_chat_turn`
and `complete_sourcing_chat_turn` in place the same way -- the worker's own
repository adapter refuses any other value, so an older build reading a
schema_version-4 claim, or a newer build reading a schema_version-3 one, fails
readiness rather than misparsing the envelope. Before that, the combined
checked head was `20260927120000`,
because the company-facts revision (S3, PRO-302) adds `app.company_facts` /
`app.company_headcount_history` / `app.company_funding_rounds`, five
worker-only doors, a widened Crust pacing gate endpoint set, a
`company_credits_used_milli` column on `app.sourcing_run_pages` and
`app.sourcing_runs`, and widens `candidate_evaluations_kind_check` to accept
checklist evidence `schemaVersion` 1 or 2 -- `evaluateSourcingChecklist`
(`@provena/application`) always writes v2 now, so an older build's narrower
check would refuse every checklist run, not only one using an
`employer_definition` requirement. Before that, the combined checked head was
`20260926120000`, because the checklist-bands revision (S1, PRO-300) reshapes
`claim_sourcing_chat_turn`'s own return shape (a new `reasoning_effort`
column and `schema_version` 3) and `load_sourcing_run_results_filtered_page`'s
row and run keys (`band`, `checklistEvidence`, `displayedScore`, `kind`,
`matchCount`, `nearMissCount`, `hiddenCount`) -- the worker's and web's own
repository adapters always call the widened forms, so an older build of
either fails readiness rather than misreading the new shapes. The
`20260923200000` migration changes the lasting weekday sending window to
09:00–20:00 Toronto time, stored as 08:00–19:00 America/Chicago, only after
scoped calendar restoration and active sending authority have cleared. The local QA calendar and its grant remain
private operator data and are not carried to staging.
It also raises the recorded compatibility floors for eight interleaved
Candidate Review, Slack and Sending revisions after the independent branches merged;
their migration files and application data remain unchanged.
The `20260923120000` Slack submission delivery recovery revision remains in
that ordered migration ledger and its runtime stays behind the default-off gate.
The `20260923140000` Slack decision and thread revision follows it without
raising the database compatibility floor.

SLK-03's `20260923010000` Slack schema is included in this combined ledger.
Its runtime remains separately gated for a later Slack release.

The earlier candidate-review checkpoint had maximum and web minimum
`20260922004517`; its worker minimum and database compatibility floor were
`20260920150000`. The four review migrations add protected reads
(`20260921164625`), approval (`20260921200113`), rejection with feedback
(`20260921221332`) and Skip/resume (`20260922004517`) in that order. Apply
them before deploying the web build that requires their commands. The final
migration retains the earlier five-argument queue read as a wrapper, while
the current web uses its pass-aware overload.

Review rollback may remove the UI but must preserve review actions, feedback,
state events, replay receipts, snapshots and publication history. Do not delete
decisions or reset dispositions to make an older interface appear unchanged.
Check the selected rollback build's compatibility window and its support for
v3 profile snapshots; schema overlap alone does not prove profile-reader
compatibility. The [Approval Flow acceptance plan](plans/pro-271-approval-flow-acceptance.md)
records the rollout and verification boundary. Hosted execution remains a
separate operator action.

F13's (PRO-263) `sourcing_profile_judgement` revision established an earlier
worker/database floor: it widens `complete_sourcing_run`'s return outcome set (a new
`evaluating` value) and reshapes `load_sourcing_run_results_page`
(`judgementCriteriaCount`, `tier`, `rankingReason`, `fullyScored`), both doors
either runtime calling the older shape would misread, so it raises the floor
to itself rather than to the revision it replaces. Before F13, the checked
maximum and both runtime minimums were `20260920140000`, F12's `web_search`
revision; the database compatibility floor was `20260920130000`, F11's
`find_companies` revision. The four sourcing chat tool revisions
`20260920110000` (F9 `preview_people`), `20260920120000` (F10
`explore_values`), `20260920130000` (F11 `find_companies`) and `20260920140000`
(F12 `web_search`) were authored against a base that lacked the scoped Sending
acceptance revision and were re-minted above it when that base merged ahead of
them, so the first of them records the floor `20260920010000` current in the
merged base rather than the resolve-tool floor it inherited. Each reshapes a
door both runtimes call -- the progress and completion writers and
`load_sourcing_workspace`'s projection -- so each carries both windows forward
to itself and raises the stored floor to the revision it replaces.

The additive existing-campaign adoption revision `20260921010000` adds two
append-only, default-deny ledgers: `scoped_sending_adoption_checks` retains the
operator, exact scope hash, immutable provider snapshot and at-most-sixty-second
lease; `scoped_sending_adoption_receipts` associates one verified observation
with one granted scope. Both are included in the backup projection. Only the
release operator can prepare/finalize adoption, bind an absent workspace after a
truthful current-workspace read, or consume/report the shared history budget.
The ordinary grant door still refuses an existing mapping. Adoption requires a
paused, never-sent campaign with its original confirmed create receipt, no
unresolved dispatch and complete empty provider inventories. It preserves that
receipt rather than fabricating prior scoped admission. Existing web and worker
minimums and the database floor remain `20260920150000`; only the compatible
maximum advances. No running runtime depends on the new operator doors.

The additive follow-up `20260921020000` narrows workspace bootstrap's unresolved
effect check to the adopted campaign. Processing effects proven by exact
canonical effect keys and durable transition, release-batch or enrollment-control
relations to belong to another campaign remain unchanged and do not block this
identity write. A missing or ambiguous owner, an effect owned by the target, or
an unsettled target control still refuses bootstrap. The global checks for
existing grants, release authorizations and capability evidence remain in place.
This migration adds no tables and retains every runtime minimum and database
floor; it neither settles historical liabilities nor grants sending permission.

The additive calendar revision `20260921030000` adds three append-only backup
tables: `scoped_sending_calendar_checks`, `scoped_sending_calendar_amendments`
and `scoped_sending_calendar_restorations`. One short-lived, freshly observed
pre-dispatch check can amend an existing grant's three calendar dates to
`Asia/Tokyo` without changing its recipients, copy, generation, daily ceilings
or lifetime liability. The original grant and days remain immutable; the
canonical authority read projects the amendment's policy, windows and earlier
expiry. Separate `calendar_close` obligations preserve the original stops while
adding cleanup at the amended closes. The global policy changes only its timezone
and audit metadata. The worker's expiry recovery restores the prior timezone
only while the policy still exactly matches the recorded temporary state; a
conflict preserves intervening edits and does not prevent independent stop
recovery. Restoration never reopens the original grant's later window. Runtime
minimums and the database floor remain `20260920150000`.

The additive work-discovery correction `20260921040000` retains explicit outbox
identity for launch/join and resolves ordinary provider commands through their
canonical aggregate and event envelope. Normal Resume can therefore be discovered
when its transition has no direct outbox pointer. Missing, mismatched or ambiguous
canonical events remain unavailable. Positive work still requires current scoped
authority and generation; pause/halt cleanup stays independently discoverable.
The updated worker decoder accepts all seven supported transition kinds. Older
four-kind decoders refuse the expanded result, so this correction requires the
matching worker for functional rollout; retaining the existing compatibility
floors does not establish hosted readiness. No tables or backup classes change.

The day-planning correction `20260921050000` caps a new scoped mailbox ledger
by the grant's approved daily ceiling. It also records a guarded decrease of an
unused oversized ledger in the append-only, backup-classified
`scoped_sending_day_planning_repairs` table. A proven undispatched day intent can
be superseded and replaced without erasing its history. The day-intent partial
unique index excludes superseded rows, and canonical lookups exclude them too.
The application model applies the same scoped ceiling before comparing its
plan with the database ledger. This repairs planning mismatches without raising
the approved daily or lifetime liability, changing recipients, or treating an
ambiguous provider effect as undispatched. Compatibility minimums remain
`20260920150000`; use the matching worker model with this database correction.

The Completed-state correction `20260921060000` preserves normalized active
state for an automatically completed provider campaign only when it was already
live, remains desired-active at the current observed generation, and has a
current confirmed sending window with no configuration drift. This permits the
ordinary bounded release path to add leads after an empty campaign auto-completes;
it does not issue another activation or treat every Completed campaign as active.
Other Completed observations remain stopped. A desired-paused Completed campaign
still requires stop handling. The correction adds no tables or backup classes,
and all compatibility minimums remain `20260920150000`.

The redundant-activation correction `20260921070000` lets ordinary day
completion retire an untouched queued activation only when an earlier confirmed
activation already proves the exact current campaign, generation, copy, policy,
allowance and sending day. The current observed campaign and confirmed window
must still match. Any claim, dispatch, effect, settlement receipt or earlier
unsettled control prevents retirement. The original request becomes abandoned,
its settlement fields remain null, and an audit records the proving activation.
This neither manufactures a provider receipt nor permits retrying ambiguous
work. The helper is internal-only; there are no new tables, backup classes or
compatibility minimums.

The follow-up `20260921080000` retains every historical settlement receipt while
allowing that same retirement when all receipts prove exactly
`not_dispatched` resolution and reason, `evidence_only` projection, and a null
external ID. The original blanket receipt refusal correctly blocked this
known-safe retry history. A single uncertain, positive, rejected or malformed
receipt still prevents retirement, as does any remaining provider effect. All
other exact-current and confirmed-predecessor checks remain unchanged. This
changes no tables, ACLs, backup classes or compatibility minimums.

The Triage visibility amendment `20260921095000` applies one internal latest-reply
predicate to inbox rows, tab counts and the navigation badge. Unlabelled replies
awaiting intake or queued/running classification are hidden until a label or
controlled recovery state exists. Existing labels, Unmatched replies and
failed/not-enabled/awaiting-content states remain visible. No classification
work, records, direct thread access or member authorization is changed. The
migration adds no tables and preserves all runtime minimums at `20260920150000`.

The scoped Sending acceptance revision `20260920010000` adds ten immutable,
default-deny scope, binding, admission and stop-obligation tables, all included
in the backup classification. It follows the merged Sourcing and Triage
migrations rather than rewriting their history. Its protected commands require a
compatible worker and its floor requires a maintenance cutover of both serving
apps. The
sourcing run execution revision `20260918222914` is where both runtimes first
depended on one bounded run: the web runtime calls
`private.request_sourcing_run` and `private.load_sourcing_run_results_page`, and
the worker calls the run's claim, chunk, complete, fail and dead-letter
commands. F8's resolve-tool revision `20260919130000` carried both windows
forward to itself and raised the stored floor to `20260919120000`, the revision
it replaces: it adds the two worker-only lookup doors and recreates
`load_sourcing_workspace` for the `progressDetail` projection the web runtime
reads. The shared history budget revision `20260918160000` added
protected Triage admission/cooldown commands, and `20260918180000` bounds the
connection-wide cooldown at a one-hour horizon and replaces the Triage
admission's worker-supplied deadline with the budget still left, which the
database turns into a deadline against its own clock. Both require new builds of
both deployables: an older enabled Triage worker bypasses the shared endpoint
quota, and the retired admission signature is dropped. The reply-send recovery
revision `20260918190000` moves no floor further: it removes no door an older
build calls, because the due listing keeps performing the same per-send expiry
and operator-task maintenance it did before, and the new gate-free sweep is an
addition only a newer worker calls. The ambiguity-dwell revision
`20260919150000` moves no window and no floor either, and so restates the floor
`20260919120000` it inherits. It widens
one check constraint with a code only its own new sweep writes and adds that
sweep. An older worker calls neither and behaves exactly as it does today, and
because the code exists only where a worker built from this revision runs, and
the release contract promotes both deployables from one commit, no older web
build can meet it. The floor fails old builds' readiness and ordinary release
compatibility checks; it does not intercept Inngest requests or stop existing
work. Before migrating an enabled environment, disable replies, exclude old
invocation endpoints and drain or stop old workers through a reviewed
maintenance cutover. Keep replies off while applying the migration and
promoting compatible worker/web builds, then verify canonical readiness and
Inngest routing before enabling. The normal additive rollout cannot bridge this
raised floor automatically; see the deployment contract
[under Rollback](ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md#rollback). The earlier Strategy and Sourcing removal also raised
the floor because it dropped tables and functions older runtimes referenced. The Sourcing workspace read and strategy edit, the sourcing chat
turn, Triage, reply stop cascade and unmatched-reply Role revisions are additive
and do not move the floor. The web runtime calls
`private.load_sourcing_workspace`, `private.save_sourcing_strategy_edit` and
`private.request_sourcing_chat_turn`, and the worker calls the chat turn's
claim/complete/fail/dead-letter doors. The sourcing chat agent revision drops and
recreates the claim and completion doors with wider signatures, which an older
runtime could not call, but every revision up to it sits below the web and worker
minimums the Triage hardening already requires, so those move neither. The
sourcing strategy approval revision does raise the web minimum, because
`private.set_sourcing_strategy_approval` is new and
`private.load_sourcing_workspace` is dropped and recreated to also report who
approved which version and whether a search is active; the worker calls neither,
so its minimum stays put. The
Triage decisions and submission revision raises only the web minimum, because
only the web reads the widened Triage thread document, and the Triage outcome on
Members rows does the same for that facet. The Triage reply send revision raises
both deployable minimums: the web reads the thread's reply-send facts, and the
reply-send worker claims, records, settles and lists the sends due through
commands that revision adds, so an ordered rollout applies the migration,
deploys the worker, then deploys the web. The reply classification and
submission note prompt activations change a lifecycle timestamp only and move
no minimum. The reply sender address revision raises only the web minimum again,
because it adds one key inside the reply-send facts the web already reads and a
second address arm to the sent reply in the thread's history. The Triage
pre-staging hardening revision raises both deployable minimums again: the web's
exact reader of the thread document needs the reply-send facts' new
`recipientSuppressed` key, and the worker's exact reader of a claim refusal
needs `thread_closed`. The stored floor still does not move. The enrollment
control read-back millisecond revision rewrites one settlement function body
without moving a table, signature or grant, so it moves no minimum either. The
Sending evidence repair returns false for an unobserved generation, restoring the
existing protected read contract without moving any minimum. The late
reply content revision raised the
worker minimum, because the worker calls the command it adds, and not the floor,
because both reply writers keep their signatures and an older worker reads the
newer database unchanged. The email-history budget revision advanced the floor
because older workers lack its mandatory durable
admission and could bypass the shared limit. It requires a coordinated runtime
upgrade and is not eligible for the ordinary additive hosted rollout. The checked
source does not update an operator or hosted database by itself; hosted release
still requires the exact checked head and floor.
Role
Brain diff claims, completion, and failure still require a stored UUID fence and
fixed 120-second lease.
The worker-fencing revision still revokes prior unfenced Role Brain diff signatures,
so pause A2 diff work during a schema/runtime rollout or rollback.

The earlier SND-15 revision `20260908063000` retains its fair history candidate
read and fenced webhook state persistence, following the SND-07 durable
sending-day authorization runner and M12 webhook intake, observations,
provisional enrollment conversation, and reply handoff.
These are repository compatibility declarations, not evidence that a migration
was applied to a hosted project.

The first window-aware runtime starts at the compatibility-protocol migration,
because that migration creates `current_schema_state()`. The immutable legacy
foundation deployment bridges the transition through
`current_schema_revision()`; new code does not claim it can start against a
database that lacks the state function it calls.

`pnpm lint:schema-compatibility` verifies that the maximum is the newest
checked migration, that the common/runtime minima and database floor are present,
and that every window is ordered. This static check needs neither Docker nor
database credentials.

An additive migration retains the current floor. The hosted preflight permits
an empty bootstrap database, the legacy foundation state, or an already-current
compatible state, and otherwise stops before SSL or migration mutation. A
contract/drop migration advances the floor only in a later protected release
after the serving applications and queued work no longer require the old
shape; contract-release automation is intentionally not part of this
infrastructure capability.

## Runtime roles and logins

Migrations create privilege-group roles with `NOLOGIN`:

| Group role         | Purpose                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| `provena_web`      | server-side web database connection; feature migrations grant its exact surface                      |
| `provena_worker`   | background-worker database connection; feature migrations grant its exact surface                    |
| `provena_migrator` | non-login owner for Provena schemas and objects; assumed only by reviewed migrations                 |
| `provena_backup`   | read-only backup connection; exported tables require explicit grants, classification, and RLS policy |

Provisioning grants exactly one group role to each `LOGIN` role. Local uses
stable web/worker login names and the committed `fake-local-only` password:

- `provena_web_login` -> `provena_web`
- `provena_worker_login` -> `provena_worker`

`pnpm local:setup` creates or normalizes the two local login roles outside
migrations and seeds. It refuses elevated pre-existing logins or unexpected
memberships, grants only the matching group with PostgreSQL 17's explicit
`ADMIN FALSE, INHERIT TRUE, SET FALSE` options, and applies role-level timeout
defaults: web uses 10-second statement/idle-in-transaction and 2-second lock
timeouts; worker uses 60-second statement/idle-in-transaction and the default
zero lock timeout. The follow-up `pnpm local:health` command is read-only for
Docker, PostgreSQL, and environment files and connects as both logins to verify
the exact schema revision, non-elevated role attributes, complete effective
membership, timeouts, and denial of direct access to `app.schema_revisions`.

Hosted runtime logins use blue/green slots (`provena_web_login_blue` /
`provena_web_login_green` and `provena_worker_login_blue` /
`provena_worker_login_green`) so a password can rotate without breaking warm
instances or the rollback deployment. Passwords never appear in migrations.
`pnpm db:hosted:provision -- staging` reads generated passwords from protected
operator input and creates exactly the selected same-slot web and worker pair,
or normalizes their non-secret settings when that slot already exists, through
the owner `DIRECT_URL`. A password is assigned when its slot is created or when
an explicitly retired `NOLOGIN` slot is reactivated. Reruns preserve an active
`LOGIN` slot's existing verifier so warm Supavisor pools are not disrupted.
Credential changes retire and reuse the inactive slot rather than mutating an
active login. The command grants each login only its matching group, applies the
runtime timeout defaults, and verifies both actual pooled URLs. It refuses
elevated or unexpectedly connected pre-existing roles
and leaves the opposite slot untouched. The command does not create
`provena_migrator_login` or `provena_backup_login`; backup access remains owned
by the independent backup capability. Slot promotion, rollback-window
preservation, and retirement remain deployment/secrets work.

Supavisor may reject the first transaction-pool connection after a retired
slot receives a new verifier while it refreshes its cached validation secret.
Hosted verification primes that connection and retries exactly once, only for
PostgreSQL `28P01`; any second rejection or different failure aborts the release.

### Production backup login and classification

The backup migration adds `app.current_backup_schema_state()`, a
`SECURITY DEFINER` function that exposes only the checked head and compatibility
floor to `provena_backup`. The group still has no `private` schema usage and no
direct `SELECT` on `app.schema_revisions`. The credential-bearing login DDL and
password do not enter migrations.

After the checked migration history has been applied to the production project,
an operator provisions the credential-bearing login with the exact environment
names below. Load both URLs from the approved secret store without printing or
recording their values in shell history:

```sh
export SUPABASE_PROJECT_REF='<20-character-production-project-ref>'
export DIRECT_URL='<TLS owner direct-or-session URL on port 5432>'
export BACKUP_DATABASE_URL='<TLS provena_backup_login direct-or-session URL on port 5432>'
pnpm backup:database:provision -- production
```

The owner and backup passwords must differ. The command accepts only the
literal `production` target; creates or normalizes `provena_backup_login` with
no elevated attributes, only `provena_backup` membership, and exactly the two
concurrent connections required by the snapshot exporter and dump importer; sets
a 25-minute statement limit, a 5-second lock limit, and a 30-minute
idle-transaction limit for the bounded exported-snapshot dump;
then reconnects through `BACKUP_DATABASE_URL` to prove the role, schema state,
forbidden metadata access, and complete database-table classification. It
rejects direct or session URLs that are not port 5432, project-qualified, and
TLS-enabled.

[`production-classification.json`](../infrastructure/backups/production-classification.json)
is the exhaustive inventory for every physical `app` table and every managed
Storage bucket. A database table is `migration-recreated`, `exported`, or
`excluded`; a Storage bucket is `exported` or `excluded`. Local health, backup
login provisioning, and capture reject an unclassified `app` table; capture
also lists the live Storage buckets and requires their names to match the
checked inventory exactly, even when it is empty. An exported RLS table must
explicitly grant `SELECT` to `provena_backup` and provide that group a read-all
`SELECT` policy. The current inventory classifies `app.schema_revisions` and the
immutable prompt catalog as migration-recreated; durable product
state—including direct-edit Feedback Events—is exported. The private `intake-transcripts` bucket is
exported separately. The local recovery smoke inserts a synthetic Company, Role, and Member and a Contact Enrichment fixture, replays migrations so migration-recreated rows exist before data restore, then performs a triggers-enabled data-only restore and verifies the exact restored row counts and enrichment evidence. Later
migrations update this inventory, grants, policies, and restore rules whenever
they add or change a physical table or bucket.

### Hosted production backup recovery boundary

The manual-only [`recovery-drills.yml`](../.github/workflows/recovery-drills.yml)
targets one permanent, dedicated, no-traffic Supabase recovery project in
`us-east-1`. Its protected vars are `AWS_BACKUP_BUCKET`,
`AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION`, `AWS_RESTORE_ROLE_ARN`,
`PRODUCTION_SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`,
`SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `SUPABASE_STORAGE_S3_ENDPOINT`, and
`SUPABASE_STORAGE_S3_REGION`; its secrets are the recovery owner `DIRECT_URL`
and the recovery project's Storage S3 access-key pair. Configuration requires
three distinct project refs, a project-qualified port-5432 TLS URL, and a
project-qualified HTTPS Storage endpoint. No `SUPABASE_ACCESS_TOKEN`, production
source credential, runtime login, or other product/platform credential enters
the recovery job.

The operator supplies an exact retained backup ID and types the recovery ref.
Before mutation, the job downloads and verifies the exact S3 versions and
checks the manifest's production source ref, current checked schema head/floor,
table and Storage dispositions, and checksums.

After preflight, the pinned Supabase CLI resets the target from checked
migrations with no seeds, the job proves the clean schema/classification and
classified empty Storage baseline, zero Auth users/identities, and absence of
login-capable `provena_*` roles. Pinned PostgreSQL 17.6 then restores only the
data-only `app` archive, and the recovery project's scoped S3 credentials upload
each classified object from its verified bundle path. The job compares exact
bucket, key, byte, and ETag inventories, verifies database metadata counts and
the same isolation boundary, then deletes objects, resets, and verifies the
target again. Ordinary failures clean up; a hard cancellation requires the
runbook's manual reset escalation.

This is current-schema database-and-classified-Storage recovery evidence. It
restores neither Auth, Vault/root keys, runtime logins, project settings,
external services, nor feature-owned reconciliation; it performs no production
cutover and makes no full-RTO claim. The code is checked but not activated: no
production/recovery projects, live AWS stack, `production-recovery`
environment/values, or successful hosted run exists. See the
[recovery runbook](./OPERATIONS_RUNBOOKS.md#bring-up-hosted-backup-recovery-drills).

Migration-owned objects have an owner that runtime logins cannot inherit. Default privileges revoke from `PUBLIC`, `anon`, `authenticated`, and `service_role`, then explicitly grant the minimum runtime surface. RLS is enabled on every `app` table even though Prisma's login-role access is authorized primarily by application guards and database commands.

## Prisma query projection

`packages/database/prisma/schema.prisma` includes only queryable models/enums in `app`. It does not model or manage `auth`, `storage`, `vault`, protected functions, grants, triggers, or views that are called only through SQL wrappers.

The checked projection mirrors every queryable table and enum in the dormant V1
baseline. `app.schema_revisions` remains the sole deliberate table exclusion: it
is protected platform metadata exposed through
`private.current_schema_revision()` and `private.current_schema_state()`. A
generated model does not export a repository, grant runtime access, or make a
feature live. Validation and generation need no database credentials. Run
`pnpm db:validate`, `pnpm db:generate`, or `pnpm db:generate:check`; the last
command performs two clean generations and compares every ignored output byte.
The local drift adapter performs two read-only pulls from isolated seeds that
temporarily list `app,auth` so Prisma can observe the intentional
`app.members.auth_user_id -> auth.users.id` FK. It then proves and removes all
managed-Auth blocks plus only that inferred relation field before comparing the
app-only projection; the scalar `auth_user_id` remains modeled.

After any migration changes a queryable `app` relation:

1. reset a disposable local Supabase database;
2. run the drift script, which performs two isolated multi-schema introspections and reduces both to the app-only projection;
3. compare the normalized `app` model against the checked-in Prisma schema;
4. deliberately update `schema.prisma` when a queryable model changed;
5. run `prisma validate` and `prisma generate`; generated client output is ignored and never committed;
6. typecheck every repository and deployable.

`pnpm db:drift` must fail when SQL and the Prisma projection disagree. It also compares local applied migrations with checked-in migration files and fails on unexpected objects in Provena-owned schemas. The temporary introspection file is never copied wholesale over the reviewed schema.

At runtime, `@prisma/adapter-pg` uses:

- `DATABASE_URL` for the active web login slot through Supavisor transaction mode;
- `WORKER_DATABASE_URL` for the active worker login slot through Supavisor transaction mode;
- a small per-instance `pg.Pool` (initial maximum `3` web and `5` workflows), 10-second connection timeout, 30-second idle timeout;
- a separate readiness profile with one connection and one-second connection, query, statement, and transaction budgets;
- 10-second client query and Prisma transaction budgets for interactive work and 60 seconds for explicitly labeled worker queries;
- a 2-second lock timeout for interactive commands on direct/local connections.

`createDatabase(connectionString, { runtime })` accepts an already validated
web or worker URL from a deployable composition root; web readiness reuses the
web URL with its narrower profile. The database package does
not read environment variables or import runtime configuration. Each call owns
one lazily connected Prisma/`pg` pool and returns a server-only, opaque handle
with `checkSchemaCompatibility()` and idempotent `close()`. The package root
does not expose Prisma, a raw query API, or a process-global client. A feature
adds its typed repository and transaction contract when it activates persisted
behavior against the precreated models.

The web pool permits at most three connections and uses 10-second query and
Prisma transaction budgets. The worker pool permits at most five connections
and uses 60-second equivalents. Both profiles wait at most two seconds to
acquire a Prisma transaction and use a 10-second connection timeout plus a
30-second idle-pool timeout. Readiness creates and closes a one-connection
handle per probe with one-second connection, query, statement, transaction, and
idle-in-transaction budgets. Direct and local PostgreSQL connections also
receive matching statement and idle-in-transaction startup settings; the web
profile receives a 2-second lock setting.

Supavisor transaction mode does not preserve session-level timeout settings.
The hosted runtime-login provisioner therefore applies and verifies the same
server-side defaults with `ALTER ROLE`; the client-side query budget alone does
not cancel a query already running in PostgreSQL. See the
[Supabase timeout guidance](https://supabase.com/docs/guides/database/postgres/timeouts).

`DIRECT_URL` is release-only and is never part of a Vercel project. Connection compatibility with the pinned Prisma/pg versions is a foundation test, not a product spike.

## Feature-owned activation contracts

The baseline table shapes below are present under ADR 0006. These sections
distinguish feature-owned contracts that are now checked from targets that still
belong to future full-stack slices. Table presence alone does not authorize or
expose behavior; small shape corrections use forward Supabase SQL migrations.

### Auth and allowlist implementation

The database admission foundation, guarded browser session flow, and editable
Settings allowlist in this section are implemented.
Checked local configuration registers the hook and permits new Auth users only
so the hook can decide admission. The local email setting exists solely for the
synthetic browser fixture's password grant; public password signup is exercised
and rejected through the mandatory Google-only hook before an Auth user or
identity remains. SMS, phone, anonymous, and every non-Google product sign-in
surface remain disabled. No Google client is configured, and no hosted hook
selection or Member bootstrap has occurred.

#### Database hook

`private.before_user_created(event jsonb)` is a `SECURITY DEFINER` Supabase Before User Created hook. With an empty `search_path`, it:

1. validates the identity provider is Google;
2. requires a normalized, provider-verified email;
3. finds an active `app.members` row for that email;
4. returns an allow response or a generic denial without revealing whether an email is listed.

Only `supabase_auth_admin` can execute the hook. It receives no direct table
privileges. The same migration exposes current-Member lookup and atomic
first-login binding only to `provena_web`; API, worker, backup, and Auth roles
retain no direct Member access. pgTAP covers malformed and mixed providers,
absent/unverified/mismatched email, revoked/active/already-bound Members, exact
grants, reactivation cleanup, and search-path injection. A two-connection local
integration check proves that concurrent binds produce one winner and that
revocation removes continuing access.

The Member-management migration exposes active-only listing plus idempotent
add/reactivate and optimistic-concurrency revoke commands only to `provena_web`.
Both mutators serialize on the Member table, recheck the active actor inside the
lock, and emit status-only Audit Events only for actual changes. Reactivation
clears the departed Auth/profile binding; revocation preserves that history and
cannot remove the final active Member. A two-connection local check races two
self-revocations and proves exactly one succeeds.

#### Application flow

The checked application/domain/database packages define normalized Member email,
active-Member authorization, first-login binding, Member administration, and the
protected-function adapters. The web uses exact-pinned
`@supabase/ssr`/`supabase-js` clients; the one
Next.js `proxy.ts` verifies optimistic claims, refreshes cookies, and preserves
Supabase cache headers without querying the Member database.
`/auth/callback` validates its query, exchanges the PKCE code, and immediately
re-persists only the Supabase access/refresh tokens through `setSession()`. That
operation obtains the authoritative Auth user while excluding Google's provider
access/refresh tokens from the committed HttpOnly cookie. Cookie writes remain
deferred until the exact verified Google identity is validated and the active
Member is atomically bound; a denied or failed callback commits only proven
sign-out state and otherwise discards the exchange. Cached `requireMember()`
repeats `getUser()` plus the current active-Member check at every protected leaf.
Neither proxy nor a cookie-derived session is the authorization decision. Web
readiness requires the Member-management migration head; workflow readiness
retains its older runtime floor because it does not use these Member functions.
Settings revocation is authoritative on the next guarded request. The protected
command neither deletes Supabase Auth sessions nor calls an Auth Admin API, so
global provider-session invalidation remains outside the checked runtime grant.

The first Member is added only with:

```sh
pnpm members:bootstrap --email owner@example.com --environment staging
```

The implemented script requires an explicit environment, region, selected and
expected project refs, and a matching hosted `DIRECT_URL`. It inserts or safely
reactivates the requested normalized email only while zero active Members exist;
a rerun is idempotent only for that same sole active email, and every other
post-initialization invocation fails. Reactivation clears a departed binding,
and every successful create/reactivate/confirmation records a PII-free system
Audit Event. Production invocation requires the GitHub metadata and
`PROVENA_GITHUB_ENVIRONMENT=production` marker expected from a future protected
manual dispatch on canonical `main`; no such workflow or hosted invocation is
active. Command availability is not permission to mutate a hosted project.
Settings cannot revoke the final active Member.

Manual local Google OAuth has a separate, non-hosted convenience path. An
interactive `pnpm local:members:configure` command records exactly three
normalized operator emails per worktree in an ignored mode-`0600` file. Before
the documented local web command starts, `pnpm local:members:sync` verifies the
exact worktree-owned loopback Supabase topology and transactionally creates or
reactivates those three Members with status-only system audits. It accepts no
target, URL, or environment argument, leaves unrelated Members unchanged, and is
not called by migrations, seeds, CI, foundation tests, or Playwright. Read-only
preflights at the root test commands and inside Playwright's held local lifecycle
session block database/Auth/browser tests whenever any active Member is present,
preventing configured addresses from reaching test output or artifacts. A reset
therefore retains the test suite's empty starting state; the next development
start restores the private allowlist. This convenience neither creates Auth
users nor changes the hosted first-Member bootstrap contract.

### Protected database commands

High-risk operations use typed wrappers over schema-qualified protected functions, including:

- `private.accept_webhook_event(...)`
- `private.claim_webhook_inbox(...)` and `private.finish_webhook_inbox(...)`
- `private.claim_outbox_events(...)`, `private.mark_outbox_published(...)`, and `private.fail_outbox_event(...)`
- Company-only `private.claim_company_brain_outbox_events(...)`,
  `private.mark_company_brain_outbox_published(...)`, and
  `private.fail_company_brain_outbox_event(...)`, plus fenced Company Brain
  register/claim/heartbeat/complete/fail/dead-letter/recovery functions
- Web-only `private.load_company_identity(...)`,
  `private.load_company_brain_state(...)`, and
  `private.load_company_roles(...)`
- Web-only `private.start_company_brain_generation(...)` and
  `private.retry_company_brain_generation(...)`
- Web-only `private.edit_company_brain(...)`
- Web-only `private.load_sourcing_run_review_facets(...)`
- Web-only `private.request_company_brain_refresh(...)`
- Worker-only `private.enqueue_due_company_brain_refreshes(...)`
- `private.transition_candidacy(...)`
- `private.record_submission_decision(...)`
- `private.check_contact_safety(...)`
- `private.store_provider_secret(...)`, `private.read_provider_secret(...)`, and `private.revoke_provider_secret(...)`
- `private.current_schema_revision()`
- `private.current_schema_state()`

Functions use explicit scalar/JSON arguments validated again in SQL, fixed search paths, narrow execute grants, optimistic versions/idempotency keys, and atomic Audit/Event/Outbox writes. They return stable table-shaped results versioned by TypeScript schemas. No route issues free-form raw SQL.

The Company Brain mutation functions are worker-only and additive. They
preserve the legacy inline-Company job/input/event shape, initialize its new
metadata only from an exact matching delivered event under lock, and fence each
external attempt with a database token and lease. The schema-v2
insert/current-pointer guards enforce immutable same-Brain lineage, fixed
section coverage, and same-version machine citations. Three separate web-only
reads expose active persisted Company identity, current Brain/latest safe job
state, and exact Company-scoped Roles after rechecking the active Member pair;
they grant no direct table access or mutation. Historical schema-v1 rows remain
readable and are presented as legacy without sources. Start and retry require
the active Member/Auth pair, exact Company/lock/terminal-job state, and a unique
idempotency request; they can append only initial recovery work. The A3
dispatcher and fenced generator are registered separately from A2 in the
production workflow route, while tests inject fakes and require no provider
credential or network.
The web-only edit transaction locks the Company Brain root and current version,
checks the active Member/Auth pair plus exact version/lock operands, and accepts
only a complete five-section snapshot with current item references. It appends
one immutable schema-v2 human edit and a redacted audit. Byte-stable facts copy
their item and source lineage even within a changed list; changed prose becomes
source-free and CPL-authored. Every changed, reordered, or cleared section
requires a bounded private reason and records CPL ownership.
The idempotency record replays the original version, while no-op and stale
submissions create no history.
Refresh intent uses the nullable trigger/base/bucket columns installed with
generation. Database UTC defines the month bucket and one-calendar-month due
date. The worker sweep locks and selects at most 25 due active Brains with a
machine-owned section, no active job, and no current-bucket intent; it appends
an IDs-only job/outbox pair and makes no provider call. The active-Member
command requires exact current pointer/lock operands and permits a due request,
an exact failed/stale successor, or explicit legacy re-research. Claim reloads
ownership before creating an AI run. Completion preserves CPL/mixed sections
and their lineage, applies supported machine changes only against the captured
base, and records stale, skipped, or no-change terminal evidence without moving
the pointer.

### Vault credential boundary

Enable Supabase Vault by migration. `provider_connections.credential_secret_ref`
is opaque `text` at the table boundary; the current Vault adapter may use a UUID
reference, but no product table or provider adapter assumes that format and no FK
targets the extension-owned schema.

- Creation/replacement: a protected function receives a secret only from a verified setup flow, writes/replaces it through Vault, stores the opaque reference, and returns no plaintext.
- Read: a provider-specific function accepts connection ID and declared purpose, verifies the caller role owns that provider path, records a redacted Audit Event, and returns the secret only to that authorized caller for immediate in-memory use. The caller never persists, caches, or logs the plaintext.
- Revocation: mark the Provider Connection revoked first, remove the Vault secret second, and enqueue reconciliation/cleanup.
- Rotation: create replacement, validate it, atomically swap the reference, then delete the old secret.

Ordinary runtime roles cannot `SELECT` `vault.decrypted_secrets`, enumerate Vault metadata, or retrieve a credential for an unrelated provider. The narrow web Slack accessor is limited to the single configured Slack installation and only from verified Slack-interaction code.

Local and pull-request tests use deterministic fake tokens in local Vault. Never place real tokens in seeds or fixtures.

Supabase documents Vault as Public Alpha, so live-token use has a hard production gate: in staging, prove extension availability, access-function behavior, backup/restore into a separate project, and the root/encryption-key recovery path with Supabase support. If decrypted secrets cannot be recovered predictably or the feature's support/SLA is unacceptable, do not store production tokens there. Supersede ADR 0003 and implement AWS Secrets Manager behind the same opaque `credential_secret_ref`/credential-store port; no product table or provider adapter may assume a Vault UUID format.

### Storage implementation

The transcript and M6 migrations create the two private buckets below. Imports
and integration-artifacts remain reserved target contracts:

| Bucket                  | Path convention                                         | Initial limits                                                       |
| ----------------------- | ------------------------------------------------------- | -------------------------------------------------------------------- |
| `intake-transcripts`    | `<company_id>/<role_id>/<artifact_id>/transcript.<ext>` | 900,000 bytes; `.txt`, `.md`, or `.vtt` with matching text MIME only |
| `heyreach-exports`      | `<company_id>/<role_id>/<artifact_id>/heyreach-v1.csv`  | 5 MiB; `text/csv`, insert-only immutable objects                     |
| `imports`               | `<company_id>/<import_id>/<sanitized_name>`             | 10 MiB; CSV/plain text only                                          |
| `integration-artifacts` | `<provider>/<company_id>/<artifact_id>/<name>`          | 20 MiB; generated CSV/JSON/text artifacts only                       |

The live `intake-transcripts` policies call a fixed security-definer active-Member/Role ownership check and authenticated browser uploads use user-scoped Storage calls. The server validates filename, size, MIME, UTF-8, parse safety, and checksum before upload; the protected database command then commits `file_artifacts`, `intake_transcripts`, and `transcript_lines` atomically. If the metadata command fails, the server attempts to delete the uploaded object. A later reconciliation job remains responsible for objects left by interrupted cleanup. The imports and integration-artifacts bucket rows remain uncreated.

pgTAP and authenticated browser tests prove the transcript path is scoped to an
active Member and matching Role/Company, invalid paths and metadata fail closed,
and accepted VTT bytes round-trip through private Storage without becoming
publicly enumerable.

M6's `heyreach-exports` bucket has only authenticated INSERT and SELECT policies.
Each policy supplies `auth.uid()` as the `p_auth_user_id` argument to
`private.authorize_heyreach_export_object(uuid,text,text)`, which binds that
subject to an active Member and the exact Company/Role/artifact path. As in
`authorize_intake_transcript_object`, the function does not re-derive the subject
in-body: it is `security definer` owned by `provena_migrator`, which holds no
`auth` schema usage, and the policies are its only reachable callers because
`authenticated` has EXECUTE but no usage on schema `private`. INSERT can precede
metadata commit on a fresh path while the Role/Company/campaign permits a new
export. SELECT requires an immutable committed same-Role artifact; archived
committed history remains readable. There is no UPDATE/DELETE policy, signed
URL, orphan download, overwrite or cleanup. The SSR adapter checks actual bytes
against the committed size and SHA-256, cancelling reads past the bounded size.
Both bucket bytes and exported metadata are included in backup classification.

M6 exact function catalogue (all owned by `provena_migrator`, empty search path):

| Signature in `private`                                                               | Runtime EXECUTE                   |
| ------------------------------------------------------------------------------------ | --------------------------------- |
| `load_heyreach_export_replay(uuid,uuid,uuid,jsonb,uuid)`                             | `provena_web`                     |
| `load_heyreach_export_candidates(uuid,uuid,uuid,jsonb)`                              | `provena_web`                     |
| `create_heyreach_export(uuid,uuid,uuid,jsonb,jsonb,uuid,text,text,bigint,uuid,uuid)` | `provena_web`                     |
| `load_heyreach_export_download(uuid,uuid,uuid,uuid)`                                 | `provena_web`                     |
| `load_heyreach_exports(uuid,uuid,uuid)`                                              | `provena_web`                     |
| `authorize_heyreach_export_object(uuid,text,text)`                                   | `authenticated` only              |
| `heyreach_export_scope(jsonb)`                                                       | none; internal validation         |
| `heyreach_export_request_hash(uuid,jsonb)`                                           | none; internal canonical hashing  |
| `heyreach_export_population(uuid,jsonb)`                                             | none; internal locked population  |
| `heyreach_export_receipt(uuid,jsonb)`                                                | none; internal receipt projection |
| `protect_heyreach_export_artifact()`                                                 | none; trigger only                |

M6 replaces `load_campaign_members(uuid,uuid,uuid,integer,integer)` without
changing its `provena_web` grant or same-snapshot DTO. One aggregate per member
projects `exportedAt`; awaiting LinkedIn members precede exported members within
their protected batch/status rank before OFFSET/LIMIT. Explicit repeat exports
never multiply rows or totals.

`exports_immutable` and `export_rows_immutable` reuse
`reject_immutable_product_row()`. `file_artifacts_heyreach_immutable` invokes
`protect_heyreach_export_artifact()` and blocks update/delete of an OLD HeyReach
artifact and UPDATE conversion of another purpose into HeyReach. Other artifact
workflows keep their existing guards. Migrations recreate these guards during
isolated recovery; backup restores the classified immutable rows and original
objects, with no runtime privilege to disable a guard. No retention sweeper is
introduced. Actual local SQL/Storage and recovery acceptance is required before
release; source declarations and fake tests do not establish that evidence.

## Database tests

`pnpm db:test` starts local Supabase if necessary and runs `supabase test db`.
The infrastructure suite verifies:

- the platform schemas, extension, revision contract, and non-login roles;
- the exact dormant V1 table catalog and stable enum labels;
- critical composite ownership/provenance FKs across
  contact safety, Campaigns, Memberships, enrollments, and step executions;
- lifecycle-safe JD/prompt immutability and immutable Outbox intent, including
  its fixed first-eligibility age anchor;
- the schema-access matrix, RLS baseline, security-definer hardening, and
  effective privileges;
- default-deny behavior for future tables, sequences, functions, and types;
- preservation of Supabase-managed Auth and Storage foundations, the exact
  product Auth hook/grant contract, and the private transcript bucket's exact
  MIME, size, grant, and ownership-policy contract;
- either absent local runtime logins after a clean replay or only the optional
  web/worker group edges, with exact PostgreSQL 17 grant options, after setup.

Every SQL test runs in a transaction and rolls back its probes. The Auth and
Member-administration slices add their protected commands, narrow grants, and
behavioral invariants in their feature PRs; later slices do the same for their
own commands, policies, fixtures, and integration behavior. The baseline suite
does not pre-implement unrelated feature behavior.
The login roles are deliberately outside migration replay; `pnpm local:health`
tests their actual connection contract after `pnpm local:setup` provisions them.

## CI and release

The current database CI lane performs these separately reported steps on every
pull request and push to `main`:

```sh
pnpm local:setup
pnpm local:health
pnpm test:auth-foundation
pnpm test:worker-foundation
pnpm db:test
pnpm db:drift
pnpm test:integration
pnpm backup:recovery:smoke
```

Together they start and reset the full local Supabase stack, provision and
health-check runtime logins, race real web-role Member binds and final-Member
self-revocations, prove immediate revocation, run pgTAP (including Auth
hook/grant behavior and legacy-floor and head/floor transition checks), prove
migration/live-schema/Prisma-projection drift, verify the production-mode
workflow runtime and canary, and exercise classified backup creation plus
isolated recovery success/failure cleanup. CI also requires a clean
tracked/untracked status afterward. The independent backup captures a
versioned, checksummed list of bound Auth UUIDs in the same exported PostgreSQL
snapshot as the app archive. Its recovery proof drives a synthetic Company,
Role, Member and Contact Enrichment fixture through restore and verifies exact
restored row counts and enrichment evidence. Recovery creates only temporary
UUID-only Auth placeholders,
restores the app archive, clears every Member binding, removes those
placeholders, and proves that zero Auth users or identities remain. No Auth
credential, identity payload, session, provider token, or live provider call
enters the backup lane. A reusable previous-release snapshot lane remains future
work; the checked migrations and pgTAP contract directly exercise the
foundation-to-additive transition during every clean replay.

The hosted operator command accepts one explicit protected target:

```sh
pnpm db:hosted:provision -- staging
pnpm db:hosted:provision -- production
```

It requires an authenticated repository-pinned Supabase CLI and exactly
`SUPABASE_ORG_ID`, `SUPABASE_PROJECT_REF`, `SUPABASE_REGION=us-east-1`,
`DIRECT_URL`, `WEB_DATABASE_URL`, and `WORKER_DATABASE_URL`. The owner URL may
use the project's direct IPv6 endpoint or Supavisor session mode on port 5432;
runtime URLs use matching project-qualified blue/green logins through
Supavisor transaction mode on port 6543. Both runtime URLs must select the same
slot, and every URL requires TLS.

The command proves the exact organization, project, region, `ACTIVE_HEALTHY`
status, and PostgreSQL 17 engine. It reads database TLS enforcement, enabling
it only when disabled and polling its status for at most five minutes; that
one-time setting change can briefly reboot the database. It then runs only
committed, checked migrations with
`--skip-vault --yes --dry-run` before the real push, creates the selected
runtime-login pair or normalizes its non-secret settings without rewriting an
active password verifier; a retired `NOLOGIN` slot may receive its replacement
credential. The command verifies the exact migration ledger and schema
revisions, role shape and timeouts, generic schema compatibility, and forbidden
metadata access through both real pooled connections. The
rollback-scoped pgTAP suite rechecks the generic schema, ownership, grants, RLS,
role graph, and default privileges on the hosted database. The command does not
push `supabase/config.toml`, a roles file, or seeds. Ordered SQL can install the
dormant Auth database functions and grants, but the command does not configure
the hosted Auth service or provider, register the hosted hook, bootstrap a
Member, create Auth users, or create Storage, Vault, backup-login, opposite-slot,
or other product-owned resources. Each checked hosted release invokes the
matching target exactly once before workflow/web project-domain cutover. The
production path has no implicit or default target.

Staging and production release jobs:

1. acquire the GitHub environment concurrency lock;
2. confirm the target Supabase project ref and expected migration list;
3. run a dry-run/diff review command;
4. execute `supabase db push --db-url "$DIRECT_URL"` once;
5. verify the exact schema revision, role attributes, grants, and RLS baseline;
6. provision an absent or retired runtime-login slot, or verify the active slot;
7. allow compatible workflow/web deployment;
8. run infrastructure readiness and deployment smoke checks.

The August 29 foundation-only staging release remains the first credentialed
release record. On August 30, 2026, protected
[run 33292341368](https://github.com/provena-eng/provena-os/actions/runs/33292341368)
released [PR #123](https://github.com/provena-eng/provena-os/pull/123) at exact
`main` merge SHA `6370055713d54047f7fdeef06e8b4e123a4e6b36`. Between
`2026-08-30T04:22:18Z` and `2026-08-30T04:28:37Z`, it applied and verified the
database compatibility window
`20260827114317..20260830020852`, rechecked the unchanged serving runtimes,
validated candidates declaring `20260828111059..20260830020852`, promoted both
apps, synced the Inngest registry, completed the infrastructure canary, and
passed liveness and readiness. GitHub deployment `6163143769` reported success.
Production was untouched. At that released staging SHA, the tables remained
empty and default-deny, and the later checked Auth/Member-administration
migrations, narrow runtime grants, repositories, guarded web flow, providers,
business workflows, and real mutations were absent. None of the subsequent Auth
or Settings work has been released to that hosted target.

No Vercel build or runtime has `DIRECT_URL` or Supabase access tokens capable of migration.

## Implementation order

Create the reusable infrastructure foundation in this order:

1. `supabase/config.toml`, root CLI scripts, empty clean replay.
2. schemas, extensions, schema revision, roles/default privileges.
3. pinned Prisma/PostgreSQL projection toolchain.
4. migration/projection drift and schema-revision verification.
5. runtime login provisioning and isolated web/worker client factories.
6. infrastructure readiness, diagnostics, and observability.
7. clean-clone bootstrap and prerequisite verification.
8. CI clean replay, security checks, and migration validation.
9. local service hardening without product providers, hooks, buckets, or policies.
10. protected staged deployment, smoke verification, project-domain cutover, and rollback.
11. independent backup, restore, retention, and recovery drills.
12. the empty, default-deny V1 relational baseline and its complete Prisma projection under ADR 0006.
13. the fail-closed Auth admission, current-Member binding, bootstrap, and recovery foundation.
14. the Google-only PKCE callback, SSR session handling, continuing guards, and
    synthetic browser acceptance lane.
15. audited Settings listing, add/reactivation, and final-Member-safe revocation.
16. feature-owned candidate, Company suppression/read, Role dashboard/intake,
    and sending-domain/mailbox/launch contracts.
17. A2 transcript intake, grounded generation, review/approval, immutable
    editing, and weekly diffs.
18. generic registered-event dispatch, provider-effect persistence, mailbox
    person identity, and the worker-only warm-up sync store.
19. A3 Company Brain generation, reads, recovery, immutable edits, and monthly
    refresh in five forward migrations ending at `20260904030000`.
20. Role-sending add-mailbox, corrective/retirement commands, stored connection
    summary, required mailbox title, and sequence-complete launch gate in five
    forward migrations ending at `20260904080000`.
21. the protected Role intake setup projection in `20260906070000`, exposing
    persisted hiring-manager, JD, scheduling, Slack-presence, and weekly-target
    fields through the existing active-Member-pair-checked identity read. The
    web runtime requires this revision; no provider or mutation is added.
22. the dormant membership coherence revision `20260907020840`, closing blocked
    reasons, requiring a cleared bounced selection, removing unused per-person
    copy columns and adding the publication safety phase. Existing Company
    suppression writes a coherent blocked reason; no Publish command, provider
    consumer or send path is activated. Only the checked maximum advances.
23. the protected Publish revision `20260907023923`, adding immutable selection
    hashes and exclusions, per-Member batch dismissal, atomic publication/replay,
    normalized all-Person suppression matching and the Membership transition
    source guard. Active-Member Ready/Members/batch reads support one read-only
    snapshot with independent optional-read savepoints. The generic enrichment
    intent is registered; this revision itself adds no public Publish action or consumer.
    Only the checked maximum advances; web, worker and database minima stay put.

24. the email-eligible Launch revision `20260907051537`, changing only the
    membership gate operand and the protected summary count shape. The Launch
    card reports empty, pending and ineligible pools distinctly. The checked
    maximum and web minimum advance; worker and database minima remain
    `20260904200000`. No provider or worker execution is added.

25. the Contact Enrichment ledger revision `20260907053807`, adding protected
    generation-scoped work, durable call admission and atomic business/effect
    settlement, transport acknowledgements, bounded recovery and Member Retry.
    The policy is migration-recreated; work, attempts and the lazy call gate
    are included in recovery. MAX, worker minimum and database runtime floor
    advance to this revision; web minimum stays `20260907051537`. No worker
    registration, connection-proof writer or public Retry action is added by M4.

26. the Crust probe revision `20260907085155`, adding the worker-only lease,
    scoped observation and billing latch, plus an active-pair web summary. The
    existing Instantly three-text probe remains unchanged. Bounded state occupies
    owned keys in the exported canonical global Crust connection; no new table,
    model or seeded connection is added. Only MAX advances; runtime minima stay
    at their prior revisions. A missing database function remains unavailable
    rather than allowing an unguarded provider request.

27. the HeyReach export revision `20260907103253`, adding campaign-scoped UUID
    request identity and canonical hash to immutable exports, five web protected
    signatures and the private 5 MiB CSV bucket. It composes factual export
    history into the existing Members snapshot and global ordering. MAX and web
    minimum advance; worker and database runtime minima remain unchanged. The
    guarded action and original-byte attachment route are wired; PUB08 owns the
    later sheet/control. No HeyReach API or candidate pipeline transition occurs.

28. the contact invalidation revision `20260907221500`, adding the immutable
    `contact_bounce_applications` receipt, the worker-only hard-bounce command,
    the protected enrichment member facet and the complete Settings vendor
    figures, and ranking current-generation enrichment failures inside the
    existing Members reader. MAX and the worker/database runtime minima advance;
    the web minimum stays at M6. It drops the baseline
    `sequence_enrollments_membership_contact_fkey`, which cannot hold alongside
    M1's requirement that a bounced membership clear its selection; the
    enrollment keeps its address-to-Person and membership keys. No provider is
    called and no suppression is created.

29. the webhook intake and observation revision `20260908050000`, adding the
    connection's non-secret routing segment, the fenced
    accept/claim/finalize commands over the baseline inbox, the identity
    matcher, the immutable `sending_observations` fact with its replay-safe
    application markers, the `enrollment_conversations` provisional mapping and
    thread binding, and the `reply_classification_handoffs` durable pending
    work. MAX and the worker minimum advance; the database runtime floor and
    the web minimum do not move. Every command is worker-only. M12 reduces no
    fact into domain state: a known fact stays `pending` for the consumer that
    owns its reduction, a bounce belongs to M7's contact invalidation and writes
    no suppression, and a complaint reaches suppression only through the shared
    cascade body in a later slice. No route, processor, payload contract or
    webhook configuration lands here; they are a separate lease. No provider is
    called, nothing sends and no webhook subscription is created.

30. the release-worker recovery revision `20260908060000`, adding bounded
    keyset discovery, the exact database-authored release request hash, a
    fenced provider-dispatch marker, safe recovery of expired claims proven not
    to have crossed that marker, a connection-aware final recheck, and a
    connection-readiness admission trigger. All callable doors are worker-only;
    the trigger helper has no runtime execute grant.

31. the release-worker settlement revision `20260908061000`, adding atomic
    control/member settlement and terminal provider-failure admission. A
    permanent refusal fails the batch and halts its mailbox; an unauthorized
    refusal fails the batch and disconnects its actual provider connection.
    Both retain the conservative debit and create one deduplicated operator
    task in the same transaction. These migrations do not activate the
    default-off runtime gate, call a provider, or send email.

32. the sending-day authorization runtime revision `20260908062000`, adding the
    worker-only load, enqueue, recheck, fenced settlement, readback, renewal and
    failure doors used by the durable provider campaign-control runner, plus one
    idempotent event for each authorized Launch, Join, Pause, Resume and
    Resume-sends transition. Renewal and interactive paths open the inbox-owned
    ledger from one timestamp, serialize on the inbox, inspect only the bounded
    restart horizon and trust confirmed sends rather than released intent.
    Settlement repeats generation, lifecycle, review, hold, connection and
    day/window checks after the provider response and preserves stale or
    ambiguous observations as evidence-only. Provider capability proof remains
    a separate SND-20 gate: a prior-day active readback returns a named expiry/
    reopening proof block before another provider effect is allocated. This
    migration cannot activate by itself, calls no provider and sends no email.

33. the SND-15 history-runtime correction `20260908063000`, adding the
    worker-only oldest-incomplete provider-campaign/mailbox candidate read and
    compare-and-merge subscription lifecycle and delivery-lag functions. It
    path-merges `config_json.webhook`, preserves probe-owned connection status,
    creates no provider effect, and performs no provider or hosted call. The
    preceding `20260908062000` remains owned by SND-07/PR #369 and must be
    integrated before this correction merges.
34. the operator-only local Outreach acceptance ledger revisions
    `20260909190000` and `20260910120000`, adding five default-deny, exported tables and protected
    functions for an exact three-recipient, phase-specific snapshot. Setup
    permits carry only one Instantly-order capability; contact-enrichment
    permits are inbox-independent and carry only bounded CE authority for exact
    Published pending members; execution permits carry neither order nor CE
    authority and require a signed Campaign version equal to the locked current,
    reviewed and (when live) launched version plus a healthy, warmed, mapped
    inbox. Campaign-mutation authority is present only with an exact stored
    zero-or-one bound for each of `create`, `update`, `configureDay`, `activate`,
    and `pause`; the aggregate is their sum. Its global connection health
    observation and inbox
    health sync must each be no more than thirty minutes old, with one minute of
    future clock-skew tolerance; the eventual provider-effect boundary must
    still recheck immediately. Paused Campaigns can receive a fresh permit only when
    launched/current/reviewed version identity still agrees. Campaign validation
    and version pinning share one row lock. Authority expires within fifteen minutes,
    and operator halt is monotonic. The activation revision still grants no
    web/worker execution and composes no provider adapter, but operator-only
    reserve, settle, halt, and reconcile doors now persist
    exact local acceptance evidence. They enforce lifetime and per-subject
    liability bounds, durable release-before-send linkage, actual CE overage
    retention plus atomic halt, and terminal replay/conflict. Reserved CE
    liability remains a conservative whole-credit ceiling; actual provider
    credits are bounded exact decimals or explicit unknowns. Dispatched failed
    and ambiguous effects retain nonzero or unknown evidence, unknown has its
    own halt/dispute class, and exact replay compares decimal/null evidence.
    Mark-calling
    refuses every operation until the ledger pins its canonical feature-owned
    work item, generation, attempt, provider-effect fence, and shared call gate.
    Campaign mutation needs its ordered control fence; domain order and release
    need exact intents; release also needs day capacity and pre-dispatch physical
    send obligations; CE needs its canonical work/attempt and shared call gate;
    and email-send liability belongs to separate asynchronous admission.
    A future CE binding must require exactly one matching acceptance run—never
    select an arbitrary match with `LIMIT 1`—or add a unique binding relation.
    Reconciliation is append-only and never resumes a halted run. pgTAP
    and a controlled two-session proof cover grants, coherence, readiness,
    replay/conflict, concurrency and the no-raw-email boundary. Prisma projects
    all five relations; a later reviewed application/provider composition and
    exact grants are still required before any runtime can consume the ledger.

35. the SND-20A sending-release authority revision `20260913160100`, adding
    three append-only, default-empty ledgers for exact provider capability
    evidence, release authorization and revocation. Evidence and authorization
    bind the provider connection/account, workspace, provider-credential SHA-256
    digest and evidence digest. Three narrow write commands are executable only
    by the dedicated `NOLOGIN`/`NOINHERIT` `provena_release_operator`, which the
    owner connection assumes transaction-locally; no operator login or
    credential is provisioned. The worker receives only a content-free
    current-authority read. Applying this migration creates no evidence or
    authorization, activates no hosted gate, performs no paid call and sends no
    email.
36. the SND-20B sending-release effect-admission revision `20260913161000`,
    adding an append-only admission ledger and worker-only transactional command
    for provider-mutating Campaign activation, leads add/enrollment and
    individual lead Resume. Admission binds the exact current authorization
    generation and unexpired capability evidence to the live provider account
    connection, workspace and credential SHA-256 digest derived from the
    provider credential loaded by workflows, and fences the exact claimed
    control owner and exact claimed provider effect. Campaign
    create/update/configure, Pause/Stop, reads and reconciliation do not use this
    command. Default composition is unavailable and fails closed before any of
    the three provider mutations; no raw provider credential is persisted or
    passed through an event or job input. Applying the revision deploys no
    runtime, activates no provider credential or hosted gate, records no
    evidence or authorization, authorizes no paid effect and sends no email.
    Hosted deployment/configuration, observed provider acceptance, explicit
    authorization and the real staging send remain separately approved release
    actions. A committed revocation blocks a future admission but does not
    cancel an effect already admitted or in flight.
37. the ordinary release reliability revision `20260913170000`, adding the
    worker-only exact-fence settlement for typed leads-add `not_dispatched`,
    immutable predecessor lineage, and an explicit current address-owner
    pointer. The command terminally fails the original control, effect, batch
    and untouched enrollments, removes future obligations without refunding the
    original ledger-day debit, and requeues only still-safe memberships. The
    ordinary release command permits exactly one successor on a strictly later
    authorized day; its new batch UUID requires a fresh control, effect claim
    and SND-20B admission. It adds no hosted composition and calls no provider.

38. the Sending remaining-plan revisions `20260915050000`–`20260915070001`
    add `sequence_send_plans`, `sequence_send_plan_steps` and
    `sequence_slot_fulfillments`. A confirmed current provider update appends
    scoped planning history without repointing original publication, enrollment
    or sent-copy identity. New tables are RLS/default-deny, have backup-only
    SELECT policies, are classified as exported durable state in the backup
    manifest, and are included in the Prisma query projection. Protected
    helpers retain actual-send accounting separately from exact copy/version
    attribution; the existing Member read projects the current plan.
    The new worker requires revision `20260915070001`; the database's global
    compatible-runtime floor remains `20260908022000`, preserving the normal
    additive deployment path. Applying these revisions neither backfills
    operator enrollments nor records capability evidence or enables release.

39. the Sending day-authorization completion revision `20260915080000`
    finalizes the exact configured-day transition after confirmed current
    activation, including activation owned by an interactive Resume. Matching
    configuration and activation settlement receipts, provider mapping, copy,
    generation, ledger day and open window are required. A migration-time repair
    uses the same private helper for eligible already-confirmed records; it
    creates no provider intent and leaves expired, superseded or incomplete
    evidence untouched. The status reader retains its completed-authorization
    fence. No new worker API is introduced, so worker minimum stays
    `20260915070001` and global runtime floor stays `20260908022000`.

40. the Sending history recovery revision `20260915090000` keeps plan source
    identity checks valid after an enrollment finishes or provider copy advances.
    New-plan eligibility remains in the locked command; durable historical rows
    instead require their exact original release, serialization and confirmed
    control. Cross-table plan, step, fulfillment and execution-insert constraints
    are deferred to transaction completion to support triggers-enabled data-only
    restoration of their dependency graph. Identity edits remain immediately
    refused. No restore bypass, runtime table-write grant, provider call or
    runtime-floor increase is introduced.

41. the Sending history budget revision `20260916140000` adds the worker-only
    `private.admit_sending_history_email_read` command over a dedicated
    `integration_sync_cursors` resource on the global Instantly connection.
    A row lock serializes at most twenty admissions in the preceding sixty
    seconds across inbound, outbound, attribution and later runs. Admission
    requires an exact live page claim, rechecks lease and connection after the
    lock wait, and honors shared cooldowns without changing page progress.
    Failed dispatches still spend their admission. This bounds admission times;
    PostgreSQL and HTTP dispatch are not an atomic physical-send clock.
    Missing or invalid provider retry guidance receives a durable sixty-second
    cooldown; valid longer guidance is preserved, with an unrepresentable
    deadline failing closed at the timestamp ceiling until operator repair.
    No table, Prisma projection, direct runtime grant, provider call or release
    activation is introduced. The minimum runtime floor advances with the
    worker minimum, so old workers cannot silently bypass the new gate.

42. the reply stop cascade revision `20260917000000` moves the stop-and-hold
    half of `private.record_reply` verbatim into
    `private.apply_reply_stop_cascade(enrollment, occurred_at, correlation)`,
    which returns the same queued and held counts. `record_reply` keeps its
    signature, result, lock order and its own insert into `app.replies`; the
    helper takes no locks, so its caller must already hold that order. It is
    granted to no runtime role, refuses null or unknown input, and is safe to
    replay. Suite 137 rebuilds the original function, proves it byte-identical
    by digest, and compares every app-schema row both versions write.
    No table, grant, provider call or runtime-floor increase is introduced.

43. the unmatched-reply Role revision `20260917043000` replaces one statement
    of `private.load_member_sending_facets`: `unmatchedReplyCount` counts an
    unmatched reply on the Role of the sending domain whose mailbox is its `to`
    participant, the join Triage resolves an unmatched thread through, instead
    of on `messages.role_id`, which `record_unattributed_inbound` never sets.
    A retired mailbox keeps its Role, so replies to it still count there. The
    facet's signature, document, grants and the global Settings count are
    unchanged. Suite 138 records every reply through the producer. No table,
    grant, provider call or runtime-floor increase is introduced.

44. the Sending late reply content revision `20260917044000` adds the
    worker-only `private.record_reply_content`, which writes a body onto the
    one inbound message already recorded for a provider email under the same
    owner, only while that message is `unavailable`, under the external-message
    advisory key both reply writers use. The body must reproduce the named
    observation's content digest. A replay is `already_available`; a different
    body is `content_conflict`, keeps the first body and writes one body-free
    conflict audit row per message and observation; another owner is
    `owner_conflict`. An attachment writes one body-free audit row and never the
    subject, thread,
    reply, handoff, outbox or application marker. The internal
    `private.reply_observation_owns_message` compares the incoming observation
    with the one that wrote the reply: the same enrollment, or for an ownerless
    reply the same mailbox and sender. `record_reply` and
    `record_unattributed_inbound` now settle a second observation of an email
    already recorded for the same owner as `duplicate`, applying it and
    attaching its body, instead of refusing it as `observation_mismatch`; a
    different owner is refused as `owner_conflict`. Both writers also accept a
    pending body-less observation redelivered with its body under the same
    evidence key: they record the reply without it and then attach it. Suite 139
    covers these. No table, Prisma
    projection or provider call is introduced; the worker minimum rises and
    the floor does not.

ADR 0006 adds the dormant domain/reliability table skeleton after the reusable
foundation. Auth admission, Member binding, the guarded browser flow, and
Settings allowlist management are the first feature-owned activations over that
baseline. Subsequent feature migrations now activate the checked Role/Company,
sending, suppression, A2, and A3 contracts described above without making them
part of the reusable foundation. Unowned provider
integrations, live
credential-store use, and the remaining protected commands/workflows still ship
only with their owning slices.

## Foundation acceptance checklist

Supabase infrastructure is ready for product code only when a clean clone can run the documented local commands and:

- recreate the full local Supabase stack without Dashboard changes;
- replay generic migrations when cluster-global roles already exist;
- connect through distinct web and worker roles and prove forbidden access fails;
- generate Prisma and pass SQL/Prisma drift detection;
- pass generic role, grant, RLS, and security-definer tests;
- expose a compatible schema revision to both deployables;
- introduce a new additive hosted migration only through the checked
  staged-compatibility sequence; floor-advancing contract/drop releases remain
  a separate future capability;
- restore a backup into a separate test project and reprovision runtime credentials according to [Operations Runbooks](./OPERATIONS_RUNBOOKS.md).

## Gated Slack client approval migration sequence

The consolidated Slack client-approval release adds eight append-only migrations
after the current sourcing head `20261001030000`. In order, they add intro-send
settlement (`20261002020000`), reconcile its runtime floor (`20261002030000`),
refuse a new submission after a confirmed intro (`20261002040000`), fence Role
archive during an uncertain intro (`20261002050000`), project sourced profile
context into client notes (`20261002060000`), hide Triage actions for inactive
owners (`20261002070000`), persist a corrected Role scheduling URL
(`20261002080000`), and count only effective weekly client approvals
(`20261002090000`). The older Sending migration's ledger row is preserved.

PRO-308 then adds two migrations: checklist evidence schema v4
(`20261003000000`), which widens the evaluation constraint and two judgement
functions to admit it, and the schema-only sourcing chat prompt v15
(`20261003010000`). Both runtime floors and the checked head follow the head,
because a build that predates the first cannot read a v4 evidence row.

PRO-311 then adds `20261004000000`, which drops and recreates
`private.load_company_facts` with four more output columns (the snapshot's
headcount, last round type and date, and the dated funding rounds) and ages
snapshots cached without those fields once so the next scan re-fetches them.
A T4 worker fails against an older database, and an older worker would write
snapshots that overwrite the new fields with nulls, so the head and every
floor follow it.

PRO-314 then adds `20261004050000`, the teaching sourcing chat prompt v16
(v15's schema, a new template). The head and every floor follow it, as they did
for v13 to v15.

PRO-315 then adds `20261005000000`, which replaces
`private.claim_sourcing_run_page` on its unchanged signature so a checklist
scan stops at twenty pages instead of ten. Grants are untouched. The head and
every floor follow it.

PRO-316 then adds two migrations: checklist evidence schema v5
(`20261005010000`), which widens the evaluation constraint and the two
judgement functions to admit it, and the schema-only sourcing chat prompt
v17 (`20261005020000`). The head and every floor follow each, because a
build that predates them can neither read a v5 evidence row nor parse the
key v17 adds.

PRO-319 then adds `20261005030000`, the teaching sourcing chat prompt v18
(v17's schema, a new template). The head and every floor follow it, as they did
for v13 to v17.

PRO-320 then adds `20261006000000`, which replaces
`private.claim_sourcing_run_page` on its unchanged signature again so a
checklist scan stops at forty pages instead of twenty. Grants are untouched.
The head and every floor follow it; here the floor also keeps a worker whose
page loop ends at ordinal 25 off a database that claims past it.

PRO-322 then adds `20261007000000`, sourcing chat prompt v19 (v18's schema, one changed
template paragraph). The head and every floor follow it, as they did for v13 to v18.

PRO-326 then adds `20261008000000`, sourcing chat threads: `app.strategies` loses
its one-row-per-Role unique and gains a per-Role number, a title, archive state
and a creator; `sourcing_chat_turns.strategy_id` becomes required and its
one-active-turn index moves from the generated `active_role_id` to
`active_strategy_id`; `sourcing_runs` gains `strategy_id` bound to its version
by a composite FK. One transaction migrates every Role into thread 1 and asserts
the counts. The sourcing doors gain thread overloads (the old signatures stay as
wrappers answering `thread_required`), four thread doors are added, and the run
request locks the Role row. The workspace read's shape grew and the turns index
changed under any older build, so the head and every floor follow it.

PRO-327 then adds `20261008010000`, the overlap facet: the thread-scoped results reader
returns `alsoIn` on a duplicate row (the thread and run that opened the Role's Candidacy for that
person and its shared decision, read for the selected page only) and
`sourcing_run_results_candidacy_idx` serves the lookup. The web row reader checks its keys exactly,
so the head and every floor follow it.

PRO-329 then adds `20261009000000`, the review facets: `private.load_sourcing_run_review_facets`
(page-scoped review state, decision and optional raw profile; web only) and a 12-argument
`load_sourcing_run_results_filtered_page` overload whose `p_review` narrows by review disposition
before pagination, the 11-argument signature staying as a wrapper pinned to `all`. The web adapter
calls the overload, so the head and every floor follow it.

PRO-333 then adds `20261010000000`, which drops
`private.skip_reviewed_candidate`, both `private.load_candidate_review_queue`
overloads with `load_candidate_review_queue_unchecked`, and
`private.load_candidate_review_detail` with `load_candidate_review_detail_unchecked`.
Review runs on `load_sourcing_run_review_facets` alone; `skipped` stays a
legal stored disposition and Approve/Reject still accept it (D4). A web
build from before PRO-332 called the dropped functions, so the head and
every floor follow it.

The checked database head is `20261010000000`; its effective minimum runtime
revision, the web minimum and the worker minimum are all `20261010000000`. A
clean private replay and a separate normal `supabase db push` from current
main's 270 applied revisions both reach 291 revisions. The current staging
bridge is pinned to this head: it accepts the exact October 1 source
(`20261001030000` / `20261001020000`) and the reviewed forward-recovery
boundaries up to `20261010000000`; the hosted release still requires a
maintenance cutover because currently serving runtimes cannot overlap the new
database floor. Keep Slack's hosted gate off through that cutover and its
verification.
