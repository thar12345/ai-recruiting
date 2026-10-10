---
name: adding-a-migration
description: Adds or changes Provena database objects through Supabase SQL migrations, with the grants, RLS, pgTAP, schema revision, backup classification and Prisma projection each change needs. Use when a task touches DDL, a private.* function, a grant, a trigger, a schema revision or floor, supabase/migrations, supabase/tests or packages/database.
paths: ["supabase/migrations/**", "supabase/tests/**", "packages/database/**"]
---

# Adding a migration

Supabase SQL migrations are the only DDL authority (`AGENTS.md`). Never use
Prisma Migrate or `prisma db push`. Product tables live in `app`. Protected
functions live in `private`. Refusals, approvals and scope fail closed. For a
whole feature, start with `adding-a-feature-slice` and use this skill for the
database layer.

## Checklist

Work in this order. Do not skip a step because the change looks small.

1. **Read first.** Read the nearest migrations, the matching pgTAP file in
   `supabase/tests/`, `packages/database/prisma/schema.prisma` and
   `infrastructure/backups/production-classification.json`. Run `git status`
   and keep unrelated work untouched.
2. **Create the file.** Run `pnpm db:migration:new -- <lowercase_snake_case_name>`
   (`scripts/database/create-migration.ts`). The CLI creates an empty file.
   The name is at most 100 characters. The version is a real UTC timestamp
   later than the current head. Run `git add` on it now. The checked inventory
   (`scripts/database/checked-migration-inventory.ts`) only sees tracked files,
   so `pnpm lint:schema-compatibility`, `pnpm db:drift` and `pnpm check` miss an
   untracked one.
3. **Header and footer.** Copy `references/header-footer.sql`. The enforced
   contract is one outer `begin;` and `commit;` and no other transaction
   control (`scripts/database/migration-transaction.ts`,
   `scripts/database/migration-contract.test.ts`). Repository convention adds
   `set local lock_timeout`, `set local statement_timeout`,
   `set role provena_migrator`, `set search_path = ''`, and ends with
   `reset search_path; reset role; commit;`.
4. **Write the objects.** Schema-qualify every identifier, including
   `pg_catalog.*`. Functions are `security definer set search_path = ''`.
   Name every constraint, use `on delete restrict`, and make column additions
   nullable or defaulted.
5. **Every new table.** Enable RLS, revoke all from the full role list, grant
   `select` to `provena_backup`, and add the `backup_select` policy. Never grant
   table privileges to `provena_web` or `provena_worker`; no migration does.
   Read `references/new-table-block.sql`.
6. **Doors.** A Member door checks the active
   `(p_actor_member_id, p_actor_auth_user_id)` pair first, then validates
   inputs, locks the scoped rows, uses `app.idempotency_records` and a
   `lock_version` compare-and-set, writes `app.audit_events` and
   `app.outbox_events` in the same function, and returns a closed `outcome`.
   It never raises for a business refusal. Read `references/member-door-template.sql`.
   A worker door fences on `claim_token` and the lease. Read
   `references/worker-door-template.sql`. Drop and create when a return type
   changes. Keep the old signature as a rolling-compatibility wrapper while a
   deployed caller uses it. Revoke explicitly, then grant `execute` to exactly
   the runtime that calls the door. Helpers and triggers get no grant.
   Add `comment on` for every table, function and non-obvious column.
7. **Self-check.** Add a `do $check$ ... $check$;` block that raises when an
   object the migration relies on is missing. See
   `supabase/migrations/20261010000000_retire_candidate_review_skip.sql`.
8. **Schema revision.** Insert the row
   `app.schema_revisions (revision, minimum_runtime_revision, release_sha)`.
   Every migration needs one. Choose the floor with `references/floor-rules.md`.
   Then edit the constants in `packages/database/src/schema-compatibility.ts`
   and the rationale comment in
   `packages/database/test/schema-compatibility.test.ts`.
9. **Move every head pin.** Run `scripts/find-head-pins.sh <previous head>`,
   then follow `references/head-pins.md` for what each hit pins and which hits
   to leave alone. Release-gate pins are not yours to edit casually.
10. **pg_catalog names.** A new `pg_catalog.<name>` must be listed in
    `scripts/database/proven-pg-catalog-names.ts`, after you confirm it
    resolves. `pnpm lint:pg-catalog-names` scans migrations and
    `packages/database/src`. `least` and `greatest` are not catalog functions.
11. **Outbox events.** Register every event SQL enqueues in
    `packages/contracts/src/outbox-events.ts`. Run
    `pnpm exec tsx scripts/database/verify-outbox-event-producers.ts supabase/migrations/<file>`.
    Optionally run `pnpm exec tsx scripts/database/verify-migration-writers.ts supabase/migrations/<file>`
    to find declared columns nothing writes. Events carry identifiers only.
    Hand the worker side to `adding-an-inngest-function`.
12. **pgTAP.** Create `supabase/tests/<next N>_<feature>.test.sql` from
    `references/pgtap-template.sql`. Find N with `ls supabase/tests | sort -n | tail -3`.
    Update existing suites whose doors changed. Cover the revision row,
    `has_function` or `hasnt_function`, EXECUTE for the right runtime and none
    for every other role, RLS and policies on new tables, indexes and
    constraints, the happy path, and every refusal as `provena_web` or
    `provena_worker`.
13. **Backup classification.** Add
    `{"name":"app.<table>","disposition":"exported"}` to
    `infrastructure/backups/production-classification.json` in sorted position.
    Use `migration-recreated` for a table whose rows a migration seeds, and add
    new storage buckets under `storageBuckets`. The rules are in
    `scripts/backup/classification.ts`, tested by
    `scripts/backup/classification.test.ts`. `pnpm local:setup` fails
    without the entry, because it runs the health check.
14. **Prisma projection.** Hand-edit `packages/database/prisma/schema.prisma`
    to match what introspection will report. Run `pnpm db:generate`, then
    `pnpm db:drift`, and fix each `difference=<coordinate>` it prints
    (`scripts/database/verify-drift.ts`). The projection is usually its own
    `build(database): project <x> in the Prisma schema` commit.
15. **Adapter.** Put the port types in `@provena/application`. Add
    `packages/database/src/<x>-repository.ts` exporting
    `create<X>Repository(execute, createError)` with strict readers that check
    exact keys, as `packages/database/src/sourcing-review-facets-repository.ts` does. Wire it into
    `packages/database/src/client.ts` behind the runtime guard
    (`options.runtime !== "web"` for a web door), export it from
    `packages/database/src/index.ts`, and add a vitest file in
    `packages/database/test/`.
16. **Concurrency lane.** If the change adds a contended write, read
    `references/concurrency-lane.md`.
17. **Validate.** Hand off to `validating-a-change`. For SQL that means
    `pnpm local:setup` then `pnpm db:test`. For Prisma it means
    `pnpm db:generate:check` and `pnpm db:drift`. For script or classification
    changes it means `pnpm test:scripts`. The full lane is
    `pnpm check:database:core`. Finish with `pnpm check`.

## Rules that do not bend

- Persist durable intent before a provider side effect or Inngest handoff.
  Provider network calls never run inside a database transaction.
- Never weaken a refusal to make a happy-path test pass. No bypass for
  suppression, approval, scope or state transitions.
- Do not hand-edit a shipped migration. Add a new one.
- Fixtures use synthetic data. No real people, secrets or hosted identifiers.
- A comment states a reason or an external constraint. No task narration.
- Run `pnpm db:*` and `pnpm local:*` only against a disposable local stack.

## References

- `references/header-footer.sql` for the transaction wrapper and revision row.
- `references/new-table-block.sql` for RLS, revokes, backup grant and policy,
  including the several-table loop.
- `references/member-door-template.sql` and `references/worker-door-template.sql`
  for doors and their grants.
- `references/pgtap-template.sql` for the test file.
- `references/floor-rules.md` before choosing a floor.
- `references/head-pins.md` and `scripts/find-head-pins.sh` after a head bump.
- `references/concurrency-lane.md` for race tests and the four files they touch.
