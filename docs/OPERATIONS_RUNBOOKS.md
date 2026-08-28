# Provena OS Operations and Runbooks

**Status:** Target V1 operating contract; web/workflow liveness and authenticated database readiness, local and checked hosted workflow canaries, the combined staging release, AWS backup destination template, protected production backup capture/publication, isolated local database recovery verification, and external backup-health alerting are available, while the first credentialed hosted canary run, live backup resources, general application observability, and hosted recovery execution remain pending<br>
**Last updated:** August 28, 2026

This document defines what “healthy” means and the first response to common failures. It does not replace provider-specific status pages or legal/security incident procedures.

The infrastructure sequence owns neutral health/readiness, logging, release,
backup, and recovery mechanisms. Product-specific alerts and runbooks for
Slack, providers, Auth, Storage objects, Vault credentials, inbox/outbox, and
business records become executable only with the full-stack feature that owns
those resources. Their target handling remains documented here, but it does not
claim those resources or workflows currently exist.

## Ownership and objectives

Assign a named primary and backup owner for application, database, integrations, security, and release operations in the company password manager/infrastructure inventory. The on-duty engineer owns triage; product/CPL owns client communication; only an approved incident lead makes destructive recovery decisions.

Initial V1 objectives:

| Objective                                   | Target                                                         |
| ------------------------------------------- | -------------------------------------------------------------- |
| Operator web availability                   | 99.5% monthly, excluding announced maintenance                 |
| Slack/Instantly callback durable acceptance | 99.9% successful valid requests; p95 under 1 second            |
| Interactive outbox start                    | p95 under 2 minutes; normal path under 10 seconds              |
| Recovery point objective, PostgreSQL        | 15 minutes after PITR is enabled                               |
| Recovery point objective, Storage objects   | 24 hours                                                       |
| Recovery time objective                     | 4 hours for core OS/database; 8 hours for historical artifacts |
| Critical acknowledgment                     | 15 minutes during operating hours                              |

Provider outages do not make the web unhealthy. They make the affected connection degraded and preserve/retry committed work.

## Health endpoints

Both current deployables expose:

- `GET /api/health`: public liveness with no dependencies. It returns exactly `200 { "status": "ok" }` and never exposes environment variables, hostnames, provider state, or stack traces.
- `GET /api/ready`: requires `Authorization: Bearer $HEALTHCHECK_TOKEN`; checks the deployable's web or worker database login through a one-connection profile with one-second connection/query budgets and verifies that the compiled runtime window overlaps the database head/floor window. Success returns exactly `status`, `schemaRevision`, `minimumRuntimeSchemaRevision`, `runtimeMinimumSchemaRevision`, and `runtimeMaximumSchemaRevision`; failures return `401 { "status": "unauthorized" }` or `503` with one safe reason code: `database_unreachable`, `schema_incompatible`, or `initializing`.

The staging release checks both protected production-target candidates while
the prior project deployments remain canonical. It cuts over workflows first,
repeats liveness and readiness, verifies the cloud registry, and runs the
triggerless infrastructure canary before cutting over and rechecking web. The checked path awaits its first
credentialed dispatch.

The current triggerless infrastructure canary proves only registry and durable
execution plumbing and writes no product state. Workflow health is not inferred
from HTTP alone: each feature that creates scheduled work, `job_runs`,
inbox/outbox state, dead letters, or provider cursors also adds its own health
signals and runbook.

## Logs, traces, and errors

The current readiness paths emit one JSON failure event with only timestamp,
level, event, service, validated environment/version (or the fixed `unknown`
sentinel while initializing), and safe reason code. It never forwards the
configuration exception, request authorization, database URL, or driver error.
General observability remains a later infrastructure capability.

The remaining target is:

- Pino emits JSON in staging/production and readable logs locally.
- Sentry captures web/browser/workflow errors and releases. OpenTelemetry exports request, database, workflow, and provider spans through each deployable's configured OTLP endpoint.
- Propagate `request_id`, `correlation_id`, `causation_id`, `app_version`, `schema_revision`, `service`, `environment`, `member_id` or external actor opaque ID, `company_id`, `role_id`, `candidacy_id`, `outbox_event_id`, `inngest_run_id`, `provider`, and `provider_connection_id` when applicable.
- Never attach personal email, phone, LinkedIn URL, message body, transcript/JD/profile text, raw webhook, cookies, authorization headers, database URLs, or provider credentials.
- Hash IP addresses with a rotating environment-specific audit salt if retained. Do not log full client IPs by default.
- Hosted logs retain 30 days, Sentry issues/traces 90 days initially, and database Audit Events at least one year pending legal policy. Shorten payload retention where possible.

The future shared redaction layer is tested against nested objects, headers,
URLs/query strings, thrown SDK errors, Inngest step results, and Sentry
breadcrumbs. A failed redaction test blocks release once those surfaces exist.

## Alerts

Send warning alerts to `#provena-alerts` and email; critical alerts also page the designated on-duty owner. Every alert links a dashboard/query/runbook and contains environment plus correlation/provider IDs, not PII.

The checked production-backup monitor currently implements the owned email path
only: any reported workflow failure, invalid/unreadable completion, missing
hourly health metric, or completion age of 26 hours enters alarm. Slack routing
and paging remain part of the general observability capability and must not be
claimed until their company-owned destinations and escalation owners exist.

| Signal                        | Warning                         | Critical                                                     |
| ----------------------------- | ------------------------------- | ------------------------------------------------------------ |
| web/workflow liveness         | 2 consecutive minutes           | 5 minutes or both apps unavailable                           |
| readiness                     | 2 consecutive failures          | schema incompatibility after release or 5 minutes DB failure |
| interactive outbox age        | 1 minute                        | 2 minutes                                                    |
| any eligible outbox age/count | 2 minutes or 100 rows           | 10 minutes, 1,000 rows, or any dead letter                   |
| webhook inbox age             | 2 minutes                       | 10 minutes or any interactive dead letter                    |
| scheduled workflow canary     | 10 minutes stale                | 20 minutes stale                                             |
| provider cursor               | 2x expected interval            | 30 minutes for replies/suppression; 2 hours otherwise        |
| Slack card posting            | 2 retries or 2 minutes          | pending/failed 10 minutes                                    |
| suppression/send safety       | any failed/unknown safety check | any send observed after a newer suppression                  |
| bounce rate                   | above 3% rolling 24h per inbox  | 5% or provider/domain warning                                |
| inbox warmup                  | ready -> non-ready regression   | sends attempted while non-ready                              |
| callback signatures           | unusual 5-minute increase       | sustained attack/valid provider suddenly failing             |
| database capacity             | 70% connections/storage         | 85% or transaction exhaustion                                |
| error rate                    | 2% over 5 minutes               | 5% interactive over 5 minutes                                |

Tune noisy thresholds only with recorded evidence; do not disable a safety alert to clear noise.

## Backup and restore policy

Before live PII:

- production Supabase is on a plan with daily backups and PITR sufficient for a 15-minute database RPO;
- a company-controlled AWS account owns an S3 backup bucket in `us-east-1` with versioning, blocked public access, SSE-KMS using a dedicated key, least-privilege backup/restore roles, access logging, and lifecycle policy;
- a daily logical PostgreSQL export and daily Supabase Storage object/manifest copy are encrypted into the backup bucket;
- retain 35 daily and 12 monthly logical snapshots; PITR retention follows the selected Supabase plan;
- database exports exclude/handle Vault plaintext safely, never print credentials, and include checksums plus schema/app version metadata;
- quarterly, restore PostgreSQL and Storage into isolated non-production resources, reprovision runtime logins, rotate/revalidate dynamic credentials, and run the complete smoke suite;
- backup deletion/object-lock policy and candidate-data retention are reviewed with counsel before production.

The checked
[`production-backup-foundation.json`](../infrastructure/aws/production-backup-foundation.json)
implements the destination boundary: a retained, versioned, blocked-public S3
bucket, dedicated rotating KMS key, separate SSE-S3 access-log bucket, exact
GitHub OIDC write/verify role, and separately trusted read-only restore role.
It also defines an hourly read-only Lambda monitor, 30-day logs, custom backup
health metrics, three CloudWatch alarms, and an encrypted SNS email destination.
Its [deployment runbook](../infrastructure/aws/README.md) requires a non-root
company-account identity, pre-existing-resource inventory, a reviewed
non-executed change set, termination protection, post-deploy verification, and
drift detection. The OIDC prerequisite is already provisioned as an empty
`production-backup` GitHub environment with one exact `main` branch policy.
The effective `protect-main` ruleset has no bypass, requires PR-only updates and
the latest `Verify` result, and blocks deletion and force pushes. Its approval
count remains zero only while the repository has one write-capable owner; add a
second reviewed owner and require one approval before live backup data.
Until the AWS runbook records a successful live deployment, the AWS side is
tooling rather than a provisioned resource. No production Supabase project
exists yet, the local `browser-login` AWS session is expired and currently
configured through a forbidden root identity, and the `production-backup`
environment has zero variables and zero secrets. The foundation deliberately
configures no backup-object expiration or Object Lock before the pending legal
decision.

Supabase database backups do not restore Storage object bytes or all external platform configuration. Maintain a recovery inventory for Auth provider settings/redirects/hooks, Storage bucket settings, Vault/root-key behavior, Vercel projects/variables, Inngest apps/keys, Slack manifest, and provider connections.

The checked [backup workflow](../.github/workflows/backup-production.yml) runs at
`05:17 UTC` daily and supports manual dispatch from protected `main`. It exports
classified `app` data through `provena_backup_login` with a pinned PostgreSQL
17.6 `pg_dump` container, copies classified private Storage objects through
Supabase's server-only S3 endpoint, and then discards the source AWS-compatible
credentials before assuming the destination role through GitHub OIDC. Supabase
S3 access keys bypass Storage RLS and therefore may exist only as secrets in
this workflow environment. The workflow uploads no GitHub artifact and has no
destination delete permission. After publication, it starts the checked local
Supabase foundation and performs recovery verification using only short-lived
AWS credentials and destination configuration; production database and Storage
source secrets are not exposed to the recovery step.

Every bundle contains a data-only custom PostgreSQL archive plus an exact
manifest of schema/application revisions, table dispositions, Storage source
keys and ETags, byte counts, and SHA-256 digests. Publication first verifies
the destination role, versioning, public-access block, SSE-KMS configuration,
and KMS key; it then writes to a fresh
`runs/<YYYY-MM-DD>/<run-id>-<attempt>/` prefix, downloads the complete bundle,
rechecks its manifest and checksums, and writes
`completions/<YYYY-MM-DD>/<run-id>-<attempt>.json` last. The current generic
classification marks only `app.schema_revisions` as migration-recreated and
lists no Storage buckets, because infrastructure has created no product data
or buckets. Every future `app` table and Storage bucket must be added to
[`production-classification.json`](../infrastructure/backups/production-classification.json)
by its owning full-stack feature. Local health and CI fail if any `app` table is
unclassified; an exported RLS table must also grant the backup group `SELECT`
and an explicit read-all backup policy.

Recovery verification downloads the exact versioned completion record and each
recorded bundle object, then rechecks object sizes, version IDs, SSE-KMS key
evidence, the manifest digest, and every file digest. It recreates the checked
schema in a separate database inside the local PostgreSQL 17 stack, restores the
logical archive, verifies restored tables are readable, and removes both the
temporary database and downloaded files. This is executable evidence that the
retained database bundle can be loaded. It materializes and verifies the
classified Storage files but does not restore a hosted Supabase project,
repopulate the Supabase Storage service, or perform feature-owned
reconciliation. Pull-request database CI also creates a classified local
archive, proves a successful restore, forces one archive failure, and requires
both disposable databases to be removed.

Independently of GitHub scheduling, the AWS monitor lists exact versioned
completion keys every hour, reads the newest current version, and validates its
identity, encryption key, and core completion fields. It publishes health and
age without logging completion contents. The workflow publishes a separate
success/failure metric after every outcome for which destination OIDC
credentials remain reachable. The monitor's missing-health behavior covers a
failed monitor; its 26-hour age threshold covers a hard-cancelled or otherwise
unreported missed backup. The workflow-failure alarm is a one-minute edge
notification with missing data treated as healthy; it does not emit an `OK`
notification or substitute for completion health.

### Bring up production backup execution

Complete these steps in order:

1. Create the paid production Supabase project in `us-east-1`, enable the
   approved backup/PITR and TLS settings plus server-side Storage S3 access, and
   apply the checked migration history. This project does not exist today.
2. Select the stable same-account non-root recovery-operator role and a
   company-owned alarm distribution email with primary and backup owners. Use
   the [AWS runbook](../infrastructure/aws/README.md), run
   `aws login --profile browser-login`, prove the caller is not root, and deploy
   and verify the CloudFormation foundation. Confirm the SNS email subscription
   and test the CloudWatch-to-SNS notification path. The live AWS foundation
   does not exist today.
3. Generate a distinct password for `provena_backup_login`, place it only in the
   port-5432 TLS backup URL, and provision the login from a protected operator
   shell. Inject both URLs from the approved secret store without printing them
   or recording their values in shell history; the placeholders show the exact
   required environment names:

   ```sh
   export SUPABASE_PROJECT_REF='<20-character-production-project-ref>'
   export DIRECT_URL='<TLS owner direct-or-session URL on port 5432>'
   export BACKUP_DATABASE_URL='<TLS provena_backup_login direct-or-session URL on port 5432>'
   pnpm backup:database:provision -- production
   ```

   `DIRECT_URL` and `BACKUP_DATABASE_URL` must contain different passwords. The
   command creates or normalizes one non-elevated, one-connection login, grants
   only `provena_backup`, applies 25-minute statement, 5-second lock, and
   5-minute idle-transaction limits, and verifies its real access and complete
   database-table classification. It stores the login password as SCRAM-SHA-256
   and never prints it.

4. Populate the existing `production-backup` GitHub environment with exactly:

   | Class   | Names                                                                                                                                                                    |
   | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | Vars    | `SUPABASE_PROJECT_REF`, `SUPABASE_STORAGE_S3_ENDPOINT`, `SUPABASE_STORAGE_S3_REGION`, `AWS_BACKUP_ROLE_ARN`, `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION` |
   | Secrets | `BACKUP_DATABASE_URL`, `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`, `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`                                                                      |

   Use `AWS_REGION=us-east-1`,
   `SUPABASE_STORAGE_S3_REGION=us-east-1`, and the exact endpoint
   `https://<SUPABASE_PROJECT_REF>.storage.supabase.co/storage/v1/s3`. Store no
   long-lived destination AWS access key; the workflow assumes
   `AWS_BACKUP_ROLE_ARN` through OIDC. All four Storage settings are mandatory
   even when the checked Storage classification is empty: capture always lists
   the live buckets and requires an exact match.

5. Trigger and watch the first protected run:

   ```sh
   gh workflow run backup-production.yml --ref main
   gh run list --workflow backup-production.yml --branch main --limit 1
   gh run watch '<run-id>' --exit-status
   ```

   Require a successful job summary, including isolated PostgreSQL 17 recovery,
   the corresponding completion object in S3, a successful hourly monitor
   invocation, and all three backup alarms in `OK` before treating execution as
   operational. The workflow's internal commands are:

   - `pnpm backup:production:create -- <backup-id> <absolute-output-directory>`
   - `pnpm backup:production:publish -- <backup-id> <absolute-bundle-directory>`
   - `pnpm backup:production:verify -- <backup-id>`

   `<backup-id>` must be
   `YYYY-MM-DD/<positive-run-id>-<positive-attempt>`. Use the protected workflow
   for production so source and destination credentials remain separated.

Two capabilities remain explicitly deferred. There is no hosted Supabase or
Storage-service restore drill yet; the restore runbooks below remain target
procedures for hosted recovery rather than a claim that local verification is
a production cutover exercise. There is no retention deletion or Object Lock
automation, and the publisher deliberately cannot delete objects, pending the
legal retention decision. The 35-daily/12-monthly retention goal therefore is
not yet enforced. General application observability remains separate from the
implemented backup-specific monitor.

A hosted restore must restore object bytes separately and reconcile them with
feature-owned artifact metadata. If capture and local verification cannot
finish within the protected runner's 30-minute budget as data grows, move these
checked commands to a scheduled AWS task and supersede this execution choice
before relaxing the RPO. Feature-owned restore rules—such as Auth rebinding or
provider credential invalidation—must be reviewed restore commands with audit
evidence, not edits to a retained archive.

## Runbook: production backup alarm

1. Record which alarm fired, its state-change time, the last successful backup
   workflow run, and the newest completion key. Do not include completion
   contents, source credentials, or database/Storage data in the incident log.
2. For `provena-production-backup-workflow-failed`, inspect the protected
   workflow's first failing step. A source capture failure and a destination or
   recovery-verification failure have different owners; do not bypass the
   failed check or write a completion marker manually.
3. For `provena-production-backup-unhealthy`, invoke
   `provena-production-backup-monitor` once and inspect only its fixed-field
   CloudWatch log plus S3 version metadata. Check for a missing current object,
   delete marker, overwrite, wrong SSE-KMS key, or malformed completion record.
   Never delete a version or overwrite retained evidence during diagnosis.
4. For `provena-production-backup-stale`, confirm the GitHub schedule and the
   last completion time. Once the source and destination are healthy, dispatch
   exactly one protected `main` run; concurrency prevents overlapping backups.
5. A missing immediate workflow metric can mean hard cancellation or failed
   OIDC configuration. A red workflow whose backup completed can also mean the
   final metric publication itself failed; GitHub is the immediate detector for
   that case. The hourly monitor is the backstop for backup health, not
   permission to wait past the 26-hour alert.
6. Resolve the incident only after a new workflow completes publication and
   isolated recovery, the hourly monitor publishes healthy/fresh metrics, all
   three alarms return to `OK`, and any completion-health/staleness recovery
   notification reaches the owned email. The edge-triggered workflow-failure
   alarm intentionally sends no `OK` email. Escalate a missed Storage RPO or
   suspected deletion/overwrite through the standard incident sequence.

## Standard incident sequence

For every incident:

1. Declare severity, incident lead, timestamp, affected environment/surface, and a non-PII incident channel/document.
2. Preserve safety first: pause affected outbound claims/connections if suppression, warmup, authorization, or duplicate-send correctness is uncertain.
3. Confirm impact from canonical PostgreSQL and provider receipts; do not rely on a dashboard projection alone.
4. Stabilize with the least-destructive reversible action: feature/connection pause, previous deployment, concurrency reduction, or provider circuit break.
5. Record correlation IDs, deploy/schema revisions, provider status, actions, and decisions. Do not paste secrets/raw candidate content.
6. Reconcile rather than manually editing canonical rows. High-risk manual database changes require two-person review and a forward migration/command.
7. Verify recovery with health, consistency queries, and a synthetic non-client path.
8. Communicate affected client/CPL impact, close alerts, rotate exposed credentials, and write a blameless review for critical incidents.

## Runbook: failed application release

1. Stop the release before the next deployable when a migration, readiness, sync, or smoke gate fails.
2. Record Git SHA, schema revision, Vercel deployment IDs, and failing check.
3. If migration did not apply, fix and rerun the protected release; do not deploy apps expecting it.
4. If an additive migration applied but workflows/web failed, leave the expanded schema and keep the prior deployment that the release already re-proved against the new database window. The failure handler restores a moved project domain only when it still points to this run's candidate and verifies the recovery target; if that fails, manually run `vercel rollback` for the prior immutable production URL. On the first release after Inngest sync was attempted, it retains the verified workflow candidate and retries sync because the bootstrap cannot restore an unsynced Cloud registry; web still rolls back. Pause new triggers outside the recovered range.
5. Resync the previous workflow `/api/inngest` registry when function configuration changed.
6. Run both readiness probes and the neutral infrastructure canary, plus any
   feature-owned smoke paths that exist. Reopen traffic only when all applicable
   checks pass.
7. Repair database mistakes with a reviewed forward migration. Never delete/edit a production migration row.

## Runbook: schema incompatibility

1. Confirm the database head/floor and each deployed app's supported min/max from `/api/ready` and the release summary.
2. Pause worker claims automatically; keep liveness available.
3. Roll the configured project domain back to a previously served immutable production deployment whose range includes the database, or apply the missing reviewed migration through the release workflow. Verify the exact restored deployment ID.
4. Do not change compatibility constants or revision rows manually merely to make readiness green.
5. Verify grants/RLS/protected functions and run the synthetic command/workflow before resuming claims.

## Runbook: outbox/inbox backlog

1. Identify lane, oldest row, counts, lease state, schema version, recent deployment, and Inngest/provider health.
2. Pause bulk functions first; preserve interactive and recovery capacity.
3. If wakes are failing, invoke the registered dispatcher/recovery function—do not mark rows published.
4. Reclaim only expired leases through protected functions. Never clear another live claim token.
5. Correct unknown schema/event mapping by deploying compatible code; do not mutate payloads in place. A reviewed repair command may emit a replacement event while preserving the original dead letter.
6. For provider outage/rate limits, lower concurrency and honor reset time. Preserve ordering/idempotency.
7. Confirm backlog age/count declines, compare provider receipts/mappings, and run consistency checks before closing.

## Runbook: Inngest outage

1. Confirm Inngest status and workflow endpoint readiness/signing-key validity.
2. Leave outbox rows unpublished/leased only until expiry; PostgreSQL retains intent.
3. Disable unnecessary immediate wake attempts if they amplify errors; keep one-minute schedule configuration ready for recovery.
4. Do not call providers directly from web as a workaround.
5. When service returns, sync the function registry, invoke dispatcher once, bound concurrency to prevent a provider burst, and watch oldest outbox age/dead letters.

## Runbook: provider outage or revoked credential

1. Mark only the affected Provider Connection degraded and stop its new commands/poll cursor.
2. Preserve queued work and user-visible safe status; do not repeatedly retry an authorization failure.
3. Check provider status/plan/quota and the last successful receipt/cursor.
4. Rotate/re-authorize the credential through Vault/platform secret store. Never paste it into logs or database JSON.
5. Run a no-side-effect capability probe, then one synthetic idempotent action.
6. Reconcile overlapping time windows before restoring normal concurrency.

## Runbook: suppression or unintended-send incident

Treat any send after a newer suppression, send from a non-warmed inbox, or send outside an explicit publication as critical.

1. Pause all outbound provider-command claims for the affected Company; if scope is uncertain, pause all outbound work.
2. Stop/remove affected provider enrollments using the API; execute the documented HeyReach manual stop if no reliable endpoint exists.
3. Confirm canonical suppression/event timestamps, safety-check receipt, provider request/receipt, campaign membership, and idempotency key.
4. Do not delete evidence. Record an Audit Event and isolate the faulty path.
5. Correct data with an application repair command, not table edits. Add regression fixture/test.
6. Product/security determine notification obligations. Resume only after a synthetic suppressed Candidate is blocked at both surface and send checks.

## Runbook: Slack degradation

1. Confirm web ingress health, signing failures, Slack status, bot installation/channel membership, and Vault token status.
2. Preserve accepted actions in the inbox. Never ask a client to click repeatedly without checking existing decision state.
3. If card posting fails, keep Submission in `post_failed`/pending operator task; do not mark it submitted or start pending-age SLA until successful post.
4. If thread sync lags, reconcile recent mapped threads. Do not infer pipeline state from Slack text.
5. If the app was removed/channel disconnected, mark the connection/channel degraded and block publishing with a clear CPL fix action.
6. After recovery, replay idempotently and verify card/action/thread behavior with a synthetic submission.

## Runbook: leaked or suspected credential

1. Revoke/rotate immediately; do not wait for proof of use. Identify whether it is static platform, runtime DB, Inngest, Slack/Vault, or provider credential.
2. Pause the affected integration/deployable and preserve evidence from audit/platform logs without copying the secret.
3. Update the source secret store, redeploy/reprovision consumers, validate the replacement, then invalidate overlap/fallback values.
4. For a database credential, provision the inactive blue/green login slot, deploy and verify consumers on it, then terminate/disable the compromised slot; for Inngest signing keys use fallback rotation; for Vault provider credentials atomically swap then revoke old.
5. Search Git history/build artifacts/logs/issues for exposure. If committed, treat history as permanently compromised even after removal.
6. Review access/audit/provider actions during the exposure window and follow security notification policy.

## Runbook: PostgreSQL restore

1. Declare critical incident and freeze writes/provider side effects. Record accepted restore point against the RPO and obtain two-person approval.
2. Restore Supabase backup/PITR into a separate project first. Never overwrite the only recoverable project during diagnosis.
3. Verify migration/schema revision, constraints, Auth hook, RLS/grants, event projections, outbox/inbox leases, and row counts/checksums.
4. Restore Storage objects/manifests independently and reconcile `file_artifacts`.
5. Reconfigure Auth redirects/hooks/buckets and verify Vault recovery. If Vault decryption/root-key recovery is uncertain, revoke and re-authorize every dynamic provider credential.
6. Reprovision fresh web/worker login passwords and update hosted secrets.
7. Point staging smoke deployments to the restored project, run database/security/application/workflow suites, then plan controlled production cutover.
8. Reconcile provider state from the restore timestamp forward before resuming sends. Bound concurrency and watch duplicates.

## Runbook: Storage loss/orphans

1. Pause new upload normalization/deletion lifecycle jobs, not the entire application.
2. Compare `file_artifacts` checksums/status with the S3 manifest and Supabase object listing.
3. Restore missing immutable objects to quarantine, verify checksum/MIME, then promote. Do not trust filenames.
4. Delete orphans only after retention window and two-source confirmation. Preserve raw provider evidence required for an active incident.
5. Reissue expired signed links; never make a bucket public as a recovery shortcut.

## Runbook: webhook signature failures

1. Separate isolated malicious/invalid traffic from all valid provider traffic failing after a secret/config change.
2. Check server clock, raw-body handling, content type, provider timestamp window, endpoint URL, and current/fallback secret.
3. Do not disable signature/replay verification. If provider cannot deliver, use reconciliation polling while fixing ingress.
4. Rotate a suspected secret, deploy overlap if provider supports it, and verify with a signed sandbox fixture.

## Restore and incident exercises

- Monthly: synthetic expired lease, lost immediate wake, duplicate webhook, provider `429`, revoked credential, and suppression-before-send drills in staging.
- Quarterly: full database + Storage restore into isolated resources, runtime-role reprovisioning, Vault credential recovery/rotation decision, and application smoke.
- Before each live provider launch: capability/stop/reconciliation drill.
- After any critical incident: add a fixture/alert/runbook improvement and assign a completion owner/date.

## Operational acceptance checklist

Operations are launch-ready only when:

- health/readiness and workflow canary are monitored externally;
- every threshold above routes to an owned alert and tested notification channel;
- logs/traces correlate the full synthetic path while redaction tests prove sensitive data absent;
- Supabase PITR/backup plan meets the database RPO and independent S3 backup jobs succeed;
- a full isolated restore meets RTO and includes Auth, Storage, Vault, roles, and provider reconciliation;
- release, schema incompatibility, backlog, provider, suppression, Slack, credential, and restore drills have recorded evidence;
- production account ownership/MFA/recovery and credential rotation are documented;
- client/CPL communication ownership exists for provider or outreach-impacting incidents;
- unresolved legal retention/encryption decisions are closed before real Candidate PII/outreach.
