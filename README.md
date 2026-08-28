# Provena OS

Internal recruiting operations software with a Slack-native client experience. The workspace contains separate Next.js web and workflow deployables plus the source-export package boundaries that product and infrastructure code will build on.

Implemented infrastructure currently includes workspace boundaries, validated
configuration, the generic Supabase schemas and roles, protected local lifecycle
tooling, database checks, bounded runtime database access, one-command local
bootstrap, runtime health verification, a neutral local Inngest runtime with an
end-to-end infrastructure canary, application/database CI with full-history
committed-secret scanning, and a guarded hosted Supabase staging provisioner.
The runtime observability foundation is
also checked: both Node deployables use centrally redacted Pino logs, Vercel
OpenTelemetry with Prisma spans, and Sentry error/release instrumentation;
local exporters remain optional. A checked CloudFormation foundation also
defines the retained AWS backup destination, encryption, logging, and
least-privilege roles; its live deployment is tracked separately from the
template. The protected staging environment now has separate live web and
workflow Vercel projects, liveness-only bootstraps, and one checked release that
migrates once, verifies and cuts over the workflow project domain, syncs and runs
the neutral hosted Inngest canary, then verifies and cuts over the web project
domain. Live credentialed readiness and
Inngest sync, Sentry/OTLP ingestion, and source-map publication await the
remaining protected values and first manual dispatch. A separate protected
production release accepts only an immutable current `main` SHA with a
successful staging environment deployment, then applies the same
database/workflow/web ordering behind the target production approval gate. Its
hosted resources and protected values are not live, and the private repository's
current GitHub Team plan cannot enforce environment reviewers. A protected
daily production backup workflow, read-only database-login provisioner, checked
data classification, encrypted S3 publication/round-trip verification,
isolated local PostgreSQL recovery verification, and a manual protected hosted
database-recovery drill are also implemented. The hosted drill downloads one
exact retained backup through a read-only AWS role and restores it only into a
separate, permanent no-traffic Supabase recovery project before resetting that
project again. An independently scheduled AWS monitor and encrypted email
alarms check completion health, age, and reachable workflow failures. None of
these hosted backup/recovery paths is operational yet: there is no production
or recovery Supabase project, no live AWS backup stack, no
`production-recovery` GitHub environment, and the `production-backup`
environment has no variables or secrets. The infrastructure sequence still
owns general application observability activation and hosted resource
activation. No hosted application telemetry, application alert route,
retention policy, or hosted recovery run has been verified yet.
PRD tables and workflows, Auth users/sign-in/providers, Storage buckets and
policies, Vault/provider credentials, Slack configuration, inbox/outbox
behavior, provider adapters, and business APIs or UI are delivered with the
full-stack feature that first needs them. Target architecture documents describe
those later contracts; they are not an instruction to pre-build product
behavior in infrastructure pull requests.

## Documentation

- [MVP PRD](docs/PRD.md) — product source of truth
- [Technology stack](docs/TECH_STACK.md) — selected technologies and ownership boundaries
- [Database architecture](docs/DATABASE_ARCHITECTURE.md) — Supabase model, invariants, and migration policy
- [Infrastructure architecture](docs/INFRASTRUCTURE_ARCHITECTURE.md) — runtime topology and service boundaries
- [TypeScript architecture](docs/TYPESCRIPT_ARCHITECTURE.md) — target monorepo tree, runtime/import rules, Auth, and application contracts
- [Supabase implementation](docs/SUPABASE_IMPLEMENTATION.md) — executable migrations, Prisma, roles, Auth, Vault, Storage, and database tests
- [Environments, secrets, and deployment](docs/ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md) — exact deployables, variables, CI, and release sequence
- [Inngest and integration contracts](docs/INNGEST_AND_INTEGRATION_CONTRACTS.md) — events, jobs, ingress, provider adapters, and Slack workflow
- [Local development and testing](docs/LOCAL_DEVELOPMENT_AND_TESTING.md) — clean-clone stack, commands, fixtures, and test gates
- [Operations runbooks](docs/OPERATIONS_RUNBOOKS.md) — health, alerts, backup, recovery, and incidents
- [AWS production backup foundation](infrastructure/aws/README.md) — inventory, reviewed deployment, and verification runbook
- [Vercel staging release](infrastructure/vercel/README.md) — live projects, protected secrets, combined release, and rollback
- [Vercel production release](infrastructure/vercel/PRODUCTION_RELEASE.md) — immutable staged-SHA gate, hosted inventory, and rollback
- [Architecture decisions](docs/adr/README.md) — accepted scaffold-blocking decisions and their consequences
- [Localization](docs/LOCALIZATION.md) and [colour system](docs/COLOUR_SYSTEM.md) — frontend content and design-token contracts

## Requirements

- Node.js `24.19.0`, pinned in [`.node-version`](.node-version) and [`.nvmrc`](.nvmrc)
- Corepack, used to activate the repository's package manager
- pnpm `11.24.0`, pinned by the `packageManager` field in [`package.json`](package.json)
- A host-native, local Docker Engine `28.3.3` or newer with Compose support and at least 8 GiB available memory for local Supabase

Use the exact Node version. The root `engines` field accepts Node 24 only, and using another major can produce different dependency or build behavior.

## Setup

After activating Node `24.19.0` with your preferred version manager, run the following from the repository root:

```sh
corepack enable
pnpm --version
pnpm install --frozen-lockfile
```

The version check should print `11.24.0`. Corepack reads the pinned pnpm release from `package.json`, so contributors do not need to install a separate global pnpm version. Use pnpm for dependency changes to keep `pnpm-lock.yaml` authoritative.

Initialize the complete generic local foundation, then start the web,
workflows, and Inngest development processes with:

```sh
pnpm local:setup
pnpm local:health
pnpm dev
```

`local:setup` starts the repository-pinned Supabase stack, resets the database
from checked migrations and seeds, provisions the least-privilege local web and
worker logins, verifies their real database access, and creates ignored root,
web, and workflows `.env.local` files only when they are absent. It uses only committed local
fake credentials and never needs a Supabase account. `local:health` repeats the
topology, schema, role, timeout, and forbidden-access checks without starting,
resetting, or provisioning anything. The web app is available at
<http://127.0.0.1:3000>, the workflow service at <http://127.0.0.1:3001>, and
the Inngest Dev Server UI/API at <http://127.0.0.1:8288>.

The repository also includes the local Supabase and generic database
foundation. The lower-level commands remain available when changing database
infrastructure and prove that the migration history, ordered empty seed files,
roles/grants, and pgTAP harness replay cleanly:

```sh
pnpm supabase:start
pnpm db:reset
pnpm db:test
pnpm db:drift
pnpm supabase:status
```

The status command prints local service endpoints while deliberately hiding
database and API credentials. `pnpm supabase:stop` stops the stack without
deleting its Docker volumes. The start command creates a dedicated loopback
Docker network, rejects remote/WSL/containerized Docker clients, and stops the
stack if any published port is reachable through a non-loopback host interface.
On Docker Desktop `4.52` or newer, configure `portBindingBehavior` as
`default-local-port-binding`; the guard reports a failure if the effective
binding is unsafe. Auth and Storage services are available locally, but this
foundation defines only the non-exposed `app` and `private` schemas, non-login
database roles, default-deny privileges, `citext`, and schema-revision metadata.
It defines no providers, hooks, users, sign-in flows, buckets, domain tables, or
feature contracts. Those are excluded from infrastructure PRs and arrive with
their owning full-stack features.

The repository also pins the Prisma CLI, client, PostgreSQL adapter, and driver.
`pnpm db:validate` and `pnpm db:generate` need no database URL or running stack;
`pnpm db:generate:check` regenerates the ignored client twice and verifies that
the bytes are deterministic. `pnpm db:drift` starts the local stack if needed,
then compares the checked migrations with both the live migration ledgers and
schemas and verifies the checked Prisma projection. The checked `app`
projection intentionally has no models until a full-stack feature introduces
its first queryable product table.

The server-only `@provena/database` entry point also provides an opaque,
bounded web/worker connection factory and an inclusive schema-compatibility
check. Deployables pass an already validated runtime URL; the database package
does not read environment variables or expose the generated Prisma client.
Each app has an authenticated readiness route. The web and worker probes use
separate one-connection profiles with one-second connection and query budgets,
then close their handles after each probe.
Run `pnpm lint:schema-compatibility` to ensure the compiled revision range still
matches the checked migration history.

With the local stack and web app running, verify the same readiness path used by
the staging release:

```sh
curl --fail \
  --header 'Authorization: Bearer fake-local-only' \
  http://127.0.0.1:3000/api/ready
```

It returns only readiness plus the database head/floor and compiled runtime
minimum/maximum 14-digit schema revisions. The token
is an intentionally fake local value generated by `pnpm local:setup`.

Root development and build commands, plus the database package's typecheck and
test commands, regenerate the ignored Prisma client first. They therefore work
after a frozen clean-clone install without relying on a previous command.

Run the unit test suite once with `pnpm test`, or keep Vitest running during
development with `pnpm test:watch`.

Before running browser tests for the first time, install Playwright's Chromium
browser and any required Linux system libraries:

```sh
pnpm test:e2e:install
```

`pnpm test:e2e` runs the production suite followed by the development suite.
The production suite exercises core pages and route contracts, including that
the development-only colour book returns `404`. The development suite exercises
the colour book itself. The production suite starts its own server; locally, the
development suite can reuse one already running on its dedicated test port. No
external account is required.

Automated axe scans cover representative UI in light and dark themes. They are
accessibility regression checks, not proof that the application is accessible;
manual and assistive-technology testing remain necessary.

During local development, the colour book is available at
<http://127.0.0.1:3000/dev/design-system>. This route returns `404` in a
production build.

## Root commands

Run these commands from the repository root:

| Command                                                        | Purpose                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------- |
| `pnpm dev`                                                     | Start web, workflows, and the local Inngest server          |
| `pnpm dev:web`                                                 | Start only the web development server                       |
| `pnpm dev:workflows`                                           | Start only the workflow development server                  |
| `pnpm dev:inngest`                                             | Start only the pinned local Inngest server                  |
| `pnpm build`                                                   | Create a production build for the web app                   |
| `pnpm build:workflows`                                         | Create a production build for the workflow app              |
| `pnpm lint`                                                    | Run code and dependency-boundary checks                     |
| `pnpm lint:architecture`                                       | Exercise import, environment, and migration-authority rules |
| `pnpm lint:code`                                               | Run ESLint for both apps and workspace packages             |
| `pnpm lint:dependencies`                                       | Enforce package layers and reject dependency cycles         |
| `pnpm lint:environment`                                        | Reject unreviewed or aliased ambient environment access     |
| `pnpm lint:migration-authority`                                | Reject Prisma migration artifacts and write commands        |
| `pnpm lint:schema-compatibility`                               | Match runtime revision bounds to checked migrations         |
| `pnpm typecheck`                                               | Type-check every app and package workspace                  |
| `pnpm test`                                                    | Run the Vitest unit and component tests once                |
| `pnpm test:integration`                                        | Run the local workflow/worker-readiness smoke test          |
| `pnpm test:watch`                                              | Run the Vitest suite in watch mode                          |
| `pnpm test:e2e:install`                                        | Install Chromium and its required Linux libraries once      |
| `pnpm test:e2e`                                                | Run the production and then development browser suites      |
| `pnpm test:e2e:production`                                     | Run browser tests against a production build                |
| `pnpm test:e2e:development`                                    | Run browser tests for development-only UI                   |
| `pnpm local:setup`                                             | Reset and provision the complete generic local foundation   |
| `pnpm local:health`                                            | Verify the running local foundation without mutating it     |
| `pnpm supabase:start`                                          | Start the repository-pinned local Supabase stack            |
| `pnpm supabase:stop`                                           | Stop local Supabase while preserving its Docker volumes     |
| `pnpm supabase:status`                                         | Print local service endpoints with credentials hidden       |
| `pnpm db:migration:new -- <name>`                              | Create a validated lowercase snake_case SQL migration       |
| `pnpm db:validate`                                             | Validate the checked Prisma query projection without a DB   |
| `pnpm db:generate`                                             | Validate and regenerate the ignored Prisma client           |
| `pnpm db:generate:check`                                       | Verify deterministic Prisma client generation               |
| `pnpm db:drift`                                                | Verify migrations, live schemas, and the Prisma projection  |
| `pnpm db:hosted:provision -- staging`                          | Provision and verify the generic hosted staging database    |
| `pnpm db:hosted:provision -- production`                       | Provision and verify the generic hosted production database |
| `pnpm backup:database:provision -- production`                 | Provision and verify the read-only production backup login  |
| `pnpm backup:production:create -- <id> <absolute-directory>`   | Capture one classified database/Storage bundle              |
| `pnpm backup:production:download -- <id> <absolute-directory>` | Download and verify one exact retained bundle               |
| `pnpm backup:production:publish -- <id> <absolute-directory>`  | Publish, verify, and round-trip one bundle to retained S3   |
| `pnpm backup:production:restore:hosted -- <mode> ...`          | Preflight, restore, or clean the hosted recovery database   |
| `pnpm backup:production:verify -- <id>`                        | Verify one retained bundle in an isolated local database    |
| `pnpm db:reset`                                                | Rebuild only the local database from migrations and seeds   |
| `pnpm db:test`                                                 | Start local Supabase if needed and run its pgTAP tests      |
| `pnpm format`                                                  | Format supported files with Prettier                        |
| `pnpm format:check`                                            | Verify Prettier formatting without changing files           |
| `pnpm check`                                                   | Verify generation, format, lint, types, tests, and builds   |
| `pnpm check:foundation`                                        | Verify local DB, repository, and workflow runtime together  |

Run `pnpm check` and `pnpm test:e2e` before opening a pull request. Database
foundation changes should also pass `pnpm local:setup`, `pnpm local:health`,
`pnpm db:test`, and `pnpm db:drift`. A separate workflow runs those database
checks on every pull request and push to `main`.

`pnpm db:hosted:provision -- <staging|production>` is an operator command, not
part of local setup or pull-request CI. It requires one explicit target plus the exact hosted project identifiers,
owner and pooled runtime URLs, and an authenticated Supabase CLI. The command
validates the healthy PostgreSQL 17 target, enables database TLS enforcement
when needed, dry-runs and applies only checked SQL migrations, provisions one
blue/green web and worker login slot, and proves both pooled runtime paths. It
does not push Supabase configuration, a roles file, or seeds, and does not
create Auth, Storage, Vault, backup, or product-owned resources.

The checked AWS backup foundation is deployed only through the reviewed
CloudFormation change-set procedure in
[`infrastructure/aws`](infrastructure/aws/README.md). It creates the independent
S3/KMS destination and its narrowly scoped roles, not any Supabase product
resources. The checked backup workflow captures only explicitly classified
`app` data and Storage buckets, publishes without delete permission, verifies a
complete destination round trip, and writes its completion record last. It then
downloads the recorded object versions using only destination credentials,
rechecks the manifest, hashes, sizes, version IDs, and SSE-KMS evidence, rebuilds
the checked schema in an isolated local PostgreSQL 17 database, restores the
logical data, verifies that restored tables are readable, and removes the
isolated database and temporary files. This automated check materializes and
verifies Storage backup files but does not restore a hosted Supabase project or
repopulate a Storage service. The same stack checks the newest exact completion
version hourly and routes unreadable, missing, stale, and reported workflow
failures through CloudWatch and encrypted SNS email. Follow the
[backup runbook](docs/OPERATIONS_RUNBOOKS.md) for the exact provisioning order
and protected environment contract. Local development and pull-request CI
require no AWS account.

The checked `recovery-drills.yml` workflow is manual-only. Its operator supplies
an exact retained backup ID and types the dedicated recovery project ref. The
workflow downloads the exact versioned bundle with the read-only AWS restore
role, verifies its source project, checksums, current schema revision, and empty
Storage classification before any target mutation, resets the recovery project
from checked migrations, restores only the data-only `app` archive, verifies
migration state, schema, classification, readability, and empty Storage, then
resets and verifies the target again. Each clean-target proof also requires no
Auth users or identities and no login-capable `provena_*` role. The recovery,
staging, and production project refs must be distinct, and the recovery project
receives no traffic or runtime/product credentials.

This is current-schema database-recovery evidence, not a full Supabase restore
or production cutover. The workflow fails before mutation when a manifest
contains any Storage bucket and does not restore Auth, Storage service state,
Vault, runtime logins, external platform configuration, or feature-owned
reconciliation. It therefore makes no complete RTO claim. The code is checked
but inactive until the AWS stack, paid production and recovery projects, exact
protected environment values, and first successful manual run exist. See the
[recovery runbook](docs/OPERATIONS_RUNBOOKS.md#bring-up-hosted-database-recovery-drills),
including the manual reset escalation required after a hard cancellation.

Workspace packages export reviewed TypeScript source directly. Import them only
through declared `@provena/<package>` exports; imports into another package's
`src/` or generated implementation paths fail repository checks. The `config`
and `integrations` packages intentionally expose only deployment- or
provider-specific subpaths, never a package root.

## Runtime configuration

`@provena/config/web-public` and `web-server` validate their platform
environment when composed. The workflow app validates its complete projection
when `/api/inngest` composes a request, which keeps credential-free builds
possible. `web-readiness` and `workflows-readiness` lazily validate only the
values their probes need so invalid runtime state maps to a safe response. Only the four reviewed
`NEXT_PUBLIC_*` values can enter browser code. Database URLs must use the
correct local or hosted runtime login, and configuration errors never include
secret values.

Local setup writes empty Sentry/OTLP values, which disables export while
retaining pretty Pino logs. Hosted web and workflow configuration requires a
deployable-specific `SENTRY_DSN` plus paired
`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`/`OTEL_EXPORTER_OTLP_HEADERS`; hosted web also
requires `NEXT_PUBLIC_SENTRY_DSN`. The protected release supplies Sentry's
organization, project, and auth token only to the build that uploads source
maps. Those build-only credentials never enter a Vercel runtime deployment.

The root `.env.example` is a safe reference contract, not an application
environment file. `pnpm local:setup` validates the local projections and creates
ignored `.env.local`, `apps/web/.env.local`, and
`apps/workflows/.env.local` files only when absent; it never overwrites a
developer's existing files. The root projection supports repository-level
orchestration, while each app receives only its runtime values. Variables for a product provider or
feature are intentionally added with the full-stack feature that consumes them;
release and backup variables are added with their dedicated infrastructure
workflows.
