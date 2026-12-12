# System overview

## Monorepo layout and dependency direction

Dependencies run downward in this order: domain, contracts, application,
database and integrations, then the apps. Two rule sets enforce it:
`dependency-cruiser.config.mjs` and the `no-restricted-imports` rules in
`eslint.config.mjs`. `scripts/architecture/verify-boundaries.ts` proves the
rules reject forbidden imports. All of them run in `pnpm check`.

| Unit                     | Responsibility                                                             | May depend on                                                        |
| ------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `packages/domain`        | Framework-free invariants and state rules.                                 | Nothing. No npm, core or `@provena/*` imports.                       |
| `packages/contracts`     | Zod schemas for events, wire formats and AI output.                        | `domain`, `zod`.                                                     |
| `packages/application`   | Use cases and the ports they need.                                         | `contracts`, `domain`.                                               |
| `packages/agent-tools`   | Framework-free chat tool layer. `apps/web` runs it in the chat turn route. | `application`, `contracts`, `domain`, `zod`.                         |
| `packages/database`      | Implements application ports over Postgres through `private.*` doors.      | `application`, `domain`, Prisma, `pg`.                               |
| `packages/integrations`  | Provider adapters. No root export, only reviewed `exports` subpaths.       | `application`, `contracts`, `domain`, provider SDKs.                 |
| `packages/config`        | Zod-validated environment loading per runtime. No root export.             | Itself, `zod`, `server-only`.                                        |
| `packages/observability` | Logging, OpenTelemetry context, Sentry scrubbers and trace redaction.      | Itself.                                                              |
| `packages/testkit`       | Fakes, conformance suites and the personal-data canary.                    | `agent-tools`, `application`, `contracts`, `domain`, `integrations`. |
| `apps/web`               | Product UI, server actions, Slack ingress, probes.                         | Every package except `testkit`. Narrow subpaths of `integrations`.   |
| `apps/workflows`         | Next.js app with no UI. Serves Inngest functions, webhooks, probes.        | `application`, `config`, `contracts`, `database`, `integrations`.    |
| `supabase/`              | The only DDL authority: migrations, seeds, pgTAP tests, config.            | Not applicable.                                                      |
| `scripts/`               | Tooling run with tsx: verifiers, local stack, backup, operators.           | No package boundary rule.                                            |
| `infrastructure/`        | Runbook text, a CloudFormation template, backup classification.            | Not applicable.                                                      |

`packages/agent-tools` adapts application commands into model-callable tools. Its
runner, result shapes and catalogue are in [agent-chat.md](agent-chat.md#tools).
A tool can propose an action but not confirm one. `ToolContext.proposals` writes a
proposal for the tool's own call, bound by the turn route to the turn's fence so
the runner token never reaches tool code. Confirming lives in the
`@provena/agent-tools/confirmation` subpath
(`packages/agent-tools/src/confirmation/`), which the package root does not
re-export. It holds `executeProposedAction` and one executor per confirm-tier
tool. Only `apps/web/src/features/chat/proposal-actions.ts` may import it; every
other module in the web app and in the workflows deployable is banned by ESLint.
The begin and settle commands and their port are not in the
`@provena/application` root either: they are the
`@provena/application/agent-proposal-confirmation` subpath, which only
`packages/agent-tools/src/confirmation/` and the database adapter import, and
which the web app and workflows may not import at all. Tool code outside
`src/confirmation/` also may not import the commands that start a sourcing run
from an approved proposal (`approveAndRunSourcingProposal`,
`requestExaSourcingRun`, `requestSourcingRun`). The confirm action module is
imported only by the chat components under `apps/web/src/features/chat/components/`
that render the card; no route, server module or runtime may.
`apps/web` imports `packages/agent-tools` only on the server, in
`apps/web/src/app/api/chat/turns/handler.ts`,
`apps/web/src/features/chat/stored-tool-call.ts`,
`apps/web/src/features/chat/proposal-actions.ts` and
`apps/web/src/server/agent-runtime-gates.ts`. ESLint bans
the member-administration, sending-authority and client Slack decision exports by
name (`agentToolNeverCapabilities`, cross-checked by `verify-boundaries.ts`), and
bans `config`, `database`, `integrations`, `observability`, `testkit`, model SDKs,
`next`, `react` and `inngest`.

Cross-cutting rules in `dependency-cruiser.config.mjs`:

- No circular dependencies and no unresolved imports.
- Packages do not import deployables, and deployables do not import each other.
- Apps and packages use public `@provena/*` exports, never relative paths.
- `packages/testkit` is never imported by production code in either app.
- One module may import the generated first-name table.

The web app may import only `@provena/config/web-public`, `web-server` and
`web-readiness`. Its integration imports are limited to ingress, Slack
interactive and compose subpaths, plus `jd-extraction` from one file. The
rules are in `apps/web/eslint.config.mjs`.

## Runtime topology

| Process         | Role                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| Web app         | Product UI, server actions, `POST /api/chat/turns`, `POST /api/slack/events`, probes.                               |
| Workflows app   | Inngest callbacks, Instantly webhook, internal sending-orders and company-lookup APIs, the OAuth sign-in endpoints. |
| Supabase        | Postgres (source of truth), Auth (Google sign-in only), Storage.                                                    |
| Inngest         | Durable function runtime. Holds no business state.                                                                  |
| Sentry and OTLP | Error and trace sinks, one DSN per deployable.                                                                      |
| AWS             | Backup storage only. No runtime receives AWS credentials.                                                           |

How the parts talk:

- Browser to web: pages and server actions. `apps/web/src/proxy.ts` gates every
  path except the probes, Slack ingress, auth transitions and static assets.
- Web and workflows to Postgres: both go through `createDatabase`. The web app
  reuses one node-postgres pool per server instance and closes only its
  per-call facade in a `finally` block. Workflows open a private pool per call
  and disconnect it on close. Pool limits are in `packages/database/src/client.ts`.
- Web to Inngest: the only event web sends is the outbox wake
  `provena/outbox.scan.requested.v1`, scheduled after commit by
  `apps/web/src/server/a2-outbox-wake.ts`.
- Inngest to workflows: signed callbacks to `/api/inngest`, served by
  `apps/workflows/src/app/api/inngest/route.ts`.
- Web to OpenAI: the agent chat turn only. See [agent-chat.md](agent-chat.md).
- Web to workflows: two synchronous internal calls, each with a bearer
  `INTERNAL_SERVICE_TOKEN`. `apps/web/src/lib/workflows/sending-orders-client.ts`
  reaches `apps/workflows/src/app/api/internal/sending-orders/route.ts`, and
  `apps/web/src/lib/workflows/company-lookup-client.ts` reaches
  `apps/workflows/src/app/api/internal/company-lookup/route.ts`, which runs the
  agent chat's company search. The web holds no Exa key and never reaches the
  provider.
- Slack to web: signed events and interactions at `/api/slack/events`. See
  [slack-client-approval.md](slack-client-approval.md).
- Instantly to workflows: webhooks at `/api/webhooks/instantly/[connectionPublicId]`.
  The handler stores the delivery before any processing. See
  [outreach-and-sending.md](outreach-and-sending.md).
- Assistants to workflows: OAuth discovery, client registration, authorize, token
  and revoke under `MCP_PUBLIC_ORIGIN`, served by the routes in
  `apps/workflows/src/app/.well-known` and `apps/workflows/src/app/oauth`. Every
  route answers 404 unless `MCP_CONNECT_ENABLED` is exactly `1`. The authorize
  route redirects the browser to the web consent path
  `APP_ORIGIN/connect/mcp/authorize/<handle>`. See
  [client-connect.md](client-connect.md#oauth-sign-in-for-assistants).
- Assistants to workflows: tool calls at `MCP_PUBLIC_ORIGIN/mcp`, served by
  `apps/workflows/src/app/mcp/route.ts` over Streamable HTTP for the 2026-07-28
  and the 2025-era revisions with no session. Each call carries a bearer token
  that resolves to one connection and one Company, and the route answers 404
  unless `MCP_CONNECT_ENABLED` is exactly `1`. The route uses the
  `@modelcontextprotocol/server` package. See
  [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md).
- Workflows to providers: OpenAI, Instantly, Crustdata and Slack, called only
  from Inngest steps through adapters wired in the Inngest route. There are two
  exceptions, both outside any Inngest step, once per request and never retried.
  Exa company search for the agent chat is called by the company-lookup route
  after the shared Exa gate admits it and a worker door records the dispatch. The
  OAuth authorize route reads a client's metadata document from the URL the
  client names, over a bounded, DNS-pinned, redirect-free fetch that finishes
  before any database door runs. See
  [providers-and-integrations.md](providers-and-integrations.md).

Both apps are stateless. Configuration and the Inngest client are built per
request. The web database pool is the one retained resource: it holds
connections, never business state. Nothing durable lives in module memory. The outbox
dispatchers rescan `app.outbox_events` on a one-minute cron, so a lost wake only
delays work. See [background-jobs.md](background-jobs.md).

## Environments and configuration classes

`APP_ENV` is `local`, `test`, `staging` or `production`. Hosted means staging or
production (`packages/config/src/internal/base.ts`). Each runtime reads an
explicit allowlist of names and parses it with Zod at its composition root.
Loaders are `packages/config/src/web-server.ts` and
`packages/config/src/workflows.ts`, plus readiness variants.

| Class                     | Names                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity and origins      | `APP_ENV`, `APP_VERSION`, `APP_ORIGIN`, `WORKFLOWS_ORIGIN`, `MCP_PUBLIC_ORIGIN` (both apps), `WORKFLOWS_INTERNAL_BASE_URL`, `LOG_LEVEL`                   |
| Database                  | `DATABASE_URL` (web), `WORKER_DATABASE_URL` (workflows)                                                                                                   |
| Browser public            | `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SENTRY_DSN`                                       |
| Inngest                   | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_SIGNING_KEY_FALLBACK`, `INNGEST_DEV`, `INNGEST_BASE_URL`                                             |
| Service tokens            | `HEALTHCHECK_TOKEN`, `INTERNAL_SERVICE_TOKEN`                                                                                                             |
| Provider credentials      | `INSTANTLY_API_KEY`, `INSTANTLY_WEBHOOK_SECRET`, `CRUSTDATA_API_KEY` (workflows); `OPENAI_API_KEY`, `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET` (both apps) |
| Release gates             | Exact `"1"` enables, anything else fails closed. See [Gates](#gates).                                                                                     |
| Telemetry                 | `SENTRY_DSN`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, `OTEL_SERVICE_NAME`                                                     |
| Release-only, backup-only | Listed in `packages/config/src/internal/environment-boundary.ts`. Forbidden in every runtime.                                                             |

`packages/config/src/internal/environment-boundary.ts` also rejects a hosted
runtime that holds the other runtime's names. A missing `OPENAI_API_KEY` wires
`unavailable*` adapters instead of failing the app, in the Inngest route, and
makes the chat turn route refuse before it writes anything. See
[providers-and-integrations.md](providers-and-integrations.md) for credentials
and [operations-and-infrastructure.md](operations-and-infrastructure.md) for the
hosted classes.

### Gates

Gate names, all parsed as the exact string `1` in
`packages/config/src/internal/runtime-env.ts`:

- `SENDING_RELEASE_ENABLED`, `INSTANTLY_PROVIDER_EXECUTION_ENABLED`,
  `SND06_INACTIVE_CAMPAIGN_ENABLED`, `CONTACT_ENRICHMENT_ENABLED`.
- `TRIAGE_INBOX_ENABLED`, `TRIAGE_CLASSIFIER_ENABLED`,
  `TRIAGE_REPLY_SEND_ENABLED`.
- `SLACK_CLIENT_APPROVAL_ENABLED`.
- `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED`, web and workflows. While it is off the web refuses to move a Role to
  the Role personas mode before the database is reached, and no worker job reads it yet. See
  [autonomous-sourcing.md](autonomous-sourcing.md).
- `MCP_CONNECT_ENABLED`, workflows only. With `MCP_PUBLIC_ORIGIN` and
  `MCP_OAUTH_REDIRECT_ALLOWLIST` it turns on the OAuth sign-in routes. Any other
  value fails configuration, and a configuration that fails to load leaves the
  routes answering 404. It is not in readiness.
- `MARKET_REFRESH_ENABLED`, workflows only. With `EXA_API_KEY` it lets the daily market refresh queue and send
  Exa company lookups, which spend money unattended. It is not in readiness. See
  [market-company-snapshots.md](market-company-snapshots.md). With `OPENAI_API_KEY` it lets the daily market news
  research queue and make research calls, which spend money unattended. See
  [market-news-research.md](market-news-research.md). The daily evaluation of the market signals does not need it.
- `TALENT_INTELLIGENCE_ENABLED`, workflows only. Without it `reserveTalentIntelligenceSpend` answers `gate_closed`, so
  no talent intelligence job makes a paid call. Jobs that compute from stored data still run. It is not in readiness.
  See [talent-intelligence.md](talent-intelligence.md).
- `SENDING_AUTHORITY_POLICY` with `SENDING_SCOPED_GRANT_ID`.
- `EXA_SEARCH_AVAILABLE`, web only. The web cannot see `EXA_API_KEY`, so this
  flag opens the `exa_search` runtime gate in
  `apps/web/src/server/agent-runtime-gates.ts`: the agent is offered
  `sourcing_propose_search` and `sourcing_find_more`, and the confirm action runs only while it is open. It does not affect
  `company_lookup`, which the workers' `EXA_API_KEY` alone enables. The
  workers still need the key, so the flag alone spends nothing.

## Readiness probes

- `GET /api/health` on both apps returns a static `200 {"status":"ok"}` with no
  dependencies (`apps/web/src/app/api/health/route.ts`).
- `GET /api/ready` on both apps requires `Authorization: Bearer
HEALTHCHECK_TOKEN`, compared by SHA-256 digest with `timingSafeEqual`.
- Ready loads the readiness config, opens a one-connection pool and calls
  `checkSchemaCompatibility()`, which reads `private.current_schema_state()`.
- Failures are 503 with `initializing`, `database_unreachable` or
  `schema_incompatible`. Success returns the schema revisions, the runtime
  window and the gate booleans.
- Web reports the sending and Slack gates in
  `apps/web/src/app/api/ready/route.ts`. Workflows also reports enrichment,
  Instantly execution and the triage drill in
  `apps/workflows/src/app/api/ready/route.ts`.

## Request lifecycle, worked example: generate a Role Brain

1. A form posts `{idempotencyKey, roleId, transcriptId}` to the server action in
   `apps/web/src/features/roles/role-brain/generation-actions.ts`.
2. The action calls `requireActiveMember()`, parses the exact form keys with
   Zod, mints a `correlationId` and opens `createDatabase(url, {runtime:"web"})`.
3. The use case `requestRoleBrainGeneration` in
   `packages/application/src/role-brain-generation.ts` validates the ids and maps
   the door outcome to a typed result.
4. The repository `packages/database/src/role-brain-generation-repository.ts`
   calls `private.request_role_brain_generation`. In one transaction the door
   checks the actor, Role, latest transcript and active prompt. It inserts
   `app.job_runs`, `app.ai_runs`, `app.audit_events` and `app.outbox_events`. The
   outbox payload holds identifiers only.
5. After the commit, the action schedules the outbox wake with `after()`.
6. `dispatch-a2-outbox-v1` claims the row under a lease and publishes it to
   Inngest. See `apps/workflows/src/inngest/a2-outbox-dispatcher.ts`.
7. `generate-role-brain-v1` runs in
   `apps/workflows/src/inngest/generate-role-brain.ts`. One step claims the job
   through `private.claim_role_brain_generation`, calls the extractor outside any
   transaction, then completes or fails the job through fenced doors. `onFailure`
   dead-letters.
8. The extractor is the OpenAI adapter
   `packages/integrations/src/role-brain/openai-role-brain.ts`.

## Product flow at a glance

1. Intake: a Member creates a Role under a Company. A Company Brain is
   researched automatically, a Role Brain is extracted from an intake transcript.
2. Sourcing: a chat turns recruiter intent into a checklist, a scan finds
   people, code and AI judge them, a Member approves or rejects.
3. Outreach: approved candidates are published, enriched, and sequenced from
   per-Role mailboxes.
4. Triage: replies are classified, a Member declines, suppresses or submits.
5. Client approval: a submission card posts to a Slack Connect channel, the
   client approves or passes.

| Stage             | Web feature directory                                       | Background owner (Inngest ids)                         | Doc                                                            |
| ----------------- | ----------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------- |
| Companies, Brains | `apps/web/src/features/companies`, `company-brain`, `roles` | `generate-company-brain-v1`, `generate-role-brain-v1`  | [roles-companies-and-brains.md](roles-companies-and-brains.md) |
| Sourcing          | `apps/web/src/features/roles`                               | `respond-sourcing-chat-v1`, `execute-sourcing-scan-v1` | [sourcing.md](sourcing.md)                                     |
| Outreach          | `apps/web/src/features/outreach`                            | `release-sends-v1`, `process-webhook-inbox-v1`         | [outreach-and-sending.md](outreach-and-sending.md)             |
| Triage            | `apps/web/src/features/triage`                              | `accept-reply-v1`, `classify-reply-v1`                 | [triage.md](triage.md)                                         |
| Client approval   | `apps/web/src/features/companies`, `tasks`                  | `post-submission-card-v1`, `process-slack-inbox-v1`    | [slack-client-approval.md](slack-client-approval.md)           |

The agent chat at `/chat` reads Companies, Roles and sourcing results through
tools and proposes a paid search. See [agent-chat.md](agent-chat.md).

## Enforced principles

| Principle                                              | Enforced by                                                                                                                                                |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Postgres is canonical, providers are adapters.         | Webhooks are stored in `app.webhook_inbox` before processing. Outbox rows commit with the business change (`packages/application/src/outbox-dispatch.ts`). |
| Runtime roles hold no table privileges.                | pgTAP `supabase/tests/03_v1_product_schema_baseline.test.sql`. See [database-access.md](database-access.md).                                               |
| Web handle cannot call worker doors.                   | Runtime guards in `packages/database/src/client.ts`.                                                                                                       |
| Provider calls stay outside transactions.              | `executeProviderEffect` calls the provider between two port calls (`packages/application/src/provider-effects.ts`). A convention, see Known gaps.          |
| Events carry identifiers only.                         | `outboxEventEnvelopeSchema` is strict over UUIDs (`packages/contracts/src/outbox-events.ts`).                                                              |
| Schema and runtime must overlap in revision windows.   | `packages/database/src/schema-compatibility.ts`, checked by readiness and release.                                                                         |
| Migrations are the only DDL.                           | `scripts/database/verify-migration-authority.ts`.                                                                                                          |
| Builds run with every provider blank.                  | `scripts/test/run-provider-free.ts`.                                                                                                                       |
| Release and backup credentials never reach a runtime.  | `packages/config/src/internal/environment-boundary.ts`.                                                                                                    |
| Every product page and server action re-authenticates. | `apps/web/src/lib/auth/route-authorization-policy.test.ts`.                                                                                                |

## Known gaps

- The no-provider-call-in-a-transaction rule is a convention backed by the
  provider-effect protocol and fakes. No lint rule enforces it repository-wide.
- Code comments cite "ADR 0005" in `packages/domain/src/outbox-dispatch.ts`.
  No ADR file exists in the repository.
- `app.outbox_events` checks only `payload_schema_version > 0`. Payload key
  enforcement happens in the contracts and application layers.
- Normal requests do not recheck schema compatibility. Only readiness and the
  release path do.
