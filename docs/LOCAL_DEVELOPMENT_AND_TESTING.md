# Provena OS Local Development and Testing

**Status:** Current local database/application runbook; sections prefixed “Target” or “Feature-owned” are future contracts<br>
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

## Current first-time setup

From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm test:e2e:install
pnpm supabase:start
pnpm db:reset
pnpm db:test
pnpm dev
```

`pnpm local:setup`, the workflow app, and the combined web/workflow/Inngest
development command are planned infrastructure and do not exist yet. Until that
automation lands, the commands above are the supported path.

## Target automated setup

The target `pnpm dev` starts web, workflows, and the Inngest Dev Server with prefixed logs. Supabase remains a separately managed Docker stack so stopping application processes does not destroy local data.

`pnpm local:setup` copies `.env.example` only when the local file is absent, starts Supabase, resets it from migrations and seeds, provisions local web/worker login passwords, populates uncommitted app-specific environment files from `supabase status -o env`, and validates all local URLs. It refuses a non-local database target and never generates a real provider secret.

## Current local ports

| Service             | URL/port                 |
| ------------------- | ------------------------ |
| Next.js web         | <http://localhost:3000>  |
| Supabase API        | <http://localhost:54321> |
| Supabase PostgreSQL | `localhost:54322`        |
| Supabase Studio     | <http://localhost:54323> |
| Supabase Inbucket   | <http://localhost:54324> |

The planned workflow/Inngest scaffold reserves these additional ports:

| Service                | URL/port                |
| ---------------------- | ----------------------- |
| Next.js workflows      | <http://localhost:3001> |
| Inngest Dev Server UI  | <http://localhost:8288> |
| Inngest Dev Server API | `localhost:8289`        |

The current Supabase ports are checked into configuration; the workflow/Inngest
ports are reserved by the target configuration contract. Change either set in
one reviewed repository-wide pass if a collision exists; do not document
per-developer alternatives as the default.

## Target root commands

The infrastructure foundation must add these neutral root scripts. Product
features add their own provider, webhook, Auth, and business-integration commands
only when those capabilities exist. Internal CLI flags may evolve, but
contributors call these infrastructure names:

| Command                           | Purpose                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------- |
| `pnpm local:setup`                | initialize/reset generic local services and deployable environment files          |
| `pnpm dev`                        | run web, workflows, and local Inngest with a neutral platform canary              |
| `pnpm dev:web`                    | run only `apps/web` on 3000                                                       |
| `pnpm dev:workflows`              | run only `apps/workflows` on 3001 with `INNGEST_DEV=1`                            |
| `pnpm dev:inngest`                | run pinned Inngest Dev Server against `http://localhost:3001/api/inngest`         |
| `pnpm supabase:start`             | start checked-in local Supabase stack                                             |
| `pnpm supabase:stop`              | stop local stack without deleting volumes                                         |
| `pnpm supabase:status`            | print local service status; never print secrets in CI logs                        |
| `pnpm db:migration:new -- <name>` | create timestamped Supabase SQL migration                                         |
| `pnpm db:reset`                   | destroy/recreate the local DB from migrations and ordered seed files              |
| `pnpm db:test`                    | run generic pgTAP migration, structure, and privilege contracts                   |
| `pnpm db:drift`                   | compare migrations, live local schema, and Prisma projection                      |
| `pnpm db:validate`                | validate the checked Prisma projection without database credentials               |
| `pnpm db:generate`                | validate and generate Prisma client                                               |
| `pnpm db:generate:check`          | regenerate the ignored client twice and verify byte-for-byte determinism          |
| `pnpm lint:migration-authority`   | reject Prisma migration artifacts and executable Prisma write/introspection paths |
| `pnpm test`                       | all fast unit/component tests                                                     |
| `pnpm test:integration`           | database/runtime integration and the PII-free workflow canary                     |
| `pnpm test:e2e`                   | production and development Playwright suites                                      |
| `pnpm check`                      | Prisma generation, formatting, lint, dependency rules, types, tests, builds       |
| `pnpm check:foundation`           | `check` plus clean DB replay/tests/drift, runtime roles, and workflow canary      |

All commands are non-interactive in CI. Commands that mutate a database or
service print the target project/host and refuse any non-local connection
string.

## Target local environment generation

The root `.env.example` is already committed with safe localhost and explicit
fake values. The planned setup command will split only the variables permitted
for each deployable. No example may contain a plausible token-shaped value.

That setup process will write:

```text
.env.local                       # orchestration scripts only
apps/web/.env.local              # web-approved variables
apps/workflows/.env.local        # workflow-approved variables
```

All remain ignored. Each app's config schema rejects a variable that belongs exclusively to the other deployment when `APP_ENV` is hosted; local files may contain shared fake values only when the test harness needs them.

## Feature-owned local authentication contract

The generic foundation creates no Auth user or Member fixture. When an
authentication feature is implemented, its default automated tests must not
call Google. That feature may create a verified synthetic local `auth.users`
record corresponding to its seeded active Member and issue a test-only session
through a helper available only when `APP_ENV=test`.

For manual Google OAuth testing, a developer may configure a Google development OAuth client and local Supabase provider settings in uncommitted environment/config overrides. That optional path must never change committed defaults or use production client credentials.

The owning feature's tests must separately cover:

- valid active allowlisted identity;
- email present but revoked;
- authenticated Google identity absent from allowlist;
- wrong provider/unverified email;
- session bound to a different Member;
- final-active-Member protection and session revocation behavior.

## Feature-owned fake provider contract

The generic foundation does not implement provider adapters or fakes. When a
provider feature lands, `PROVIDER_MODE=fake` is its only default;
`packages/testkit` must implement the same application ports as the real adapter
and store fixture interaction receipts for assertion.

Every provider fake supports:

- deterministic success;
- delayed success;
- timeout/transient `5xx`;
- `429` with retry time;
- permanent invalid request;
- revoked/expired credential;
- duplicate and out-of-order webhook/poll result;
- reconciliation after a lost callback.

Provider fixtures belong under
`packages/integrations/test/fixtures/<provider>/` when that provider is
implemented. They contain synthetic names/addresses, stable external IDs, a
schema-version note, and the source provider API version. Real captured payloads
are redacted and minimized before commit; raw production payloads are prohibited.

An owning feature may add a path-filtered sandbox command only after its
capability gate is defined. Sandbox tests use only that provider's development
credential, tag every created object with a unique run ID, clean it up, and
never target client Companies or campaigns. No provider sandbox command exists
in the generic foundation.

## Current development loop

1. Start Supabase once with `pnpm supabase:start`.
2. Start the web app with `pnpm dev`.
3. Open the web app and Supabase Studio at their fixed local ports.
4. For schema work, create a SQL migration, run `pnpm db:reset`,
   `pnpm db:test`, and `pnpm db:generate`.
5. Run the narrow package tests while editing, then `pnpm check` and
   `pnpm test:e2e` before requesting review.

Do not work around a failed local migration by editing the local database manually. Update migration/seed SQL and reset.

The target workflow/Inngest loop is added by a later infrastructure PR.
`pnpm db:drift` is available now: it starts Supabase if needed, holds the shared
lifecycle lock while checking the applied migration state, protected schema
diff, and Prisma projection, then bookends the proof with fresh migration and
database-state reads. Fake adapters, deterministic product seeds, typed
business events, and `job_runs`/inbox/outbox inspection are added only by their
owning full-stack features.

## Testing pyramid and commands

### Target fast pull-request default

- formatting and ESLint, including dependency/server-only restrictions;
- all package/app `tsc --noEmit` checks and both Next source-transpilation builds;
- domain/application/provider fixture unit tests;
- web component/localization/colour policy tests;
- both Next.js production builds;
- Playwright routes/accessibility contracts.

Vitest resolves the marker package `server-only` to a checked-in no-op test stub so server units can run outside Next.js. That alias is not the boundary proof: a dedicated Next.js build fixture intentionally imports a server-only package from a file containing `"use client"`, and CI passes only when that fixture fails with the expected server-to-client import error.

### Target database CI lane

- clean Supabase startup and complete SQL replay;
- pgTAP structure/grant/migration tests, with RLS/Auth/Storage/Vault tests added by the feature that creates those objects;
- TypeScript repository/protected-command tests against web and worker roles;
- Prisma schema/generation drift;
- previous-release snapshot upgrade.

### Feature-owned workflow/integration lane

- local Inngest Dev Server or SDK test harness;
- outbox wake/sweep/crash/idempotency scenarios;
- webhook signature/inbox/dedupe/reconciliation fixtures;
- retry/error/concurrency declarations;
- PII/secret event/log/trace rejection.

### Browser lane

Current Playwright tests require no Auth account and cover the route,
localization, development colour-book `404`, theme, and accessibility contracts.
When an Auth feature lands, its browser tests use only seeded synthetic Auth,
never a production account, and add login/unauthorized/access-shell coverage
with the first authenticated vertical slice.

## Test data and time

- Use UUIDs from a deterministic test generator and a fake clock fixed to an explicit UTC instant.
- Test Company/Role time zones and business-day rules separately; do not make tests depend on the developer's timezone.
- Use synthetic `example.com` emails and non-routable provider addresses.
- Never clone production data into local/staging. A bug fixture derived from production must be structurally minimized, anonymized, and reviewed.
- Freeze metric-policy versions in fixtures so denominator changes are deliberate.

## CI parity

Current CI invokes the same `pnpm check` and `pnpm test:e2e` scripts documented
for local use. It does not yet start Supabase. The planned database lane will
invoke the protected root database scripts and may use Docker caching, but it
cannot replace the full Supabase stack with plain PostgreSQL. Auth hooks,
Storage policies, Vault contracts, and their tests accrue only with the
full-stack feature that owns them.

Current CI checks formatting and deterministic ignored Prisma generation. The
planned database lane will additionally assert that checked-in inputs remain
clean after replay, drift checks, generation, and builds.

## Troubleshooting

| Symptom                   | Safe action                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase containers fail  | `pnpm supabase:status`, inspect Docker capacity/ports, then `pnpm supabase:stop` and `pnpm supabase:start`; do not delete unrelated Docker data |
| Migration reset fails     | fix the first failing checked-in migration against a clean local stack; never skip it                                                           |
| Prisma drift              | inspect temporary introspection diff, update migration or reviewed Prisma projection, regenerate                                                |
| Playwright state is stale | reset database and clear only repository test artifacts/browser state                                                                           |

Feature-owned Auth, Inngest, inbox/outbox, and provider troubleshooting is added
with the implementation that makes those failure modes possible.

## Current clean-clone acceptance

On a supported machine with Docker and no vendor login, the current foundation
is exercised with:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm supabase:start
pnpm db:reset
pnpm db:test
pnpm check
pnpm test:e2e
pnpm supabase:stop
```

The target `pnpm local:setup` and `pnpm check:foundation` commands will replace
the explicit lifecycle sequence after they are implemented. The final
clean-clone flow must leave `git status --short` empty, make no external network
call except dependency/container acquisition, send no email/Slack/LinkedIn
action, and prove only generic local services and infrastructure checks.
Product workflows are not an infrastructure acceptance criterion.
