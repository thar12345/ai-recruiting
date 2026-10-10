# Runbook: production backup alarm

Hosted. Read `guardrails.md` first. Every step marked EXPLICIT stops for approval.

Contents: trigger, preconditions, steps, verification, rollback, evidence, bring-up reference, drift notes.

## Trigger

An email from the backup alarm topic for one of three CloudWatch alarms defined in `infrastructure/aws/production-backup-foundation.json`:

| Alarm                                       | Meaning                                                                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `provena-production-backup-workflow-failed` | The protected workflow reported a failed or cancelled run. Edge-triggered, one-minute, missing data counts as healthy.   |
| `provena-production-backup-unhealthy`       | The newest completion record is missing, unreadable, deleted, overwritten or malformed. Also fires if the monitor stops. |
| `provena-production-backup-stale`           | No verified completion for 26 hours.                                                                                     |

Anchor note: the three alarm descriptions link to a heading in a documentation file that was deleted. That link no longer resolves. This reference is the replacement. Retargeting the links is a template change in `infrastructure/aws/production-backup-foundation.json` and needs the reviewed change-set path in `infrastructure/aws/README.md`. Do not edit the live alarms by hand.

## Preconditions

- Operator identity is a non-root company-account identity (`infrastructure/aws/README.md`, Preflight).
- Names to read from config, not to paste: `PROVENA_AWS_PROFILE`, `PROVENA_AWS_REGION`, `PROVENA_AWS_STACK`, `PROVENA_BACKUP_BUCKET`. The workflow reads `AWS_BACKUP_BUCKET` from the `production-backup` GitHub environment.
- Workflow: `.github/workflows/backup-production.yml` (daily schedule, manual dispatch from `main` only, concurrency group `production-backup`).

## Steps

1. Record which alarm fired, its state-change time, the last successful workflow run and the newest completion key. Do not record completion contents or any source credential. (approval: none)
2. Read run metadata. (approval: none, read-only GitHub metadata)
   `gh run list --workflow backup-production.yml --branch main --limit 5`
   `gh run view <run-id> --log-failed`
3. For `workflow-failed`: find the first failing step. A source capture failure (`pnpm backup:production:create`) and a destination or recovery failure (`:publish`, `:verify`) have different owners. Do not bypass a failed check. Never write a completion marker by hand. (approval: none)
4. For `unhealthy`: invoke the monitor once and read only its fixed-field log. (approval: EXPLICIT, hosted read)
   `aws lambda invoke --profile "$PROVENA_AWS_PROFILE" --region "$PROVENA_AWS_REGION" --function-name provena-production-backup-monitor /dev/null`
   Then read log group `/aws/lambda/provena-production-backup-monitor` and S3 version metadata under `completions/`:
   `aws s3api list-object-versions --profile "$PROVENA_AWS_PROFILE" --region "$PROVENA_AWS_REGION" --bucket "$PROVENA_BACKUP_BUCKET" --prefix completions/`
   Look for a missing current object, a delete marker, an overwrite, the wrong SSE-KMS key or a malformed record. Never delete a version or overwrite retained evidence.
5. For `stale`: confirm the schedule ran and the last completion time. When source and destination are healthy, dispatch exactly one protected run. (approval: EXPLICIT, hosted workflow dispatch)
   `gh workflow run backup-production.yml --ref main`
   `gh run watch <run-id> --exit-status`
   Concurrency prevents overlapping backups.
6. Interpret a missing immediate metric. It can mean hard cancellation or failed OIDC. A red run whose backup completed can mean only the final metric publication failed. The hourly monitor is the backstop, not permission to wait past 26 hours. (approval: none)

## Verification

Close only when all hold: a new workflow run finished publication and isolated recovery; the hourly monitor published healthy and fresh metrics; all three alarms read `OK`; any health or staleness recovery email reached the owned address. The workflow-failed alarm sends no `OK` email by design. A missed Storage RPO or suspected deletion or overwrite escalates through the standard incident sequence in `guardrails.md`.

## Rollback

There is nothing to undo for reads. A redundant dispatch cannot overlap, but it cannot be cancelled safely once capture starts; let it finish. Retained backup objects are never removed by this runbook (the destination role has no delete permission).

## Evidence to record

Alarm name, state-change time, run ID, failing step name, completion key (the date and run-attempt form, no contents), monitor invocation time, final alarm states. No bucket name, role ARN or account id.

## Bring-up reference (initial setup, hosted, EXPLICIT throughout)

Needed only when the production backup path is first created. Names only:

- Database login: `pnpm backup:database:provision -- production` (`scripts/backup/provision-database-login.ts`; accepts only `production`). Needs `DIRECT_URL`, `BACKUP_DATABASE_URL` and `SUPABASE_PROJECT_REF` set privately with different passwords.
- `production-backup` environment variables: `SUPABASE_PROJECT_REF`, `SUPABASE_STORAGE_S3_ENDPOINT`, `SUPABASE_STORAGE_S3_REGION`, `AWS_BACKUP_ROLE_ARN`, `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION`. Secrets: `BACKUP_DATABASE_URL`, `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`, `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`. No long-lived destination AWS key.
- First run: `gh workflow run backup-production.yml --ref main`, then require the isolated recovery step, the completion object, a monitor run and three `OK` alarms.
- The workflow's own commands are `pnpm backup:production:create -- <backup-id> <absolute-output-directory>`, `:publish -- <backup-id> <absolute-bundle-directory>` and `:verify -- <backup-id>`. A `<backup-id>` is `YYYY-MM-DD/<run-id>-<attempt>`. Use the protected workflow for production so source and destination credentials stay separated.
- Every new `app` table or Storage bucket must be classified in `infrastructure/backups/production-classification.json` (`scripts/backup/classification.ts`). CI fails on an unclassified table.

## Drift notes

- removed: the "Environments, Secrets, and Deployment" document no longer exists in the tree. Use `.github/workflows/backup-production.yml` and `infrastructure/aws/README.md` for names and checks.
- changed: `infrastructure/aws/README.md` still links to a deleted bring-up heading. Use the section above.
- Retention (35 daily, 12 monthly) is a goal. The template gives the backup bucket no object expiration and no Object Lock (only the access-log bucket expires); check `infrastructure/aws/production-backup-foundation.json` before claiming either.
