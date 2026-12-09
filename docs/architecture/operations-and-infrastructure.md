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
- Isolation layers: separate GitHub environments (`staging` accepts `main` and pinned candidate branches,
  automated `production` accepts pinned candidate branches, `production-backup`
  and `production-recovery` accept `main`); separate Supabase projects with a
  preflight that production and staging references differ; exact Vercel project
  ids; exact Inngest environment names; a dedicated recovery Supabase project for
  drills.
- Vercel and AWS settings are documented in the files above. Their live state is
  outside the repository.

## CI

`scripts/ci-classify-changes.sh` classifies a diff. Code lanes are skipped only
when every changed path is a documentation markdown file or `README.md`. Recovery
runs when backup-related paths change.

| Workflow and job                              | Proves                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml` `secrets`          | gitleaks over full history and a dependency audit.                                                                                                                                                                                                                                                                                                                                                              |
| `ci.yml` `static`                             | Prisma generate check, format, lint, typecheck.                                                                                                                                                                                                                                                                                                                                                                 |
| `ci.yml` `unit_web`, `unit_other`             | Vitest for web, then script tests and every other package.                                                                                                                                                                                                                                                                                                                                                      |
| `ci.yml` `build`                              | Both apps build with synthetic public values and fail if any runtime secret name or `.env.local` is present.                                                                                                                                                                                                                                                                                                    |
| `ci.yml` `browser`, `browser_gates`           | Local setup, provider-free build, named Playwright smoke specs (`scripts/ci-browser-smoke.sh`). An empty selection fails.                                                                                                                                                                                                                                                                                       |
| `ci.yml` `verify`                             | Every selected lane succeeded and every unselected lane was skipped. Then `scripts/ci-wait-database.sh` requires a successful exact-SHA `database.yml` run.                                                                                                                                                                                                                                                     |
| `.github/workflows/database.yml` `foundation` | Local stack, health, auth, worker and prompt foundations, pgTAP, then the disposable concurrency suites, drift check, resets between them, and a clean working tree.                                                                                                                                                                                                                                            |
| `database.yml` `recovery`                     | `pnpm backup:recovery:smoke`, when backup paths change.                                                                                                                                                                                                                                                                                                                                                         |
| `.github/workflows/regression.yml`            | Nightly and manual: the full foundation sequence, recovery smoke, a reprovision, the real workflow runtime with the Inngest Dev Server, and the full browser matrix.                                                                                                                                                                                                                                            |
| `.github/workflows/pr-readiness.yml`          | On every pull request open, edit, push and ready-for-review: `scripts/infrastructure/verify-pr-readiness.ts` checks the body's Readiness section against the diff. It fails a ready-for-review PR and only warns on a draft or on a PR opened before the check reached `main`. GitHub revert PRs whose every commit exactly undoes a commit already on the base, and `production-release` PRs, are not checked. |

Workflow shapes are pinned by tests in `scripts/infrastructure/`:
`ci-workflow.test.ts`, `database-workflow.test.ts`,
`staging-deployment-workflow.test.ts`, `production-deployment-workflow.test.ts`,
`inngest-canary-polling.test.ts`, `production-backup-workflow.test.ts`,
`production-backup-foundation.test.ts`, `recovery-drills-workflow.test.ts`,
`recovery-cleanup-workflow.test.ts`, `prepare-staging-maintenance.test.ts`,
`verify-sourcing-production-maintenance.test.ts` and `verify-pr-readiness.test.ts`.

## Release

See [releases.md](releases.md) for candidate admission, the release state machine,
staging observation, promotion, maintenance and rollback.

## Backups and recovery

Production backup (`.github/workflows/backup-production.yml`) runs on a daily cron
and on dispatch, in environment `production-backup` on `main`.
It shares the release lane lock with deployments.
Before installing dependencies, it resolves the successful production source
through `scripts/infrastructure/release-batches.ts`.
It checks out that exact source for capture, classification, publishing and recovery.
Pending migrations on main therefore do not change the backup schema contract.
An unknown production baseline or a source outside main ancestry fails closed.

The backup sequence is:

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

Local and hosted recovery use `scripts/backup/recovery-foreign-keys.ts` on the
verified isolated target. It temporarily makes `app` foreign keys initially
deferred so circular references can load in one `pg_restore` transaction.
Constraint triggers stay enabled, and foreign keys are checked at commit.
After a successful or failed load, the helper restores each constraint's original
timing and rejects any mismatch in the foreign-key timing inventory.

`scripts/backup/recovery-snapshot-triggers.ts` requires empty affected tables in
the isolated target before temporarily suspending ordinary insert triggers.
A snapshot retains historical command results, so loading it does not re-run
current command checks, rewrite saved values or enqueue duplicate work.
The helper restores each trigger's original mode after success or failure and
requires the trigger definitions and modes to match the original inventory.

The two triggers that keep autonomous sourcing settings versions whole, and the
two that keep talent intelligence policy versions whole, are constraint triggers, so
they stay enabled during that load. The after-insert trigger on
`app.autonomous_sourcing_policy_changes` writes the migration-recreated policy
version rows from the exported change rows, and the guard on
`app.autonomous_sourcing_policy_versions` still refuses an operator version without
its change row. The talent intelligence pair does the same for
`app.talent_intelligence_policy_changes` and `app.talent_intelligence_policy_versions`,
and its guard refuses a Member version without its change row.

Staging maintenance custody (`scripts/backup/staging-maintenance-*.ts`): snapshot
inside a quiesced transaction including Auth and Storage inventory, operator
custody download, rehearsal with decryption, and an Auth-preserving restore into a
pinned container followed by a migration replay.

CI recovery smoke: `pnpm backup:recovery:smoke`
(`scripts/backup/verify-production-backup-recovery.smoke.ts`) runs the real local
path on synthetic data, including an operator settings version that a market refresh
run pins.

## Training dataset export

`scripts/dataset/export-training-dataset.ts` exports de-identified sourcing
decisions from production only:

1. It refuses before connecting unless `scripts/dataset/export-sign-off.ts`
   records a legal sign-off, `APP_ENV` and both confirmations name the pinned
   production project, and `DATASET_DATABASE_URL` is that project's
   `provena_dataset_reader_login`.
2. One repeatable-read read-only transaction reads the decisions made and
   recorded by `--as-of`, then their inputs and outcomes, selecting exactly the
   classified columns. Consent comes from
   `private.company_training_use_allowed_at` at each decision and at the
   snapshot, and again at each outcome's own instant.
3. `scripts/dataset/build-release.ts` drops decisions judged on another
   profile projection, holds sampled (Role, person) pairs out for calibration,
   splits by Role with person-disjoint eval, and writes each table through
   `packages/domain/src/training-dataset-redaction.ts`. Protected-attribute
   evidence goes only to `audit/`. Every row passes a personal-data canary.
4. A second session re-checks the schema window and the reader's grants,
   writes `manifest.json` and calls `private.record_training_dataset_release`.
   `evidence.json` names the ledger row. `scripts/dataset/verify-training-dataset.ts`
   re-hashes a bundle.

`--dry-run` connects to the local stack as the owner, assumes
`provena_dataset_reader`, requires its decisions to equal those of
`private.load_candidate_decision_lineage`, writes under `dry-run/` with a fixed
non-secret key and records nothing.

The export writes the bundle to a local directory and uploads nothing. Storage
in an encrypted bucket in the company's own cloud account, deletion after
twelve months and the login's provisioning and revocation are operator steps in
`.agents/skills/operating-runbooks/references/training-dataset-export.md`.
`app.training_dataset_releases` refuses update and delete, so the ledger keeps
every release.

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
  Prisma instrumentation. Export runs only when both OTLP names are set, and both
  put `createTraceRedactionProcessor` first
  (`packages/observability/src/trace-redaction.ts`). On start it sets
  `sentry.release` from `APP_VERSION` and `sentry.environment` from `APP_ENV` on
  every span, so Sentry groups traces by release. A database span whose
  `db.query.text` calls a `private.`, `app.` or `public.` function is renamed
  `<schema>.<function>` and gets that value as `db.operation.name`, and nothing
  else from the statement. An outbound HTTP span is named `<client> <METHOD> <host>`,
  and its URL attributes and `resource.name` lose queries and fragments and have
  long opaque, UUID and numeric path segments replaced with `[id]`, so an Inngest
  event key in `/e/<key>` never leaves the process. On end it strips query strings
  and fragments from URL attributes, every other `db.*` attribute and exception
  messages and stack traces.
- Sentry: both server configs use `scrubSentryEvent`
  (`packages/observability/src/sentry.ts`), `sendDefaultPii: false`, and attach
  pino logs. The browser config uses the same scrubber. `scrubSentryEvent` drops
  cookies, bodies, query strings, credential headers and user email, IP and name.
  Server spans reach Sentry only through OTLP, so release tagging relies on the
  processor, not the SDK `release`.
- Browser tracing: `apps/web/src/instrumentation-client.ts` adds
  `browserTracingIntegration`, which records page-load and navigation
  transactions with web vitals. `tracesSampleRate` follows `NEXT_PUBLIC_APP_ENV`:
  0.2 in production, 1 in staging, 0 elsewhere. `dataCollection` is
  `privateDataCollection` (`packages/observability/src/sentry.ts`), which sets
  every category to its private value. Setting `dataCollection` at all makes the
  SDK resolve unset categories from permissive defaults, and a collected
  `userInfo` makes Sentry infer client IPs, so no category is left unset.
- Scrubbers: `scrubSentryEvent` also reduces breadcrumbs to category, level and
  timing, because click and console messages name elements and values. A
  navigation breadcrumb keeps a query-free path with UUIDs as `[id]`, and a
  request breadcrumb keeps its method, status and origin only, because the server
  SDK records every outgoing fetch and the Inngest ingest URL carries the event
  key in its path. It keeps only the `accept`, `accept-language`, `content-type`
  and `user-agent` request headers, so the referrer and Vercel's location and OIDC
  headers never leave. It scrubs URL-like strings in `contexts`, such as
  `contexts.nextjs.request_path`, which holds the raw failed request URL, and the
  `transaction` name an error carries. `scrubSentryTransaction` applies the same
  to a transaction and its spans. `scrubSentrySpan` is the browser
  `beforeSendSpan`: it reaches standalone INP, LCP and layout-shift spans, which
  skip `beforeSendTransaction` and are named after an element selector. It cuts a
  selector at its first `aria-label`, `title`, `alt`, `name` or `type` attribute,
  because those values are unescaped, and applies that to `lcp.element` and
  `cls.source.N`. It drops `browser.script.invoker` from long-animation-frame
  spans, which can name an element with a `src` URL. Only resource spans,
  `lcp.url` and `browser.web_vital.lcp.url` are reduced to their origin when they
  are cross-origin, and keep a templated path on the page's own origin. Every
  other URL attribute and `code.filepath` keep a templated path. Image and
  `other` resource spans are not recorded, because Member avatars and candidate
  photos load from other origins. The URL templating in
  `packages/observability/src/url-scrub.ts` replaces UUID, numeric, long opaque
  and `%`, `@` or `=` containing path segments, such as an Instantly account
  addressed by its encoded email, with `[id]`. Email connection, email admin,
  LinkedIn connection, client connect (MCP), the MCP authorize handle
  (`/connect/mcp/authorize/<handle>`) and mailbox OAuth status capability
  segments are also explicitly templated, regardless of token length or
  character pattern. These
  route rules apply before the shape heuristics. The trace processor shares them.
- Release: `withSentryConfig` in both `next.config.ts` files sets
  `release.name` to `APP_VERSION`, which the deploy workflows set to the release
  commit SHA at build time. The browser bundle and the server SDK report that
  release.
- MCP endpoint: `apps/workflows/src/app/mcp/handler.ts` writes one
  `mcp_request_completed` line per request with `correlation_id`, `status`,
  `outcome`, `era`, `tool`, `tool_outcome`, `tool_call_count`,
  `record_failure_count`, `sdk_error` and `duration_ms`. Every value is a closed
  code or a count, so no argument, token or header reaches logs, Sentry or
  traces. The call log in `app.client_connection_calls` is the durable record.
  See [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md).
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
  `scripts/claude-cloud/session-start.sh`. It installs the pinned Node, the
  frozen dependencies and Chromium, passes provider credentials through, forces
  the three send switches off and starts Docker. With a `GH_TOKEN` in the
  environment's variables it also installs `gh` and the `github/gh-stack`
  extension. Codex VM scripts are in
  `scripts/codex/`.

## Configuration classes

| Class                                     | Where                             | Names                                                                                                                                                                                                                                           |
| ----------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub `staging` and `production` secrets | Environment scoped                | Vercel token and ids, Supabase access token, `DIRECT_URL`, `WEB_DATABASE_URL`, `WORKER_DATABASE_URL`, `HEALTHCHECK_TOKEN`, `INTERNAL_SERVICE_TOKEN`, Inngest keys, Sentry tokens and DSNs, provider keys, `BOOTSTRAP_MEMBER_EMAIL` (production) |
| GitHub repository variables               | Release orchestration only        | `RELEASE_BATCHES_ENABLED`                                                                                                                                                                                                                       |
| GitHub environment variables              | Environment scoped                | Supabase org, project and region references, public Supabase values, Vercel origins, bootstrap deployment ids, `INNGEST_ENVIRONMENT`, Sentry names, capability gates                                                                            |
| `production-backup`                       | Backup only                       | `AWS_BACKUP_BUCKET`, `AWS_BACKUP_KMS_KEY_ARN`, `AWS_BACKUP_ROLE_ARN`, `AWS_REGION`, `SUPABASE_STORAGE_S3_*`, `BACKUP_DATABASE_URL`. No long-lived AWS keys.                                                                                     |
| `production-recovery`                     | Drills only                       | `AWS_RESTORE_ROLE_ARN`, bucket and KMS names, recovery `DIRECT_URL`, project references                                                                                                                                                         |
| Vercel runtime                            | Deployment-scoped `--env`         | Web and workflows runtime names from `packages/config/src/internal/runtime-env.ts`                                                                                                                                                              |
| Local                                     | `.env.local` in root and each app | Written by `scripts/local/environment.ts` with exclusive create. Fake values, provider keys blank.                                                                                                                                              |

`packages/config/src/internal/environment-boundary.ts` enforces the classes in
code: release-only, backup-only and training dataset names may never appear in
a runtime, web refuses workflows-only names when hosted and the reverse, and
unknown `NEXT_PUBLIC_*` names are rejected.

## Known gaps

- `infrastructure/aws/README.md` links to `docs/OPERATIONS_RUNBOOKS.md` and
  `docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md`, and the alarm descriptions in
  `infrastructure/aws/production-backup-foundation.json` link to the first. Neither
  file exists.
- Nothing deletes rows of `app.client_connection_calls`. The intended retention
  is 90 days.
- The repository configures no Vercel log drain or alerting beyond the AWS backup
  alarms.
- The retention schedule for backups is documented in `infrastructure/aws/README.md`
  and no code deletes backup objects.
