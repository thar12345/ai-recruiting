---
name: raising-the-schema-floor
description: Prepares a migration that drops, renames or reshapes something a deployed build still calls, so the runtime schema floor can rise behind a reviewed maintenance bridge. Use when the user runs /raising-the-schema-floor for a floor-raising change. It plans and stops before any hosted action.
disable-model-invocation: true
---

# Raising the schema floor

A floor raise can stop a deployed build from serving. Run this skill only when the user invokes it. The ordinary head bump belongs to `adding-a-migration`.

## Authority

`AGENTS.md` ("Security and authority") applies. A code task does not authorize deployment, release dispatch, hosted database mutation, backup or restore, or provider changes.

- This skill writes the plan, the code, the tests and the PR text. It stops before every hosted step.
- Mark each hosted step **REQUIRES APPROVAL**. That covers `pnpm db:hosted:provision`, dispatching `prepare-*`, `backup-*` or `deploy-*` workflows, pushing `production-release`, setting repository or environment variables, restoring a snapshot, and any Vercel, Inngest or Supabase write.
- Approval must name the target and the step. Before any approved step, verify the target: project reference equality and the environment flags the workflow checks.
- Never edit the compatibility constants or `app.schema_revisions` rows to turn readiness green.
- At the end, list exactly which approvals are still needed.

## 1. Decide whether the change raises the floor

Read `references/compatibility-model.md` when any answer is unclear. Search for callers in `packages/database/src/`, `apps/*/src/` and `scripts/`, and compare with the commit that is deployed (ask the user or read the last release job summary).

1. Does the migration drop, rename, re-sign or retype a door, table, column, enum value or constraint that the deployed web or worker build uses?
2. Does a read door change its returned keys? Row decoders check keys exactly, so an added key breaks an old build (see the comment on the overlap facet in `packages/database/test/schema-compatibility.test.ts`).
3. Does it tighten a check, trigger or enum that an old writer would now violate?
4. Does stored data an old build wrote (events, outbox rows, prompt output) become unreadable?

- All "no": the floor stays. Use `adding-a-migration` and stop. If only the new build needs a new object, raise `WEB_MIN_SCHEMA_REVISION` or `WORKER_MIN_SCHEMA_REVISION` there. That is additive and needs no bridge.
- Any "yes": continue with this skill.
- A schema-only prompt version also raises floors. `shipping-a-prompt-version` owns that change, and this skill adds only the hosted bridge work.

## 2. Choose one step or two

Prefer two migrations in two releases:

1. Release A adds the new door and keeps the old signature as a thin wrapper over it (`supabase/migrations/*_sourcing_run_lineage.sql` and `supabase/migrations/*_sourcing_chat_threads.sql`, section "Rolling-compatibility wrappers"). The head moves. The database floor stays unless an old build cannot read the new result. Raise `WEB_MIN_SCHEMA_REVISION` or `WORKER_MIN_SCHEMA_REVISION` for the runtime that calls the new door. Deploy, then cut both runtimes over.
2. Release B, a later migration, drops the wrapper and inserts a ledger row whose floor equals its own revision (`supabase/migrations/*_retire_candidate_review_skip.sql`). Old builds fail readiness. This release needs the bridge.

One step is acceptable when no deployed build calls the object because an earlier release already removed the call sites, or when a wrapper cannot emulate the old shape. It still needs the bridge. State which case applies in the PR.

## 3. Local work

Read `references/bridge-lifecycle.md` when editing bridge code. It lists the files and tests per stage.

1. Create the migration with `pnpm db:migration:new` (`adding-a-migration` covers grants, RLS, Prisma projection and backup classification). Drop dependents first. Assert the surviving doors and the stored values still exist in a `do $check$` block. Keep stored history legal. Then `insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)` with the floor equal to the new revision. Never rewrite an older row.
2. Edit `packages/database/src/schema-compatibility.ts`: head, `MINIMUM_RUNTIME_SCHEMA_REVISION`, and only the runtime minimums that truly depend on the revision. Web and worker may differ. Add the reason to `packages/database/test/schema-compatibility.test.ts`.
3. Update the pgTAP pins in `supabase/tests/01_foundations_structure.test.sql`, `supabase/tests/02_foundations_privileges.test.sql` and `supabase/tests/63_sending_day_authorization_runtime.test.sql`. Add a new pgTAP file proving the dropped objects are gone, grants are clean and the kept doors still work (`supabase/tests/186_retire_candidate_review_skip.test.sql`).
4. Extend the bridge in `scripts/database/provision-hosted-database.ts`: target pin, boundary rows for every (revision, floor) pair from source to target, and the checked head and floor guards. Mirror it in `scripts/database/provision-hosted-database.test.ts` (migration inventory entry and boundary lists).
5. Staging: update the target pins and expected readiness in `.github/workflows/deploy-staging.yml` and `scripts/infrastructure/staging-deployment-workflow.test.ts`. A new hosted source needs a new input and a source profile in `scripts/backup/staging-maintenance-source-profile.ts`.
6. Production: only a `production-release` request key can select a bridge (`.github/workflows/deploy-production.yml`, `scripts/infrastructure/verify-sourcing-production-maintenance.ts`, `scripts/infrastructure/production-deployment-workflow.test.ts`). A new production source is also listed in `scripts/backup/staging-maintenance-restore.ts`. The ordinary path refuses a release whose target floor differs from the hosted floor, so a production release without a bridge will not run.
7. Run `pnpm lint:schema-compatibility`, the narrow tests, `pnpm db:test`, then the gates in `validating-a-change`. For database objects that is `pnpm check:database:core` on a disposable stack.

## 4. Staging rehearsal (REQUIRES APPROVAL)

Read `references/staging-rehearsal.md` before dispatching anything. Order: close gates and drain workers, `prepare-staging-maintenance.yml`, `backup-staging-maintenance.yml`, download and verify with `scripts/backup/staging-maintenance-custody.ts --verify`, read-only `--verify-...-contract-bridge`, then `deploy-staging.yml` with the one bridge input. Workflows cut over before web. Then sync the Inngest registry, run the canary and check readiness. Rehearse against retained source data, because a fresh database hides pending trigger events.

## 5. Release and retire the bridge (REQUIRES APPROVAL)

- Production follows the same order through a reviewed `production-release` request (`infrastructure/vercel/PRODUCTION_RELEASE.md`). Restore the recorded settings with an ordinary release and the bridge flag absent or false.
- A bridge is pinned to one head. When the checked head moves past it, it must refuse every transition. Flip its tests to expect refusal (`git show f1d5fbf`). The staging bridge is advanced instead while its hosted source is still in its boundary list (`git show d681304`).

## 6. Rollback

Read `references/rollback.md` when any step fails or readiness is red. An applied migration is never reversed. Recovery is forward only: keep the maintenance deployments or a verified compatible candidate, never route an older runtime onto the new schema, and repair data with a reviewed forward migration.

## Hand-offs

- `adding-a-migration`: grants, RLS, pgTAP, Prisma projection, backup classification and the ordinary head bump.
- `validating-a-change`: the local gates. `reviewing-a-diff` and `finishing-a-change`: review, commit and PR.
- `preflighting-a-release`: the release gate before any dispatch. `operating-runbooks`: an incident where readiness already reports `schema_incompatible`.
- `repairing-ci`: a red CI or Database run on the PR.
