# Provena OS Infrastructure Architecture

**Status:** Target hosted architecture; workspace, configuration, generic database, local Auth admission/Member access and guarded browser Auth, local Supabase/Inngest, both deployable shells, runtime logging/tracing/error instrumentation, application/database CI, hosted Supabase provisioning, protected additive staging/production releases, checked AWS backup foundation/execution/recovery monitoring with bound-Member reconciliation, and manual hosted database-and-classified-Storage recovery automation are implemented; hosted Auth/provider/hook activation remains pending<br>
**Last updated:** October 6, 2026

The [MVP PRD](./PRD.md) is the product source of truth. This document defines deployment and operational boundaries for the stack selected in [Technology Stack](./TECH_STACK.md); [Database Architecture](./DATABASE_ARCHITECTURE.md) owns the logical model and [Supabase Implementation](./SUPABASE_IMPLEMENTATION.md) owns executable migrations. Exact Vercel resources, secrets, releases, workflows, and runbooks live in [Environments, Secrets, and Deployment](./ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md), [Inngest and Integration Contracts](./INNGEST_AND_INTEGRATION_CONTRACTS.md), and [Operations Runbooks](./OPERATIONS_RUNBOOKS.md).

The topology below is the end-state boundary, not the current deployment
inventory. Today the repository has the web app, package/configuration
boundaries, a generic default-deny database foundation, the local Auth admission,
Member binding/bootstrap, typed repository, and recovery substrate, protected
local Supabase lifecycle commands, application/database CI, guarded hosted
Supabase provisioning, retained S3/KMS backup-foundation IaC, protected
production backup capture/publication, external backup-health alerting, and
protected staging and production release paths. Only staging has promoted
credentialed web/workflow Vercel deployments. Production has separate, unlinked
web/workflow Vercel projects and healthy credential-free bootstraps for both;
the failed first web bootstrap was replaced from merged code.
Both Node deployables have
checked Pino, OpenTelemetry/Prisma, and Sentry instrumentation. On August 29,
2026, the staging release successfully revalidated its already-current hosted
database, kept the database-independent web bootstrap healthy, verified the
prior workflow runtime, validated both new candidates at schema head, cut over
workflows, synced and ran the neutral hosted Inngest canary, then cut over web.
Both canonical services passed liveness and authenticated readiness.
The production release cannot run: its chosen GitHub Team approval gate now has
a protected `production-release` branch with second-person PR review and an
exact production environment branch policy, but the reviewed release workflow
has not reached that branch. Production release values, Sentry DSN/upload and
OTLP wiring, and an Inngest app sync are absent. The two production Sentry
projects exist but have no production activity. An
empty production Supabase Micro project exists without PITR. Backup execution
is code-complete but not operational: there is no recorded live AWS deployment
or values in the protected backup environment. Hosted staging
telemetry ingestion and operational alerting have not been independently
verified.
The hosted recovery path is likewise code-complete but inactive: its permanent
no-traffic recovery Supabase project does not exist; its GitHub environment has
the exact `main` policy but no protected values, and no hosted drill has run.
The Auth database/TypeScript foundation and guarded browser flow are checked
locally with synthetic identities; editable membership and hosted provider/hook
activation remain feature-owned work. Recruiting persistence, Storage buckets, Vault credentials,
Slack/provider ingress, inbox/outbox behavior, and business workflows also remain
inactive. Their target placement is documented here so later features compose
consistently, not so infrastructure PRs implement them early.

## Runtime topology

```mermaid
flowchart LR
    BROWSER[Operator browser] --> WEB[Next.js web on Vercel]
    BROWSER -. browser errors .-> TELEMETRY[Configured Sentry and OTLP backends]
    PROVIDERS[Slack and provider callbacks] --> WEB
    WEB --> TELEMETRY
    WEB --> DB[(Supabase PostgreSQL)]
    WEB --> STORAGE[Supabase Auth and Storage]
    DB --> OUTBOX[Transactional outbox]
    DISPATCHER[Bounded dispatcher on Vercel] --> OUTBOX
    DISPATCHER --> INNGEST[Inngest Cloud]
    INNGEST --> HANDLERS[Signed job handlers on Vercel]
    HANDLERS --> DB
    HANDLERS --> PROVIDERS
    HANDLERS --> TELEMETRY
    BACKUP[Protected scheduled backup workflow] --> DB
    BACKUP --> STORAGE
    BACKUP --> BACKUPSTORE[AWS S3 with SSE-KMS]
    BACKUPSTORE --> RECOVERY[Manual protected database recovery drill]
    RECOVERY --> RECOVERYDB[(No-traffic recovery Supabase PostgreSQL)]
    BACKUPMONITOR[AWS backup monitor] --> BACKUPSTORE
    BACKUPMONITOR --> BACKUPMETRICS[CloudWatch backup metrics]
    BACKUP --> BACKUPMETRICS
    BACKUPMETRICS --> ALERTS[Encrypted SNS email alerts]
    CONNECTOR[Optional persistent connector on Railway] --> DB
    CONNECTOR --> PROVIDERS
```

Inngest Cloud stores orchestration state and invokes Provena-owned HTTP handlers; V1 function code runs on Vercel. Railway is not a default worker or Inngest handler tier. Add it only if the Slack or provider spike proves that production needs a continuous socket, stream, or other integration transport that cannot be expressed as bounded Inngest work. Revisit Inngest Connect only after a measured runtime constraint justifies moving handler execution.

| Boundary                    | Responsibility                                                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Vercel web                  | UI, authenticated commands, OAuth callbacks, signed webhook ingress, and shallow liveness                              |
| Vercel workflow handlers    | Bounded AI, enrichment, provider actions, polling, reconciliation, and outbox dispatch                                 |
| Inngest Cloud               | Scheduling, durable execution state, retries, waits, concurrency, and signed handler invocation                        |
| Supabase                    | PostgreSQL source of truth, Google Auth, private Storage, backups, and managed data services                           |
| Optional Railway connector  | A narrowly scoped persistent integration transport; no canonical state                                                 |
| GitHub Actions release job  | The single controlled migration execution and post-migration verification                                              |
| GitHub Actions backup job   | Read-only logical export and independent Storage copy to versioned, encrypted AWS S3                                   |
| GitHub Actions recovery job | Manual current-schema database and classified-Storage restore and cleanup in the dedicated no-traffic Supabase project |
| AWS backup monitor          | Hourly exact-version completion health/age metrics and owned encrypted email alarms                                    |
| Sentry/OTLP backends        | Runtime errors/logs, release source maps, and OpenTelemetry spans after hosted activation                              |

The web and workflow handlers share source-export TypeScript packages compiled by Next.js, but are separate `apps/web` and `apps/workflows` Vercel projects in both staging and production before bulk or outbound provider execution credentials are introduced.

## Service and credential boundaries

| Consumer                   | Allowed credentials                                                                                                                                                                                                                               | Must not receive                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Browser                    | Supabase publishable key for Auth and public web Sentry DSN                                                                                                                                                                                       | Database URLs, server/OTLP secrets, provider tokens, migration credentials                  |
| Vercel web                 | Pooled `DATABASE_URL` for `provena_web`, runtime Sentry DSN/OTLP headers, Auth server configuration, inbound verification secrets, `INNGEST_EVENT_KEY`, and transient access to the single Slack-modal token through its protected Vault function | `WORKER_DATABASE_URL`, `DIRECT_URL`, Sentry build token, bulk/outbound provider credentials |
| Vercel workflow handlers   | Pooled `WORKER_DATABASE_URL` for `provena_worker`, runtime Sentry DSN/OTLP headers, Inngest keys, and scoped provider execution credentials                                                                                                       | `DIRECT_URL`, browser-exposed variables, Sentry build token                                 |
| Inngest Cloud              | Event metadata and the information needed to invoke signed handlers                                                                                                                                                                               | Database credentials, provider secrets, PII-heavy workflow payloads                         |
| Optional Railway connector | A scoped worker or connector database role plus only its integration token                                                                                                                                                                        | Migration credentials, unrelated provider secrets                                           |
| Release candidate builds   | Sentry auth token plus organization/project slugs, Vercel token, and browser-safe web build values                                                                                                                                                | Database URLs, Inngest keys, OTLP headers, provider credentials                             |
| Migration release          | `DIRECT_URL` and environment-specific role-provisioning secrets                                                                                                                                                                                   | Long-lived runtime traffic or browser exposure                                              |
| Backup workflow            | Read-only `BACKUP_DATABASE_URL`, full-access source Storage S3 key, and AWS OIDC write role                                                                                                                                                       | Vault plaintext, DDL/runtime writes, provider credentials, long-lived AWS keys              |
| Recovery workflow          | Read-only AWS OIDC restore role, recovery owner `DIRECT_URL`, and three distinct Supabase project refs                                                                                                                                            | Production source credentials, AWS write access, runtime/product secrets, traffic cutover   |

Inngest events contain durable record IDs, correlation/causation IDs, and payload schema versions. Candidate profiles, transcripts, messages, contact details, and other mutable or PII-heavy records stay in PostgreSQL and are reloaded by an authorized handler. Because Inngest persists step state, handlers also keep PII out of step inputs, names, return values, and thrown errors: a step consumes sensitive records internally and returns only durable IDs, non-sensitive control data, or a redacted summary.

Dynamic provider tokens are referenced through protected Supabase Vault functions under [ADR 0003](./adr/0003-provider-credential-storage.md); its Public Alpha restore gate and AWS Secrets Manager contingency apply before live tokens. Secrets are environment-specific, rotated, and never committed, printed in logs, or copied into local, staging, or pull-request test data.

## Reliable integration flow

Inbound callbacks follow one sequence:

1. Verify the signature against the raw request and enforce timestamp/replay limits.
2. Use the `provena_web` role only through `private.accept_webhook_event(...)` to deduplicate and commit the minimal callback to `webhook_inbox`.
3. Acknowledge the provider promptly.
4. Let a leased, retry-safe handler using `provena_worker` normalize and process it asynchronously.

Outbound work follows the mirror sequence:

1. Commit business state and one idempotent `outbox_events` row in the same transaction.
2. Close the transaction before any Inngest or provider network call.
3. Schedule a best-effort post-commit wake with Next.js `after()`, while an independent one-minute Inngest sweep claims rows with a recoverable five-minute lease and sends durable IDs.
4. Mark publication only with the matching claim token.
5. Reclaim an expired handoff or republish it during reconciliation; consumers tolerate duplicate delivery.

External provider calls never run inside database transactions. PostgreSQL remains authoritative when a queue handoff, webhook, deployment, or provider response is lost.

## Workload lanes

Use separate Inngest functions and concurrency controls so expensive work cannot block client-facing actions:

- **Interactive:** Slack decisions, Triage actions, submissions, and operator follow-ups. Optimize for low latency.
- **Bulk:** Company/Role Brain generation and campaign copy drafting. Bound by model/provider and Role.
- **Integration:** provider polling, webhook normalization, exports, and send/stop commands. Bound by provider connection and Company.
- **Recovery:** outbox/inbox reclamation, cursor reconciliation, and consistency checks. Low priority but continuously observable.

Rate and concurrency keys use the narrowest business boundary that protects ordering and provider quotas. Redis and ARQ are not part of this design; PostgreSQL provides durable intent, leases, and coordination while Inngest provides orchestration.

## Local development and CI

Local database work uses the complete Supabase CLI stack with checked-in configuration, the repository's single migration history, and ordered seed files that remain empty in the generic foundation. A plain PostgreSQL container is not an adequate substitute because feature migrations exercise managed Supabase services as well as PostgreSQL schemas and roles. The first Auth slice registers its local admission hook and synthetic checks without creating a Google provider, Auth user, or Member seed. Storage policies, Vault contracts, product fixtures, business handlers, and provider fixtures arrive with their owning feature. The pinned local Inngest server still registers only a triggerless infrastructure canary.

The blocking `CI` workflow runs independent static, unit, synthetic-build,
and focused browser smoke jobs, with a full-history secret scan and dependency
audit. Its required `Verify` result also requires the independent `Database`
workflow to succeed for the same commit and event. Confirmed prose-only changes
run formatting, audit and scanning; an unknown diff selects code checks. The
blocking database core replays every migration in a clean Supabase stack, checks
runtime logins, Auth and worker access, pgTAP, drift and the cheap concurrency
lanes. Backup/recovery tooling changes also trigger an isolated recovery smoke.
The full browser matrix, workflow integration and database recovery sequence
run nightly and by manual `Regression` dispatch. All lanes use local synthetic
state and leave provider execution disabled.

The
[local testing guide](./LOCAL_DEVELOPMENT_AND_TESTING.md#current-database-ci-lane)
owns the exact current and deferred database-lane coverage. Browser-session,
future RLS, Storage, and Vault checks join only after those objects exist.

The workflow scaffold contains only a PII-free infrastructure canary.
Feature-owned webhook, inbox/outbox, provider-contract and recovery tests remain
in package, database or nightly regression lanes as their coverage requires.

## Release and rollback

Application processes never run migrations at startup. Supabase SQL is the sole migration authority under [ADR 0001](./adr/0001-supabase-sql-migrations.md). A production release is ordered:

1. CI validates the application and clean migration replay; once a released schema snapshot exists, it also validates the previous-version upgrade.
2. One GitHub Actions environment-protected job acquires the production release lock and runs the Supabase SQL migration command once through `DIRECT_URL`.
3. The job verifies the expected schema revision and database security contract.
4. Compatible Vercel deployments—and the optional connector, if it exists—receive traffic.
5. The triggerless neutral infrastructure canary proves the generic workflow
   registry and durable execution path. Authenticated product smoke paths arrive
   with the full-stack feature that owns their tables and handlers.

Schema changes use expand/backfill/contract releases so the previous
application remains compatible during deployment. Each runtime declares the
schema range it supports; the database declares its physical head and minimum
runtime revision. Readiness requires those windows to overlap. The checked
staging and production workflows support additive migrations that retain the current floor,
capture both serving deployments, and prove both remain compatible after the
database advances. Each checks protected production-target candidates before
promoting them to their configured project domains, then syncs and executes the triggerless
hosted infrastructure canary. Advancing
the floor for a contract/drop migration remains a separate future release
capability.

Application rollback restores a previously verified immutable production
deployment to the configured project domain while the compatible expanded
schema remains in place. Database mistakes are repaired with a reviewed
forward migration; production migration history is never edited or destructively
rolled back. Provider reconciliation and expired leases recover interrupted
work. Backup/PITR and Supabase Storage restoration are rehearsed separately
before live PII becomes client-critical.

The checked recovery drill is a separate manual control-plane path. It requires
an exact backup ID plus a typed recovery-project ref, downloads exact retained
versions, and preflights the current schema and classification before resetting
the dedicated target. A versioned sidecar supplies only the bound Auth UUIDs
needed to create temporary FK placeholders; after the data-only `app` archive is
restored, the drill clears Member bindings, removes the placeholders, verifies
schema/readability plus zero Auth users/identities and no login-capable
`provena_*` roles, then resets the target again. Any classified Storage bucket
fails before mutation. This reconciles Member bindings but does not restore Auth,
Storage, Vault, runtime logins, external configuration, application cutover, or
a full RTO. Hard cancellation quarantines the recovery project until the
runbook's manual reset verification succeeds.

## Health and observability

- Both deployables expose a shallow `/api/health` endpoint that does not depend on providers.
- Each `/api/ready` endpoint requires its bearer token, uses the deployable's one-connection profile with one-second connection/query budgets, and reports readiness plus the database head/floor and compiled runtime min/max revisions. Both checked hosted releases gate both deployables before and after project-domain cutover.
- The neutral workflow canary proves local durable execution and is the only function synced/invoked by the generic hosted release; it has no trigger, schedule, or payload. Feature-owned work adds its own health signals and runbook rather than inferring health from HTTP alone.
- A shared Pino logger emits JSON when hosted and pretty output locally. The
  readiness boundary validates or generates `request_id`/`correlation_id`;
  Inngest middleware binds `inngest_run_id` to handler context and emits safe
  run lifecycle events. Active OpenTelemetry context adds `trace_id`/`span_id`
  to structured logs.
- Both deployables register `@vercel/otel` only on Node.js, as the sole
  OpenTelemetry provider, with automatic request/fetch and Prisma
  instrumentation. Sentry captures server/browser/final-workflow errors, logs,
  and releases while `skipOpenTelemetrySetup: true` prevents it from installing
  a competing provider.
- The release builds upload source maps using `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`,
  and the app-specific `SENTRY_PROJECT`; these build-only inputs never enter a
  runtime deployment. Runtime Sentry DSNs and OTLP endpoint/header pairs are
  deployable-scoped.
- Backup capture writes a completion object only after destination round-trip
  and isolated recovery verification. An hourly AWS Lambda reads the newest
  exact current version, publishes completion health/age, and routes unhealthy,
  26-hour-stale, and reachable workflow-failure alarms through encrypted SNS to
  a confirmed company email. The code is checked but not operational until the
  AWS stack is deployed and its subscription and first real run are verified.
- Shared tests cover concrete Pino credential/request-body redaction and Sentry
  transport scrubbing for request bodies, cookies, queries, sensitive headers,
  URL query/fragment data, and direct user identifiers. Feature-owned payload
  surfaces extend these tests when they are introduced.
- Local export is optional. Hosted telemetry values are required by config and
  release preflight and were accepted by the successful staging release. That
  result does not independently verify hosted ingestion, source-map
  symbolication, alerting, dashboards, quotas, or retention settings.

Application alerts are added by the full-stack feature that owns a measurable
signal and runbook; this infrastructure capability does not pre-create
product-specific monitors.

## Conditional Railway boundary

Railway is justified only by a future measured persistent-runtime requirement, such as a provider stream that bounded HTTPS/Inngest work cannot serve. V1 Slack explicitly uses HTTPS and does not justify Railway. If a later requirement passes review:

- commit Railway's current TypeScript Infrastructure as Code at `.railway/railway.ts`; do not add the deprecated `railway.json` configuration;
- keep the connector stateless apart from PostgreSQL cursors, leases, and provider mappings;
- start with one replica or use database leadership/leases before scaling horizontally;
- use bounded connection pools, graceful shutdown, health endpoints, and an external heartbeat alert;
- deploy only after the migration release and scope watch paths to connector code.

Do not add Railway, Redis, ARQ, a second migration framework, or a separate canonical queue merely because another project uses them. Revisit a rejected component only when a measured Provena requirement cannot be met by Supabase, Vercel, and Inngest.

## References

- [Inngest deployment model](https://www.inngest.com/docs/platform/deployment)
- [Supabase local development](https://supabase.com/docs/guides/local-development)
- [Supabase database migrations](https://supabase.com/docs/guides/deployment/database-migrations)
- [Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code)
