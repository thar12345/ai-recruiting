# Runbook: PostgreSQL restore, and Storage loss or orphans

Hosted. Read `guardrails.md` first. Every step marked EXPLICIT stops for approval and needs two-person sign-off where noted.

Contents: trigger, preconditions, restore steps, Storage steps, recovery drill, verification, rollback, evidence, recovery inventory, table notes, drift notes.

## Trigger

- Data loss or corruption in the hosted database, or loss of the hosted project.
- Missing or orphaned private Storage objects (an `app.file_artifacts` row with no object, or an object with no row).
- A scheduled rehearsal of the recovery path.

## Preconditions

- Critical incident declared. Writes and provider side effects frozen.
- The accepted restore point is recorded against the objectives: database RPO of 15 minutes once point-in-time recovery is enabled, Storage RPO of 24 hours, RTO of 4 hours for core data. Two-person approval for the restore decision.
- The retained backup path exists (`production-backup-alarm.md`). Workflow `.github/workflows/recovery-drills.yml` restores into a dedicated recovery project only. It is not a production cutover.

## Steps: database

1. Freeze outbound work. Clear `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and `SENDING_RELEASE_ENABLED` and release, and pause the three outbox dispatchers in the Inngest dashboard (`outbox-inbox-backlog.md`). (approval: EXPLICIT, hosted)
2. Restore the Supabase backup or point-in-time snapshot into a separate project first, in the Supabase console. Never overwrite the only recoverable project during diagnosis. (approval: EXPLICIT, hosted, two-person)
3. Verify the restored project. Read-only SQL through a protected shell: migration and schema revision (`app.schema_revisions`), constraints, the Before User Created Auth hook, RLS and grants, event projections, outbox and inbox lease state, row counts. (approval: EXPLICIT, hosted read)
4. Reprovision runtime logins and the schema window on the target. (approval: EXPLICIT, hosted write)
   `pnpm db:hosted:provision -- <staging|production>`
   It uses blue/green login slots (`scripts/database/provision-hosted-database.ts`). Update the hosted secrets `WEB_DATABASE_URL` and `WORKER_DATABASE_URL` afterwards (`leaked-credential.md`, step on database credentials).
5. Reconfigure Auth redirects and hooks, and check any Vault or root-key dependency (provider keys are environment secrets, so re-issue them if there is any doubt about the restored project's key custody) (`provider-outage-or-revoked-credential.md`). (approval: EXPLICIT)
6. Point a staging smoke deployment at the restored project. Run the database, security, application and workflow suites. Plan production cutover as its own approved release (`preflighting-a-release`). (approval: EXPLICIT)
7. Reconcile provider state from the restore timestamp forward before any send resumes. Bound concurrency and watch for duplicates. Check for suppressions recorded after the restore point and re-apply them through the protected suppression command before outbound work reopens. (approval: EXPLICIT)

## Steps: Storage loss or orphans

1. Pause only upload normalization and deletion lifecycle jobs, not the whole app. (approval: EXPLICIT, hosted)
2. Compare `app.file_artifacts` size, checksum and status with the retained manifest and the Supabase object listing. Read-only. (approval: EXPLICIT, hosted read)
3. Restore missing immutable objects to quarantine. Verify checksum and MIME type, then promote. Do not trust filenames. (approval: EXPLICIT)
4. Delete an orphan only after the retention window and two-source confirmation. Keep raw provider evidence that an active incident needs. (approval: EXPLICIT, two-person)
5. Reissue expired signed links. Never make a bucket public as a shortcut. (approval: EXPLICIT)

Backup restores database rows. Storage object bytes, Auth state, Vault keys, runtime logins and platform configuration come back separately.

## Rehearsal: recovery drill

Requires a dedicated recovery Supabase project (not staging, not production, no app traffic, no runtime credentials) and the `production-recovery` GitHub environment limited to `main`.

- Variables: `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION`, `AWS_RESTORE_ROLE_ARN`, `PRODUCTION_SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `SUPABASE_STORAGE_S3_ENDPOINT`, `SUPABASE_STORAGE_S3_REGION`. Secrets: `DIRECT_URL`, `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`, `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`. The production and staging refs identify forbidden targets only. The Storage keys bypass Storage RLS and belong only in that environment.
- The backup must have been created at the checked schema head and floor.
- Dispatch with a second typed ref. (approval: EXPLICIT, hosted workflow dispatch)
  `gh workflow run recovery-drills.yml --ref main -f backup_id='<exact-backup-id>' -f confirm_recovery_project_ref='<recovery-project-ref>'`
  `gh run watch <run-id> --exit-status`
- After a failed or cancelled drill, do not start another until cleanup passes. (approval: EXPLICIT)
  `gh workflow run recovery-cleanup.yml --ref main -f confirm_recovery_project_ref='<recovery-project-ref>'`
  The same command runs from a protected shell as `pnpm backup:production:restore:hosted -- cleanup <recovery-project-ref>` with recovery-only credentials. If it reports preserved Auth identities or login-capable `provena_*` roles, do not weaken the check: recreate the recovery project.
- The drill restores the classified `app` data and classified Storage inventory, clears every Member and Auth binding, and proves zero Auth users. It does not restore Auth, Vault, runtime logins, provider configuration or unclassified Storage, and it makes no full-RTO claim.

Local rehearsal, no approval: `pnpm backup:recovery:smoke` (`scripts/backup/verify-production-backup-recovery.smoke.ts`). It starts local Docker services, so run it only on a Docker-capable runtime and follow the ordering rules in `AGENTS.md`.

## Verification

Health and readiness pass on both apps; `/api/ready` reports a compatible window (`schema-incompatibility.md`); consistency queries match the pre-incident counts within the accepted restore point; a synthetic non-client path succeeds; no duplicate provider effects after reconciliation.

## Rollback

Do not overwrite the source project until the restored one is verified and cutover is approved. A failed restore leaves the original untouched. Repair mistakes with a reviewed forward migration (`adding-a-migration`), never by editing a migration row.

## Evidence to record

Restore point and the RPO it implies, the approvers, backup ID, workflow run IDs, schema and runtime revisions before and after, row-count comparison summary, and which inventory items were reconfigured. No refs, bucket names or data.

## Recovery inventory (not covered by a database backup)

Auth providers, redirects and hooks; Storage bucket settings; Vault and root-key behavior; Vercel projects and variables; Inngest apps and keys; Slack manifest; provider connections.

## Table notes

- `heyreach-exports` is an exported private bucket. Restore its exact bytes together with `file_artifacts`, `exports` and `export_rows`. An orphan upload is retained and unreadable; never delete it because a commit response was lost.
- `app.contact_bounce_applications` is exported and is the only record of which observation applied which membership projection. Never regenerate it by replaying delivery events against restored memberships.
- `app.enrichment_policy`, `app.ai_prompt_versions` and `app.schema_revisions` are migration-recreated. After restore, re-review any policy tuning and credit price before activating enrichment. Missing price is unknown cost, not zero.
- `app.autonomous_sourcing_policy_changes` is exported and `app.autonomous_sourcing_policy_versions` is migration-recreated. The restore's data load writes each operator version again from its change row through an insert trigger, so no restore step may disable triggers (`--disable-triggers`). After a restore run `pnpm --silent autonomous-sourcing:policy show` and compare the version with the one on record (`autonomous-sourcing-policy.md`, "After a restore").
- Authority for classification is `infrastructure/backups/production-classification.json`.

## Drift notes

- removed: the M6 and M7 migration preflight paragraphs. Those migrations are applied history, not a procedure. Their recovery rules are the table notes above.
- removed: the target 35 daily and 12 monthly retention is not enforced by any checked automation.
