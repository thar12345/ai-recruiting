# Rollback and recovery

What the deploy workflows do when a release fails, and what an operator does afterward. Everything here is read from `.github/workflows/deploy-staging.yml`, `.github/workflows/deploy-production.yml`, their tests, `scripts/database/provision-hosted-database.ts`, and the Rollback sections of `infrastructure/vercel/README.md` and `infrastructure/vercel/PRODUCTION_RELEASE.md`. The older release and runbook text in git history (`git show dd58b15^:docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`, `git show dd58b15^:docs/OPERATIONS_RUNBOOKS.md`) was used to find what to verify. It is not a current source.

This skill only reports the rollback plan. Running a rollback, resync or incident response is a separate approved action. Incident handling after a failed release belongs to `operating-runbooks`.

## Contents

- [Rules that never change](#rules-that-never-change)
- [Reversible or forward-only](#reversible-or-forward-only)
- [Where the run failed](#where-the-run-failed)
- [Automatic recovery step](#automatic-recovery-step)
- [Production verification after recovery](#production-verification-after-recovery)
- [Forward-only summaries](#forward-only-summaries)
- [Operator steps afterward](#operator-steps-afterward)
- [Database login slots](#database-login-slots)
- [What to put in the report](#what-to-put-in-the-report)

## Rules that never change

- Never reverse an applied migration or edit migration history. Repair a database mistake with a reviewed forward migration (`infrastructure/vercel/PRODUCTION_RELEASE.md`, Rollback). Use `adding-a-migration` for that.
- The workflows do not roll the database back. The provisioner runs `supabase db push` after a dry run and has no down path.
- Recovery restores a prior immutable deployment only when the configured project domain still points at this run's own candidate. Any other deployment is left alone and the step fails.
- Do not weaken a check, force a promote, or hand-edit a domain to make recovery pass.

## Reversible or forward-only

Decide this before dispatch and say it in the report.

| Situation                                                                                           | Class                                                                                     | Why                                                                                                                |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Ordinary release. The predecessor's window covers the new head and floor (preflight check 5 passes) | Reversible for the applications                                                           | The workflow checks the predecessor's window before the migration and its live readiness again after it            |
| Any staging bridge or the production candidate review bridge                                        | Forward-only once the migration starts                                                    | The canonical domains are held by database-independent deployments and the old runtimes cannot serve the new floor |
| Staging empty contract upgrade                                                                      | Forward-only                                                                              | No automatic restore step runs. The old runtime may not support the new schema                                     |
| A release that adds a function or env var                                                           | Reversible only if the predecessor tolerates the new schema, and the registry is resynced | A rollback of the workflows project needs a resync to put the old registry back                                    |

## Where the run failed

| Failure point                                                                                                                      | Hosted state                                                                                                  | What happens                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before "Provision hosted database" (preflights, project checks, builds, CI gate, bridge preparation checks, serving compatibility) | No migration. Canonical domains unchanged. Candidates are built but not deployed. Source maps may be uploaded | If the previous ids were already captured, the recovery step finds the canonical deployments equal to them and only writes a summary. If the failure came earlier, the step is skipped. Fix and rerun |
| Inside "Provision hosted database"                                                                                                 | Some migrations may have applied                                                                              | No automatic repair. The migration ledger is forward-only. Fix the cause and rerun the same release. Do not hand-edit the ledger or the compatibility rows                                            |
| "Recheck serving ... after migration" fails                                                                                        | Database advanced. The predecessor failed to prove it can serve it                                            | The predecessor is not a safe target. Repair forward, for example with a compatible candidate through a reviewed path                                                                                 |
| After a workflow or web candidate is deployed but before promotion                                                                 | Candidate exists, domains unchanged                                                                           | Recovery sees the canonical id equals the previous id. Nothing to restore                                                                                                                             |
| After the workflow cutover or the web cutover                                                                                      | A domain points at this run's candidate                                                                       | Recovery rolls the domain back to the previous immutable deployment and verifies it                                                                                                                   |
| After Inngest sync was attempted                                                                                                   | The cloud registry may list the new functions                                                                 | Recovery resyncs the previous workflow deployment's registry. See the first-release exception below                                                                                                   |

## Automatic recovery step

Step "Restore canonical deployments after failure" runs when the job fails and both serving ids were selected. It is `failure() && ...` and is skipped for a staging empty upgrade.

For each project in turn (web, then workflows), it polls up to 12 times, 5 seconds apart:

1. Inspect the canonical origin. It must be `READY`, target `production`, with the expected project name.
2. If the id equals the previous serving id, that project is restored.
3. If the id equals this run's candidate id, run `vercel rollback <previous url> --yes`, then poll again.
4. If it is any other id, print "Refusing to replace an unexpected canonical ... deployment", mark recovery failed and stop that project.

For workflows, once the previous deployment is back, if the Inngest sync outcome was `success` or `failure`, it posts a sync of the canonical `/api/inngest` URL and requires `appId` `provena-workflows` and status `success` or `duplicate`. A failed sync marks recovery failed.

The step writes a "Staging release recovery" or "Production release recovery" job summary with the previous, recovered and any retained ids, and fails the job if any recovery check failed. A web failure also rolls the workflow deployment back, because recovery acts on both projects.

Under a staging bridge, the "previous" ids are the database-independent bridge deployments, not the old database-backed ones. Recovery returns to those. Pinned by "preflights hosted credentials and restores exact deployments on failure" in the staging test.

### First-release exception

If the previous workflow deployment was a bootstrap (no cloud registry) and the Inngest sync was attempted, the bootstrap cannot recreate an unsynced cloud registry. Recovery then keeps the already-verified workflow candidate as the recovered deployment (`retain_workflow_candidate`) and retries the canonical sync. Web still rolls back on its own. Every later release has a credentialed predecessor, so this does not apply. Pinned by "allows only the two recorded liveness bootstraps" and "recovers the exact serving workflow registry instead of forcing the new registry".

## Production verification after recovery

Step "Verify recovered production service" runs when the restore step succeeded:

- web: canonical id equals the previous id, `/api/health` is `{"status":"ok"}`, and readiness matches the captured previous format (`bootstrap` is 503 `initializing`; `legacy`, `window`, `sending` and `slack` are checked against their exact key sets and the previous window);
- workflows: canonical id equals the recovered id, health is ok, readiness matches the previous window (or the target window for a retained candidate), and the signed registry probe returns the captured function count;
- if the registry was resynced: the function list must equal the previous manifest of ids and trigger counts, and `infrastructure-canary` is invoked again with key `production-recovery-<run id>-<attempt>` and must complete with `{"status":"ok"}`.

It writes "Production release recovery verification" to the job summary. Staging has no equivalent verification step, so after a staging recovery the owner confirms canonical identity, liveness and readiness by hand.

## Forward-only summaries

Two failure-only steps explain the state to the operator:

- "Record empty staging upgrade recovery" (when the database step did not skip): the database may have advanced past the old runtime. Preserve applied migrations and any promoted candidate. Do not roll back to an incompatible deployment. Keep Auth providers disabled. Rerun the exact main revision with the same input after the fix. Candidate readiness, registry and canary checks all remain required.
- "Record staging contract bridge recovery": the canonical domains may be held by the database-independent bridge and the database may have advanced. Preserve every row and migration. Do not restore database-backed applications after migration starts. Keep Auth providers disabled. Rerun the exact main revision with the same bridge input.

There is no matching summary step in production. For the candidate review bridge, read the "Production release recovery" summary and follow the owner's maintenance procedure before any rerun. The unarchive wait step says to retain maintenance when its 120 second window is missed.

## Operator steps afterward

Not run by this skill. They come from the README rollback text and the earlier runbook, checked against the YAML above.

1. Stop. Record the Git SHA, the schema head and floor, the previous and candidate deployment ids from the job summary, and the failing step.
2. If the migration did not apply, fix the cause and rerun the release. Do not deploy applications that expect the new schema.
3. If recovery failed, run `vercel rollback <previous-url> --yes` for a previously verified production deployment whose runtime range includes the current schema. Re-check canonical identity, `/api/health` and authenticated readiness.
4. When the workflows project is restored, resync the canonical `/api/inngest` URL and rerun the infrastructure canary.
5. Record the failed and restored ids in the incident timeline.
6. Earlier runbook guidance that no workflow step enforces: pause new bulk triggers outside the recovered range, disable an affected provider adapter while preserving outbox and inbox intent, and run any feature-owned smoke paths. Take these to `operating-runbooks`.
7. Never delete or edit a production migration row.

## Database login slots

`WEB_DATABASE_URL` and `WORKER_DATABASE_URL` name logins ending in `_blue` or `_green`. `hostedRuntimeProvisioningSql` in `scripts/database/provision-hosted-database.ts` touches only the selected slot's two logins. It sets a password only when it creates a login or enables one that could not log in. An existing login keeps its password, and the provisioner then connects with the supplied URL to prove it works.

Consequences for rollback:

- A deployment carries the database URL it was built with. A predecessor on the other slot keeps its own working logins when the release switches slot. A slot switch is a deliberate rotation and should be named in the report.
- Do not drop or lock the previous slot's logins until no rollback target uses them.
- Reusing the same slot with a new password in the secret fails the provisioner's connection check. It does not change the stored password.

## What to put in the report

- Class: reversible or forward-only, with the reason from the first table.
- The predecessor: the last released SHA and the window check result from preflight check 5.
- The recovery path: automatic step, first-release exception if relevant, and the manual fallback.
- Whether a registry resync is needed, and that the canary reruns.
- The slot and whether this release rotates it. Mark it unverified if the owner has not said.
- Who runs recovery and who decides when to stop and hand off to `operating-runbooks`.
