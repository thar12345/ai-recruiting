# Provena OS Local Development and Testing

**Status:** Target foundation runbook; current repository commands are listed in the root README<br>
**Last updated:** August 27, 2026

The completed foundation must be runnable from a clean clone without Supabase, Inngest, Slack, Crust, Instantly, HeyReach, Clay, OpenAI, Vercel, Railway, Sentry, or AWS accounts. Docker-hosted Supabase and local service emulators provide the generic foundation path.

The infrastructure sequence owns only generic services and developer tooling.
Auth fixtures, provider fakes, authenticated product scenarios, and durable
inbox/outbox behavior ship in the full-stack feature that needs them.

## Prerequisites

- Git
- Node.js at the exact `.node-version`
- Corepack and the repository-pinned pnpm
- Docker Desktop/Engine with Compose support and at least 8 GiB available memory
- Chromium installed through the repository Playwright command

Do not require globally installed Supabase, Prisma, Inngest, or Vercel CLIs. Pin them in `package.json`/`pnpm-lock.yaml` and run through pnpm.

## First-time setup

From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm test:e2e:install
pnpm local:setup
pnpm dev
```

The target `pnpm dev` starts web, workflows, and the Inngest Dev Server with prefixed logs. Supabase remains a separately managed Docker stack so stopping application processes does not destroy local data.

`pnpm local:setup` copies `.env.example` only when the local file is absent, starts Supabase, resets it from migrations and seeds, provisions local web/worker login passwords, populates uncommitted app-specific environment files from `supabase status -o env`, and validates all local URLs. It refuses a non-local database target and never generates a real provider secret.

## Local ports

| Service                | URL/port                 |
| ---------------------- | ------------------------ |
| Next.js web            | <http://localhost:3000>  |
| Next.js workflows      | <http://localhost:3001>  |
| Supabase API           | <http://localhost:54321> |
| Supabase PostgreSQL    | `localhost:54322`        |
| Supabase Studio        | <http://localhost:54323> |
| Supabase Inbucket      | <http://localhost:54324> |
| Inngest Dev Server UI  | <http://localhost:8288>  |
| Inngest Dev Server API | `localhost:8289`         |

These ports are checked into configuration. Change them in one reviewed configuration pass if a repository-wide collision exists; do not document per-developer alternatives as the default.

## Target root commands

The foundation work must add these stable root scripts. Internal CLI flags may evolve, but contributors call these names:

| Command                           | Purpose                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------- |
| `pnpm local:setup`                | initialize/reset the complete local foundation and app-specific environment files |
| `pnpm dev`                        | run web, workflows, and local Inngest with fake providers                         |
| `pnpm dev:web`                    | run only `apps/web` on 3000                                                       |
| `pnpm dev:workflows`              | run only `apps/workflows` on 3001 with `INNGEST_DEV=1`                            |
| `pnpm dev:inngest`                | run pinned Inngest Dev Server against `http://localhost:3001/api/inngest`         |
| `pnpm supabase:start`             | start checked-in local Supabase stack                                             |
| `pnpm supabase:stop`              | stop local stack without deleting volumes                                         |
| `pnpm supabase:status`            | print local service status; never print secrets in CI logs                        |
| `pnpm db:migration:new -- <name>` | create timestamped Supabase SQL migration                                         |
| `pnpm db:reset`                   | destroy/recreate local DB from migrations and synthetic seeds                     |
| `pnpm db:test`                    | pgTAP security/invariant tests                                                    |
| `pnpm db:drift`                   | compare migrations, live local schema, and Prisma projection                      |
| `pnpm db:validate`                | validate the checked Prisma projection without database credentials               |
| `pnpm db:generate`                | validate and generate Prisma client                                               |
| `pnpm db:generate:check`          | regenerate the ignored client twice and verify byte-for-byte determinism          |
| `pnpm lint:migration-authority`   | reject Prisma migration artifacts and executable Prisma write/introspection paths |
| `pnpm test`                       | all fast unit/component tests                                                     |
| `pnpm test:integration`           | repositories, protected commands, workflows, adapters                             |
| `pnpm test:contracts`             | provider/webhook fixture contracts                                                |
| `pnpm test:e2e`                   | production and development Playwright suites                                      |
| `pnpm check`                      | Prisma generation, formatting, lint, dependency rules, types, tests, builds       |
| `pnpm check:foundation`           | `check` plus clean DB replay/tests/drift and integration contracts                |

All commands are non-interactive in CI. Commands that mutate a database or
service print the target project/host and refuse any non-local connection
string.

## `.env.example` contract

Commit one root `.env.example` with every local variable from [Environments, Secrets, and Deployment](./ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md), safe localhost values, and fake-provider markers. Do not include plausible token-shaped values; use explicit strings such as `fake-local-only`.

The setup process writes:

```text
.env.local                       # orchestration scripts only
apps/web/.env.local              # web-approved variables
apps/workflows/.env.local        # workflow-approved variables
```

All remain ignored. Each app's config schema rejects a variable that belongs exclusively to the other deployment when `APP_ENV` is hosted; local files may contain shared fake values only when the test harness needs them.

## Authentication locally

Default automated tests do not call Google. Supabase local Auth fixtures create a verified synthetic `auth.users` record corresponding to the seeded active Member, then issue a test-only session through a helper available only when `APP_ENV=test`.

For manual Google OAuth testing, a developer may configure a Google development OAuth client and local Supabase provider settings in uncommitted environment/config overrides. That optional path must never change committed defaults or use production client credentials.

Tests must separately cover:

- valid active allowlisted identity;
- email present but revoked;
- authenticated Google identity absent from allowlist;
- wrong provider/unverified email;
- session bound to a different Member;
- final-active-Member protection and session revocation behavior.

## Fake provider system

`PROVIDER_MODE=fake` is the only default. `packages/testkit` implements the same application ports as real adapters and stores fixture interaction receipts for assertion.

Every provider fake supports:

- deterministic success;
- delayed success;
- timeout/transient `5xx`;
- `429` with retry time;
- permanent invalid request;
- revoked/expired credential;
- duplicate and out-of-order webhook/poll result;
- reconciliation after a lost callback.

Provider fixtures live under `packages/integrations/test/fixtures/<provider>/`. They contain synthetic names/addresses, stable external IDs, a schema-version note, and the source provider API version. Real captured payloads are redacted and minimized before commit; raw production payloads are prohibited.

To opt into a sandbox, a developer sets `PROVIDER_MODE=sandbox` in `apps/workflows/.env.local`, provides only the selected provider's development credential, and runs a path-filtered command such as `pnpm test:provider:slack`. Sandbox tests tag all created objects with a unique run ID and clean them up. They never target client Companies/campaigns.

## Normal development loop

1. Start Supabase once with `pnpm supabase:start`.
2. Start applications with `pnpm dev`.
3. Open the web app, Supabase Studio, and Inngest UI at their fixed local ports.
4. Develop against fake adapters and deterministic seed records.
5. For schema work, create SQL migration, run `db:reset`, database tests, drift, and Prisma generation.
6. For workflow work, invoke a typed event from the Inngest UI or checked-in fixture script and inspect persisted `job_runs`/outbox records.
7. Run the narrow package tests while editing, then `pnpm check:foundation` before requesting review.

Do not work around a failed local migration by editing the local database manually. Update migration/seed SQL and reset.

## Testing pyramid and commands

### Fast pull-request default

- formatting and ESLint, including dependency/server-only restrictions;
- all package/app `tsc --noEmit` checks and both Next source-transpilation builds;
- domain/application/provider fixture unit tests;
- web component/localization/colour policy tests;
- both Next.js production builds;
- Playwright routes/accessibility contracts.

Vitest resolves the marker package `server-only` to a checked-in no-op test stub so server units can run outside Next.js. That alias is not the boundary proof: a dedicated Next.js build fixture intentionally imports a server-only package from a file containing `"use client"`, and CI passes only when that fixture fails with the expected server-to-client import error.

### Database lane

- clean Supabase startup and complete SQL replay;
- pgTAP structure/grants/RLS/Auth/Storage/Vault/invariant tests;
- TypeScript repository/protected-command tests against web and worker roles;
- Prisma schema/generation drift;
- previous-release snapshot upgrade.

### Workflow/integration lane

- local Inngest Dev Server or SDK test harness;
- outbox wake/sweep/crash/idempotency scenarios;
- webhook signature/inbox/dedupe/reconciliation fixtures;
- retry/error/concurrency declarations;
- PII/secret event/log/trace rejection.

### Browser lane

Playwright uses seeded test Auth, never a production account. Cover login/unauthorized/access shell plus the first end-to-end vertical slice when implemented. Existing localization, development colour-book `404`, theme, and accessibility tests remain in the suite.

## Test data and time

- Use UUIDs from a deterministic test generator and a fake clock fixed to an explicit UTC instant.
- Test Company/Role time zones and business-day rules separately; do not make tests depend on the developer's timezone.
- Use synthetic `example.com` emails and non-routable provider addresses.
- Never clone production data into local/staging. A bug fixture derived from production must be structurally minimized, anonymized, and reviewed.
- Freeze metric-policy versions in fixtures so denominator changes are deliberate.

## CI parity

Local and CI invoke the same root scripts. CI may use Docker caching but cannot
replace the full Supabase stack with plain PostgreSQL. The generic foundation
verifies that its managed Auth and Storage services remain healthy without
creating product objects. Auth hooks, Storage policies, Vault contracts, and
their tests accrue only with the full-stack feature that owns them.

Before upload, CI asserts that checked-in inputs remain clean after formatting,
Prisma generation checks, message-catalog declarations, and builds. Ignored
Prisma output is regenerated from those inputs and verified byte-for-byte; it
is never treated as a hidden tracked change.

## Troubleshooting

| Symptom                          | Safe action                                                                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Supabase containers fail         | `pnpm supabase:status`, inspect Docker capacity/ports, then `supabase:stop` and start; do not delete unrelated Docker data |
| Migration reset fails            | fix the first failing checked-in migration against a clean local stack; never skip it                                      |
| Prisma drift                     | inspect temporary introspection diff, update migration or reviewed Prisma projection, regenerate                           |
| Auth loops                       | verify web origin/callback, proxy cookie write headers, local clock, and `requireMember()` result                          |
| Inngest shows no functions       | confirm workflows on 3001, `INNGEST_DEV=1`, registry export, and Dev Server `-u` URL                                       |
| Outbox remains pending           | invoke dispatcher, inspect claim lease/schema compatibility/job run; never mark published manually                         |
| Fake provider unexpectedly sends | stop applications, verify `APP_ENV`/`PROVIDER_MODE`; hosted production config must reject fake/sandbox mismatches          |
| Playwright state is stale        | reset database and clear only repository test artifacts/browser state                                                      |

## Clean-clone acceptance

On a supported machine with Docker and no vendor login, the following must pass:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm local:setup
pnpm check:foundation
pnpm test:e2e
pnpm supabase:stop
```

It must leave `git status --short` empty, make no external network call except
dependency/container acquisition, send no email/Slack/LinkedIn action, and
prove the generic local services and infrastructure checks are ready for a
feature developer. Product workflows are not an infrastructure acceptance
criterion.
