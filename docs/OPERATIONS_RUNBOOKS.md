# Provena OS Operations and Runbooks

**Status:** Target V1 operating contract; web/workflow readiness, local Auth/Member checks, local workflow verification, the exact checked workflow registry contract, a prior credentialed staging canary, observability, protected release paths, and backup/recovery automation are checked. Hosted Auth/provider activation, deployment of the current A3 stack, live AI smoke tests, production resources, live telemetry/backup resources, and the first hosted recovery execution remain pending.<br>
**Last updated:** September 17, 2026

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

If a merged staging commit has no `push` CI or Database run, dispatch both
workflows manually on protected `main` at that exact SHA, wait for both to pass,
then rerun the staging release. Manual dispatch selects the full code and
database suites. The staging preflight prefers a `push` run when one exists, so
manual success cannot hide a pending or failed push. No database migration or
deployable cutover begins before this preflight succeeds.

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
   credential-bearing database URL. For production, set the intended first
   Member email as the `BOOTSTRAP_MEMBER_EMAIL` secret in the protected
   `production` GitHub environment, then dispatch
   `bootstrap-production-member.yml` from `production-release` and type the
   exact production Supabase project ref into its confirmation input. The
   workflow checks the protected release branch checkout, repository, distinct
   project refs, region and TLS owner connection before calling the checked
   command. Remove the temporary email secret after its successful run.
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

The classification is per table. A key added inside an existing exported
JSON column needs no entry: PRO-310's `inferredGender` inside checklist
evidence is exported, restored and erased with `app.candidate_evaluations`
and `app.sourcing_run_results`, both already `exported`.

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
repopulate the Supabase Storage service. Nightly/manual database regression and the conditional backup-tooling CI lane also create a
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
   GitHub OIDC trust. The private repository's current GitHub Team plan cannot enforce an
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
   PostgreSQL 17.6, explicitly targeting the verified `postgres` database with
   `pg_restore --dbname postgres` under `provena_migrator` in one transaction;
   clear every Member/Auth binding and remove the placeholders;
   upload each classified Storage object from its verified bundle path; verify
   migration state, schema, table readability, exact Storage bucket/key/byte/ETag
   inventory, zero Auth users/identities, and the same isolation boundary; then
   delete the restored objects, reset, and verify the recovery project again.
   The downloaded bundle is removed and no artifact is uploaded.
   Each hosted reset deletes only classified recovery Storage objects, verifies
   each bucket is empty, then deletes those buckets through the S3 API and
   requires an empty bucket readback. A classified subset is accepted after a
   partial reset; an unknown bucket refuses cleanup before any deletion.
   Supabase's hosted database reset preserves Storage buckets, so leaving them
   behind would collide with the checked bucket-creation migrations.
   The database reset first checks that Auth is empty, no `provena_*` role can
   log in, and existing `app`/`private` schemas belong to `provena_migrator`.
   It drops those two schemas in one transaction with
   `SET LOCAL ROLE provena_migrator`, then runs the pinned Supabase reset as
   `postgres` to rebuild
   from checked migrations. The owner grant deliberately has `INHERIT FALSE`;
   ordinary `postgres` cannot drop those schemas without explicitly assuming the
   owner role. This cleanup preserves that grant rather than expanding privileges.
   An unexpected owner or identity refuses cleanup and keeps the target quarantined.

6. A failed cleanup or hard cancellation can leave the recovery project
   contaminated. Do not run another drill until the protected, manual-only
   [`recovery-cleanup.yml`](../.github/workflows/recovery-cleanup.yml) workflow
   has completed successfully from current `main` with the exact recovery ref:

   ```sh
   gh workflow run recovery-cleanup.yml --ref main \
     -f confirm_recovery_project_ref='<20-character-recovery-project-ref>'
   gh run list --workflow recovery-cleanup.yml --branch main --limit 1
   gh run watch '<run-id>' --exit-status
   ```

   The cleanup workflow shares the drill's concurrency group, uses only the
   protected recovery environment credentials, and verifies the clean target.
   If it fails, keep the project quarantined and investigate its content-free
   stage markers. The same cleanup command can also run from a reviewed
   protected shell with the recovery-only credentials injected privately:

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

1. Identify lane, oldest row, counts, lease state, schema version, recent deployment, and Inngest/provider health. Two mutually exclusive one-minute dispatchers own generic, A2 Role Brain, and A3 Company Brain rows. Each uses `concurrency: 1`, batches of 50 under a 300-second lease, and a 200-second run budget; sanitized dispatch logs carry only the outbox ID, event name, outcome, and error code.
2. Pause bulk functions first; preserve interactive and recovery capacity. To stop one lane, pause only its dispatcher in the Inngest dashboard (`dispatch-outbox-v1`, `dispatch-a2-outbox-v1`, or `dispatch-a3-company-brain-outbox-v1`); rows stay pending and existing leases expire on their own. Resume from the same place.
3. If wakes are failing, invoke the affected lane's dispatcher once against the
   environment's API: `dispatch-outbox-v1` for generic rows,
   `dispatch-a2-outbox-v1` for Role Brain rows, or
   `dispatch-a3-company-brain-outbox-v1` for Company Brain rows. For example, run
   `inngest api invoke-function provena-workflows dispatch-outbox-v1 --data '{}'`.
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
5. When service returns, sync the exact current registry and trigger counts in
   [the maintained registry manifest](../scripts/local/verify-workflow-runtime.ts),
   including `recover-scoped-sending-stops-v1`. Its independent five-minute
   sweep remains registered when scoped authority is inactive and then performs
   no work. Unpause and invoke the affected dispatcher once, bound concurrency
   to prevent a provider burst, and watch oldest outbox age/dead letters.
   `pnpm test:integration` reproduces the registry and provider-free workflow
   paths locally with injected fakes.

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

The Role Brain and Company Brain adapters share one sanitized status/code
classifier. It follows the current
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
provider effect immediately before dispatch. Under general policy, Campaign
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
`20260914060000`/`20260908022000`; it refuses any other source or target and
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
spacing allows and stays consumable while that refresh is leased. If Contact Enrichment admission fails `account_stale` or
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

## Runbook: separately authorized Sourcing hardening canary

This canary (F14, PRO-264, extended by S7, PRO-306) is not part of local/CI
validation and must not run from ordinary implementation authority. The release
owner, OpenAI account owner, and Crustdata account owner must authorize the
exact environment, commit, and the two independent worst-case reservations
`pnpm local:sourcing:canary -- preview` reports (a fixed 185-credit Crustdata
cap, previewing a 180.15-credit worst case, and a US$15 OpenAI cap, previewing
US$12.58 at the dated prices, which include the one repair round each chat turn
may spend) before it starts. The cohort is sixteen cases:
the eight F4-F13 cases, then the SF-engineers questions turn, answered turn,
paged scan and rescore, and the NYC-SDRs turn, paged scan, Find more
continuation and judgement pass. A case that names `dependsOn` receives its
predecessor's state in memory, and every scan run, the continuation included,
is held to its own 30-credit run cap. One run cannot reach the NYC reference's
twenty matches at the density the fourth attempt measured (9 matches and 29
near-misses in 500 scanned people, about 1.8%), so that criterion is asked of
the lineage: `nyc_sdr_find_more` continues the scan the way the product's Find
more does, from its stored provider cursor with its rows carried, its
company-facts cache shared and a fresh 30-credit cap and page budget, and
makes no provider call (recording `notApplicableReason`) when the scan cannot be
continued or already met the target. The 185-credit cap is the three scan
runs' 30 credits plus one page each, the turns and the legacy run.
`nyc_sdr_judgement` judges the lineage tip. Four live attempts have run, all on
September 29, 2026, and all failed. The first failed at its first case, `simple_turn`, on an
OpenAI strict-schema rejection (`400 invalid_json_schema`) before any model ran,
so it spent zero tokens and zero credits; it is recorded in
`docs/LOCAL_SOURCING_CANARY_EVIDENCE.json` and consumed `execute`'s one-shot
guard. The defect dates from chat prompt v9 (S1), was carried through v12, and
was fixed by prompt v13 (migration `20261001010000`); `main` (prompt v8) was
never affected because the stack is unmerged. The second, the `continue` phase
(`docs/LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json`, SHA-256
`4a5e4e0e4aa8ef5f7c83b0d2b9609898ce7235379946880be5b61603f1e0fe98`), got past
the schema: `simple_turn` completed in 24.4 s on 37,251 input and 1,208 output
tokens (about US$0.087) and `vague_resolve` then failed as invalid output.
The third, `attempt 3`
(`docs/LOCAL_SOURCING_CANARY_ATTEMPT_3_EVIDENCE.json`, SHA-256
`23d986f72d827248d0e035f237761e07f4a8956f904e380cf6cafd3a3e022027`), ran the
whole cohort: 15 cases, about US$0.81 and 32.93 Crust credits. It judged all
100 profiles of `run_100_with_judgement` (47 s, US$0.20, 3 credits), saved a
checklist with a definition requirement for the NYC request and judged that
scan's 11 survivors, but the NYC scan found 3 matches, not 20: it stopped on
`credit_cap` after one page with 26.93 of its 29.93 credits spent on company
facts (100 scanned: 3 match, 8 near-miss, 89 hidden); `vague_resolve` and
`sf_engineers_questions_turn` were rejected as invalid output (an empty search
pool, then an `invalid_union` that hid the broken rule) and the SF scan cases
were skipped; and three tool-choice expectations were found to predate the
company-class definitions. The fixes are reviewed code, not a live result:
company facts only for rows they can still decide, with history held to the
budget left after every further page's search; prompt v14 (migration
`20261001020000`) with a non-empty pool in its schema; the checklist schema's
own issues named on a rejection; one bounded repair round in the chat adapter;
and a canary that records tool choice as a finding, accepts a case by its
outcome and can rehearse. The fourth, `attempt 4`
(`docs/LOCAL_SOURCING_CANARY_ATTEMPT_4_EVIDENCE.json`, SHA-256
`4be5f53a111d2a4eefb9fdcc4d9ec84f1d7a7e1e2824bd692b75fb8cce098b2f`), ran every
case and failed on two: the NYC scan found 9 matches and 29 near-misses in 500
scanned people and stopped on the credit cap at 27.36 credits, and
`sf_engineers_questions_turn` was not accepted; the Find more case is the
response to the first. The fifth, `attempt 5`
(`docs/LOCAL_SOURCING_CANARY_ATTEMPT_5_EVIDENCE.json`, SHA-256
`b1ae2ca002b3d365eca964cee3e0303197c07eaff4c6eb0e29120bb5eefa4f70`), is the
final S7 measurement: 14 of 16 cases accepted, the SF scan 26 matches in 23.34
credits, the NYC pool exhausted after 297 people with 3 matches (a recall
follow-up), for about US$1.14 and 38.58 credits. Step 4's `attempt` form is how
any later owner-approved run is made.

1. Confirm the workflows environment alone holds both credentials, the
   OpenAI project permits the pinned `gpt-6-sol` model (the chat and judgement
   prompt rows, both at `medium` effort), and the Crustdata account's remaining
   credit balance comfortably exceeds the reservation's worst case.
2. Reserve the local database lane and stop workflows and the Inngest Dev
   Server, exactly as the AI account canary above requires.
3. Run `pnpm local:sourcing:canary -- preview` and review its printed cohort,
   pinned prompt hashes, and exact reservation figures against this
   authorization; a stale or mismatched preview blocks execution.
4. As the confirmed commit, run the `attempt` form once (the `execute` and
   `continue` forms are spent: their evidence files exist). `N` is three for the
   first retry, and the hash is that of the predecessor's evidence file, which
   the reviewer has read: the continuation file for attempt 3, attempt `N-1`'s
   file after that.
   ```sh
   pnpm local:sourcing:canary -- attempt --confirm-reviewed-s7-attempt <N> <predecessor-sha256> "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
   ```
   Attempt 5 is spent (its evidence file exists), so the next form is attempt 6,
   whose predecessor is `docs/LOCAL_SOURCING_CANARY_ATTEMPT_5_EVIDENCE.json`, whose
   SHA-256 is
   `b1ae2ca002b3d365eca964cee3e0303197c07eaff4c6eb0e29120bb5eefa4f70`:
   ```sh
   pnpm local:sourcing:canary -- attempt --confirm-reviewed-s7-attempt 6 b1ae2ca002b3d365eca964cee3e0303197c07eaff4c6eb0e29120bb5eefa4f70 "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
   ```
   It re-runs the full sixteen-case cohort under the same caps and
   reservation and writes `docs/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`
   (format `local-sourcing-canary-attempt-v1`, carrying `attempt` and
   `predecessorEvidence` with the predecessor's path and the pinned SHA-256);
   that file is the attempt's own one-shot guard. Preflight rejects a different
   commit, tracked source edits, wrong topology, running consumers, prompt/hash
   drift, a non-empty sourcing job/outbox backlog, a missing credential, an
   existing file for this attempt, a predecessor that is missing, not a
   regular single-link non-symlink file within the size cap, whose hash differs
   from the pinned one, of another format, naming another attempt, or not
   `failed` (a `running` predecessor, left by a crash, never qualifies), or
   insufficient budget in either reservation before dispatch. The cohort stops
   at the first case that fails on a provider, credential, rate or timeout
   error, fails a scan, rescore or judgement, throws, or returns usage or
   credits beyond its pinned bound. A chat turn refused as
   `sourcing_chat_output_invalid` is recorded and the cohort continues: the
   turn's evidence carries `errorCode`, `failureReason`, up to ten
   `failureIssues` (`code` and schema `path`, now from the checklist schema's
   own rules for a checklist spec) and `ungroundedCompanyIdCount`, and the cases
   that depend on it are recorded `skipped` (`skipReason: dependency_failed`)
   without being dispatched. Which tool the model chose is recorded per case as
   `toolExpectationMet` and never fails a case or the run. The report ends
   `passed` only if every case ran without an error or a skip, inside its
   bounds and meeting its own outcome acceptance: a completed turn (a saved spec
   or a question bundle), a NYC scan that stops on a named reason within 30
   credits, at least twenty matches across the NYC lineage (scan plus Find more,
   each within its own 30 credits), at least one SF match within 30 credits, a
   rescore with no credit and no provider call, and every judgement survivor
   judged. Every turn case records `specKind`,
   `questionCount`, `definitionRequirement` and `repairRoundUsed`; the NYC
   request's bundle is answered "today" (the reference method) and the SF
   request's "while there".
5. On completion (pass or stop), inspect the attempt's evidence file by
   hand: it is metadata only
   (identifiers, timestamps, tool names and counts, token usage, credits,
   match/row counts, tier histogram, safe error category, and the closed
   failure detail: error code, failure reason, schema paths and codes, an
   ungrounded-company-id count) and must never
   carry message text, a spec, a company or person name or id, a profile, a
   URL, or a raw provider error.
   To iterate cheaply before spending an attempt, rehearse named cases (and
   what they depend on) on any clean commit, under the same caps and ledgers
   and with the same preflight except for the commit, predecessor and one-shot
   checks; it writes a metadata-only report to a scratch file (never inside
   `docs/`, and never evidence), replacing the previous one:
   ```sh
   pnpm local:sourcing:canary -- rehearse --cases nyc_sdr_find_more --out .canary-rehearsal/nyc.json workspace-owner workflows-openai-project
   ```
   `.canary-rehearsal/` is ignored by Git. A rehearsal spends real provider
   budget and needs the same explicit go-ahead; it is not a substitute for the
   attempt.
6. Abort immediately if either reservation is exceeded, a second execution is
   attempted against the same evidence file, or sensitive content appears in
   telemetry or the evidence file. A failed case is recorded, not retried;
   fix the defect in a separate, reviewed change and record a fresh evidence
   file for a later authorized attempt, following the AI account canary's own
   continuation precedent. An attempt that itself fails consumes its own guard
   too; the next attempt is `N+1`, pinned to that file's hash, and no evidence
   file is ever edited.

### Sourcing evaluation recorder and model comparison

`pnpm local:ai:sourcing-chat:record` re-records the evaluation fixture
(`packages/integrations/test/fixtures/sourcing-chat-evaluation.json`) from live
turns, and with `--model`, `--effort` and `--out` runs the same cases on another
model without touching the fixture. It needs the same separate authorization as
the canary; the owner recorded the fixture live on 2026-09-29, and it was re-recorded on prompt v16
for PRO-314 on 2026-10-03. Four v18 recordings on 2026-10-04 were not committed (three stopped; the fourth
held an answer its assertion forbids). The fixture was recorded on v19 for PRO-322 on 2026-10-04,
spending 163.7 of the 200 credits. Its `preview` prints the
fifty-one cases it would record, the five hand-authored adversarial cases it keeps verbatim and the
caps (200 Crust credits for a run; US$20 for `gpt-6-sol`, US$2 for `gpt-6-luna`,
US$90 for `gpt-6-astra`).

1. Authorize each run separately, on a clean tree at an exact commit.
2. Record on the shipped model with
   `pnpm local:ai:sourcing-chat:record -- --confirm-record-sourcing-chat "$(git rev-parse HEAD)"`.
   It refuses a dirty tree and stops before a turn that could pass the USD cap.
   The Crust cap is a ledger: a paid tool call it cannot cover is refused and
   that turn is recorded without it.
   It writes the fixture only when every case completed, and the fixture's
   `recording.status` then becomes `recorded`. A turn that fails on the
   provider's side (unavailable, timeout or rate limit), or whose answer is
   refused as invalid output, is tried once more on the same ledger. The first
   attempt's spend counts, and its closed failure detail is kept under
   `retried` and printed as a `Failure detail:` line. A second failure, a
   provider refusal, exhausted credits or missing configuration stops the run
   with nothing written to the fixture. A stopped run cannot be resumed: its scratch
   file keeps the answers it captured and each failed turn's closed error code, closed failure reason, issue paths and
   codes (at most ten), ungrounded-company-id count and the status of each hosted
   search call, with no message text or ids, and the same statuses for a completed
   turn in which a hosted search did not finish, and the
   next recording starts from the first case on a fresh ledger. A recorder run
   needs a tree with no tracked change, so set a recorded fixture aside before
   running named cases. The Crust key is read from the
   process environment and the OpenAI key from the worktree's
   `apps/workflows/.env.local`.
   2a. To run named cases only, add
   `--cases <id,id,…> --out .provena-local-sourcing-eval/<name>.json`; a subset
   run never writes the fixture, and on the prompt row's own model its scratch
   file keeps the captured answers.
   A full recording can spend most of the 200-credit cap. If the ledger runs
   out, cases at the end of the fixture record a refused pool-size estimate; a
   named-case run on its own ledger shows their estimates.
3. For each comparison model, add `--model <id> --effort medium --out
.provena-local-sourcing-eval/<name>.json`; the output directory is gitignored.
4. Run `pnpm local:ai:sourcing-chat:compare -- .provena-local-sourcing-eval/*.json`
   (add `--rescore-from-fixture` to score the saved runs against the fixture's
   current `expect` per case instead of the one each run stored) and report the pass rate, median and 95th percentile latency and cost per turn
   in the terminal. A change of model is a new prompt-row migration, reviewed on
   its own; do not change the active prompt from a comparison alone.

## Runbook: rolling back AI-judged Sourcing requirements

S6 (PRO-305) is additive: function replacements, the `awaiting_judgement`
eligibility, a nullable `code_checklist_evidence_json` column, a widened
evaluation check and two prompt activations. Existing evaluations are
immutable and legacy runs keep F13's branch unchanged. Roll back with a
forward migration that retires `sourcing_profile_judgement` v2 and the active
`sourcing_chat_turn` prompt (v13, which carries v12's template) and
re-activates v1 and v11, plus a code revert; v11's stored schema carries the
same OpenAI strict-mode defect v13 fixed, so a rolled-back chat prompt cannot
draft a checklist live either. Never edit or drop applied migrations.

1. Before the revert, find runs still holding `awaiting_judgement` rows
   (`app.sourcing_run_results.eligibility = 'awaiting_judgement'`, run
   `evaluating`). An older build cannot resolve them.
2. Let the evaluation worker finish them, or exhaust their batches, so
   `finalize_sourcing_run_evaluation` admits each on its provisional code
   band as "not fully scored" and completes the run. Do not update rows by
   hand.
3. Confirm no run is `evaluating` and no row is `awaiting_judgement`, then
   deploy the forward migration and revert. Saved judged and not-fully-scored
   evaluations stay readable.

## Runbook: rolling back the people-and-company-attribute chat prompt

Prompt v16 (PRO-314) changes only the template. Roll back with a forward
migration that retires v16 and re-activates v15 in one transaction, moving the
head, floors and pgTAP pins as every prompt migration does; if the
prompt-lifecycle checks refuse clearing `retired_at`, ship a new version that
carries v15's template and schema byte for byte instead. To withdraw only the gender
teaching, ship a new version whose template is v16's without the paragraph that
starts "Inferred gender."; the drift test shows nothing else mentions it.
Checklist versions already saved keep their requirements and are still
evaluated in code; the evaluation fixture then needs re-recording. Never edit an
applied migration.

Prompt v17 (PRO-316) keeps v16's template and adds one nullable key,
`raisedWithinMonths`, to the definition predicate. To withdraw it, ship a
forward migration whose new version carries v16's template and v16's schema
byte for byte, and keep the PRO-316 code: its contract reads a missing key
as null, so the older schema needs no code change. Do not revert the code
once the release has served traffic. Checklist versions saved since then
carry the key and evaluations are schema v5, and the earlier build can parse
neither.

## Runbook: rolling back the funding-milestone chat prompt

Prompt v18 (PRO-319) changes only the template: its schema is v17's byte for byte. A
retired prompt row cannot be re-activated, so roll back with a forward migration that
retires v18 and activates a new version carrying v17's template and schema byte for byte
(v17's template is v16's), moving the head, floors, the staging bridge's target and the
pgTAP pins as every prompt migration does. Keep the PRO-316 to PRO-318 code: the field
stays in the contract, a definition that carries it is still evaluated, and the Sourcing
tab still shows and edits it. Only the agent stops being taught to draft it; the schema
still lets it set the key, so an untaught answer can. Checklist versions already saved
keep their definitions. The evaluation fixture then needs re-recording. Never edit an
applied migration.

Prompt v19 (PRO-322) changes one paragraph of v18's template, the `web_search` one, and keeps
its schema. A retired prompt row cannot be re-activated, so to withdraw it ship a forward
migration that retires v19 and activates a new version carrying v18's template and schema byte
for byte, moving the head, floors, the staging bridge's target and the pgTAP pins as every
prompt migration does. The agent may then search the web for a misspelling again; nothing else
changes. The evaluation fixture then needs re-recording. The change that lets a turn go on past
an unfinished web search is code, not this prompt: reverting that commit brings back the
terminal `sourcing_chat_output_invalid` failure and is not part of a prompt rollback.

### Sourcing chat threads (PRO-326)

Migration `20261008000000` lets a Role own several sourcing chat threads and moves the schema
head and every runtime floor, so it needs the same maintenance cutover the current head does:
retire old workers before the migration, because the turns table's one-active-turn index and its
generated column change under them. The migration asserts its own backfill (no turn or run left
without a thread, every run's thread equal to its version's) and aborts the whole transaction on
a mismatch; repair by a forward migration, never by editing it.

To roll back, ship a code revert plus a forward migration. That migration can restore
`strategies_role_id_key` only while no Role has more than one `strategies` row, archived ones
included. Until the tab can open a second thread (PRO-327) every Role has at most one, so a
rollback of this change alone is data-safe. After PRO-327 has shipped and a Role holds two
threads there is no merge of two threads into one: that needs an owner-approved manual repair
before the unique constraint can return. The floor rolls back only with that forward migration.

Migration `20261008010000` (PRO-327) only replaces the results reader and adds an index, and moves
the head and floors so a web build that rejects the new row key cannot overlap it. To roll back the
tab, revert the web code and ship a forward migration that replaces the reader without `alsoIn`
(and may drop `sourcing_run_results_candidacy_idx`); chats created meanwhile remain in the
database. A web build from before the tabs, against a Role that has two open chats, answers
`thread_required` and shows the unavailable card until it is redeployed.

Migration `20261009000000` (PRO-329) adds the review facets read and the 12-argument results overload and moves the head and floors so a web build that would call the 11-argument reader with the new query cannot overlap it. It needs the same maintenance cutover. To roll back, revert the web code and ship a forward migration dropping `private.load_sourcing_run_review_facets` and the 12-argument overload and recreating the 11-argument body from `20261008010000`; no data was written by this migration.

Migration `20261010000000` (PRO-333) drops the candidate review Skip command and the per-candidate queue and detail reads and moves the head and floors, because a web build from before PRO-332 still calls them. It needs the same maintenance cutover: retire every serving web deployment built before this head before applying it, then deploy at this head. It writes no data and rewrites no `skipped` row. To roll back, ship a forward migration that recreates the six functions from their last definitions — the queue and detail bodies from `20260922004517` under their `_unchecked` names with the coverage guards from `20260923073824` over them, the 5-argument queue wrapper from `20260922004517`, and `skip_reviewed_candidate` from `20260922004517` with the `run_superseded` patch `20260929000000` applied to it — and re-grants `EXECUTE` to `provena_web` on Skip, both queue overloads and detail only; that is data-safe and useful only together with a code revert of PRO-332, since nothing else calls them.

### Live attribute check

`apps/web/e2e/sourcing-attributes.live.spec.ts` drives the real chat and scan
workers and reads back the Checklist card and Why chips. Role D (PRO-319) sends the owner's
funding-milestone sentence and runs one scan; Role E is the same request without a city, for
when Role D finds no Match. Select a Role with `--grep "Role D"`; running every Role spends up
to four scans of 250 credits each. It spends provider
budget (OpenAI for every turn, Crustdata for each pool estimate and each scan of
at most 250 credits, the run cap since PRO-320), so it needs the same separate go-ahead as the canary, and
no default suite runs it. With the local stack up and `apps/workflows/.env.local`
holding the provider keys, start `pnpm dev:inngest` and `pnpm dev:workflows`
(ports 8288 and 3001), wait for both to answer, run `pnpm build:test`, then
`pnpm --filter @provena/web exec playwright test --config=playwright.live-sourcing.config.ts`.
Do not use `pnpm test:e2e`: it refuses to run while those ports are open. The
spec skips when either worker is down and writes
`apps/web/e2e/test-results/live-sourcing/report.json` (counts, captions, requirement
ids, statuses, stage tokens and round dates; no names). Stop the two processes afterwards.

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

## Runbook: Adopt an existing inactive campaign for scoped local acceptance

Use `scripts/operators/scoped-sending-adoption.ts --environment local
--request-file <private-request.json>` through Node with `--conditions=react-server
--import tsx`. The request uses the existing scoped approval shape, a mode-0600
regular file, an active Member/Auth pair, three-step day-0/1/2 copy and a fixed
calendar. Load the local owner connection and provider credential privately;
never place either value in arguments, logs or a committed file. Confirm the
recipient cohort before preparing the request.

First use the ordinary product Pause and require provider confirmation. Save the
final copy through the editor. The operator command verifies the real current
workspace, permits only first-time absent binding, and compares the existing
provider campaign to its acknowledged copy while freezing the new copy for
Resume. It exhausts empty leads, subsequences and sent/received history inside a
short database lease, using the shared history admission and cooldown. Any
unknown result, prior sending, stale input or nonempty inventory refuses
adoption; never delete provider records or clear effects to retry.

A successful command returns only grant/campaign identifiers. Select that exact
scoped grant in the local workflow configuration and verify runtime readiness.
The grant permits no sending until ordinary exact-version review and Resume,
and only within its calendar. Keep real delivery, day renewal, reply handling
and final shutdown evidence separate from automated tests. An exact committed
approval is replayable after a lost response. No staging or production permission
is implied by a local request. See [local acceptance status](plans/local-instantly-acceptance.md).

### Temporary local calendar and unused day-plan recovery

When the operator explicitly authorizes earlier local delivery, the local-only
`scripts/operators/scoped-sending-calendar.ts` uses the same private request-file
and Node invocation pattern. `amend_calendar` accepts the exact grant and the
reviewed Asia/Tokyo timezone only. It requires fresh proof of an inactive, empty
provider campaign, preserves the original grant, recipients, copy, generation,
ledger history and lifetime limit, and adds earlier stop obligations. Record the
returned expiry and retain the original policy; do not rewrite historical days.

Keep the matching scoped worker running until expiry and cleanup. Its stop
recovery restores the exact original policy after expiry using a compare-and-swap
against the temporary policy, independently of provider availability. A private
`{"operation":"restore_calendar","grantId":"<grant-id>"}` request invokes the
same protected restoration. Inspect both the restoration receipt and provider
stop receipts: restoring a timezone does not prove that a campaign stopped.
A policy conflict must be investigated, never overwritten. The expired grant
stays closed after restoration.

New scoped day plans are capped by the approved day ceiling even when the
ordinary ramp is higher. For a historical, entirely unused oversized plan, the
release operator may call
`private.repair_unused_scoped_sending_day_plan(grant_id, credential_sha256)`
through the privately configured operator database connection. It takes no
replacement allowance or date. Require `repaired` or inspect an `unchanged`
result; `refused` preserves everything. The command retains the ledger's counters
and ramp, supersedes the old immutable day intent, creates its bounded successor
and appends an immutable repair receipt. It refuses any existing effect,
admission, current-generation control, serialization, enrollment or release
activity. Never clear those records to make a repair eligible.

## Runbook: Scoped Sending staging maintenance

The current scoped Sending floor requires a coordinated maintenance cutover of
both apps. Follow [the scoped staging procedure](plans/scoped-sending-staging.md)
for exact source/target pins, retained backup and restore evidence, retirement
of old Inngest runs, closed positive gates, and separate Sending/TRI-17 results.
The staging-only bridge checks archived admission but does not cancel running
steps; actual drain evidence remains necessary. Production and the historical
September 14 bridge are unchanged.

The manual `prepare-staging-maintenance.yml` verifies and restores the two
recorded maintenance deployments, then stops before migration. Use it to establish
the maintenance boundary before the backup below. After compatible deployment,
`scoped-sending-health.yml` can refresh the selected connection with one bounded
provider read while ordinary provider execution remains closed; the linked
procedure owns its exact scope, lease and actor checks.

The manual `backup-staging-maintenance.yml` captures the quiesced staging
database, Auth and private Storage into an age-encrypted artifact. Its recovery
identity stays in the operator's durable local custody directory. The linked
procedure requires downloading the archive and passing the isolated restore and
migration verifier before cutover; a completed capture alone is not restore
proof. This path does not change the production backup or Auth-clearing recovery
procedures. Local recovery verification replays each checked migration in one
transaction, including migrations that rely on `SET LOCAL ROLE` without their
own transaction wrapper. This preserves normal migration ownership and atomicity;
the production backup format and Auth-clearing policy remain unchanged.

## Runbook: Candidate review contract maintenance

Follow [the pinned October 8 to October 10 procedure](plans/candidate-review-contract-maintenance.md)
with the `review` snapshot profile and `candidateReviewContractBridge=true`.
It retains encrypted Auth-preserving recovery proof, closed Auth/provider gates,
archived and drained workers, exact maintenance routing and compatible registry
verification. The previous production Sourcing bridge remains retired.

## Runbook: October 8 Sourcing contract maintenance

This bridge is retired. The following procedure records its historical boundary;
use the candidate review procedure above for the current transition.

The October 7 to October 8 Sourcing contract transition requires coordinated
maintenance on staging and production. Follow [the pinned maintenance procedure](plans/sourcing-contract-maintenance.md)
for archived and drained workers, closed Auth and provider gates, the encrypted
Auth-preserving snapshot and isolated migration rehearsal. The production
release request uses `sourcingContractBridge=true` with `bootstrapFoundation=false`;
its separate preparation and snapshot workflows admit only the reviewed
production project and October 7 source. Ordinary releases retain their existing
compatibility checks. Restore the recorded settings through an ordinary release
after the compatible worker registry and both canonical apps are verified.

## Runbook: Triage phase 1 enablement

**Status:** checked procedure, not executed in any hosted environment. Phase 1
is reply intake, classification and the Triage tab. Both gates are
operator-owned release decisions; this procedure does not authorize flipping
them. The local and CI evidence is `pnpm test:triage-acceptance`, whose first
lane is the five cross-project stories in
`apps/workflows/testkit/verify-triage-phase1-acceptance.ts` with a fake
classifier. The staging week of labels and corrections required
before phase 2 is still to be recorded by an operator.

### Enable, in this order

1. **Deploy the workflows app first, both gates off.** `accept-reply-v1` runs
   whenever it is registered, so from this deploy every reply handoff is
   accepted and acknowledged instead of ageing into `failed`. Confirm the
   Inngest app lists `accept-reply-v1` and `classify-reply-v1`.
2. **Let the sweep catch up.** Each five-minute `reconcile-sending-v1` run
   accepts at most fifty handoffs Sending would treat as due (pending and
   published at least five minutes ago, or failed) through
   `private.list_reply_handoffs_due_for_triage`, one transaction per reply. It
   never calls `private.backfill_reply_classification_handoff`, so it spends
   none of Sending's backfill or dispatch budget. The run's completion log
   carries counts only: `triage_handoff_scanned_count`,
   `triage_handoff_accepted_count`, `triage_handoff_acknowledged_count` and
   `triage_handoff_accept_failure_count`. The sweep is complete when a run scans
   zero. `pnpm triage:backfill` runs the same pass against a disposable local
   database only.
3. **Enable the inbox.** Set `TRIAGE_INBOX_ENABLED=1` on the web app and release
   it. Rollback is the gate off: the tab returns to its unavailable screen and no
   badge read is made, while intake keeps accepting replies.
4. **Confirm the classifier prompt is active.** Migration `20260917060000`
   activates `reply_classification` v1. With read-only access:

   ```sql
   select id, version_number, model_default, activated_at, retired_at
   from app.ai_prompt_versions
   where capability = 'reply_classification';
   ```

   Require exactly one row, id `b7000000-0000-4000-8000-000000000001`, with
   `activated_at` set and `retired_at` null. Anything else stops here: intake
   would record `prompt_unavailable` and request nothing.

5. **Enable classification.** Confirm the workflows environment holds
   `OPENAI_API_KEY`, set `TRIAGE_CLASSIFIER_ENABLED=1` on workflows and release
   it, and only then set it on web for Classify again. The next reconcile runs
   request a classification for replies accepted as `not_enabled` while the gate
   was off, at most fifty per run. Rollback is the gate off on both apps: new
   intake records `not_enabled`, a job already queued fails closed as
   `configuration_unavailable` without a provider call, and Members label by
   hand. The prompt stays active; its lifecycle is one-way and is not the switch.

A Triage rollback never reverts a migration.

### Operator tasks a thread can show

The thread read reports each of these as an open flag. Resolve the cause; never
update `app.operator_tasks` directly.

| Flag                         | Dedupe key                                        | Meaning and action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `intakeFailedOpen`           | `triage_intake_failed:<message id>`               | `accept-reply-v1` exhausted its retries on a database failure. The handoff stays pending and Sending redelivers it; the next accepted delivery or sweep completes the task. Investigate the database error if it recurs.                                                                                                                                                                                                                                                                               |
| `handoffBudgetExhaustedOpen` | `reply_handoff:<message id>`                      | Sending's recovery failed the handoff after eight dispatch attempts. Fix the publication cause through the outbox/inbox backlog runbook. The sweep still accepts the reply into Triage; if no generation was ever published it raises the next row's task.                                                                                                                                                                                                                                             |
| `acknowledgementRefusedOpen` | `triage_ack_refused:<message id>`                 | Triage accepted a failed handoff with no published generation, so nothing could be acknowledged. From the operator shell with the worker login run `select * from private.backfill_reply_classification_handoff('<message id>'::uuid, pg_catalog.transaction_timestamp(), '<new correlation uuid>'::uuid);` and require `queued`; `backfill_budget_exhausted` means both backfills are spent, so open an incident. The published generation is acknowledged by its delivery, which completes the task. |
| `unattributedInboundOpen`    | `sending_unattributed_inbound:<observation id>`   | An unmatched reply. A Member links or dismisses it in Triage, which completes the task.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `threadIdentityConflictOpen` | `reply_thread_identity_conflict:<observation id>` | Sending could not bind the provider thread. Follow Sending's reconciliation; the reply stays on its own Triage thread.                                                                                                                                                                                                                                                                                                                                                                                 |
| `stopUnconfirmedOpen`        | `enrollment_stop_unconfirmed:<transition id>`     | A suppression's provider stop is unconfirmed. Follow the suppression or unintended-send runbook; the thread shows the stop as pending.                                                                                                                                                                                                                                                                                                                                                                 |

## Runbook: Triage phase 2 decisions

**Status:** checked procedure, not executed in any hosted environment. Phase 2
is the thread's decisions: Decline, Not interested, Submit, and linking or
dismissing an unmatched reply. It adds no gate of its own: every decision is
live wherever `TRIAGE_INBOX_ENABLED=1` is, so it reaches an environment with
the migrations below and a release of both apps, and this procedure does not
authorize that release. The local and CI evidence is `pnpm test:triage-acceptance`,
whose second lane is the five cross-project stories in
`apps/workflows/testkit/verify-triage-phase2-acceptance.ts` with a fake drafter
and classifier, an in-memory Instantly lead port and the testkit reply port.
The fifth story drives one reply send -- claim, record and settlement -- through
the worker's real `@provena/database` reply-send repository against the local
database, so a renamed or reordered `out` column in those functions fails the
lane rather than the first hosted reply. Staging evidence is still to be
recorded by an operator.

### Before releasing

1. Confirm phase 1 is enabled in the environment through its runbook, and that
   migrations `20260917050000` (decisions and submission),
   `20260917080000` (the Triage outcome on Members rows) and `20260917090000`
   are applied. The web's minimum revision is `20260917080000`, so a web
   release is incompatible with an older database.
2. Confirm the submission note prompt is active. Migration `20260917090000`
   activates `triage_submission_note` v1. With read-only access:

   ```sql
   select id, version_number, model_default, activated_at, retired_at
   from app.ai_prompt_versions
   where capability = 'triage_submission_note';
   ```

   Require exactly one row, id `b7000000-0000-4000-8000-000000000002`, with
   `activated_at` set and `retired_at` null. Anything else means a note draft
   request is refused as `prompt_unavailable` and the note is written by hand;
   stop and re-inspect rather than activating a row by hand.

3. Release workflows, then web. Rollback is `TRIAGE_INBOX_ENABLED` off on web;
   decisions already taken, suppressions and held submissions stay, and no
   migration is reverted.

### What each decision does

- **Decline** closes the thread as `declined` and records a Member-actored
  `triage_decline` feedback event. It suppresses nobody and places no
  suppression hold on the candidate's other enrollments. The Outreach Members
  row reads "Declined {date} · {reason}."
- **Not interested** closes the thread as `not_interested`, records a
  person-actored `candidate_not_interested` feedback event and, in the same
  transaction, suppresses the Person at the Company through
  `private.apply_company_suppression` with source `triage`. Every live
  enrollment of that Person at the Company gets a suppression hold and a queued
  stop, which `stop-enrollment-v1` performs at Instantly and confirms by reading
  the lead back. Until then the thread reads "Stopping at Instantly…". A stop
  the read-back cannot confirm raises `enrollment_stop_unconfirmed:<transition
id>` and the thread shows it; follow the suppression or unintended-send
  runbook. An `already_suppressed` answer still closes the thread.
- **Submit** holds the candidate for the client. `private.submit_from_triage`
  closes the thread as `submitted` and writes the submission as
  `awaiting_delivery` with its note, a transcript of every message on the
  thread and the LinkedIn URL on file. The candidacy does not move, nothing is
  posted to Slack, and nothing is queued: delivery is a later slice. A note is
  drafted only when the candidate has a stored profile snapshot, which nothing
  in V1 produces for a replied candidate, and only when workflows has
  `TRIAGE_CLASSIFIER_ENABLED=1` and `OPENAI_API_KEY`; otherwise the job fails
  closed as `configuration_unavailable` and the Member writes the note. To see
  what is held, with read-only access:

  ```sql
  select submission.id, submission.role_id, submission.post_requested_at
  from app.submissions as submission
  where submission.status = 'awaiting_delivery'
  order by submission.post_requested_at;
  ```

  Never move a held submission by hand; there is no delivery to hand it to.

- **Link** moves an unmatched reply onto a published candidate on the receiving
  mailbox's Role: the reply becomes `manually_matched` with the address it came
  from kept, the candidacy becomes `replied`, Sending's stop cascade runs for an
  active enrollment, the reply's classification is requested, the
  `sending_unattributed_inbound:` task is completed, and the Members row reads
  Replied. A `provider_connection_mismatch` or `candidate_not_on_role` refusal
  is correct; do not relink by table edits.
- **Not a candidate** closes an unmatched reply as `dismissed` with the
  Member's note and completes its `sending_unattributed_inbound:` task. It
  suppresses nobody.

Two Members deciding on one thread never overwrite each other: a decision made
on a version someone else has changed is refused as a conflict that names who
acted last, and one made after the thread closed is refused as closed. Neither
writes anything.

### Staging evidence

With synthetic replies only, record identifiers and outcomes, never bodies or
addresses: one Decline (thread, feedback event, no suppression), one Not
interested on a candidate also enrolled on a second Role (suppression id, the
stop transition reaching `done`), one Submit (submission id in
`awaiting_delivery`), one link and one dismissal of unmatched replies, and one
two-Member conflict. Record the Members row line after the Decline and the
Submit.

### Reopen a dismissed unmatched reply

A dismissal is reversed only by an operator, never from the web. This is a
hosted database mutation: it needs explicit approval and a verified target.

1. Record the conversation id from the thread URL and confirm with a read that
   the conversation has `status = 'unmatched'`, `triage_state = 'handled'` and
   `close_outcome = 'dismissed'`.
2. In an administrator session:

   ```sql
   begin;
   set local role provena_migrator;
   select * from private.reopen_dismissed_unmatched_reply(
     '<conversation uuid>'::uuid, '<new correlation uuid>'::uuid);
   commit;
   ```

3. Require `reopened`. `not_dismissed` means the conversation is not a dismissed
   unmatched thread and `not_found` means it is not a thread; stop and
   re-inspect rather than substituting another id.
4. The thread is `unread` again with `reopened_from_outcome = 'dismissed'`, its
   `sending_unattributed_inbound:` task is raised again and the audit row is
   `triage.unmatched_reply_reopened`. A Member can now link it.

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
