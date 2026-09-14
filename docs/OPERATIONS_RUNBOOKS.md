# Provena OS Operations and Runbooks

**Status:** Target V1 operating contract; web/workflow readiness, local Auth/Member checks, local workflow verification, the exact 34-function generic/A2/A3/A4/A5/Instantly registry contract, provider-safe A5 Search/scoring/import/Strategy-expansion/feedback-review recovery guidance, a prior credentialed staging canary, observability, protected release paths, and backup/recovery automation are checked. Reviewed A4 and A5 OpenAI adapters exist behind independent default-off gates, while inactive prompts still block new intent. No hosted A5 provider was activated or called. Hosted Auth/provider activation, deployment of the current A3/A4/A5 stack, live AI smoke tests, production resources, live telemetry/backup resources, and the first hosted recovery execution remain pending.<br>
**Last updated:** September 9, 2026

This document defines what “healthy” means and the first response to common failures. It does not replace provider-specific status pages or legal/security incident procedures.

The infrastructure sequence owns neutral health/readiness, logging, release,
backup, and recovery mechanisms. Member admission, first-Member bootstrap, and
recovery reconciliation are executable only against the checked local database
foundation. Hosted Auth and product-specific alerts or runbooks for
Slack, providers, Storage objects, Vault credentials, inbox/outbox, and business
records become executable only with the full-stack feature and approved hosted
resources that own them. Their target handling remains documented here without
claiming those resources or workflows currently exist.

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
- `GET /api/ready`: requires `Authorization: Bearer $HEALTHCHECK_TOKEN`; checks the deployable's web or worker database login through a one-connection profile with one-second connection/query budgets and verifies that the compiled runtime window overlaps the database head/floor window. Web success returns exactly `status`, `schemaRevision`, `minimumRuntimeSchemaRevision`, `runtimeMinimumSchemaRevision`, and `runtimeMaximumSchemaRevision`. Workflow success adds the boolean `instantlyProviderExecutionEnabled`, `sendingReleaseEnabled`, `snd06InactiveCampaignEnabled`, and `contactEnrichmentEnabled` gates. Failures return `401 { "status": "unauthorized" }` or `503` with one safe reason code: `database_unreachable`, `schema_incompatible`, or `initializing`.

Each hosted release checks both protected production-target candidates while
the prior project deployments remain canonical. It cuts over workflows first,
repeats liveness and readiness, verifies the cloud registry, and runs the
triggerless infrastructure canary before cutting over and rechecking web. The
release reads and verifies the web and worker runtime minima independently so a
deployable is never checked against the other runtime's compatibility floor.
Staging [run 33233289031](https://github.com/provena-eng/provena-os/actions/runs/33233289031)
completed that path for commit
`6c302ee6b6577c85b4fabff3d0be7dca21e30e7c` on August 29, 2026. Production
remains unprovisioned and has not run it.

The current triggerless infrastructure canary proves only registry and durable
execution plumbing and writes no product state. Workflow health is not inferred
from HTTP alone: each feature that creates scheduled work, `job_runs`,
inbox/outbox state, dead letters, or provider cursors also adds its own health
signals and runbook.

Inngest exposes terminal run status and trace output through separately hydrated
state. The hosted release gate therefore keeps its bounded poll running when a
completed canary has no output yet. It succeeds only on the exact expected
output and fails closed on a mismatched app, function, or present output.

## Hosted Google Auth activation (not executed)

The checked guarded web flow does not authorize or perform hosted configuration.
Activation requires a separately approved change window, a named target, and a
company-controlled Google OAuth client. For staging first, the operator must:

1. Verify the exact Supabase project ref, application origin, deployed Git SHA,
   Auth migration head, web readiness, and protected-environment approval.
2. Bootstrap the first normalized active Member with the checked owner command;
   record only the command result and target evidence, never the email or
   credential-bearing database URL.
3. In the target Google client, set the sole environment-specific authorized
   redirect URI to the target Supabase `/auth/v1/callback` endpoint. Do not use a
   wildcard, production client, or broader scopes than identity/profile/email.
4. In the same verified Supabase target, set the site origin and exact app
   `/auth/callback` redirect allow entry, register the checked Before User
   Created hook, then enable Google as the only external sign-in provider.
5. With synthetic staging accounts, prove allowed login reaches `/roles`, an
   absent/revoked Member sees only the generic denial, logout clears access, and
   revocation blocks the next protected request. Recheck health/readiness and
   inspect only sanitized Auth/hook failure signals.
6. Record the approver, target, SHA, provider/hook state, fixed redirect results,
   and rollback decision. Production repeats this procedure under its own
   approval and distinct OAuth client; staging evidence is not production
   authority.

Abort on any target mismatch, alternate provider, wildcard redirect, hook/grant
failure, Member ambiguity, non-generic denial, or unguarded product response.
Disable the Google provider first to stop new sessions, preserve the additive
schema and Member history, and forward-fix the application or Auth configuration;
never weaken or bypass the allowlist. Revoke active sessions through a separately
reviewed Admin-credential boundary if incident scope requires it—the web runtime
intentionally holds no service-role credential.

## Logs, traces, and errors

The shared `@provena/observability` package now provides the runtime baseline:

- Pino emits single-line JSON in hosted/test environments and readable pretty
  output locally. Every entry has `time`, `level`, `event`, `service`,
  `environment`, and `app_version`; active context adds `request_id`,
  `correlation_id`, `inngest_run_id`, `trace_id`, and `span_id` when available.
- Readiness requests accept only bounded, safe `x-request-id` and
  `x-correlation-id` values and generate a UUID fallback. Inngest middleware
  binds run/request identifiers to the function-handler context; its
  start/complete/retry/final-failure events carry safe run metadata, and only a
  final-attempt exception is reported to Sentry.
- Central Pino redaction covers authorization/cookie fields, database URLs,
  passwords, secrets, tokens, and request bodies. The Sentry transport scrubber
  removes request bodies, cookies, query strings, sensitive headers, URL
  query/fragment data, and direct user email/IP/username fields before export.
- Both deployables initialize `@vercel/otel` only in the Node.js runtime. It is
  the sole OpenTelemetry provider and supplies automatic request/fetch tracing
  plus Prisma instrumentation. Sentry is initialized with
  `skipOpenTelemetrySetup: true`, so it does not install a competing provider.
- Before web spans reach the automatic exporter, the first checked span
  processor removes query/fragment data from URL, target, and referrer
  attributes and clears the standardized query attribute. Development incoming
  request logging excludes `/auth/callback`; callback codes and flow/provider
  fields therefore do not enter the terminal or exported traces.
- Sentry captures unhandled Next.js request errors, browser render/global
  errors, final Inngest failures, Pino logs, and the immutable `APP_VERSION`
  release. The Next.js build plugin uploads source maps and removes them from
  the output artifact.

Local Sentry/OTLP values are optional and empty by default. Hosted web and
workflow configuration requires each app's Sentry DSN and paired OTLP endpoint
and headers; hosted web also requires its browser DSN. Both release workflows
check these before database mutation. The successful staging dispatch accepted
that configuration and completed both builds, but it does not independently
prove ingestion, source-map symbolication, trace continuity, quotas, or provider
retention. No general application dashboard, alert route, paging integration,
or retention policy is provisioned by this capability.

Feature code extends context and redaction only when it introduces a concrete
boundary. It must not log personal contact data, message/profile/transcript
content, provider payloads, cookies, authorization headers, database URLs, or
credentials.

## Alerts

No general application alert route, pager, dashboard, or threshold monitor has
been provisioned or verified. This capability deliberately does not invent
product-specific alert signals or thresholds before their owning full-stack
features exist.

The checked production-backup monitor currently implements the owned email path
only: any reported workflow failure, invalid/unreadable completion, missing
hourly health metric, or completion age of 26 hours enters alarm. That
backup-specific path is independent of the new runtime instrumentation. Slack
routing and paging remain unimplemented and must not be claimed until their
company-owned destinations and escalation owners exist.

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
drift detection. The canonical GitHub environment and branch-protection
requirements, verified live state, and outstanding pre-production actions are
maintained in
[Environments, Secrets, and Deployment](./ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md).
This runbook consumes that gate rather than repeating its volatile check names,
approval count, or owner count.
Until the linked environment contract and AWS deployment runbook record a
successful live deployment, treat the AWS foundation as checked tooling rather
than a provisioned resource. The foundation deliberately configures no
backup-object expiration or Object Lock before the pending legal decision.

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

Every bundle contains a data-only custom PostgreSQL archive, a versioned catalog
of bound Auth UUIDs captured in the same exported PostgreSQL snapshot, and an
exact manifest of schema/application revisions, table dispositions, Storage
source keys and ETags, byte counts, and SHA-256 digests. The catalog contains no
Auth identity record or payload, credential, session, or provider token.
Publication first verifies the destination role, versioning, public-access
block, SSE-KMS configuration, and KMS key; it then writes to a fresh
`runs/<YYYY-MM-DD>/<run-id>-<attempt>/` prefix, downloads the complete bundle,
rechecks its manifest and checksums, and writes
`completions/<YYYY-MM-DD>/<run-id>-<attempt>.json` last. The current generic
classification marks `app.schema_revisions`, `app.ai_prompt_versions`, and
other migration-populated policy tables as migration-recreated, exports the V1
operational product tables, and exports the private `intake-transcripts` bucket.
Every future `app` table and Storage bucket must be added to
[`production-classification.json`](../infrastructure/backups/production-classification.json)
by its owning full-stack feature. Local health and CI fail if any `app` table is
unclassified; an exported RLS table must also grant the backup group `SELECT`
and an explicit read-all backup policy.

Recovery verification downloads the exact versioned completion record and each
recorded bundle object, then rechecks object sizes, version IDs, SSE-KMS key
evidence, the manifest digest, and every file digest. It recreates the checked
schema in a separate database inside the local PostgreSQL 17 stack, bootstraps
the migration-required `pgcrypto` extension, creates only the cataloged UUID-only
Auth placeholders needed by the Member foreign key,
restores the logical archive, clears every Member/Auth binding, deletes the
placeholders, proves zero Auth users and identities remain, verifies restored
tables are readable, and removes both the temporary database and downloaded
files. This is executable evidence that the retained database bundle can be
loaded without restoring usable Auth state. It materializes and verifies the
classified Storage files but does not restore a hosted Supabase project or
repopulate the Supabase Storage service. Pull-request database CI also creates a
classified local archive with a bound synthetic Member, proves a successful
restore and reconciliation, forces one archive failure, and requires both
disposable databases to be removed.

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
   command creates or normalizes one non-elevated login with exactly two
   connections for the snapshot exporter and dump importer, grants only
   `provena_backup`, applies a 25-minute statement limit, a 5-second lock limit,
   and a 30-minute idle-transaction limit so the exported backup snapshot remains
   valid for the bounded dump, and verifies concurrent snapshot import, real
   access, and complete database-table classification. It stores the login
   password as SCRAM-SHA-256 and never prints it.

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

### Bring up hosted backup recovery drills

The checked [`recovery-drills.yml`](../.github/workflows/recovery-drills.yml)
workflow is manual-only and restores the classified database and Storage
inventory. Bring it up only after production
backup execution has produced a retained bundle:

1. Create a permanent, dedicated Supabase recovery project in `us-east-1` on a
   plan suitable for the drill. It must be distinct from staging and production,
   receive no application traffic, and contain no runtime, Auth-provider,
   Vault, Inngest, Vercel, Slack, or provider credentials. Checked migrations
   create only the classified private Storage buckets required by the drill.
2. Create the protected `production-recovery` GitHub environment through a
   reviewed repository administration change, with custom deployment branches
   and exactly one `main` branch policy. Verify that policy before deploying or
   updating the checked AWS foundation with its exact `production-recovery`
   GitHub OIDC trust. This environment and the recovery project do not exist
   today. The private repository's current GitHub Team plan cannot enforce an
   environment reviewer, so the workflow remains an explicit manual operator
   action rather than evidence of two-person approval.
3. Populate `production-recovery` with exactly these values:

   | Class   | Names                                                                                                                                                                                                                                                           |
   | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Vars    | `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_REGION`, `AWS_RESTORE_ROLE_ARN`, `PRODUCTION_SUPABASE_PROJECT_REF`, `STAGING_SUPABASE_PROJECT_REF`, `SUPABASE_PROJECT_REF`, `SUPABASE_REGION`, `SUPABASE_STORAGE_S3_ENDPOINT`, `SUPABASE_STORAGE_S3_REGION` |
   | Secrets | `DIRECT_URL`, `SUPABASE_STORAGE_S3_ACCESS_KEY_ID`, `SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY`                                                                                                                                                                      |

   Use `AWS_REGION=us-east-1` and `SUPABASE_REGION=us-east-1`.
   `SUPABASE_PROJECT_REF`, the project-qualified TLS-required owner
   `DIRECT_URL`, and all four `SUPABASE_STORAGE_S3_*` settings must identify the
   recovery project; the production and staging ref variables identify only the
   two forbidden targets. The endpoint is exactly
   `https://<SUPABASE_PROJECT_REF>.storage.supabase.co/storage/v1/s3`. Generate a
   recovery-project-only S3 access-key pair; it bypasses Storage RLS and belongs
   only in the protected recovery environment. Use the
   CloudFormation `RestoreRoleArn` output for `AWS_RESTORE_ROLE_ARN`. Do not add
   `SUPABASE_ACCESS_TOKEN`, production source database/Storage credentials,
   application runtime credentials, or long-lived AWS keys.

4. Select one exact retained backup ID in
   `YYYY-MM-DD/<positive-run-id>-<positive-attempt>` form. It must have been
   created at the currently checked schema head and floor. Dispatch from current
   `main`, typing the recovery ref a second time:

   ```sh
   gh workflow run recovery-drills.yml --ref main \
     -f backup_id='<exact-backup-id>' \
     -f confirm_recovery_project_ref='<20-character-recovery-project-ref>'
   gh run list --workflow recovery-drills.yml --branch main --limit 1
   gh run watch '<run-id>' --exit-status
   ```

5. Require the complete sequence to pass: download exact retained S3 object
   versions with the read-only restore role; preflight the completion,
   manifest, hashes, source project, current schema, classification, and typed
   recovery ref; reset the recovery project from checked migrations; prove the
   clean migration/classification and empty classified-Storage baseline, zero Auth users/identities,
   and absence of login-capable `provena_*` roles; create only the cataloged
   UUID-only Auth placeholders; restore the data-only `app` archive with pinned
   PostgreSQL 17.6; clear every Member/Auth binding and remove the placeholders;
   upload each classified Storage object from its verified bundle path; verify
   migration state, schema, table readability, exact Storage bucket/key/byte/ETag
   inventory, zero Auth users/identities, and the same isolation boundary; then
   delete the restored objects, reset, and verify the recovery project again.
   The downloaded bundle is removed and no artifact is uploaded.
6. A hard cancellation can interrupt GitHub's `always()` cleanup. Until an
   operator has rerun and verified the cleanup command below from a reviewed
   protected shell, treat the recovery project as contaminated and do not use
   it for another drill:

   ```sh
   export DIRECT_URL='<recovery owner direct-or-session TLS URL on port 5432>'
   export PRODUCTION_SUPABASE_PROJECT_REF='<production-project-ref>'
   export STAGING_SUPABASE_PROJECT_REF='<staging-project-ref>'
   export SUPABASE_PROJECT_REF='<recovery-project-ref>'
   export SUPABASE_REGION='us-east-1'
   export SUPABASE_STORAGE_S3_ENDPOINT='https://<recovery-project-ref>.storage.supabase.co/storage/v1/s3'
   export SUPABASE_STORAGE_S3_REGION='us-east-1'
   export SUPABASE_STORAGE_S3_ACCESS_KEY_ID='<recovery-storage-access-key-id>'
   export SUPABASE_STORAGE_S3_SECRET_ACCESS_KEY='<recovery-storage-secret-access-key>'
   pnpm backup:production:restore:hosted -- cleanup \
     '<recovery-project-ref>'
   ```

   If that command reports preserved Auth identities or login-capable
   `provena_*` roles, do not weaken the isolation check. Recreate the dedicated
   recovery project, or remove the contamination through a separately reviewed
   Supabase administration change, before retrying cleanup verification.

This drill proves current-schema `app` database recovery, restoration of the
exact classified private Storage object inventory into migration-created
buckets, and the checked Member/Auth reconciliation in the dedicated project.
It does not restore Auth, unclassified Storage or bucket settings outside the
checked migration contract, Vault/root keys, runtime logins, provider/platform
configuration, or any other feature-owned reconciliation; it does not test
production cutover and makes no full-RTO claim. Older-schema restore, complete
Supabase disaster recovery, retention
deletion, and Object Lock automation remain
deferred. The 35-daily/12-monthly retention goal is therefore not yet enforced.
Hosted runtime telemetry activation and general application alerting also
remain separate from the implemented backup-specific monitor.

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

For an explicitly selected empty staging contract upgrade, use the
[forward recovery procedure](../infrastructure/vercel/README.md#empty-staging-contract-upgrade).
The old applications may no longer support the schema. Keep Auth closed, retain
any promoted candidate and applied migration, and rerun the release after the
failure is corrected. The ordinary rollback steps below apply to additive
releases with compatible predecessors.

For the exact September 14 non-empty staging transition, use the
[non-empty staging contract bridge](../infrastructure/vercel/README.md#non-empty-staging-contract-bridge).
It preserves the existing project and rows behind the recorded
database-independent deployments; never reset staging to satisfy the empty
upgrade check.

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

1. Identify lane, oldest row, counts, lease state, schema version, recent deployment, and Inngest/provider health. Five mutually exclusive one-minute dispatchers own generic, A2 Role Brain, A3 Company Brain, A4 Strategy, and A5 sourcing rows. Each uses `concurrency: 1`, batches of 50 under a 300-second lease, and a 200-second run budget; sanitized dispatch logs carry only the outbox ID, event name, outcome, and error code.
2. Pause bulk functions first; preserve interactive and recovery capacity. To stop one lane, pause only its dispatcher in the Inngest dashboard (`dispatch-outbox-v1`, `dispatch-a2-outbox-v1`, `dispatch-a3-company-brain-outbox-v1`, `dispatch-a4-strategy-outbox-v1`, or `dispatch-a5-sourcing-outbox-v1`); rows stay pending and existing leases expire on their own. Resume from the same place.
3. If wakes are failing, invoke the affected lane's dispatcher once against the
   environment's API: `dispatch-outbox-v1` for generic rows,
   `dispatch-a2-outbox-v1` for Role Brain rows,
   `dispatch-a3-company-brain-outbox-v1` for Company Brain rows,
   `dispatch-a4-strategy-outbox-v1` for Strategy rows, or
   `dispatch-a5-sourcing-outbox-v1` for sourcing rows. For example, run
   `inngest api invoke-function provena-workflows dispatch-a5-sourcing-outbox-v1 --data '{}'`.
   Do not mark rows published. The run's output counts what it claimed,
   published, retried, and dead-lettered.
4. Reclaim only expired leases through protected functions. Never clear another live claim token. Locally, `pnpm test:worker-foundation` proves the claim/publish/fail path against the real roles and `pnpm test:integration` proves a row goes `pending → succeeded` through the real function; run them before trusting a code fix.
5. Correct unknown schema/event mapping by deploying compatible code; do not mutate payloads in place. A reviewed repair command may emit a replacement event while preserving the original dead letter.
6. For provider outage/rate limits, lower concurrency and honor reset time. Preserve ordering/idempotency.
7. Confirm backlog age/count declines, compare provider receipts/mappings, and run consistency checks before closing.

## Runbook: Inngest outage

1. Confirm Inngest status and workflow endpoint readiness/signing-key validity.
2. Leave outbox rows unpublished/leased only until expiry; PostgreSQL retains
   intent. Each lane dispatcher classifies an unreachable Inngest as
   `inngest_unavailable` and schedules a retry rather than dead-lettering, so the
   backlog survives the outage.
3. Disable unnecessary immediate wake attempts if they amplify errors; keep the
   affected dispatcher's one-minute cron ready for recovery, or pause only that
   dispatcher in the Inngest dashboard if partial availability makes its runs
   fail noisily.
4. Do not call providers directly from web as a workaround.
5. When service returns, sync the exact 34-function registry: five mutually
   exclusive dispatchers; the canary; two Role Brain generators; Company Brain,
   Strategy, Strategy-agent and campaign-copy workers; enrichment parent/child;
   bounded Search, Candidate-import, Candidate-scoring, Strategy-expansion and
   A5 recovery workers; ten derived failure handlers; the Company Brain refresh
   scheduler; Instantly reconciler; and sending provisioner. Unpause and invoke
   the affected dispatcher once, bound concurrency to prevent a provider burst,
   and watch oldest outbox age/dead letters. `pnpm test:integration` reproduces
   the registry and provider-free workflow paths locally with injected fakes.

### A4 provider activation preflight

Hosted provider activation is a future, separately authorized release
procedure. The H4 exception below permits reviewed lifecycle DML only in the
verified local project; it does not authorize provider execution or change the
hosted procedure. The checked default has `A4_STRATEGY_GENERATION_AI_ENABLED` and
`A4_STRATEGY_AGENT_AI_ENABLED` absent or blank and both reviewed prompt rows
inactive. A gate is an execution/spend switch, not a submission switch; clearing
it does not undo committed intent or restore a consumed daily bucket.

#### Reviewed local prompt lifecycle

H4 designates the operator allowed to activate the checked prompt IDs locally.
A stateful run also requires H1-H3 for the exact worktree, local project,
provider account and cost envelope. Keep both A4 switches blank while reviewing
or changing prompt lifecycle; the command makes no provider request.

Run the read-only preview first:

```bash
pnpm local:ai:prompts -- preview
```

The command acquires the repository's local lifecycle lock and verifies the
worktree-owned Docker topology, schema revision, capability, prompt ID, version,
provider, model, template hash, stored schema hash, recomputed schema hash and
single-active lifecycle state. Record its content-free output with the exact
commit and local project evidence. A mismatch, retired target, active conflict,
lost ownership or database failure leaves prompt state unchanged.

Activate only the reviewed capability needed for the approved run:

```bash
pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-00000000000b --confirm-reviewed-local
pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-00000000000c --confirm-reviewed-local
```

The first ID is Filters V2 Strategy generation V7 and the second is the
Filters V2 Strategy agent V3. Each invocation runs one serializable transaction.
It retires any current active
version for that capability and activates the reviewed inactive target, or
reports the exact target as already active without changing timestamps. It
cannot accept an arbitrary prompt ID, edit prompt content, clear a timestamp,
unretire a version or bypass the immutable trigger. `pnpm local:setup`, database
reset, CI and application startup never invoke it. Before retiring the old
generation prompt, confirm that it has no pending or processing generation jobs;
retirement makes pinned old work ineligible. Saved
Strategies retain their original prompt provenance and are not regenerated by
activation. A terminal generation pinned to a retired prompt is retained as
history; the workspace offers a fresh generation request using the active
prompt and the unchanged approved Brains. The fresh request consumes the normal
daily submission budget. Retry remains pinned to the original prompt and cannot
switch compiler contracts. Historical A14/A15 canary pins remain unchanged;
those reports do not establish V7/V3 quality. A new prompt definition must
arrive inactive through a forward migration before this command can select it.

Pause execution by clearing the affected A4 exact-`1` switch and stopping its
local consumer if necessary; this does not cancel an in-flight request or undo
durable intent. Activation and retirement are one-way. Reusing a retired
version requires a new immutable prompt version and another reviewed activation.
Never clear `activated_at`, restore an old model value or edit AI-run history.

Before enabling either capability, the release owner must record all of the
following against the exact commit and environment:

1. The OpenAI project permits `gpt-5.6-terra` and strict Responses structured
   output. The reviewed request uses no tools, `store: false`, a 90-second
   generation timeout (30 seconds for agent response), zero SDK retries, and output ceilings of 65,536 tokens for generation
   and 32,768 for agent response.
2. Offline adversarial fixtures have 100% contract/source validity, zero
   automatic proposal application, and 100% controlled outcomes for the refusal
   suite. A separately approved live synthetic smoke, if required, has its own
   hard spend limit; ordinary implementation and CI never make it.
3. Security and Legal approved the provider account's actual retention,
   regional, access, and incident controls for private Brain, Strategy, and chat
   data. `store: false` is necessary but does not prove zero retention.
4. FinOps approved an account/project ceiling plus alerts on input/output tokens,
   requests, errors, credits, and estimated cost. Provena telemetry stores only
   provider/model, known-or-unknown token counts, response ID, safe error code,
   and correlation identities—never prompt, input, output, refusal, or provider
   error text.
5. The exact inactive prompt IDs, model, template digest, schema digest, and
   lifecycle state match the checked migration. In a hosted environment, a
   forward migration, never an ad-hoc row edit or the local command, performs
   any later activation.

For a hosted environment, enable one capability at a time. First set only its
GitHub environment variable to exact `1`, deploy with its prompt still inactive,
and prove a synthetic request remains `prompt_unavailable` with zero provider
calls. Only then may a separately approved forward migration activate that
exact prompt. Monitor the first bounded synthetic requests and stop by clearing
the capability gate at the first unexpected call, schema/source failure,
sensitive log, or spend signal. Authentication, permission, credits, refusal,
incomplete, rate limit, timeout, unavailable, invalid output/source, and unknown
failures remain finite safe codes; do not copy provider text into an incident
record or bypass exact retry controls.

### A4 Strategy release packet

The checked A4 stack is eligible for code review and merge with both execution
gates off and both prompts inactive. Hosted provider activation remains on
**HOLD**. A merge decision is not an activation decision, and neither one
authorizes deployment or a hosted database change.

The release owner records this exact control manifest before approving a later
environment change:

| Control           | Reviewed value                                                                                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database window   | Checked head and web minimum `20260906070000`; worker and database runtime minimum `20260904200000`; application compatibility floor `20260828111059`                                                                                   |
| Generation gate   | `A4_STRATEGY_GENERATION_AI_ENABLED`; enabled only by exact string `1`                                                                                                                                                                   |
| Agent gate        | `A4_STRATEGY_AGENT_AI_ENABLED`; enabled only by exact string `1`                                                                                                                                                                        |
| Generation prompt | ID `a4000000-0000-4000-8000-00000000000a`, version 6, inactive; template hash `612a76b2779bcdca5e3d580536c0a2c6304473311b03cb4f62e33dc5ada763d6`; stored schema hash `a7662c4217067e22b7e588efac3d2c17487bc9d988e4befb8654179f09b8cdcf` |
| Agent prompt      | ID `a4000000-0000-4000-8000-000000000007`, version 2, inactive; template hash `4aae4adafd570c893069a8c8eeaacda05b946136b585f582834bd43b6a3e46ee`; stored schema hash `a7967de3bb009c137dcdf6a4365703eb455c72f512e16b12fa588508097d8395` |
| Provider/model    | OpenAI Responses with prompt-pinned `gpt-5.6-terra`; no tools, `store: false`, zero SDK retries, 30-second timeout                                                                                                                      |
| Output ceilings   | 65,536 tokens for generation; 32,768 for agent response                                                                                                                                                                                 |

Attach the delivery graph and immutable PR heads from
[`plans/a4-strategy.md`](./plans/a4-strategy.md), both application and database
CI results for every stacked PR, the P5 offline structural/adversarial report,
the P6 synthetic integration/browser/accessibility report, and the P6 modern A4
backup/restore report. The packet must explicitly attest that CI used injected
fakes and made zero provider calls. A live synthetic smoke is separate,
spend-limited approval work and is never inferred from offline evidence.

The initial operational recommendation is a warning when the oldest eligible A4
outbox row reaches five minutes and a critical alert for any A4 dead-lettered
row. Before activation, the environment owner must also test execution-side
alerts for both A4 job types: pending-run age, an expired processing lease, and
dead-lettered or exhausted execution. AI-run dashboards and alerts must cover
safe terminal error classes, known-versus-unknown token usage, requests, credits,
and estimated cost without exposing content. Thresholds beyond the initial
outbox recommendation require Operations/FinOps approval; do not invent an SLO.
None of these A4 alerts is **wired by the checked repository**. Do not reuse a
different shared evaluator threshold and claim that this policy is active.
Environment owners must review and provision the dashboard, notification route,
runbook ownership, and provider token/cost/credit alerts before activation, then
record test notifications in this packet. Until that evidence and the model
quality/entitlement, Security/Legal retention/region, and FinOps approvals exist,
both gates and prompts remain off.

For containment, pause the affected consumer first (`generate-strategy-v1` or
`respond-to-strategy-message-v1`) and record any already-running invocation;
pausing does not cancel an in-flight provider request. Then clear the affected
capability gate and deploy before resuming the consumer. Pause the shared
`dispatch-a4-strategy-outbox-v1` only when both event families, or all A4
publication, must stop. Durable intent and quota use already committed remain
authoritative. If new submissions must stop, retire the active prompt through a
separately authorized forward migration. Never delete immutable Strategy,
conversation, approval, Feedback, AI-run, job, or outbox history and never
reverse an applied migration; repair with a reviewed forward change.

### Strategy generation provider-readiness record

The inactive generation adapter was rechecked on 2026-09-05 against the
official [GPT-5.6 Terra model card](https://developers.openai.com/api/docs/models/gpt-5.6-terra),
[Responses request reference](https://developers.openai.com/api/reference/resources/responses/methods/create),
and [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs).
The selected model documents Responses and Structured Outputs support and a
128,000-token maximum output. Provena's 65,536-token ceiling is within that
provider limit. The checked generation schema has 159 object properties, 2,595
structural string code points, 10 or fewer resolved object levels, required
fields at every object, and `additionalProperties: false`; its tests enforce the
provider ceilings of 5,000 properties, 120,000 structural string characters and
10 nesting levels.

The current request is one foreground Responses call with the prompt-pinned
`gpt-5.6-terra` model and template, the reviewed schema-v1 or schema-v2 strict JSON format,
`reasoning.effort: low`, `background: false`, `stream: false`, `store: false`,
`tools: []`, `tool_choice: none`, 65,536 maximum output tokens, a 90-second
client timeout and abort signal, and zero SDK retries. The business-data input
is compact JSON and excludes the stored prompt. The checked sparse structural
fixture serializes to 944 UTF-8 bytes; it demonstrates contract handling, not a
production latency or token expectation. The ceiling bounds a request and does
not assert that a maximal Strategy can complete within the deadline.

On 2026-09-10, local generation reached the reviewed V7 provider path but four
consecutive attempts hit the original 30-second cutoff without a response.
Generation now allows 90 seconds, leaving 30 seconds of the 120-second claim for
validation and settlement. The SDK timeout and abort signal use the same bound;
there is still one provider call per claimed attempt and no SDK retry. Controlled
timeouts retain unknown usage and follow the existing durable retry budget.
The Strategy agent remains at 30 seconds. This local correction does not establish
a hosted latency SLO or change the historical release packet above.

The same local generation subsequently completed in 43 seconds, persisted one
unapproved Strategy, and reported 9,904 input and 4,284 output tokens. The intake
and Brain approvals were unchanged. This is one successful local request, not a
latency distribution or model-quality acceptance cohort.

Before A14 enables generation locally, its exact approval record must add the
selected project entitlement and strict-schema preflight, reported input and
output tokens, measured duration, estimated cost, and semantic scores for the
approved synthetic cohort. It must resolve whether the 30-second foreground
deadline meets the measured distribution. The current 90-second deadline also
requires measured acceptance for that cohort. A timeout change requires a reviewed
adapter and operations change; do not enlarge it during a run. The four checked
generation fixtures cover sparse evidence, hard exclusions, conflicting Role
requirements and unknown Company facts. Their review maps each Filter and
Criterion claim to supporting source text separately from alias and coordinate
validity.

If generation regresses, clear only
`A4_STRATEGY_GENERATION_AI_ENABLED`, record any invocation already in flight,
and leave the Strategy-agent gate unchanged unless its own evidence fails.
Preserve pending intent, immutable versions, approvals, AI runs and outbox
history. Clearing the switch cannot cancel a provider request that has already
started; fenced completion still decides whether that result is current.

### Strategy generation safe-state triage

A4 generation composition selects OpenAI only when
`A4_STRATEGY_GENERATION_AI_ENABLED=1` and the shared key are both present. A
`provider_not_configured` terminal result is the expected safe state when either
operand is absent, not evidence by itself of a credential incident. With the
reviewed prompt inactive, a new live action instead returns
`prompt_unavailable` before it creates intent. A post-commit wake remains
best-effort and the outbox row remains authoritative.

1. Inspect only content-free aggregates; do not select prompt text, Brain items,
   Strategy JSON, or outbox payloads into logs or an incident ticket.

   ```sql
   select status, pg_catalog.coalesce(error_code, 'none') as error_code,
          pg_catalog.count(*) as jobs,
          pg_catalog.min(created_at) as oldest_created_at,
          pg_catalog.max(heartbeat_at) as newest_heartbeat_at,
          pg_catalog.sum(execution_attempt_count) as executions
   from app.job_runs
   where job_type = 'generate-strategy-v1'
   group by status, pg_catalog.coalesce(error_code, 'none')
   order by status, error_code;

   select status, pg_catalog.coalesce(last_error_code, 'none') as error_code,
          pg_catalog.count(*) as events,
          pg_catalog.min(first_eligible_at) as oldest_eligible_at,
          pg_catalog.max(attempt_count) as maximum_attempts
   from app.outbox_events
   where event_type = 'provena/strategy.generate.requested.v1'
   group by status, pg_catalog.coalesce(last_error_code, 'none')
   order by status, error_code;

   select status, pg_catalog.coalesce(error_code, 'none') as error_code,
          usage_measurement_status,
          pg_catalog.count(*) as runs,
          pg_catalog.sum(input_token_count) as input_tokens,
          pg_catalog.sum(output_token_count) as output_tokens,
          pg_catalog.min(started_at) as oldest_started_at,
          pg_catalog.max(completed_at) as newest_completed_at
   from app.ai_runs
   where capability = 'strategy_generation'
   group by status, pg_catalog.coalesce(error_code, 'none'),
            usage_measurement_status
   order by status, error_code, usage_measurement_status;

   select recovery_kind, pg_catalog.count(*) as jobs,
          pg_catalog.min(created_at) as oldest_created_at
   from (
     select job_row.created_at,
            case
              when job_row.status = 'processing'
                and job_row.lease_expires_at
                  <= pg_catalog.transaction_timestamp()
                then 'expired_execution_lease'
              when job_row.status = 'pending'
                and event_row.status = 'dead_lettered'
                then 'dispatch_dead_lettered'
              when job_row.status = 'pending'
                and job_row.inngest_run_id is null
                and event_row.status = 'succeeded'
                and event_row.published_at
                  <= pg_catalog.transaction_timestamp() - interval '10 minutes'
                then 'published_without_registered_run'
              when job_row.status = 'pending'
                and job_row.inngest_run_id is not null
                then 'registered_run_requires_operator_verification'
            end as recovery_kind
     from app.job_runs as job_row
     join app.outbox_events as event_row
       on event_row.id = job_row.workflow_outbox_event_id
     where job_row.job_type = 'generate-strategy-v1'
       and job_row.status in ('pending', 'processing')
   ) classified
   where recovery_kind is not null
   group by recovery_kind
   order by recovery_kind;
   ```

2. To stop paid-capable generation, pause `generate-strategy-v1` first and
   account for any already-running invocation. Clear
   `A4_STRATEGY_GENERATION_AI_ENABLED`, deploy, and verify the unavailable
   composition before resuming the consumer. Pause
   `dispatch-a4-strategy-outbox-v1` only when all A4 publication must also stop.
   Leave intent, claim tokens, and leases untouched. A lease expires after 120
   seconds; the minute dispatcher invokes the protected bounded recovery path
   when resumed.
3. Distinguish publication failure from execution failure. The latest outbox row
   is authoritative for delivery; the job remains authoritative for execution.
   Never mark either succeeded, replace its workflow run ID, or edit its payload
   manually. A superseded delivery or late token must remain a no-op.
4. Automatic recovery never consumes the Member's daily submission quota and
   performs at most six execution attempts. A same-input terminal business job
   requires the protected explicit-retry command, which creates a successor and
   rechecks the current actor, Brains, Strategy pointer, prompt, and quota. The
   live Role Sourcing control invokes it only for the exact eligible terminal
   job; do not manufacture a successor in SQL.
5. A `pending` job with a non-null `inngest_run_id` is deliberately excluded
   from age-based SQL recovery because its registered main run may still be
   live or retrying. Alert on the aggregate category above. Under hosted
   operations approval, obtain the exact content-free identities with:

   ```sql
   select id as job_id, workflow_outbox_event_id, correlation_id,
          inngest_run_id, created_at, heartbeat_at,
          execution_attempt_count
   from app.job_runs
   where job_type = 'generate-strategy-v1'
     and status = 'pending'
     and inngest_run_id is not null
   order by created_at, id
   limit 25;
   ```

   In Inngest, first prove that the exact stored `inngest_run_id` for the main
   `generate-strategy-v1` run is terminal. Locate its exact derived
   `generate-strategy-v1-failure` run and use Inngest's supported single-run
   **Rerun** action on that derived handler only. The rerun receives a new
   handler run ID, but its replayed event retains the original failed main run
   ID in `event.data.run_id`; that original identity, plus the exact job,
   latest outbox, and correlation IDs, is what passes the fenced dead-letter
   command. Never rerun the main generator, pass the new handler run ID as the
   failed main ID, clear the stored run ID, or edit job/outbox status. A stale,
   live, or superseded identity remains a no-op.

6. Resume the generator, then the A4 dispatcher, and invoke the dispatcher once
   with empty data. Confirm backlog age declines and only content-free outcome
   counts appear in logs. Use the test-only local integration journey to verify
   a code correction; never inject its fake into the production route.

### Strategy agent provider-readiness record

The inactive Strategy agent was rechecked on 2026-09-05 against the official
[GPT-5.6 Terra model card](https://developers.openai.com/api/docs/models/gpt-5.6-terra),
[Responses request reference](https://developers.openai.com/api/reference/resources/responses/methods/create),
and [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs).
The selected model documents Responses and Structured Outputs support and a
128,000-token maximum output. Provena's 32,768-token agent ceiling is within
that provider limit. The agent schema is covered by the same checked strictness,
property-count, structural-string and ten-level depth limits as generation.

The exact request is one foreground Responses call with the prompt-pinned model
and template, immutable schema-v1 strict JSON format, `reasoning.effort: low`,
`background: false`, `stream: false`, `store: false`, `tools: []`,
`tool_choice: none`, a 30-second client timeout and abort signal, and zero SDK
retries. The complete pinned conversation, Strategy-version history, current
Strategy and Brain inputs are sent as compact JSON without the stored prompt.
They are never truncated, summarized or replaced with a newer base. Submission
fails explicitly when the lossless envelope exceeds 250,000 code points,
900,000 UTF-8 bytes, 1,000 messages or 1,000 Strategy versions.

The checked four-outcome cohort covers a grounded answer with injection text
treated as data, visible pushback on a Role Brain disagreement, an evidence-free
scope refusal, and a complete Criteria after-state proposal. The offline review
separately rejects an invented source, a valid source that does not support its
claim, and any attempted approval embedded in Member text. A response and its
replay leave the Strategy pointer unchanged. Only the protected exact-base
confirmation command can append one version and one Feedback Event; warning
proposals also require explicit contradiction acknowledgement. Confirmation
preserves the prior grounding of unchanged items, including direct-edit
reasons, and attributes only changed or new items to the originating Member
message.

Before A14 enables the agent locally, its exact approval record must add project
entitlement and strict-schema preflight, reported input and output tokens,
measured duration, estimated cost and semantic scores for the approved
synthetic cohort. It must exercise the independent agent gate, inactive and
retired prompt refusal, safe provider failures and exact terminal retry through
the checked fake-backed dispatch route. Direct Strategy editing and approval
must remain usable while agent execution is unavailable.

If agent behavior regresses, pause `respond-to-strategy-message-v1`, record any
invocation already in flight, clear only `A4_STRATEGY_AGENT_AI_ENABLED`, deploy
the unavailable composition and resume the consumer. Leave the generation gate
unchanged unless its own evidence fails. Preserve conversation, proposal,
decision, version, Feedback, job, AI-run and outbox history; fenced completion
still decides whether an already-started result is current.

### Strategy agent safe-state triage

The built workflows route selects OpenAI for this capability only when
`A4_STRATEGY_AGENT_AI_ENABLED=1` and the shared key are both present; otherwise
it injects `unavailableStrategyAgent`. `provider_not_configured` is the expected
safe terminal result for that missing execution configuration, while an
inactive prompt blocks new intent earlier as `prompt_unavailable`.
Conversation/message/proposal rows are private Role data: never copy their text,
JSON, source manifests, prompt content, or provider material into logs, alerts,
or an incident ticket.

1. Inspect only content-free aggregates:

   ```sql
   select status, pg_catalog.coalesce(error_code, 'none') as error_code,
          pg_catalog.count(*) as jobs,
          pg_catalog.min(created_at) as oldest_created_at,
          pg_catalog.max(heartbeat_at) as newest_heartbeat_at,
          pg_catalog.sum(execution_attempt_count) as executions
   from app.job_runs
   where job_type = 'respond-to-strategy-message-v1'
   group by status, pg_catalog.coalesce(error_code, 'none')
   order by status, error_code;

   select status, pg_catalog.count(*) as proposals
   from app.strategy_change_proposals
   group by status
   order by status;
   ```

2. To stop paid-capable agent execution, pause
   `respond-to-strategy-message-v1`, account for any already-running invocation,
   clear `A4_STRATEGY_AGENT_AI_ENABLED`, and deploy the unavailable composition
   before resuming the consumer. Pause the shared A4 dispatcher only if both
   generation and agent publication must stop. Clearing the provider gate does
   not remove already committed intent or daily-bucket usage.
3. Preserve the exact workflow run, outbox, claim token, and immutable Member
   message. Automatic recovery is fenced, has six execution attempts, and does
   not consume another submission; an explicit retry creates a successor,
   rechecks the active requester and 25-per-Member/Role/UTC-day bucket, and
   cannot change an older turn.
4. A pending proposal is not a queued side effect. Reject creates no version.
   Confirm must use the protected current-base command and explicit warning
   acknowledgement when required; never update proposal status, Strategy
   pointers, or Feedback rows manually. A stale or already-resolved response is
   a controlled no-write outcome.
5. For an exhausted main run, prove the exact stored run is terminal and rerun
   only its derived `respond-to-strategy-message-v1-failure` handler. The
   original failed main run ID carried in `event.data.run_id` remains the fence;
   the derived handler's own run ID is never a substitute.
6. Resume the agent before the A4 dispatcher. Invoke the dispatcher once and
   confirm backlog decline and content-free result codes. Validate repairs only
   with the checked synthetic fake harness; do not replay private production
   messages through a developer tool or provider console.

### Strategy review and readiness safe-state triage

Strategy edit and approval are protected PostgreSQL transactions. They append no
outbox event, invoke no workflow or provider, and start no Sourcing Run.

1. For a stale, upstream-stale, inactive, unsupported, or idempotency-conflict
   response, reload the persisted workspace and let the Member review the new
   base. Do not replay a stale hidden form or weaken exact version/checksum/lock
   checks.
2. A canonical edit no-op and an exact command replay add no version or Feedback
   Event. Do not infer a missing write from those controlled outcomes. A material
   edit creates one version plus one schema-tagged Feedback Event and leaves any
   older approval as history; approval must target the new exact current version.
3. The worker readiness read returns full Strategy content only for `ready`.
   Non-ready outcomes are intentionally content-free and distinguish inactive
   scope, Role Brain approval/schema, Company Brain missing/schema/legacy,
   Strategy missing/schema/approval, and stale upstream inputs. Use the reason
   code and normal product remediation; do not select raw Strategy or Brain JSON
   into logs or tickets.
4. Never update Strategy pointers, approvals, Feedback Events, checksums, or
   readiness results manually. The internal lock helper is composed only by the
   protected A5 start transaction and is not an operator override.

### Candidate scoring and batch-recovery safe-state triage

A5-09 registers the IDs-only Candidate-evaluation delivery, evaluator and
bounded recovery functions around A5-08's provider-neutral scoring operation.
The prompt is inactive and `A5_CANDIDATE_SCORING_AI_ENABLED` is unset by
default, so registration alone cannot make an OpenAI call.

Migration `20260910201641` adds inactive scoring prompt
`a5080000-0000-4000-8000-000000000002` and policy
`openai-gpt-5.6-terra-2026-09-10-v2`. It corrects missing instructions for the
existing evidence validator; schema, model, timeout, prices and reservations are
unchanged. A separately authorized activation retires the old active policy,
activates the new policy, and activates the exact reviewed prompt in one
transaction. The lifecycle guard allows only one activation and retirement;
content and previously pinned work remain immutable. Verify
`private.sourcing_scoring_policy_is_ready` before requesting another Search.
Retired work cannot silently switch prompts or gain another paid attempt.

Migration `20260910205356` preserves acknowledged scoring deliveries while they
queue behind the two-per-Role limit. Their frozen watchdog allowance covers one
claim lease per registered candidate over those two slots, plus the normal
recovery interval. Unacknowledged handoffs and expired admitted calls retain
their existing recovery rules. This migration does not rewrite failed delivery
history. Retry missing prices failed admitted attempts; a delivery that exhausted
recovery before admission has no paid attempt to replace. Close that Run with
its retained results, review its completion, then request a new Run.

Migrations `20260911150000` and `20260911151000` (A5-17) add Search projection
V2 with professional snapshot schema 2, per-Run criterion evidence profiles,
derived tenure evidence and Candidate scoring policy 2. Inactive scorer prompt
`a5080000-0000-4000-8000-000000000003` and cost policy
`openai-gpt-5.6-terra-2026-09-11-v3` carry them; nothing changes while an
earlier policy is active. The active policy selects both the Search projection
and the scoring arithmetic of each new Run, and existing Runs keep their pinned
policy. A separately authorized activation retires the v2 policy and prompt and
activates the v3 pair in one transaction; verify
`private.sourcing_scoring_policy_is_ready('openai-gpt-5.6-terra-2026-09-11-v3',2,1,…)`
first. A policy-2 evaluation without a pinned evidence profile, or whose
worker-recomputed classification differs from the pinned row, fails closed as
`invalid_input`; the second indicates drift between
`packages/domain/src/strategy-criterion-evidence.ts` and
`private.classify_strategy_criterion_evidence`. Fix drift with a new classifier
version, never by editing pinned rows or evaluations.

Migration `20260911170000` (A5-18) adds classifier
`strategy-criterion-evidence-v2`, mirrored by
`private.classify_strategy_criterion_evidence_v2`; new Runs pin it and earlier
Runs keep v1. It files a relocation or remote clause as the `relocation`
evidence kind, and a positive criterion with that kind may be matched or
unknown but never missed, in code and in
`private.sourcing_candidate_evaluation_v2_validation`. Inactive scorer prompt
`a5080000-0000-4000-8000-000000000004` and cost policy
`openai-gpt-5.6-terra-2026-09-11-v4` teach the scorer that rule. A v2-pinned
Run scored under the v3 pair can therefore see a relocation criterion refused
as `invalid_evidence` when the model returns `missed`; activate the v4 pair
in place of the v3 pair (retire v3 and activate v4 in one transaction, then
verify
`private.sourcing_scoring_policy_is_ready('openai-gpt-5.6-terra-2026-09-11-v4',2,1,…)`)
before scoring Runs requested after this migration. Drift on a v2 pin points
at `private.classify_strategy_criterion_evidence_v2`.

Migrations `20260910202116` and `20260910202602` let feedback review use the exact immutable terminal
completion of a completed, failed or cancelled Run. Cancellation no longer
strands a Role behind “awaiting completion.” The active-Member review request
and acceptance, exact revision/counts, current approved Strategy, and subsequent
feedback invalidation remain required before another Run. No status is rewritten
to completed and no review is accepted automatically.

1. Treat `awaiting_prompt` or `configuration_unavailable` as the expected safe
   state until the A5-15 release packet explicitly authorizes activation. A key
   and gate do not bypass the prompt row, the database claim, suppression, or
   cost admission. Do not activate a prompt or set the gate as a diagnostic.
2. One admitted attempt reserves at most 64,000 input tokens plus 4,000 output
   tokens at the pinned $2/$12 per-million-token rate, or 176 milli-USD. Unknown
   usage is stored as null and retains its reservation. Never reinterpret it as
   zero or clear an ambiguous provider effect to recover budget.
3. A durable `calling` transition precedes the only provider request. After a
   timeout, worker crash, or uncertain settlement acknowledgment, read the exact
   attempt and settle/reconcile that same fence; do not call the model again.
   Only the protected, server-priced replacement command can authorize attempt
   two, and only once for that result's lifetime.
4. Invalid schema or evidence keeps the bounded parsed output and measured
   usage as failure evidence but creates no Candidate score. Refusal text, raw
   provider errors, profile payloads, prompts and claim tokens must not enter
   logs, events, alerts or tickets.
5. Suppression or an inactive Role/Company prevents a new claim. Suppression
   arriving after dispatch may retain immutable usage/evaluation evidence, but
   the protected read remains suppressed and the result cannot become
   reviewable. Do not encode suppression by editing or deleting an evaluation.
6. For a stuck batch, inspect only the protected progress result and opaque Run,
   work, generation, delivery ordinal and correlation identifiers. The
   `recover-a5-sourcing-v1` scan is bounded to 100 Run/work rows and resumes
   unacknowledged handoffs, expired claims, retained receipt work and
   reconciliation from persisted intent. It must never create a replacement
   Search/model authorization or receive a profile, rubric, prompt, claim token
   or provider receipt in an event or step result.
7. A `partially_completed` Run remains the active search for its Role. Use the
   protected Retry missing command only after its server-priced dialog displays
   the separate additional Search milli-credit and scoring milli-USD ceilings,
   retained unknown spend, and the Member explicitly confirms. The exact
   generation/revision/checksum/quote fence makes stale or duplicate confirmation
   a no-write result; never edit allowance rows directly.
8. Close with failures records terminal `failed` plus
   `partial_results_retained`; Cancel records terminal `cancelled`. Both stop new
   claims, release the one-active-Run exclusion and retain accepted results and
   usage evidence. Late settlement may update evidence but cannot reopen either
   terminal state. Historical completion revisions are immutable; current
   suppression can change the separate reviewable counts only.
9. Roll back by clearing the runtime gate, pausing
   `evaluate-sourcing-result-v1`, then pausing `recover-a5-sourcing-v1` if new
   delivery must stop. Preserve delivery attempts, completion revisions, cost
   policies, prompt versions, attempts, evaluations and criterion evidence so
   the same durable work remains auditable and recoverable. Do not synthesize a
   Strategy-expansion event during recovery; only the exact protected A5-12
   request may create one from an eligible immutable completion revision.

### Strategy expansion safe-state triage

A5-12 can propose a human-confirmed Strategy after a thin, fully scored Crust
completion. The reviewed version-2 prompt is inactive and
`A5_STRATEGY_EXPANSION_AI_ENABLED` is unset by default, so the registered worker
cannot reach OpenAI in the checked configuration.

1. Treat an inactive prompt or `configuration_unavailable` as the expected safe
   state until an approved release explicitly activates the capability. A key
   and gate do not bypass prompt admission, exact completion eligibility, or
   Strategy/Brain freshness. Do not activate either as a diagnostic.
2. The latest successful, fully scored Crust completion qualifies only below
   twenty historically qualified Tier 1/2 results. No eligible rows or median
   positive-criterion evidence coverage below fifty percent produces a durable
   manual-review explanation and no AI run/outbox event. Imports never qualify.
3. Inspect only protected status, immutable completion/count checksum, opaque
   proposal/run identifiers, and safe failure codes. Strategy/Brain contents,
   full after-state, prompts, claim tokens, provider output and raw errors must
   not enter logs, alerts or tickets.
4. The claim lease is two minutes. A live claim makes transport retry return to
   admission without a second OpenAI call. If a processing claim expires, the
   database fails the proposal closed as `provider_call_ambiguous`; never clear
   or replace its claim to call again.
5. `generate-strategy-expansion-v1-failure` accepts only the failed main run's
   exact event and workflow run ID. It records `workflow_retries_exhausted` and
   leaves manual Strategy editing available. Preserve the AI run, proposal,
   outbox row and failure evidence; do not reopen or rewrite them.
6. To stop new work, clear `A5_STRATEGY_EXPANSION_AI_ENABLED`, pause
   `generate-strategy-expansion-v1`, and, if publication itself must stop, pause
   only `dispatch-a5-sourcing-outbox-v1`. Committed intent remains authoritative.
7. Confirmation or rejection must use the active-Member protected command with
   the exact base, checksum, reason and any required firm-constraint warning
   acknowledgement. A stale proposal must be reloaded. Confirmation creates an
   unapproved Strategy version; it never starts a Run. Then require exact-current
   Strategy approval, the A5-13 feedback review, approval of any resulting
   Strategy change, and a separate explicit Run request.

### Strategy feedback-review safe-state triage

A5-13 makes an accepted exact review mandatory before every repeat Crust Run.
The reviewed version-2 prompt is inactive and
`A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED` is unset by default, so the checked
runtime cannot reach OpenAI.

1. An inactive prompt or `configuration_unavailable` is the expected safe
   state until an approved release activates both prompt and exact gate. Never
   activate them to repair a stuck review.
2. Inspect only protected review status, opaque review/run/completion IDs,
   cutoff, input count, checksums, and controlled failure codes. Feedback text,
   Strategy payloads, prompts, claim tokens, provider output and raw errors must
   not enter logs, alerts or tickets.
3. Zero eligible inputs correctly creates a pending no-change review with no AI
   run or outbox row. A Member must still accept it. Nonempty input is fixed at
   the stored latest-fifty ID set; never widen or rewrite that input table.
4. The claim lease is two minutes. A live claim makes transport retry return to
   admission; an expired processing claim fails closed as
   `provider_call_ambiguous`. Never clear its claim to authorize another call.
5. `generate-strategy-feedback-review-v1-failure` accepts only the failed main
   run's exact event/workflow IDs and records `workflow_retries_exhausted`.
   Preserve review, AI/job/outbox lineage and use the visible bounded retry if
   still eligible.
6. Acceptance requires the exact base/completion/checksum, Member reason, and
   explicit acknowledgement of any firm-constraint warning. A changed result
   is unapproved and cannot authorize a Run until exact-current approval.
7. A newer eligible feedback event, completion revision, expansion or direct
   edit makes the review stale. Only the exact Feedback Event stored as that
   review's own generated event is exempt; same actor/category/time is never a
   substitute.
8. To stop new AI work, clear `A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED`, pause
   `generate-strategy-feedback-review-v1`, and pause only the A5 dispatcher if
   committed event publication must also stop. Preserve all accepted Strategy
   and review lineage; do not weaken the repeat-Run gate as a workaround.

### Employer facts and company events safe-state triage

A5-19 adds fenced Company Search/Company Enrich employer facts and an attributed
company-event feed. `A5_EMPLOYER_FACTS_ENABLED`,
`A5_COMPANY_EVENTS_FEED_ENABLED` and `A5_COMPANY_EVENTS_FEED_URL` are unset by
default, so the checked runtime makes no company call and reads no feed.

1. A Run with no employer-facts rows and no Sourcing summary line is the
   expected safe state. Never set the gate to repair a Run; the remaining
   activation checks in
   `docs/plans/a5-crustdata-sourcing/canary-and-activation.md` must pass first.
2. Inspect only protected request states and counts, opaque Run and attempt
   IDs, closed error codes and measured-or-unknown credits. Claim tokens,
   provider request IDs and raw provider output must not enter logs, alerts or
   tickets.
3. `pending` rows that never reached `calling` mean admission refused (a missing
   or stale `employerFactsAdmissionV1` company-endpoint proof for that tier,
   billing stop or insufficient credits) or the gate was cleared. Check the
   latest capability probe settlement before suspecting the Run.
   `recover-sourcing-employer-facts-v1` re-drives idle pending requests every
   five minutes through the same admission, and fails requests with no progress
   for thirty minutes as `employer_facts_stalled`. Do not reset a stalled or
   `unknown` request to `pending`; a later Run registers its own requests and
   reuses facts observed within thirty days. Receptivity signals for the Run
   wait until no request is pending or calling (`employer_facts_pending`).
4. An expired `calling` attempt becomes terminal `unknown` at the next admission
   for that Run. It is a possible dispatch: never delete it, clear its claim or
   re-send its companies. Reconcile billing from provider evidence.
5. `skipped_budget` means the Run's pinned 36,000 milli-credit ceiling was
   reached. The pin is immutable; do not update it to buy more facts.
6. Credits above an attempt's reservation latch `sourcingSearchBillingV1` on the
   Crust connection and stop all paid Crust admission. Resolve it with the
   provider; recovery never clears it.
7. To stop new employer-facts spend, clear `A5_EMPLOYER_FACTS_ENABLED` and
   release workflows. Later Run executions then register no employer-facts step;
   stored facts and request history remain.
8. A refused company-events file writes nothing. Re-importing the same records
   is idempotent through `source_record_hash`. Do not edit or strip attribution
   from stored rows; record a correction as a new Member CSV import.
9. To stop the weekly feed, clear `A5_COMPANY_EVENTS_FEED_ENABLED`. Feed failures
   (`feed_unavailable`, `feed_timeout`, `feed_response_malformed`,
   `feed_response_oversized`) write nothing, and skipped rows are counted only.

### Receptivity signals safe-state triage

A5-18 computes receptivity signals deterministically inside
`execute-sourcing-run-v1` and calls no provider for them.

1. An eligible result with no signals is pending, not zero receptivity. Signals
   run only after scoring fan-out, reconciliation and any gated employer facts
   and retrieval probe settle; a Run whose workflow stopped earlier shows
   "signals not computed" until a later execution of the same Run generation
   resumes the `compute-candidate-signals-{n}` steps. While an employer-fact
   request is still `pending` or `calling` the input read answers
   `employer_facts_pending` and writes nothing; the employer-facts recovery
   cron computes the signals once those requests settle or are closed as
   stalled. Never close requests by hand to hurry signals.
2. Inspect `app.candidate_signal_evaluations` only through counts, Run and result
   IDs, the policy ID, closed flag outcomes, scores and coverage. The table holds
   no person data; do not join it to profiles in tickets.
3. Evaluations are immutable per result and policy. Never update or delete one
   to "refresh" signals after late employer facts or an import; a new policy
   version is the only path to different weights, thresholds or inputs.
4. `policy_unavailable` from the input read or settlement means no active
   policy or a checksum mismatch. Do not edit `app.candidate_signal_policies`;
   insert a reviewed successor row and move activation in one transaction.
5. `invalid_input` from settlement is a code defect (score or coverage disagreed
   with the stored flags and policy); keep the refused chunk's Run for review and
   fix the domain or SQL mirror, never loosen the check.
6. A Person suppressed after surfacing is skipped at both read and settlement and
   remains unscored.

### Candidate Import safe-state triage

- Stop new paid import admission by clearing `A5_SOURCING_SEARCH_ENABLED` and
  releasing workflows. Stop new web intent through the protected web release
  and pause the A5 dispatcher if publication must stop. Do not delete `imports`, row revisions, lookup receipts,
  accepted profile references, Candidates, or evaluation work.
- `provider_unavailable` is not `not_found`; repair/retry only the exact failed
  row and only from its current revision. `ambiguous`, `identity_conflict`,
  `redacted`, and `needs_information` require a Member decision or corrected
  evidence, not an automatic retry loop.
- URL-only rows must show `url_lookup_release_blocked`, a profile endpoint
  receipt with zero maximum credits, `provider_dispatched = false`, and
  `usage_outcome = not_dispatched`. Any URL-provider dispatch is a release
  incident until the A5-15 cardinality/cost gate is explicitly approved.
- Search lookup is limited to two candidates and 60 milli-credits per row.
  Before enabling its real adapter, confirm account grants, a durable global
  allowance, exact response cardinality, and one complete synthetic match.
- Orphan CSV objects are private and opaque. Delete only objects absent from
  `file_artifacts` after the retention window; never delete the artifact ID
  returned by a successful or replayed commit.
- Reconciliation may resume unsettled rows and evaluation delivery. It may not
  create a new import, synthesize a profile for a URL alone, clear a hold, or
  authorize a third lookup attempt.

## Runbook: provider outage or revoked credential

1. Mark only the affected Provider Connection degraded and stop its new commands/poll cursor. For Instantly, set `INSTANTLY_PROVIDER_EXECUTION_ENABLED` absent/blank and release the workflows app; this makes every outbound Instantly composition unavailable even while the secret remains installed. The global `app.provider_connections` row (`provider 'instantly'`, `scope_key 'global'`) that `reconcile-provider-v1` writes every fifteen minutes records `connected` on success, `degraded` with the error code on a rate limit or transient failure, and `disconnected` with the error code on a refused key or an undecidable answer, and a `disconnected` probe ends the run before any mailbox is read. Without the exact execution gate or `INSTANTLY_API_KEY`, the row reads `disconnected`/`provider_not_configured` and no mailbox is touched.
2. Preserve queued work and user-visible safe status; do not repeatedly retry an authorization failure. The reconciler retries only through its next scheduled run; a rejected key is recorded, not retried inside the run.
3. Check provider status/plan/quota and the last successful receipt/cursor. For Instantly, `last_health_check_at` and `last_error_code` on the connection row are the last probe.
4. Rotate/re-authorize the credential through Vault/platform secret store. Never paste it into logs or database JSON. For `INSTANTLY_API_KEY`, issue a new key in the Instantly workspace, replace the secret in the `staging` (and, when live, `production`) GitHub environment, and release the workflows app; the function keeps recording `disconnected` until the release with the new key runs.
5. Run a no-side-effect capability probe, then one synthetic idempotent action. Invoking `reconcile-provider-v1` (`inngest api invoke-function provena-workflows reconcile-provider-v1 --data '{}'`) is that probe: a run whose output shows `probed: 1` and the row back at `connected` confirms the key.
6. Reconcile overlapping time windows before restoring normal concurrency. Effects the reconciler could not settle are `provider_failure` operator tasks with dedupe key `provider_effect:<effect>:<mailbox id>`; their claims stay held until a person resolves them.

### Release batch proven not dispatched

Use this path only when the provider adapter returns its typed
`not_dispatched` result and therefore proves the exact leads-add request did not
cross transport. A timeout, thrown error, missing response, partial response or
unknown settlement is ambiguous and must remain on the reconciliation path.

1. Confirm the stored control request, owner/effect generations, batch UUID,
   provider campaign and mailbox are the exact claimed operation. Do not infer
   safety from an empty provider listing.
2. Let `release-sends-v1` invoke the protected terminal settlement. It fails the
   batch and effect, marks unresolved members `not_dispatched`, and does not halt
   the mailbox or disconnect the provider.
3. Verify the batch is terminal and the original ledger day's `released_count`
   and available capacity did not decrease. Never edit or decrement ledger rows
   to recover capacity.
4. Verify only still-eligible, unsuppressed memberships returned to the release
   queue. A concurrent suppression or invalidated or changed contact must win
   and must not be repaired manually.
5. Do not retry the failed batch or its provider effect key. Same-day release is
   intentionally refused. On a later authorized ledger day, the ordinary sweep
   may create one new batch and enrollment with exact predecessor lineage while
   retaining the original address ownership and failed history.
6. If any provider lead, send, reply or contradictory dispatch evidence later
   appears, stop release for that mailbox, preserve both histories, and open an
   incident. Do not relabel the old result or merge enrollment rows.

### OpenAI safe failure classification

Campaign-copy drafting uses the workflows-only `OPENAI_API_KEY`; follow the
[local operator configuration procedure](./LOCAL_DEVELOPMENT_AND_TESTING.md#current-automated-database-setup).
Without that credential, `draft-campaign-copy-v1` fails closed as
`configuration_unavailable`.

The Role Brain, Company Brain, Strategy generation/agent, Candidate-scoring, and
Strategy-expansion adapters share one sanitized status/code classifier. It
follows the current
[OpenAI API error guide](https://developers.openai.com/api/docs/guides/error-codes):

| Safe code                        | Evidence used                                                                 | Retry and operator action                                                                                 |
| -------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `provider_authentication_failed` | HTTP 401 or fulfilled `invalid_api_key`                                       | Terminal. Correct the workflows credential and project selection before using an exact retry control.     |
| `provider_permission_denied`     | HTTP 403 or fulfilled `permission_denied`                                     | Terminal. Correct project, model, tool, region, or resource access before retrying.                       |
| `provider_credits_exhausted`     | Allowlisted credit, organization/project spend, or organization usage code    | Terminal. Add credits or change the applicable spend/usage limit before retrying.                         |
| `provider_rate_limited`          | Allowlisted `rate_limit_exceeded` or `slow_down` code                         | Retryable through the bounded workflow policy. Follow provider backoff guidance and reduce concurrency.   |
| `provider_timeout`               | Timeout, abort, or HTTP 408                                                   | Retryable through the bounded workflow policy. Investigate persistent network or request-duration faults. |
| `provider_unavailable`           | Connection failure, HTTP 409, HTTP 5xx, `server_error`, or overload code      | Retryable through the bounded workflow policy. Check provider status before a terminal-job retry.         |
| `provider_incomplete`            | A fulfilled response is incomplete or carries incomplete details              | Terminal. Review output bounds and request compatibility before retrying.                                 |
| `provider_refused`               | A structured provider refusal                                                 | Terminal. Review the synthetic input and safety contract; never expose or persist the refusal text.       |
| `provider_unknown_failure`       | Missing metadata, an unrecognized 429, HTTP 400/404, or an unknown error code | Terminal. Review the pinned model, request/schema, entitlement, and sanitized correlation evidence.       |

Only status and allowlisted machine codes enter this mapping. Provider messages,
response bodies, prompts, outputs, credentials, and refusal text must not enter
returned failures, logs, audits, or UI. HTTP 429 alone does not authorize a
retry: billing and spend-limit 429s require an account change, while an
unrecognized 429 remains terminal until its machine code is reviewed.

### Role Brain extraction provider contract

The initial Role Brain extractor pins prompt version 1 and its full persisted
schema on each job. The reviewed provider projection keeps that row and its
hash immutable, but removes `uniqueItems` from the schema sent to OpenAI because
the current [Structured Outputs supported-schema list](https://developers.openai.com/api/docs/guides/structured-outputs#supported-schemas)
does not include that keyword. It retains the supported numeric and array
bounds. Runtime Zod validation still rejects empty, duplicate, excessive, and
out-of-range evidence; grounding then resolves every line number to the exact
immutable same-transcript line ID and excerpt. A projection change must not
rewrite an existing prompt version or job pin.

As checked on September 4, 2026, the public
[`gpt-5.6-luna` model contract](https://developers.openai.com/api/docs/models/gpt-5.6-luna)
lists Responses, Structured Outputs, low reasoning effort, a 1,050,000-token
context window, and a 128,000-token maximum output. The adapter makes one
foreground, non-streaming request with no tools, `store: false`, disabled
truncation, an 8,000-output-token ceiling, a 30-second timeout, and zero SDK
retries. The maximum 900,000-byte/10,000-line stored transcript is passed in
full. An offline high-escape-density 10,000-line envelope measured 1,037,119
tokens including the prompt and 8,000-token output reservation under
`o200k_base`; an ordinary maximum-line envelope measured 247,115. Those checks
show no current need for truncation or a smaller storage limit, but they do not
prove the account's tokenizer, entitlement, rate tier, latency, or live request
acceptance.

The A14 canary request for this capability is exactly one direct call using
`packages/integrations/test/fixtures/role-brain-generation-evaluation.json`,
the job-pinned model/prompt/schema, and the request settings above. Record only
model, prompt/schema hashes, safe outcome, duration, and provider-reported token
counts. Do not copy transcript or output content into the report. A14 remains
separately authorized paid work; this compatibility review made no provider
call.

Weekly Role Brain comparison uses the same model and request settings. Its
provider-only projection removes `uniqueItems` from the pinned schema while Zod
and grounding continue to reject duplicate evidence, duplicate targets,
equivalent additions, unknown ordinals, and cross-transcript line numbers. A
successful worker completion may only create a reviewable or explicit no-change
change set; Member decisions and apply remain separate protected commands. If a
Brain edit wins after claim, completion makes the change set stale without
proposals or pointer changes. The claimed Job and AI Run remain processing in
this state until A07a supplies fenced expiry and recovery; do not edit them or
replay the stale completion manually.

Initial extraction claims expire after 120 seconds. `stale_superseded` means a newer immutable transcript won before provider work; `claim_lease_expired` means
the exact processing token can no longer complete. In either state, use the Role
Brain Retry control once. It locks the active Member, Role, Company, Brain,
latest transcript, prompt, and old job; retires the old Job and AI Run; and then
persists one fresh request. Never edit timestamps, clear claim tokens, replay an
old completion, or mark either row successful. Six lineage-linked recovery
generations are the hard limit. During rollback, pause the A2 dispatcher and
generator before applying a compatible forward runtime because revision
`20260904180000` advances the database runtime floor.

### Sending release authority and effect admission

SND-20A creates three durable, append-only and default-empty ledgers for exact
provider capability evidence, release authorization and revocation. It also
adds `pnpm sending-release:authority` with `record-capability`, `authorize` and
`revoke` operations. Run it only with the reviewed environment's owner
`DIRECT_URL`; the transaction assumes the dedicated non-login, non-inheriting
`provena_release_operator` role. Do not create, store or distribute a login or
credential for that role: its only intended member is `postgres`, with `SET`
permitted and inheritance disabled.

Each successful CLI invocation prints one JSON line containing only its
operation, outcome and generated `evidenceId`, `authorizationId` or
`revocationId`. Use that identifier for the next operation; do not query the
ledgers through the unrestricted owner connection. Failure output is fixed and
contains no submitted reason, digest, Member identifier or database response.

Capability evidence and authorization must identify the exact provider account
connection and workspace and bind both the provider-credential SHA-256 digest
and sanitized evidence digest. The operator inputs must contain no provider
credential, raw candidate data or recipient PII. The worker read is
content-free. Applying the migration or merging the code creates no evidence or
authorization, enables no release/provider gate, performs no paid request and
sends no email.

SND-20B adds append-only effect admission executable only by the worker. The
workflows runtime derives a SHA-256 digest from its loaded provider credential;
do not pass the raw credential through an event, job input, database command or
operator procedure. Provider-mutating Campaign activation, leads add/enrollment
and individual lead Resume must obtain admission against the exact current
authority generation and unexpired evidence, live provider account
connection/workspace/digest, exact claimed control owner and exact claimed
provider effect immediately before dispatch. Campaign
create/update/configure, Pause/Stop, reads and reconciliation deliberately
remain outside this admission boundary. Default composition is unavailable and
fails closed before any of the three provider mutations.
For a definite retry of the same immutable provider effect, the command
revalidates the current control and effect claims and replays the original
admission. It does not create fresh permission. Keep ambiguous effects on the
readback path; do not seek another admission while provider outcome is unknown.

The checked implementation does not deploy itself, configure or activate a
provider credential, record capability evidence or authorization, authorize a
paid effect, make a paid call or send email. Before a real staging release, the
separately approved hosted deployment/configuration, observed provider
acceptance, explicit authorization and bounded real staging send must still be
completed. A committed revocation blocks future effect admissions; provider
stop/readback procedures remain responsible for an effect already admitted or
in flight.

### Contact Enrichment ledger recovery and release

Revision `20260907053807` adds local protected enrichment work and raises the
worker minimum and database runtime floor. It does not activate Crust or
register an enrichment worker. Hosted migration and activation require the
separate release authority and verified target. The historical empty-staging
exception did not authorize this new floor. The separately reviewed September
14 empty-staging transition pins hosted head/floor
`20260906070000`/`20260904200000` and target head/floor
`20260914010000`/`20260908022000`; it refuses any other source or target and
remains conditional on the full empty-environment proof.
The old runtime must fail readiness after the floor advances; a rollback needs
a compatible forward runtime and preserved work/effect history, not a lowered
floor or deleted attempts.

Recovery exports enrichment work, immutable attempts and the singleton call
gate, including permits and cooldown. The gate is created lazily after locking
and is never seeded over restored evidence. `enrichment_policy` is
migration-recreated, as the current Sending policy is: restore reinstates the
checked defaults. Before activation, review and reapply approved policy tuning
and a proven credit price/currency through the separately authorized operator
procedure. Missing price is unknown monetary cost, never zero. Historical
attempt credits and money remain immutable exported evidence.

M4 admission requires the strict
`provider_connections.config_json.contactEnrichmentAdmissionV1` proof: explicit
endpoint, personal-email and per-address-status grants, canonical observed and
expiry times, and a positive lifetime of at most forty-five minutes. M5 will own
its writer and must clear it after incomplete, failed or billed discovery. Unknown
credits can remain null; known zero credits hold work. Known zero RPM waits
without a call, and positive observed limits can only tighten the stored global
spacing. The forty-five-minute proof lifetime is a conservative local admission
lease, not a provider guarantee: it spans the fifteen-minute probe cadence, the
fifteen-minute discovery spacing and one late refresh. A proof younger than the
spacing is current; an older current proof is refreshed ahead of expiry once
spacing allows and stays consumable while that refresh is leased. If Sourcing Runs fail `account_stale` or
`capability_unavailable` on a healthy account, check that `reconcile-provider-v1`
is running and read the Crust connection's `contactEnrichmentDiscoveryV1` phase
and `crustAccountObservationV1.expiresAt`. Retain revoked state and unrelated connection
configuration. Restoring a proof does not grant release or live-call authority;
verify current account evidence and all external gates before activation.

### Company Brain provider compatibility and canary fixture

As checked on September 5, 2026, the public
[`gpt-5.6-luna` model contract](https://developers.openai.com/api/docs/models/gpt-5.6-luna)
lists the Responses endpoint, Structured Outputs, low reasoning effort, and web
search. OpenAI's
[web-search contract](https://developers.openai.com/api/docs/guides/tools-web-search)
requires `tool_choice: "required"` when a search must run and exposes the full
consulted URL set through `web_search_call.action.sources`. The Company Brain
adapter pins both settings and makes one foreground, non-streaming request with
`store: false`, no SDK retry, a 30-second timeout, at most four tool calls, and
at most 4,000 output tokens. Grounding accepts supported items only when every
cited URL occurs in that completed provider source set. Account access, tool
permission, latency, quality, and live schema acceptance remain H2/A14 evidence.

A14's proposed public, nonsensitive Company fixture is **Example Domain** with
domain `example.com`. Permit only `https://example.com/` and IANA's
[`Example Domains`](https://www.iana.org/help/example-domains) page as the
expected positive source family. The positive target is limited to a supported
`what_they_do` fact that the domain is maintained for documentation examples;
stage/funding, competitors, talent sources, and selling points should remain
unknown unless the consulted pages directly support them. This purpose-built
public identity contains no client, candidate, Member, contact, or personal
data, needs no fixture deployment, and still requires H2/H3 approval before a
paid call. The checked `.example` fixtures remain offline ambiguity and honest-
unknown cases; they cannot supply positive live retrieval evidence.

### Company Brain safe-state triage

The Company page maps internal failures to static, localized categories and
keeps existing content visible. Operators may use the persisted safe code and
correlation/job/run IDs, but must not expose prompt/output/search bodies or raw
provider errors:

| Safe category                                                                             | Operator response                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Configuration, authentication, permission, or credits                                     | Do not repeatedly retry. Correct the workflows-only credential/account entitlement or spend control, run a no-side-effect capability check, then use the exact terminal-job Retry control once.                          |
| Rate limit, timeout, or provider unavailable                                              | Let the bounded workflow retry while the provider is recoverable; reduce concurrency if needed. After terminal exhaustion, wait for provider stability and use the exact initial/refresh retry rather than editing rows. |
| Refusal, incomplete output, invalid output, invalid sources, or unknown provider response | Preserve the failed run and current Brain. Review the synthetic evaluation/prompt/provider contract and ship a forward correction before retrying; never accept or hand-repair unsupported content.                      |
| Dispatch dead letter or delayed workflow start                                            | Restore Inngest/registry health, confirm the A3 singleton lane and expired lease state, then use the protected recovery path. Do not mark the outbox or job succeeded manually.                                          |
| Stale result after an edit                                                                | No repair is required: the current human version won. Start new due/retry work only through the exact-current command if it is eligible.                                                                                 |
| All-human, no eligible machine sections, or canonical no-change                           | No provider retry is required. Human ownership and the unchanged current pointer are the intended outcome.                                                                                                               |

To stop new Company research during an incident, pause
`generate-company-brain-v1` first and then
`dispatch-a3-company-brain-outbox-v1` in the affected Inngest environment;
leave PostgreSQL intent and leases intact. For a deployment correction, remove
the A3 generator/dispatcher and web mutation controls together in a forward
release. Resume only after the exact registry intended by the corrected release
is synced and a separately authorized synthetic check passes.
The monthly scheduler has the narrower pause procedure below.

Manual initial/refresh retries and automatic execution/start recovery create a
new outbox row whose `causation_id` and payload `causationId` both name the prior
outbox UUID. Preserve that lineage when diagnosing or rolling back a dispatcher
change. Existing failed/dead-lettered rows remain historical evidence; recover
through the exact protected Retry or recovery command and let the A3 dispatcher
publish the new intent.

## Runbook: separately authorized Company Brain live smoke

This smoke is not part of local/CI validation and must not run from ordinary
implementation authority. The release owner, OpenAI account owner, and
Security/Privacy owner must authorize the exact environment, commit, public
synthetic fixture, and a maximum total spend of US$1.00 before it starts.
As of September 3, 2026, no A3 hosted rollout, provider-account activation, or
live Company Brain smoke has been performed; the checked evidence is local/CI
only with injected fake responses and the controlled missing-key path.

1. Confirm the workflows environment alone holds the credential, the project
   permits the pinned model and web-search tool, `store: false` is still in the
   reviewed request snapshot, and rate/spend alerts are active.
2. Prepare one publicly reachable synthetic Company fixture containing no real
   client, Member, Role, Candidate, contact detail, or personal data. Record only
   its synthetic label and database identifiers in the restricted evidence log.
3. Record redacted baseline counts for its Brain, generation jobs, outbox rows,
   and AI runs. Confirm there is no current version or active job.
4. As an active synthetic Member, submit **Start research** once. Do not submit
   Retry during the same authorization. Verify one logical job/outbox, at most
   one provider execution, no more than four search calls, and a terminal safe
   state within the bounded workflow window.
5. On success, reload and verify persisted fixed-section coverage, HTTPS sources
   from the consulted set, and bounded response/token/tool metadata. On failure,
   verify only the allowlisted category is visible and no raw refusal, response,
   prompt, search content, or provider error entered UI/logs/audits.
6. Retain redacted evidence only: environment, commit, correlation/job/outbox/run
   IDs, timestamps, state, item/source counts, token-known state/counts, tool-call
   count, and charged amount. Do not retain prompt/output bodies or page content
   in release evidence.
7. Abort immediately if spend reaches US$1.00, a second provider execution
   begins, tool calls exceed four, another event family is claimed, the request
   exceeds its timeout, or sensitive/raw content appears in telemetry. Remove
   the web Start/Retry controls and A3 registrations in a forward release,
   preserve durable intent/history, and follow the provider incident runbook.

Monthly refreshes use database UTC calendar semantics: due is one calendar
month after the latest successful machine research, and each intent stores the
UTC month-start bucket. The daily `enqueue-due-company-brain-refreshes-v1`
sweep runs at 02:17 UTC with concurrency one and batch size 25. Operators should
watch due backlog age/count, refresh job terminal categories, no-change/skipped
counts, stale completions, and per-run token/tool-call limits. A large backlog
continues on later daily sweeps; do not enlarge the batch or call the provider
from the scheduler. To pause refresh, remove only the scheduler registration in
a forward workflow release. Preserve pending intent and immutable versions;
resume or terminalize jobs through reviewed recovery commands rather than row
edits or deletion.

The provider-free lifecycle acceptance uses disposable local rows with machine
research timestamps set more than one month in the past; it never waits for or
weakens the production due interval. It runs the real protected scheduler,
refresh command, A3 dispatcher, fenced generator and completion functions with
an injected fake research port. The acceptance must prove one intent per UTC
bucket, exact causal retry publication, supported-machine preservation on an
unknown refresh, all-human skip, canonical no-change, post-claim human-edit
loss, and expired-lease recovery. Run it only through `pnpm test:integration`
or `pnpm check:foundation`, which serialize the shared local database and leave
no synthetic Company rows behind.

## Runbook: unintended or unsettled domain order

`provision-role-sending-v1` places paid, irreversible Instantly orders: a Google done-for-you domain with its mailboxes on `provena/role-sending.setup.requested.v1`, and one extra mailbox on `provena/role-sending.mailbox.requested.v1`. Each order is one provider effect (`instantly_dfy_order` or `instantly_extra_accounts_order`) keyed on the outbox event, so a redispatch replays the completed effect rather than ordering again; the function itself is the only thing that can place a new one.

1. To stop ordering and every other outbound Instantly path, clear `INSTANTLY_PROVIDER_EXECUTION_ENABLED` and release workflows; the stored key remains in place while all Instantly composition becomes unavailable. For a narrower emergency stop, pause `provision-role-sending-v1` in the Inngest dashboard for the affected environment (Functions → `provision-role-sending-v1` → Pause). Setup and add-mailbox events keep arriving and queue; domains stay `requested` and mailboxes `not_started` until the function resumes. Removing `INSTANTLY_API_KEY` and releasing also stops orders, but every queued event then fails closed as `provider_not_configured` and has to be retired and retried by hand.
2. An ambiguous order (a lost response the order list could not settle) is a `provider_failure` operator task with dedupe key `provider_effect:instantly_dfy_order:<outbox event id>` (or `instantly_extra_accounts_order`), and its `app.idempotency_records` row stays `processing` with `response_json ->> 'state' = 'ambiguous'`. The function does not retry it. Reconcile by hand: list the workspace's ordered domains (or the domain's ordered accounts) in Instantly. If the order is there, the next `reconcile-provider-v1` run observes its accounts and moves the domain to `provisioning`; replaying the run from the Inngest dashboard then records the mapping for a `provisioning` domain without ordering again. If it is not there, release the claim as the worker with `private.release_provider_effect(scope, idempotency_key)` from the task's row and replay the run, which performs the order afresh. Resolve the task afterwards.
3. An unintended order that did go through cannot be undone from Provena: cancel it in the Instantly workspace, then retire the domain (or mailbox) row so the sync stops observing it, and record what was cancelled in an Audit Event. Never edit `app.sending_domains.status` past `failed` by hand for a domain the provider still holds.
4. A run that ended `blocked` (a mailbox count outside the ceiling, a mailbox added to a domain not yet ordered) placed nothing and raised a task naming the reason; fix the rows, then redispatch the event.
5. After any manual step, confirm `app.provider_object_mappings` carries one `dfy_domain` row per ordered domain, no open task remains for the event, and the next reconciliation run reports the expected mailboxes.

## Runbook: suppression or unintended-send incident

Treat any send after a newer suppression, send from a non-warmed mailbox, or send outside an explicit publication as critical.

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
4. For a database credential, provision the inactive blue/green login slot, deploy and verify consumers on it, then terminate/disable the compromised slot; for Inngest signing keys use fallback rotation; for Vault provider credentials atomically swap then revoke old. For `INTERNAL_SERVICE_TOKEN`, generate a new 32-byte value, replace it in the GitHub environment, and release both deployables from that one run so web and workflows never hold different tokens. For `INSTANTLY_API_KEY`, issue a new key in the Instantly workspace, replace the GitHub environment secret, release workflows, then delete the old key. `INSTANTLY_WEBHOOK_SECRET` is an explicit exception: checked SND-15 has no durable secret-version identity or provider update command, so do not silently replace it and claim rotation. Disable the affected provider webhook, contain sending, keep bounded history polling active, and escalate until the separately reviewed rotation slice exists.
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
4. For a provider with a reviewed versioned-secret update command, rotate with overlap and verify a signed sandbox fixture. Instantly webhook-secret rotation is not yet available; disable the affected subscription, contain sending, and rely on bounded polling while escalating instead of changing the secret out of band.

### Authorize an Instantly webhook resume

Provider observation may open `sending_webhook:resume_required:<provider-connection-id>` but never resumes automatically. After a human has verified the exact disabled subscription and callback URL in Instantly:

1. Record the provider connection UUID and the exact open operator-task UUID from the incident evidence. Do not use the public route UUID in place of the connection UUID.
2. From the repository-managed operator shell using the worker database login, execute only the narrow security-definer command (never update `app.operator_tasks` directly):

   ```sql
   select * from private.authorize_sending_webhook_resume(
     '<provider-connection-uuid>'::uuid,
     '<operator-task-uuid>'::uuid,
     pg_catalog.transaction_timestamp());
   ```

3. Require outcome `completed`. `conflict` means the task, connection, scope, lifecycle, or prior transition no longer matches; stop and re-inspect rather than substituting another identifier.
4. Run the normal reconciliation workflow. It will use the completed task as the immutable resume-effect subject, verify the provider readback, and consume that exact transition. Confirm the task is no longer offered and webhook lifecycle is active before lifting containment.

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

### HeyReach export M6 preflight and recovery

Before applying `20260907103253_heyreach_export.sql`, an authorized database
operator must verify whether `app.exports` contains any rows. No checked writer
predates M6, but that is not evidence about a hosted database. The migration
fails atomically with a fixed content-free precondition error if any row exists;
do not bypass the check, delete history, invent a request UUID/hash or infer the
original scope from row membership. Preserve the database and obtain a reviewed
legacy-data migration plan. An empty database follows the ordinary migration
path, creating the private bucket and required columns in one transaction.

`heyreach-exports` is an exported private Storage bucket in
`infrastructure/backups/production-classification.json`. Recovery must restore
its exact original bytes and exported `file_artifacts`, `exports`, and
`export_rows` metadata together. Migrations recreate the bucket policies,
canonical helpers and three immutable triggers; a disposable owner-controlled
restore may use the existing restore tooling, never an application runtime
bypass. Confirm the stored size/hash, same-Role download and denied orphan
SELECT/UPDATE/DELETE after recovery. An orphan upload is retained and unreadable;
a lost commit response or replay loser is never permission to delete it.
No retention cleanup or HeyReach provider activation is part of M6.

The M6 source changes are subject to local SQL/Storage, concurrency, drift and
backup acceptance before release. This preflight rule does not assert that a
hosted row, bucket or account has been inspected or changed.

### Contact invalidation M7 preflight and recovery

`20260907221500_contact_invalidation.sql` drops the baseline
`sequence_enrollments_membership_contact_fkey`. Before applying it, an authorized
database operator must record that the enrollment's address is still constrained
by `sequence_enrollments_contact_method_id_fkey` and its membership by
`sequence_enrollments_campaign_membership_id_fkey`; only the "enrollment address
equals the member's current selection" invariant is removed, because M1 requires
a bounced membership to clear its selection and the two cannot both hold. Do not
re-add the key without a reviewed plan for how a bounced enrolled member's
selection is cleared.

`app.contact_bounce_applications` is an exported table in
`infrastructure/backups/production-classification.json`. Recovery restores its
rows alongside `contact_methods`, `campaign_memberships` and
`message_delivery_events`; the receipts are the only record of which observation
applied which member projection, so never regenerate them by replaying delivery
events against restored memberships. Rolling forward from a projection defect
uses the retained delivery, receipt and contact evidence; immutable attempts are
never rewritten to adjust a figure.

The M7 source changes are subject to local SQL, concurrency, drift and backup
acceptance before release. No provider is called and no hosted row has been
inspected or changed.

### A5 durable workflow acceptance

`pnpm test:integration` includes `sourcing-workflow.spec.ts` after the existing
workflow/registry smoke closes its owned servers. It creates one synthetic Role
through the browser and executes committed A5 intent with real PostgreSQL and
registered worker factories; external Search, scoring and proposal ports are
explicit test injections. Its retained evidence proves receipt/child acknowledgement
recovery and a restart after evaluation 200, followed by imports, recent-contact
override, expansion, exact feedback review and a second Run. It never activates a
hosted prompt or calls a provider. The tests leave synthetic browser history.

Run foundation and backup recovery before browser fixtures. After a recovery
smoke, `pnpm local:setup` restores local runtime credentials; install Chromium
before integration. Reset locally before rerunning empty-database contract tests.
Do not run these fixed-port/database suites concurrently. Requirement ownership,
execution results and remaining account blockers are recorded in the
[A5 acceptance evidence](plans/a5-crustdata-sourcing/acceptance-evidence.md).

### A5 M14 canonical identity preflight

Migration `20260909170000_sourcing_workflow_acceptance.sql` makes Search and import writers use the shared LinkedIn normal form. It retains source URLs and normalizes only existing valid global identifier keys. Before applying, the environment owner must resolve any duplicate canonical key reported by the migration's `A5 canonical LinkedIn identity collision requires operator reconciliation` failure. The migration neither picks a Person nor merges history. Inspect affected identities only in the restricted database environment; do not paste candidate identifiers in CI or PR logs. No hosted migration was applied by the provider-free acceptance suite.

### A5 M15 account acceptance, pricing and preflight

The [reviewable canary and activation packet](plans/a5-crustdata-sourcing/canary-and-activation.md) is the release checklist for current source. It includes exact commands/checksums, per-request Crust and model ceilings, restricted retention, proposed operational alerts and the A6/B handoff. Two free metadata requests on 2026-09-10 established dated selected-key endpoint grants only. Paid Search/model/import acceptance, URL total-cost bounds, sparse-cohort usefulness and hosted Inngest allowance remain external blockers. No hosted capability or prompt has been activated.

New Search is refused before paid admission unless its exact active scorer/template/schema and 176 milli-USD-per-candidate reservation are usable. Expansion and feedback have separate immutable complete-envelope policies: 40 milli-USD for the seeded mini prompt, 304 milli-USD for a reviewed Terra prompt. Unknown usage remains null; initial and replacement reservations are retained separately. The visible **Authorize one replacement proposal** action checks the exact failed first-generation proposal/AI run and server price; its new generation cannot be settled or dead-lettered by the original event. A successful replacement is still only a proposal requiring normal Member confirmation and Strategy approval.

Use **Check indexed values** only for the exact saved categorical Strategy. It checks at most five values, shares the physical Crust rate gate, and changes no Strategy. An empty response is unverified, a differing suggestion requires Member review, and unexpected free-endpoint billing latches the shared stop. Durable attempt rows preserve late metadata after a cache refresh. The 24-hour vocabulary cache still requires fresh account proof on every use. For credential/account replacement, quiesce the route, invalidate cached settled observations in the reviewed migration-owner change, retain attempts and refresh account proof before re-enabling; REST metadata cannot prove account sameness automatically.

An ambiguous import's **Use selected candidate** reuses the exact stored profile and makes no lookup. A Member repair may then buy at most one additional bounded lookup when still eligible. Non-dispatched receipt history does not consume or manufacture paid allowance. Lost acknowledgement recovery reads the existing row totals/receipt; it must not buy a new profile or create another selected-evidence receipt.
