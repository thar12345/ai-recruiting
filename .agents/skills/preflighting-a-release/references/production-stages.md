# Production release stages

Source: `.github/workflows/deploy-production.yml`, one job named `release` in environment `production`, 60 minute timeout. Step names are exact and are what `scripts/infrastructure/production-deployment-workflow.test.ts` pins. Production follows the staging order with a different front door, a disposable database test, and a stricter recovery. Read `references/staging-stages.md` for the stages that are the same, and re-read the YAML before relying on any literal here.

## Contents

- [Trigger, lock and request file](#trigger-lock-and-request-file)
- [Which request field gates which step](#which-request-field-gates-which-step)
- [Stages in order](#stages-in-order)
- [Failure steps](#failure-steps)
- [What the infrastructure test pins](#what-the-infrastructure-test-pins)
- [Where the docs and the YAML disagree](#where-the-docs-and-the-yaml-disagree)

## Trigger, lock and request file

- Trigger: `push` to `production-release` only. The test asserts there is no `workflow_dispatch:`. There is no `paths:` filter. The authorize step checks the changed file instead.
- Lock: concurrency group `release-production`, `cancel-in-progress: false`. `prepare-production-sourcing-maintenance.yml` and `backup-production-sourcing-maintenance.yml` share it.
- Permissions: `contents: read`, `actions: read`, `deployments: read`.
- The release input is the file `infrastructure/vercel/production-release.json` at the pushed commit. It lives on the reviewed release PR and the release branch, not on `main`. It must be a JSON object with exactly one of these key sets:
  - `releaseSha`, `bootstrapFoundation`;
  - `releaseSha`, `bootstrapFoundation`, `linkedInProductionBridge` (boolean). Requires `bootstrapFoundation` false;
  - any one retired key, `sourcingContractBridge`, `candidateReviewContractBridge` or `outreachContractBridge`, is accepted by itself but must be `false`. A `true` value is refused.
- `releaseSha` is 40 lowercase hex characters. `bootstrapFoundation` is a boolean. Strings, nulls and extra keys are refused.
- `bootstrapFoundation: true` is for the first release only, while both canonical domains still resolve to the recorded bootstrap deployments. Every later request uses `false`.

## Which request field gates which step

| Step                                                      | Runs when                                                                                                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Verify exact LinkedIn maintenance boundary                | `linkedInProductionBridge` is true                                                                                                                               |
| Preflight serving web / workflow deployment compatibility | always. A non-ready serving deployment is accepted only if `bootstrapFoundation` or `linkedInProductionBridge` is true, and only if it is the recorded bootstrap |
| Provision hosted database                                 | always. Bridge true: runs the maintenance verifier, then `--apply-linkedin-production-bridge`. Otherwise plain `pnpm db:hosted:provision -- production`          |
| Wait for candidate review operator unarchive              | `linkedInProductionBridge` is true                                                                                                                               |
| Restore canonical deployments after failure               | failure, with both previous ids captured                                                                                                                         |
| Verify recovered production service                       | failure, and the restore step succeeded                                                                                                                          |

Every other step runs on every release. There is no empty-upgrade or staging-style bridge in production.

## Stages in order

1. **Check out reviewed release request.** Checks out the pushed commit with full history (`fetch-depth: 0`).
2. **Authorize staged production release.** Runs before any release code or hosted change. It requires:
   - event `push`, ref `refs/heads/production-release`, HEAD equals the pushed SHA;
   - `github.event.before` is a real 40-hex SHA (not the all-zero creation value) and an ancestor of the pushed SHA;
   - the push changed exactly `infrastructure/vercel/production-release.json`;
   - the request file passes the schema above;
   - the GitHub ref for `production-release` equals the pushed SHA, and the ref for `main` equals `releaseSha`;
   - `SUPABASE_PROJECT_REF` and `STAGING_SUPABASE_PROJECT_REF` are 20 lowercase alphanumerics and differ;
   - the deployments API lists at least one `staging` environment deployment for `releaseSha`, and one of them has a `success` status.

   Pinned: "runs production only for a reviewed release-branch request", "releases only an immutable main commit that passed staging", "request validation admits both bootstrap modes and refuses malformed requests". The workflow does not call the Actions runs API for `CI` and `Database`. It relies on staging having passed that gate for the same SHA.

3. **Check out repository, Verify exact release checkout.** Checks out `releaseSha` (the main commit, not the branch tip) and verifies HEAD.
4. **Set up Node.js, Enable repository-pinned pnpm, Restore pnpm store, Install dependencies.** As in staging.
5. **Set up Docker for disposable database tests.** A pinned Docker setup action, used only by stage 14.
6. **Preflight production release configuration.** Same checks as staging against `production`. The Instantly pair is passed without the flag condition that staging uses.
7. **Preflight production Inngest API.** `INNGEST_ENVIRONMENT` must be `production`. The app `provena-workflows` must already exist (HTTP 200). The function listing is read by `scripts/infrastructure/fetch-inngest-functions.sh`, which follows the page cursor in pages of 100 because Inngest rejects a larger `limit`, and must end with `hasMore` false. A registry that needs more than five pages fails this step.
8. **Pull and Verify production web project settings, Read checked schema contract.** The same boundary and constants checks as staging, for `provena-web-production`.
9. **Verify exact LinkedIn maintenance boundary.** Bridge only. Runs read-only. Requires:
   - `HEYREACH_DELIVERY_ENABLED` and `CONTACT_ENRICHMENT_ENABLED` not `1` (both are checked again in the provisioning step, right before the apply);
   - `SOURCING_MAINTENANCE_BACKUP_RUN_ID` is a positive integer and `SOURCING_MAINTENANCE_RESTORE_EVIDENCE` matches a short safe pattern;
   - that run is `Snapshot production sourcing maintenance`, event `workflow_dispatch`, head branch equal to this run's branch (`production-release` or the exact `release-candidate/<sha>`), head SHA equal to this run's commit, `completed` with `success`, under 24 hours old;
   - exactly one artifact named `production-maintenance-<run id>-...`, not expired;
   - `verifyLinkedInProductionMaintenance` in `scripts/infrastructure/verify-sourcing-production-maintenance.ts` passes: production, `linkedin` profile, Inngest environment `production`, exact head `20261129093717` and floor `20261127081500`, and the Sending, Instantly, `snd06`, Triage reply and Slack gates all not `1`;
   - `pnpm db:hosted:provision -- production --verify-linkedin-production-bridge` passes.

   Pinned: "production applies exactly one provisioning path after its read-only maintenance preflight".

10. **Build production web candidate, Retain, Pull and Verify production workflow project settings, Build production workflow candidate.** As in staging. Source maps upload before the database changes.
11. **Capture canonical production web deployment, Capture canonical production workflow deployment.** Records the prior ids and URLs used for rollback.
12. **Preflight serving web deployment compatibility.** Same window rule and formats as staging (`legacy`, `window`, `sending`, `slack`, or `bootstrap`).
13. **Preflight serving workflow deployment compatibility.** Same window rule. For a ready serving deployment it also makes a signed `/api/inngest` probe and reads the serving function list. It records the function count and the id and trigger-count manifest for recovery. For a bootstrap it requires readiness 503 `initializing`, health ok and registry 503. Pinned: "checks web and workflow runtimes against their own schema floors" and "recovers the exact serving workflow registry instead of forcing the new registry".
14. **Test database contracts in disposable local Supabase.** Always. Runs `pnpm local:setup` then `pnpm db:test` on the runner's Docker. The test asserts it never uses `DIRECT_URL` or `--db-url`. Pinned: "runs production database contracts only on a disposable local database". Staging does not run this step.
15. **Provision hosted database.** Confirms the canonical web deployment is still the captured one, then runs the single command chosen above. The provisioner behavior is the same as staging stage 15 in `references/staging-stages.md`, with production environment pins. Pinned: "migrates once before cutting over workflows and then web". The three `pnpm db:hosted:provision -- production` occurrences are the verify, the apply and the plain call.
16. **Recheck serving web deployment after migration, Recheck serving workflow deployment after migration.** The captured predecessor must still be canonical and ready and must show the new schema head and floor with its own window.
17. **Deploy production workflow candidate, Check production workflow candidate, Record production workflow candidate identity.** `--prebuilt --prod --skip-domain` with the workflow allowlist. The candidate check covers liveness, readiness with exact keys and gates, and a signed registry probe with the function count literal and `mode` cloud.
18. **Cut over production workflow project domain, Check canonical production workflow.** `vercel promote`, then the canonical origin must resolve to the candidate id and URL, then liveness, readiness and registry again.
19. **Wait for candidate review operator unarchive.** Bridge only. Polls `GET /v2/apps/provena-workflows` for up to 120 seconds (at most 60 attempts) until `isArchived` is false. It sends no write request. Failing here retains maintenance. Pinned: "candidate review operator window follows canonical readiness and precedes registry sync" and "operator wait reads exact active app evidence and fails closed at its polling bound".
20. **Sync and verify production workflow registry.** Syncs the canonical `/api/inngest` to the `production` Inngest environment, then verifies the app (function count literal, not archived, sync app version equals `releaseSha`) and the exact function list and trigger counts. Same literals as staging. Pinned: "syncs the exact neutral registry and runs its hosted canary".
21. **Run hosted infrastructure canary.** Invokes `infrastructure-canary` with key `production-<run id>-<attempt>` and requires `COMPLETED` with `{"status":"ok"}`. This is the only smoke path.
22. **Restore, Deploy, Check candidate liveness and readiness, Record identity, Cut over, Check canonical liveness and readiness (web).** Same as staging stages 23 to 25. The production web deploy forwards the reviewed Sending and Slack gates and the Triage flags, and the Slack secrets only when the approval flag is `1`. Pinned: "web deploy forwards reviewed gates and the gated Slack credentials".
23. **Record deployment evidence.** Success only. Writes the "Production release" job summary: release SHA, database window, previous, candidate and canonical ids and origins for both projects, and runtime ranges.

## Failure steps

"Restore canonical deployments after failure" and "Verify recovered production service". See `references/rollback.md`. Pinned: "rollback admits supported web readiness formats and refuses invalid evidence".

## What the infrastructure test pins

`scripts/infrastructure/production-deployment-workflow.test.ts` asserts:

- push to `production-release` only, no dispatch, the lock, and the two project names and boundary counts;
- the authorize logic, including a run of the request validation against valid and invalid files;
- the exact order of 20 named steps and the three provisioning calls;
- the disposable-database test step and its isolation from hosted URLs;
- schema floors, gates and formats, the exact environment allowlists, registry literals and canary;
- the recovery logic for the serving registry and the accepted readiness formats;
- that the Member bootstrap workflow uses the branch the environment allows (`bootstrap-production-member.yml`);
- the bridge maintenance preview, the single apply path, and the operator wait with its polling bound.

## Where the docs and the YAML disagree

- `infrastructure/vercel/PRODUCTION_RELEASE.md` describes the request file with `releaseSha` and `bootstrapFoundation` only. The YAML and test also admit `linkedInProductionBridge`.
- Its Status paragraph records what was missing at its last verified date (for example release secrets and live backups). Re-check those facts against hosted state. Do not copy the paragraph forward as current.
- It describes the web deploy gates, but the allowlist test is the exact list.
