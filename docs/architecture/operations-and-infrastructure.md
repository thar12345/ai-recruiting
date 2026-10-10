# Operations and infrastructure

How the system is hosted, verified, released, backed up and observed. Operating
procedures live in `.agents/skills/operating-runbooks/`. This page describes the
design only.

## Hosting topology

| Platform        | Staging                                    | Production                                               | Evidence                                                                         |
| --------------- | ------------------------------------------ | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Vercel          | One web project and one workflows project. | The same pair, separate projects.                        | `infrastructure/vercel/README.md`, `infrastructure/vercel/PRODUCTION_RELEASE.md` |
| Supabase        | One Postgres project.                      | A separate Postgres project.                             | `packages/config/src/internal/release-env.ts` pins the region.                   |
| Inngest         | Environment named `staging`.               | Environment named `production`.                          | `apps/workflows/src/inngest/client.ts`, `INNGEST_ENVIRONMENT`.                   |
| Sentry and OTLP | Separate web and workflows projects.       | Separate web and workflows projects.                     | `infrastructure/vercel/README.md`                                                |
| AWS             | None.                                      | Backup-only: S3, KMS, a monitor Lambda, CloudWatch, SNS. | `infrastructure/aws/production-backup-foundation.json`                           |

- Each environment has two Vercel projects. Roots are `apps/web` and
  `apps/workflows`. Both use Next.js, a pinned Node major, a fixed region, no Git
  link and no Git previews. Immutable deployment URLs are SSO protected. Only the
  configured project domain is public.
- Projects store no persistent custom environment variables. Every value is
  deployment-scoped and passed by the release.
- Isolation layers: separate GitHub environments (`staging` permits only `main`,
  `production` permits only `production-release`, `production-backup` and
  `production-recovery` permit `main`); separate Supabase projects with a
  preflight that production and staging references differ; exact Vercel project
  ids; exact Inngest environment names; a dedicated recovery Supabase project for
  drills.
- Vercel and AWS settings are documented in the files above. Their live state is
  outside the repository.

## CI

`scripts/ci-classify-changes.sh` classifies a diff. Code lanes are skipped only
when every changed path is a documentation markdown file or `README.md`. Recovery
runs when backup-related paths change.

| Workflow and job                              | Proves                                                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml` `secrets`          | gitleaks over full history and a dependency audit.                                                                                                                   |
| `ci.yml` `static`                             | Prisma generate check, format, lint, typecheck.                                                                                                                      |
| `ci.yml` `unit_web`, `unit_other`             | Vitest for web, then script tests and every other package.                                                                                                           |
| `ci.yml` `build`                              | Both apps build with synthetic public values and fail if any runtime secret name or `.env.local` is present.                                                         |
| `ci.yml` `browser`, `browser_gates`           | Local setup, provider-free build, named Playwright smoke specs (`scripts/ci-browser-smoke.sh`). An empty selection fails.                                            |
| `ci.yml` `verify`                             | Every selected lane succeeded and every unselected lane was skipped. Then `scripts/ci-wait-database.sh` requires a successful exact-SHA `database.yml` run.          |
| `.github/workflows/database.yml` `foundation` | Local stack, health, auth, worker and prompt foundations, pgTAP, then the disposable concurrency suites, drift check, resets between them, and a clean working tree. |
| `database.yml` `recovery`                     | `pnpm backup:recovery:smoke`, when backup paths change.                                                                                                              |
| `.github/workflows/regression.yml`            | Nightly and manual: the full foundation sequence, recovery smoke, a reprovision, the real workflow runtime with the Inngest Dev Server, and the full browser matrix. |

Workflow shapes are pinned by tests in `scripts/infrastructure/`:
`ci-workflow.test.ts`, `database-workflow.test.ts`,
`staging-deployment-workflow.test.ts`, `production-deployment-workflow.test.ts`,
`inngest-canary-polling.test.ts`, `production-backup-workflow.test.ts`,
`production-backup-foundation.test.ts`, `recovery-drills-workflow.test.ts`,
`recovery-cleanup-workflow.test.ts`, `prepare-staging-maintenance.test.ts` and
`verify-sourcing-production-maintenance.test.ts`.

## Release

Shared mechanics of `.github/workflows/deploy-staging.yml` and
`.github/workflows/deploy-production.yml`:

1. Gate. Staging is a manual dispatch of `main` that requires successful push
   `CI` and `Database` runs for the exact SHA. Production is described below.
2. Preflight. Frozen install, exact Vercel project settings, validated release and
   runtime values, Inngest API preflight.
3. Schema contract. Read the revision constants from
   `packages/database/src/schema-compatibility.ts`.
4. Candidate builds before any database mutation, with source maps uploaded to
   Sentry.
5. Capture serving deployments and call each one's authenticated `/api/ready`.
   This is the schema floor gate. The serving runtime's window must overlap the
   target database window, unless a reviewed bridge applies.
6. Hosted provisioning once: `pnpm db:hosted:provision -- <env>`
   (`scripts/database/provision-hosted-database.ts`). It verifies project and
   region, release compatibility, SSL, runs a dry run then the push, verifies
   migration history and the sending operator boundary, provisions runtime logins
   and verifies each by connecting. It then rechecks that the unchanged serving
   deployments still pass readiness.
7. Workflows before web. Deploy the workflows candidate with an allowlisted
   `--env` set, check liveness, readiness and cloud registration, promote it, sync
   `/api/inngest` to the Inngest environment through `INNGEST_API_KEY`, verify the
   registry and run the triggerless `infrastructure-canary` to exact completion.
8. Web. Deploy, check liveness and readiness while the old web is canonical,
   promote, recheck.
9. Evidence goes to the job summary: prior and new deployment ids, schema and
   runtime windows.
10. Rollback restores the captured prior immutable deployment only when a project
    domain still points at this run's candidate, and resyncs the prior Inngest
    registry if a sync was attempted. Migrations are never reversed. Fixes go
    forward.

Blue and green logins: runtime logins are `provena_web_login_{blue|green}` and
`provena_worker_login_{blue|green}`. The slot comes from the login suffix in
`WEB_DATABASE_URL` and `WORKER_DATABASE_URL`, both must agree, and the owner, web
and worker passwords must differ (`packages/config/src/internal/release-env.ts`).
Switching slot rotates credentials.

Staging specifics: lock `release-staging`. Mutually exclusive bridge inputs
(`bootstrap_foundation`, `empty_staging_contract_upgrade`,
`staging_contract_bridge`, `scoped_sending_contract_bridge`,
`slack_contract_bridge`) each allow one exact reviewed head and floor transition.
Bridges route canonical domains to recorded database-independent bootstrap
deployments before migrating. Once migration starts, recovery is forward only.

Production specifics: the trigger is a push to `production-release` that changes
the release request file. The workflow reads that file from the branch, and it is
not present on `main`. Authorization requires that the
commit is the branch tip, the release SHA is the current `main` tip, and GitHub has
a successful `staging` deployment for that SHA. Approval comes from branch
protection on `production-release`. A disposable local `local:setup` and `db:test`
run precedes hosted provisioning. Slack secrets reach web only when the Slack gate
is exactly `1`.

Maintenance and operator workflows, all manual:

| Workflow                                                                         | Purpose                                                                                                       |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `prepare-staging-maintenance.yml`, `prepare-production-sourcing-maintenance.yml` | Route workflows then web to database-independent bootstrap deployments and stop in maintenance.               |
| `backup-staging-maintenance.yml`, `backup-production-sourcing-maintenance.yml`   | Capture a quiesced source encrypted to an operator-supplied public recipient, kept as a short-lived artifact. |
| `bootstrap-production-member.yml`                                                | Create the first production Member with `pnpm members:bootstrap`.                                             |
| `scoped-sending-health.yml`                                                      | One bounded provider health read with fenced persistence.                                                     |

## Backups and recovery

Production backup (`.github/workflows/backup-production.yml`) runs on a daily cron
and on dispatch, in environment `production-backup` on `main`, under one lock:

1. Create (`scripts/backup/create-production-backup.ts`). A repeatable-read
   read-only transaction exports a snapshot. `pg_dump` runs in a digest-pinned
   Postgres container with data only, schema `app`, row security enabled and
   non-exported tables excluded. It connects as `BACKUP_DATABASE_URL`, the
   `provena_backup_login`, with full certificate verification. Exported Storage
   buckets are copied through the Supabase S3 endpoint. A manifest is written by
   `scripts/backup/manifest.ts`.
2. Publish (`scripts/backup/publish-production-backup.ts`). Short-lived OIDC
   credentials for `AWS_BACKUP_ROLE_ARN`. It revalidates bucket region, versioning,
   public-access block and the KMS key, uploads with KMS encryption, round-trips
   with `head-object` and records a completion object.
3. Verify (`scripts/backup/verify-production-backup-recovery.ts`). Downloads the
   exact object version and restores into an isolated local Postgres.
4. Report. Publishes a `WorkflowFailure` metric to CloudWatch.

Backup data never enters GitHub artifacts. The backup role has no delete
permission.

Classification: `infrastructure/backups/production-classification.json` assigns
each `app` table `exported`, `migration-recreated` or `excluded`, and lists Storage
buckets. `scripts/backup/classification.ts` requires the list to equal the live
tables, each exported table to grant `select` to `provena_backup`, and under RLS a
permissive read policy with no restrictive filter. Auth schemas are not in the dump.

AWS foundation (`infrastructure/aws/production-backup-foundation.json`): a
versioned private bucket with KMS encryption, an access log bucket, a rotating KMS
key, an optional GitHub OIDC provider, an upload role without delete that trusts
only the `production-backup` environment, a read-only restore role, a monitor
Lambda that checks the newest completion hourly, and a KMS-encrypted SNS topic.
Alarms: unhealthy completion, stale completion, and workflow failure.

Hosted recovery (`.github/workflows/recovery-drills.yml`, manual, environment
`production-recovery`): read-only restore role over OIDC, download, `restore:hosted
-- preflight` that refuses a non-empty target including any Auth rows, restore of
database then Storage then verify, always a cleanup, and evidence only on success.
`recovery-cleanup.yml` resets the recovery project. Configuration requires
production, staging and recovery project references.

Staging maintenance custody (`scripts/backup/staging-maintenance-*.ts`): snapshot
inside a quiesced transaction including Auth and Storage inventory, operator
custody download, rehearsal with decryption, and an Auth-preserving restore into a
pinned container followed by a migration replay.

CI recovery smoke: `pnpm backup:recovery:smoke`
(`scripts/backup/verify-production-backup-recovery.smoke.ts`) runs the real local
path on synthetic data.

## Observability

- Logger: `packages/observability/src/index.ts` (pino). Message key `event`. Base
  fields `app_version`, `environment`, `service`. Redaction covers authorization,
  cookie, database URL, password, secret, token and request body. A mixin adds
  `correlation_id`, `request_id`, `inngest_run_id`, `trace_id` and `span_id`.
- `contextFromHeaders` accepts `x-request-id` and `x-correlation-id` matching a
  bounded pattern, otherwise generates UUIDs. Web forwards `x-correlation-id` to the
  workflows internal route.
- Tracing: `apps/web/src/instrumentation.ts` and
  `apps/workflows/src/instrumentation.ts` register `@vercel/otel` with auto and
  Prisma instrumentation. Export runs only when both OTLP names are set. Web adds
  `traceQueryRedactionProcessor`.
- Sentry: both server configs use `scrubSentryEvent`
  (`packages/observability/src/sentry.ts`), `sendDefaultPii: false`, and attach
  pino logs. The browser config uses the same scrubber. `scrubSentryEvent` drops
  cookies, bodies, query strings, credential headers and user email, IP and name.
- Inngest middleware `apps/workflows/src/inngest/observability-middleware.ts`
  logs run lifecycle and captures final failures in Sentry.
- Probes: see [system-overview.md](system-overview.md). The release workflows
  assert exact `schemaRevision` values.
- Log destinations in code are stdout and Sentry. Inngest run history is in the
  Inngest dashboard.

## Local stack design

- Supabase runs in Docker through the pinned CLI with fixed ports from
  `supabase/config.toml`. Web runs on 3000, workflows on 3001, the Inngest Dev
  Server on 8288.
- Guards in `scripts/database/local-*.ts`: `local-supabase-lock.ts` is one
  system-wide exclusive lock that serializes destructive operations across
  worktrees. `supabase-identity.ts` gives each worktree its own project id and
  network. `local-supabase-topology.ts` and `local-docker-*.ts` require expected
  loopback ports, containers owned by this identity, and a local daemon in the
  same namespaces. Failures report sanitized categories.
- `pnpm local:setup` (`scripts/local/setup.ts`) starts Supabase, resets from
  migrations and seeds, provisions the runtime logins, and writes the three
  `.env.local` files only when absent. `pnpm local:health` runs the same
  verification without provisioning.
- `pnpm dev` runs web, workflows and the Inngest Dev Server and resyncs local
  Members.
- Cloud agent sessions: the `SessionStart` hook in `.claude/settings.json` runs
  `scripts/claude-cloud/session-start.sh`. It installs tools, blanks provider
  credentials and gates, and starts Docker. Codex VM scripts are in
  `scripts/codex/`.

## Configuration classes

| Class                                     | Where                             | Names                                                                                                                                                                                                                                           |
| ----------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub `staging` and `production` secrets | Environment scoped                | Vercel token and ids, Supabase access token, `DIRECT_URL`, `WEB_DATABASE_URL`, `WORKER_DATABASE_URL`, `HEALTHCHECK_TOKEN`, `INTERNAL_SERVICE_TOKEN`, Inngest keys, Sentry tokens and DSNs, provider keys, `BOOTSTRAP_MEMBER_EMAIL` (production) |
| GitHub environment variables              | Environment scoped                | Supabase org, project and region references, public Supabase values, Vercel origins, bootstrap deployment ids, `INNGEST_ENVIRONMENT`, Sentry names, capability gates                                                                            |
| `production-backup`                       | Backup only                       | `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_BACKUP_ROLE_ARN`, `AWS_REGION`, `SUPABASE_STORAGE_S3_*`, `BACKUP_DATABASE_URL`. No long-lived AWS keys.                                                                                     |
| `production-recovery`                     | Drills only                       | `AWS_RESTORE_ROLE_ARN`, bucket and KMS names, recovery `DIRECT_URL`, project references                                                                                                                                                         |
| Vercel runtime                            | Deployment-scoped `--env`         | Web and workflows runtime names from `packages/config/src/internal/runtime-env.ts`                                                                                                                                                              |
| Local                                     | `.env.local` in root and each app | Written by `scripts/local/environment.ts` with exclusive create. Fake values, provider keys blank.                                                                                                                                              |

`packages/config/src/internal/environment-boundary.ts` enforces the classes in
code: release-only and backup-only names may never appear in a runtime, web refuses
workflows-only names when hosted and the reverse, and unknown `NEXT_PUBLIC_*` names
are rejected.

## Known gaps

- `infrastructure/aws/README.md` links to `docs/OPERATIONS_RUNBOOKS.md` and
  `docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`, and the alarm descriptions in
  `infrastructure/aws/production-backup-foundation.json` link to the first. Neither
  file exists.
- `apps/workflows/src/instrumentation.ts` does not register the trace redaction
  processor that web registers, so workflows spans are not query-redacted.
- The repository configures no Vercel log drain or alerting beyond the AWS backup
  alarms.
- The retention schedule for backups is documented in `infrastructure/aws/README.md`
  and no code deletes backup objects.
