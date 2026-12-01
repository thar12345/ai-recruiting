# Bridge lifecycle

Contents: what a bridge is, the lifecycle, stage by stage files and tests, computing boundary rows, worked examples, review checklist.

## What a bridge is

The ordinary release refuses a floor raise (see `references/compatibility-model.md`, "Hosted release gates"). A contract bridge is a reviewed exception for one exact transition. While it runs, database-independent deployments hold the canonical domains, so no old build touches the new schema. The exception is pinned to one head, one floor, one source list and, in production, one project.

Each environment selects a bridge differently:

| Environment | Selector                                                                                                                                                                                               | Provisioner modes                                                                  |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Staging     | A boolean input on `.github/workflows/deploy-staging.yml`. Read the file for the current names. Inputs are mutually exclusive and need `bootstrap_foundation=false`.                                   | `--verify-<name>-contract-bridge` (read only) and `--apply-<name>-contract-bridge` |
| Production  | A boolean key in `infrastructure/vercel/production-release.json` on the `production-release` branch. `deploy-production.yml` allows only reviewed key sets, and `bootstrapFoundation` must be `false`. | `--verify-review-contract-bridge` and `--apply-review-contract-bridge`             |

Run `pnpm db:hosted:provision -- <staging|production> [mode]`. The usage string in `scripts/database/provision-hosted-database.ts` (`runHostedDatabaseProvisioningCli`) lists every mode. All `--verify-*` modes print "no database changes made". Every mode touches a hosted database, so running one is a **REQUIRES APPROVAL** step.

`infrastructure/vercel/production-release.json` exists only on the release branch. It is absent from `main`.

## The five stages

1. Add the bridge.
2. Guard the release.
3. Rehearse on staging (see `references/staging-rehearsal.md`).
4. Release.
5. Retire the bridge once the head moves past it.

## Stage 1: add

Decide first whether to extend or to add.

- Extend the existing staging bridge when the hosted staging source is still inside its boundary list. Move the target pins and add one boundary row (`git show d681304`, which touched only pins and tests).
- Add a new input and a new source profile when the hosted source falls outside every list. `git show 12fa5b6` and `git show 8161f0b` are the examples.
- Production always needs its own project pinned bridge (`git show ff2b99b`).

Files, with what changes in each:

| File                                                                                                                                                                               | Change                                                                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/database/provision-hosted-database.ts`                                                                                                                                    | Predicate such as `isReviewedSlackContractBridge` (rows), target pin, `checkedHead` and `checkedFloor` guard, mutual exclusion, mode parsing and usage string. Production adds an environment and project pin.   |
| `scripts/database/provision-hosted-database.test.ts`                                                                                                                               | Add the new migration to the `inventory` list. Add accepted pairs, rejected pairs, wrong environment, and a populated ledger.                                                                                    |
| `.github/workflows/deploy-staging.yml`                                                                                                                                             | Input, the step "Prepare reviewed staging contract bridge" (target pins, gates closed, archived Inngest app, source readiness, source commit pin), `--verify-*` and `--apply-*` calls, and the recovery summary. |
| `scripts/infrastructure/staging-deployment-workflow.test.ts`                                                                                                                       | Asserts the pins, the closed gates, the archived app check and the apply mode text.                                                                                                                              |
| `.github/workflows/deploy-production.yml`                                                                                                                                          | Allowed key set in "Authorize staged production release", the read-only maintenance step, the bridge aware serving preflight, the single apply path, and the operator wait.                                      |
| `scripts/infrastructure/verify-sourcing-production-maintenance.ts`                                                                                                                 | Read-only admission: environment, branch, project, head and floor pin, and every positive provider gate closed.                                                                                                  |
| `scripts/infrastructure/verify-sourcing-production-maintenance.test.ts`, `scripts/infrastructure/production-deployment-workflow.test.ts`                                           | Admits the pin, refuses substituted boundaries before any platform read, pins step order.                                                                                                                        |
| `scripts/backup/staging-maintenance-source-profile.ts` and its test                                                                                                                | A profile for the hosted source (`head`, `floor`, `webMinimum`, `workerMinimum`) and the environment and branch match.                                                                                           |
| `scripts/backup/staging-maintenance-restore.ts`                                                                                                                                    | `verifyStagingRestoreBundle` lists the production source revisions a snapshot may carry. Add the new source.                                                                                                     |
| `.github/workflows/prepare-staging-maintenance.yml`, `backup-staging-maintenance.yml`, `prepare-production-sourcing-maintenance.yml`, `backup-production-sourcing-maintenance.yml` | Add the profile to the `source_profile` choice list.                                                                                                                                                             |
| `scripts/infrastructure/prepare-staging-maintenance.ts`, `scripts/backup/staging-maintenance-snapshot.ts`                                                                          | Usually no edit. They read the source profile table. Their tests gain the new profile (`scripts/infrastructure/prepare-staging-maintenance.test.ts`, `scripts/backup/staging-maintenance-snapshot.test.ts`).     |

If the change adds a provider gate that the preflight must see closed, add it to `packages/config/src/staging-backup.ts` and `packages/config/scripts/verify-environment-access.ts`, as `git show 12fa5b6` did.

## Boundary rows

A hosted migration run applies migrations one at a time. A failure leaves the database at an intermediate (revision, floor) pair, and the retry must admit it. So the predicate lists every pair from the source to the target.

Get the pairs from the ledger inserts:

```sh
rg -n "insert into app.schema_revisions" -A1 supabase/migrations | tail -40
```

Rules:

- Include the source pair and the target pair.
- Include each intermediate pair exactly as written in its migration, including pairs whose floor lags the head.
- Match the pair, never a range. A head with the wrong floor must be refused. The tests in `scripts/database/provision-hosted-database.test.ts` ("current staging bridge accepts reviewed boundaries only") assert both lists: accepted pairs and a rejected list of wrong-floor pairs.
- Keep the target pin on both head and floor. A different target is refused.

## Stage 2: guard the release

A production bridge adds checks that staging does not have. Read `infrastructure/vercel/PRODUCTION_RELEASE.md` for the release boundary, then check:

- The request file keys are exactly one reviewed set, and the retired keys must be `false` (`.github/workflows/deploy-production.yml`, "Authorize staged production release").
- A fresh encrypted snapshot exists from the same release SHA, is successful, unexpired, under a day old, and has verified restore evidence. The workflow reads the environment variables `SOURCING_MAINTENANCE_BACKUP_RUN_ID` and `SOURCING_MAINTENANCE_RESTORE_EVIDENCE` (step "Verify exact candidate review maintenance boundary"). The names kept the original Sourcing wording. Setting them is a **REQUIRES APPROVAL** step.
- The maintenance boundary is verified twice: once before the build and once immediately before `--apply-…`. A test pins that exactly one provisioning path runs (`scripts/infrastructure/production-deployment-workflow.test.ts`, "production applies exactly one provisioning path after its read-only maintenance preflight").
- An operator window waits for the Inngest app to be unarchived after the canonical worker is ready and before registry sync. It is read only and bounded, and a timeout fails closed in maintenance (same test file, "candidate review operator window follows canonical readiness and precedes registry sync").
- Cutover order is workflows first, then web.

Worked example: `git show ec6a4d8`.

## Stage 3: rehearse

Read `references/staging-rehearsal.md`. Never skip it for a production bridge. The rehearsal must run on populated data.

## Stage 4: release

1. Staging: dispatch `deploy-staging.yml` from `main` with the single bridge input (**REQUIRES APPROVAL**).
2. Production: a reviewed `production-release` request, approved by a second person (**REQUIRES APPROVAL**).
3. After success, restore the recorded Auth and provider settings: set each recorded gate back to `1`. A gate that was closed stays unset; never write `0`, which deploy preflight rejects. Deploy the same code through the ordinary path with the bridge input absent or false. Verify readiness shows the restored gates. The bridge creates no Sending proof or authority.
4. Record the run, the immutable deployment identities and the schema windows in the PR.

## Stage 5: retire

The pin retires the bridge by itself. When the checked head moves past it, the `checkedHead` guard fails, so every transition is refused, including the old target. Retirement work is then only test and housekeeping:

- Flip the positive tests to expect refusal and add `MAX_SCHEMA_REVISION` to the refused list. `git show f1d5fbf` did exactly this for the provisioner test and for `scripts/infrastructure/verify-sourcing-production-maintenance.test.ts`.
- Keep the request key in the allowed set only as "must be false" so an old request fails loudly (`.github/workflows/deploy-production.yml`).
- Leave the source profile in `scripts/backup/staging-maintenance-source-profile.ts`. It still names a real past source, and `stagingMaintenanceSourceFromLedger` needs it to read older snapshots.
- A head move that keeps the floor still retires the pin. That is intended. The ordinary release works because the hosted floor equals the constant. A later floor raise needs a new bridge from this lifecycle.

A staging bridge that is still the working one is advanced, not retired (`git show d681304`).

## Worked examples

Use `git show <hash> --stat` to see the file set.

| Hash      | What it shows                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| `7be48ad` | An ordinary floor raise: wrappers in the migration, constants, pgTAP pins, staging pins, provisioner rows. |
| `39b154b` | Same set for a changed read shape that old builds cannot decode.                                           |
| `d681304` | Step B: drop of the wrapped functions, floor raise, ledger row, new pgTAP, pins advanced.                  |
| `12fa5b6` | Adding a staging bridge with a source profile and snapshot, restore and prepare support.                   |
| `8161f0b` | Extending a staging bridge to a new source.                                                                |
| `f20640f` | Pinning the staging bridge to the current source deployment commit.                                        |
| `ff2b99b` | Adding a production bridge with prepare and snapshot workflows.                                            |
| `ec6a4d8` | Guarding the production release: request key, restore proof, operator window.                              |
| `f1d5fbf` | Retiring a production bridge by flipping tests once the head moved.                                        |

## Review checklist

- Every hosted mode and workflow edit has a test that pins the pin.
- No project reference, deployment id or URL with an id is pasted into docs, PR text or this skill's references. The code pins live in the files above only.
- Bridge inputs default to `false` and are mutually exclusive.
- Gates, Auth and archived app checks fail closed.
- No provider network call runs inside a database transaction.
- The PR text lists every **REQUIRES APPROVAL** step that remains, with target and flag values to verify.
