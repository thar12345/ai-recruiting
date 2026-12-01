# Staging rehearsal

Contents: ground rules, preconditions, the ten steps, production variants, what to record, failure handling.

Every step marked **REQUIRES APPROVAL** touches a hosted system or hosted data. Do not run it until the user has approved that step, named the target, and you have verified the target (see "Target verification"). Unmarked steps are local.

## Ground rules

- Staging is rehearsed first, on populated data. A fresh database can hide a failure: a backfill in one migration once left pending deferred trigger events that only a restore of retained source data exposed. Always run the isolated migration replay (step 6) on a real snapshot.
- Positive provider gates and Auth sign-in stay closed from step 1 until the bridge workflow has finished and both canonical apps are verified.
- Once the migration starts, recovery is forward only. See `references/rollback.md`.
- Dispatch from the exact reviewed `main` commit with green `CI` and `Database` push runs. The workflows check this themselves and refuse otherwise.
- The workflows share the `release-staging` concurrency group. Do not start two.

## Target verification

Before any approved step, confirm and record these without printing secrets:

1. The `confirm_project_ref` you will type equals the environment variable `SUPABASE_PROJECT_REF` of the `staging` GitHub environment (`gh variable get SUPABASE_PROJECT_REF --env staging`). For production, it equals the `production` environment value and differs from `STAGING_SUPABASE_PROJECT_REF`.
2. `INNGEST_ENVIRONMENT` is `staging` or `production` to match.
3. The environment flags the workflow checks are set as the plan requires: `SENDING_RELEASE_ENABLED`, `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `SND06_INACTIVE_CAMPAIGN_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED` and `SLACK_CLIENT_APPROVAL_ENABLED` are not `1`. A closed gate is unset: delete the variable, never set it to `0`. The runtime environment schema accepts only `1` or unset (`optionalEnabledSchema` in `packages/config/src/internal/runtime-env.ts`), so deploy preflight rejects `0`.
4. The branch is `main` for staging and `production-release` for production.
5. Stop on any mismatch. Do not relax a pin to proceed.

## Preconditions (REQUIRES APPROVAL, operator actions)

The repository has no wrapper for these platform actions. The release owner performs and evidences them.

- Close Google sign-in and every provider gate. Close a gate by deleting its environment variable (`gh variable delete <NAME> --env <environment>`); `0` fails deploy preflight. Record which gates were set so step 10 restores exactly those.
- Record the canonical web and workflow deployment ids. They become `expected_web_deployment_id` and `expected_workflow_deployment_id`.
- Archive the Inngest app and retire the old immutable handlers from dispatch. Archiving stops new runs but leaves running ones. Cancel or pause with cancellation, then confirm that running steps finished. Cancellation acts between steps and cannot recall a request already sent, so record outstanding provider effects.
- Write a private evidence reference that says all of this. It is the `maintenance_evidence` input.

## Steps

### 1. Local proof (no approval)

Run the local gates from `SKILL.md` section 3. Add `pnpm exec tsx --test scripts/database/provision-hosted-database.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts scripts/infrastructure/production-deployment-workflow.test.ts`.

### 2. Enter maintenance (REQUIRES APPROVAL)

Dispatch `.github/workflows/prepare-staging-maintenance.yml` on `main`.

| Input                             | Value                                                                                              |
| --------------------------------- | -------------------------------------------------------------------------------------------------- |
| `source_profile`                  | The profile that names the hosted source (`scripts/backup/staging-maintenance-source-profile.ts`). |
| `confirm_project_ref`             | The verified staging project reference.                                                            |
| `expected_web_deployment_id`      | The recorded canonical web id.                                                                     |
| `expected_workflow_deployment_id` | The recorded canonical workflow id.                                                                |
| `maintenance_evidence`            | The private evidence reference.                                                                    |
| `workers_drained`                 | `true`, only when the drain is evidenced.                                                          |

It runs `prepareStagingMaintenance` in `scripts/infrastructure/prepare-staging-maintenance.ts`. It checks the source and the recorded database-independent deployments first, then routes workflows to maintenance, then web, and verifies both canonical identities. It routes each runtime with Vercel's rollback API when the recorded bootstrap has served production traffic (`readySubstate` `PROMOTED`) and with the promote API when it is a production build that was never promoted (`STAGED`); any other substate stops before the routing write. It never migrates, builds, syncs Inngest, unarchives or captures a backup. On a partial failure keep what was applied, read the current canonical identities, then rerun. An unacknowledged routing write is not retried blindly (`scripts/infrastructure/prepare-staging-maintenance.test.ts`).

### 3. Prepare custody (local, no hosted write)

```sh
node --import tsx scripts/backup/staging-maintenance-custody.ts <durable-primary-checkout> <date>-<label>
```

`<date>-<label>` must match `YYYY-MM-DD-<alphanumeric label>`. The checkout must not be a temporary path and must ignore `/.provena-staging-backups/` (`.gitignore` does). The command creates a fresh private directory and a new age identity, installs pinned age binaries, and prints paths and the public recipient only. Never upload the identity. Losing it makes the snapshot unusable.

### 4. Capture the encrypted snapshot (REQUIRES APPROVAL)

Dispatch `.github/workflows/backup-staging-maintenance.yml` on `main` with `source_profile`, `confirm_project_ref`, `age_recipient` (the public `age1...` value), `maintenance_evidence` and `workers_drained`.

It runs `scripts/backup/staging-maintenance-snapshot.ts`. `verifyStagingMaintenance` reads, with no writes: the project is healthy and matches the organization and region; every external Auth provider is disabled and the hook is on; the Inngest app is archived; both canonical domains serve the recorded database-independent deployments and answer `/api/ready` with `503 initializing`. Then it dumps the database on one shared snapshot, copies private Storage, compares inventories before and after, and encrypts to the recipient. It uploads only `snapshot.tar.age` and `retention.json` as `staging-maintenance-<run-id>-<attempt>` for 30 days. Success records capture, never restore.

### 5. Download the archive (REQUIRES APPROVAL)

```sh
gh run download <run-id> --name staging-maintenance-<run-id>-<attempt> --dir <custody-directory>
```

Keep the archive in custody beyond the artifact expiry.

### 6. Prove restore and migration replay (local Docker, operator machine)

Check out the exact `gitSha` in `retention.json` with a clean tree, then:

```sh
node --import tsx scripts/backup/staging-maintenance-custody.ts --verify <custody-directory> <project-ref>
```

`rehearseStagingMaintenanceArtifact` (`scripts/backup/staging-maintenance-rehearse.ts`) checks the directory and identity modes, the recipient, and the ciphertext digest. It decrypts locally, rejects unsafe archive paths and links, and verifies the manifest. `verifyStagingMaintenanceRestore` (`scripts/backup/staging-maintenance-restore.ts`) restores into a disposable container with the pinned image and no network, preserves Auth and Member bindings, compares the full source inventory and security metadata, replays each pending checked migration in one transaction, and checks the target contract and Auth and Storage preservation. It writes `restore-proof.json` with ids and counts and accepts no hosted target. A retained archive alone is not proof. Do not run this step inside the cloud agent session, which has no Docker.

### 7. Read-only bridge preflight (REQUIRES APPROVAL)

```sh
pnpm db:hosted:provision -- staging --verify-<bridge>-contract-bridge
```

Use the mode that belongs to the bridge in `scripts/database/provision-hosted-database.ts`. It checks project, organization, region, TLS, the populated ledger, that the hosted (head, floor) pair is in the reviewed list, and that the checked head and floor match the pin. It prints "no database changes made". The workflow runs it again.

### 8. Release (REQUIRES APPROVAL)

Dispatch `.github/workflows/deploy-staging.yml` on `main` with exactly one bridge input `true`. All other bridge inputs, `bootstrap_foundation` and `empty_staging_contract_upgrade` stay `false`. In order it:

1. Builds both candidates before touching the database.
2. Runs "Prepare reviewed staging contract bridge": gates closed, Auth providers off, Inngest app archived, the read-only verify mode, and the source readiness and source commit pins for both serving deployments.
3. Runs the serving preflights, provisions with the apply mode, and rechecks the serving deployments.
4. Deploys and checks the workflow candidate, cuts over workflows, checks the canonical workflow, syncs and verifies the Inngest registry, and runs the infrastructure canary. Workflows cut over before web.
5. Deploys and checks the web candidate, cuts over web, and checks canonical liveness and readiness.
6. Records the evidence in the job summary.

### 9. Verify after the release (REQUIRES APPROVAL to read hosted readiness)

Canonical readiness for both apps must report `status` `ready`, `schemaRevision` equal to the head, `minimumRuntimeSchemaRevision` equal to the new floor, `runtimeMaximumSchemaRevision` equal to the head, and `runtimeMinimumSchemaRevision` equal to that runtime's own minimum. The workflow's jq checks enforce this. Confirm that the registry check passed and the canary completed.

Unarchive the Inngest app only after the canonical route reaches the compatible worker. Never reopen an old handler.

### 10. Restore settings (REQUIRES APPROVAL)

Restore the recorded Auth and provider settings. Deploy the same code through an ordinary staging release with every bridge input `false`. Verify readiness shows the restored gates. This creates no Sending proof.

## Production variants (REQUIRES APPROVAL for each)

- Preparation and capture use `.github/workflows/prepare-production-sourcing-maintenance.yml` and `.github/workflows/backup-production-sourcing-maintenance.yml`. They run on `production-release`, require a merged reviewed request file whose release commit is the `main` tip, require the rest of the tree to equal that commit, and require green `CI` and `Database` on it. The artifact is `production-maintenance-<run-id>-<attempt>`.
- Only the pinned production project and reviewed source profiles are admitted (`maintenanceEnvironmentMatches` in `scripts/backup/staging-maintenance-source-profile.ts`).
- Set `SOURCING_MAINTENANCE_BACKUP_RUN_ID` and `SOURCING_MAINTENANCE_RESTORE_EVIDENCE` to the new run and proof, then rerun the exact request. The snapshot must be successful, unexpired, under a day old, and from the same commit.
- Read-only pre-checks come from `verifyCandidateReviewProductionMaintenance` in `scripts/infrastructure/verify-sourcing-production-maintenance.ts`. The apply path is gated by `infrastructure/vercel/PRODUCTION_RELEASE.md`'s release boundary.

## Record

Put in the PR: the plan, the exact commands above with the bridge name filled in, which steps ran, which remain, run ids and proof file names (never contents), and the rollback path. Never paste identity files, recipients' private halves, project references, deployment ids or tokens.

## Failure handling

- Before step 8 migrates: fix, rerun. Maintenance routing may stay in place.
- After the apply step starts: keep the migrated database and the maintenance or verified compatible deployments, correct the cause, and rerun the same `main` commit with the same input. The boundary rows admit the intermediate pairs. See `references/rollback.md`.
