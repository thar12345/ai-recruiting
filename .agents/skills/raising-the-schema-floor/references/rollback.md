# Rollback

Contents: the rule, recovery by failure point, what the workflows restore on their own, manual recovery, a red readiness check, data repair, repository-level rollback, and what never to do.

Every step marked **REQUIRES APPROVAL** touches a hosted system. Get task-specific approval and verify the target first (`references/staging-rehearsal.md`, "Target verification").

## The rule

Never reverse an applied migration or edit migration history (`infrastructure/vercel/README.md`, "Rollback"; `infrastructure/vercel/PRODUCTION_RELEASE.md`, "Rollback"). After the floor rises, an older runtime must never serve the new schema. Recovery is forward only.

A floor raise also removes the usual safety net. Before the raise, the previous deployment is a valid rollback target. After it, the previous deployment fails readiness by design. Plan the recovery target before the release, not during it.

## Recovery by failure point

| Where it failed                                                        | State                                  | Action                                                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Local gates or CI                                                      | Nothing hosted changed                 | Fix and push. Use `repairing-ci` for a red PR.                                                                                                 |
| Maintenance preparation (`prepare-*`)                                  | Routing may be partly applied          | Keep the maintenance routing already applied. Read both canonical identities. Rerun with fresh, identity-checked inputs. **REQUIRES APPROVAL** |
| Snapshot or restore proof                                              | Maintenance still in place             | Retake the snapshot or fix the proof. Do not release without a passing `restore-proof.json`. **REQUIRES APPROVAL**                             |
| Read-only `--verify-...-contract-bridge` or any pre-migration gate     | Database untouched                     | Fix the pin, the source list or the settings. Rerun. Never widen a pin to pass.                                                                |
| The apply step failed before commit                                    | Database at an admitted source pair    | Fix the cause. Rerun the same commit and the same bridge input.                                                                                |
| Migrations applied, a later step failed (candidate, sync, canary, web) | Database advanced, floor raised        | Forward recovery below.                                                                                                                        |
| Release succeeded, a problem appears later                             | Database advanced, runtimes compatible | Repair with a reviewed forward migration and an ordinary release. Keep the floor.                                                              |

## Forward recovery after the migration starts

1. Stop. Do not restore an older database-backed runtime. Do not rerun with a different bridge.
2. Keep every applied migration and every hosted row.
3. Keep Auth providers and positive gates closed (gate variables deleted, not `0`). Keep the Inngest app archived until a compatible worker is canonical and its registry is verified.
4. The canonical domains hold either the database-independent maintenance deployments or an already verified compatible candidate. Confirm which, by reading both canonical deployment identities. Verify a candidate's identity before using it as the recovery source.
5. Correct the cause in the repository. Go through the normal PR path.
6. Rerun the same transition from `main` (staging) or through the reviewed request (production) with the same bridge input. The boundary rows admit the intermediate pairs, so an interrupted migration resumes. A changed source or target needs a new reviewed bridge.

`.github/workflows/deploy-staging.yml` writes this guidance to the job summary in the step "Record staging contract bridge recovery". It states that the canonical domains may be held by the maintenance deployments, that the database may have advanced, and that the run should be repeated with the same input.

## What the workflows restore on their own

- Staging step "Restore canonical deployments after failure": it restores the prior deployment only when the project domain still points at this run's candidate, verifies the restored identity, and resyncs the prior workflow registry when sync was attempted. It refuses to overwrite an unexpected deployment. For a bridge, the prior serving deployment is the maintenance deployment, which is the safe target.
- Production has the same guard (`infrastructure/vercel/PRODUCTION_RELEASE.md`, "Rollback").
- After the first Inngest sync has begun on a credential-free bootstrap, the verified workflow candidate is kept and its sync is retried, and web rolls back separately (`infrastructure/vercel/README.md`, "Rollback").

## Manual recovery (REQUIRES APPROVAL)

Use this only when automatic recovery failed.

1. Identify a previously verified immutable production deployment whose compiled range includes the current database window. Check it with the rule: its `runtimeMinimumSchemaRevision` is at most the database head, and its `runtimeMaximumSchemaRevision` is at least the database floor. After a floor raise only the maintenance deployments and builds from the new revision qualify.
2. Run `vercel rollback <previous-url> --yes` for that deployment, using the pinned CLI version of the workflow.
3. Recheck canonical identity, `/api/health` and authenticated `/api/ready` for both apps.
4. When restoring workflows, resync the canonical `/api/inngest` URL to the right Inngest environment and run the infrastructure canary.
5. Record the failed and restored deployment ids in the incident timeline, not in the repository.

## Readiness reports `schema_incompatible`

The readiness routes (`apps/web/src/app/api/ready/route.ts`, `apps/workflows/src/app/api/ready/route.ts`) return `503` with one of `database_unreachable`, `schema_incompatible` or `initializing`. For `schema_incompatible`:

1. Read the database head and floor and each app's minimum and maximum from authenticated `/api/ready` and the release job summary. **REQUIRES APPROVAL** for the hosted read.
2. Compare with the rule in `references/compatibility-model.md`. Find which side is wrong: a build older than the floor, or a build newer than the head.
3. Fix the side that is wrong. Either route the project domain to an immutable deployment whose range includes the database, or run the reviewed release workflow that applies the missing migration. Verify the exact restored deployment id.
4. Do not change compatibility constants, ledger rows or workflow expectations only to turn readiness green.
5. After recovery, verify grants, RLS and protected functions, and run the synthetic command or workflow, before reopening claims. No checked code pauses worker claims on an incompatible schema, so check the worker explicitly.

For a wider incident, hand off to `operating-runbooks`.

## Data repair

- Repair mistakes with a reviewed forward migration. Never delete or edit a migration row on a hosted database.
- The encrypted maintenance snapshot and its `restore-proof.json` are recovery evidence. No checked script restores that snapshot into a hosted project. The restore code (`scripts/backup/staging-maintenance-restore.ts`) targets a disposable local container only. A hosted restore is a separate, reviewed, explicitly approved recovery. **REQUIRES APPROVAL**
- The production backup restore (`scripts/backup/restore-production-backup-hosted.ts`, `infrastructure/aws/README.md`) clears Auth bindings by design. It is not an equivalent of the maintenance snapshot. Do not use it as a rollback for a bridge.
- Keep the stored values that older rows rely on legal when you drop an object. `supabase/migrations/*_retire_candidate_review_skip.sql` left the `skipped` disposition and the enum label in place and asserts it, so no row needs rewriting.

## Repository-level rollback

- Before merge: amend the branch.
- After merge and before a hosted release: add a forward migration or a follow-up change. Do not delete the merged migration. `pnpm lint:schema-compatibility` and the checked migration inventory expect the newest file to equal the head constant.
- After a bridge is retired by a newer head, a transition that still needs the old bridge needs a new reviewed bridge. See `references/bridge-lifecycle.md`, Stage 5.

## Never

- Route an older runtime onto the new schema.
- Edit the floor constants, ledger rows or pins to get green.
- Run a hosted restore, a provisioner mode, a workflow dispatch or a Vercel or Inngest write without approval and target verification.
- Force-push, merge your own PR, or disable a workflow.
- Cite the deleted Operations runbook as current.
