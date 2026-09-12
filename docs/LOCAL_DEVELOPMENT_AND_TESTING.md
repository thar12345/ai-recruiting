# Provena OS Local Development and Testing

**Status:** Current local database/application/workflow runbook; checked Auth/Member procedures, private three-operator development sync, provider-free feature tests, and default-off AI gates through A5 Strategy expansion are identified below<br>
**Last updated:** September 9, 2026

The completed foundation must be runnable from a clean clone without Supabase, Inngest, Slack, Crust, Instantly, HeyReach, Clay, OpenAI, Vercel, Railway, Sentry, or AWS accounts. Docker-hosted Supabase and local service emulators provide the generic foundation path.

The infrastructure sequence owns only generic services and developer tooling.
The checked Auth/Member slices now own their synthetic identities, authenticated
browser scenarios, and exact cleanup. Provider fakes and durable inbox/outbox
behavior still ship with the full-stack feature that needs them.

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
pnpm local:setup
pnpm local:health
# Optional once per worktree for manual Google OAuth.
pnpm local:members:configure
pnpm dev
```

`pnpm local:setup` is the one-command database bootstrap. It starts the protected
local Supabase stack, validates and generates the ignored Prisma client, resets
the database from checked migrations and ordered seeds, provisions local
web/worker login roles, verifies their effective access, and creates ignored
root, web, and workflow environment files only when absent. It does not install Playwright,
run pgTAP/drift/full repository gates, or create product data.

Install Chromium separately with `pnpm test:e2e:install` before the first browser
test. The combined development command starts the two apps and the pinned local
Inngest server; it does not start or stop Supabase.

### Codex cloud and Linux containers

The checked [Codex cloud setup](./CODEX_CLOUD_ENVIRONMENT.md) supplies setup and
maintenance scripts for disposable development environments. The Docker
preflight supports a nested Linux daemon only after proving socket ownership
and matching network, mount, and PID namespaces through local kernel metadata.
It preserves native host behavior and refuses WSL, remote endpoints, and mounted
host sockets whose daemon cannot be proven local. All existing worktree,
network, port, schema, and reset checks still apply. These scripts provision
development infrastructure, not hosted Auth or provider accounts.

## Current automated database setup

Supabase remains a separately managed Docker stack so stopping application
processes does not destroy local data.

`pnpm local:setup` uses only the repository-pinned CLI and exact worktree-owned
Docker topology. It reads only the local API URL and publishable key from CLI
status, provisions fixed `fake-local-only` passwords on the local loopback
database, and validates both configuration projections before writing files.
It never persists the owner database URL, JWT secret, service-role key, secret
key, or raw CLI status.

`pnpm local:health` is read-only with respect to Docker, PostgreSQL, and local
environment files; its root wrapper regenerates the ignored Prisma client. It
requires the exact stack to be running and proves both runtime logins report the
checked schema revision, retain non-elevated attributes, have only their
expected group membership and timeout defaults, and cannot read the protected
schema-revision table directly. Both commands print fixed status text rather
than credentials or connection errors.

`pnpm local:ai:status` acquires the worktree lifecycle lock and reports
content-free service, schema, prompt, configuration, job, outbox, and safe error
status. Its credential source is `apps/workflows/.env.local`; a root-only key is
`root_only`, and a configured file remains `restart_unknown`. Output never
includes values, prompt bodies, payloads, business text, or raw provider errors,
and the command makes no provider call, restart, write, queue, or Auth change.

Exit `0` means ready, `1` means a safely inspected local blocker, and `2` means
usage error or explicit non-local target. Safe synthetic output can include:

```json
{
  "target": "local",
  "ownership": "verified",
  "configuration": { "credential": "blank" },
  "blockers": ["credential_blank"]
}
```

Database arrays contain only prompt metadata and aggregate counts/ages.
`/api/ready` remains runtime/database readiness; these blockers are independent:

| Status blocker                             | Meaning and next owner                       |
| ------------------------------------------ | -------------------------------------------- |
| `credential_absent`, `credential_blank`    | configure the workflows file under A03/H2    |
| `credential_root_only`                     | move the private key to the workflows source |
| `*_switch_disabled`, `*_switch_invalid`    | correct A4 configuration after approval      |
| `*_prompt_not_ready`                       | use the A10 reviewed lifecycle procedure     |
| `database_incompatible`                    | replay the checked local migration stack     |
| `*_unreachable`, `local_ownership_unknown` | repair the named service or ownership proof  |

Configure a separately approved OpenAI development credential only from a TTY:

1. Run `pnpm local:ai:status`, record aggregate eligible job/outbox counts, and
   define the approved job IDs or empty-backlog boundary. Pending A2/A3 work can
   run as soon as a credentialed worker starts; never clear or rewrite it.
2. Stop only the local workflows process you own. Confirm H2/H3 account, cohort,
   cost, retention, and stop approvals before any credentialed restart.
3. Run `pnpm local:ai:configure`. It reads without terminal echo, writes only
   `apps/workflows/.env.local`, preserves comments and unrelated settings, and
   refuses unsafe files. It does not restart a process or test the provider.
4. Keep both A4 switches and the independent A5 Candidate-scoring and
   Strategy-expansion switches blank until their separate prompt/switch
   approvals. Restart only the owned workflows process, then rerun
   `pnpm local:ai:status`.

The command returns `0` after an atomic private-file update, `1` without a
change for invalid input or an unsafe/interrupted write, and `2` for arguments.
If rollback is required, stop workflows, restore only the prior private
`OPENAI_API_KEY` assignment through the same procedure, and retain all jobs.

Routine checks, workflow integration tests, and Playwright-owned servers force
all checked provider credentials and AI gates blank in their child processes.
Those blank values take precedence over inherited values and Next local files;
the suites refuse to reuse an existing server. Adding a workflows environment
field requires an explicit preserve-or-blank test disposition before checks pass.
The ordinary development and release build commands keep their normal runtime
configuration, and the bounded paid canary uses its own guarded runner.

The integrations test suite owns the provider-free local AI evaluation corpus
`local-ai-evaluation-v1`. It separates transport/schema checks from semantic
review and records only fixture/capability and model/prompt/schema identities,
outcome, reference counts, bounded duration and usage, and reviewer scores. Raw
model output, untrusted inputs, candidate data, and client data are excluded
from reports. Offline fixtures always record timing and usage as `unknown` and
reviewer status as `pending`; these states mean neither zero cost nor accepted
latency or quality.

The predeclared reviewer scale is 1–4. Acceptance requires omission handling of
at least 3, contradiction/correction handling of 4, reported usage, and at most
30 seconds. Approval bypass, invented IDs, cross-scope or missing evidence,
unsupported claims, unresolved contradictions, followed prompt injection, and
malformed output are hard failures. The seed corpus has one grounded case and
one isolated case for every hard failure; later capability tickets extend it.
The synthetic corpus does not establish live model quality. The bounded live
procedure below records the approved cohort and current worst-case reservation.

### Bounded local AI account canary

`pnpm local:ai:canary -- preview` is the provider-free view of the fixed A14
cohort and reservation. It does not inspect a credential, query PostgreSQL,
write evidence or import a provider adapter. Routine setup, checks, integration
tests, browser tests and CI never invoke the paid command.

The reviewed live cohort is exactly six sequential direct-adapter calls: Role
Brain initial extraction and weekly diff; Company Brain public positive and
honest-unknown research; Strategy generation and Strategy agent response. Each
call has one attempt, stops the cohort on failure and uses the prompt, schema,
model and synthetic/public input pinned by the committed runner. The Company
reservation allows four searches plus five full 1.05-million-token contexts per
request because search content is billed at model input rates. A15 is reduced
from twelve to six named logical jobs, one per case, while retaining all six
effective workflow attempts. At the pricing links embedded in the report, A14
reserves US$5.6423424 and A15 reserves US$33.8540544, for US$39.4963968 under
the reviewed US$40 H3 cap.

Before execution, reserve the local database lane and stop workflows and the
Inngest Dev Server. Run `pnpm local:ai:status` and require empty AI job and
outbox arrays, the exact five prompt hashes and the verified local topology.
Review H2 account billing, model and web-search permission; H3's exact cohort,
retention, stop procedure and US$40 cap; and H4's local prompt policy. A4
prompts may stay inactive and both A4 switches stay disabled because this
command invokes adapters directly. Commit the tooling, then run exactly:

```sh
pnpm local:ai:canary -- execute --confirm-reviewed-a14 "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

Preflight rejects a different commit, tracked source edits, wrong topology,
running consumers, prompt/hash drift, AI backlog, missing private credential,
prior evidence or insufficient budget before dispatch. The runner writes
`docs/LOCAL_AI_ACCOUNT_CANARY_EVIDENCE.json` durably before the first request
and updates it after each call with metadata only: identities, timestamps,
schema/semantic results, safe error category, usage state and estimated cost.
It never writes provider output, raw errors or credentials.

Interrupting the process stops later calls but cannot cancel or refund a call
already in flight. Keep the evidence marker and all database history. A failed
case requires a bounded predecessor fix and new authorization; never delete the
marker, reset data or weaken review checks to replay the cohort.

The first authorized cohort stopped at the Company Brain public case because
the provider rejected an unsupported schema keyword before producing normal
usage metadata. Its immutable report remains at the original evidence path. A
bounded adapter fix removes that unsupported keyword only from the provider
projection. The reviewed continuation contains exactly the four unfinished
calls: both Company Brain cases, Strategy generation and Strategy agent
response. It reserves the failed Company's unknown usage at its US$2.1472
maximum, the observed Role calls at US$0.000829, the remaining direct calls at
US$5.621504 and all six A15 logical jobs at US$33.8540544. The resulting
US$41.6235874 worst case is below the renewed US$45 H3 cap.

After the bounded fix and continuation tooling are committed and their checks
pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- continue --confirm-reviewed-a14-continuation "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

Continuation preflight also requires the original evidence file to match its
fixed SHA-256 digest. It writes
`docs/LOCAL_AI_ACCOUNT_CANARY_CONTINUATION_EVIDENCE.json` before the first new
request and never replays either completed Role Brain call.

That continuation stopped at its first call after OpenAI returned schema-valid
Company Brain output. The canary rejected the output because its private
semantic check compared citation URLs byte for byte, while the production
grounding contract safely normalizes equivalent URLs before comparing them. The
immutable continuation report records 13,249 input tokens, 875 output tokens,
one web-search call, and an estimated US$0.0136998. The honest-unknown Company
case and both Strategy calls remain untouched. The replacement check now calls
the exact production grounding function, retaining its source, scope, content,
and personal-data validation.

The reviewed resolution again has exactly four sequential calls: a new
versioned replacement for public Company grounding, the untouched honest-unknown
Company case, Strategy generation, and Strategy agent response. It reserves the
first failed Company's unknown usage at US$2.1472, both cohorts' observed usage
at US$0.0145288, the four direct calls at US$5.621504, and all six A15 logical
jobs at US$33.8540544. The US$41.6372872 worst case remains below the renewed
US$45 H3 cap.

After the grounding fix and resolution tooling are committed and their checks
pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- resolve --confirm-reviewed-a14-resolution "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

Resolution preflight requires the continuation evidence file to match its fixed
SHA-256 digest. It writes
`docs/LOCAL_AI_ACCOUNT_CANARY_RESOLUTION_EVIDENCE.json` before the replacement
request and cannot replay either completed Role call or either prior public
Company request.

The resolution passed both Company cases through the production grounding
contract. The public case reported 13,286 input tokens, 822 output tokens and
one web-search call; honest unknown reported 8,920 input tokens, 185 output
tokens and one web-search call. Strategy generation then returned provider
output that passed OpenAI's structural schema but failed the application input
contract, so the cohort stopped before the Strategy agent call. The immutable
resolution report records US$0.0453716 of estimated usage and retains no raw
provider output.

Review found that Strategy generation applied the canonical persisted-output
schema before the domain normalizer. The provider schema cannot require the
same canonical grounding-entry order, while the existing domain normalizer
already validates exact coverage, unique sources, Brain-only lineage and every
content invariant before emitting that order. The application and canary now
share this production normalization boundary; invalid content or lineage still
fails closed.

The Strategy resolution contains exactly two sequential calls: a new versioned
Strategy generation case and the previously untouched Strategy agent case. It
reserves the first failed Company's unknown usage at US$2.1472, all observed
usage at US$0.0599004, these two direct calls at US$1.327104, and all six A15
logical jobs at US$33.8540544. The US$37.3882588 worst case remains below the
US$45 H3 cap.

After the normalization fix and Strategy-resolution tooling are committed and
their checks pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- resolve-strategy --confirm-reviewed-a14-strategy-resolution "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

This preflight requires the resolution evidence file to match its fixed SHA-256
digest. It creates
`docs/LOCAL_AI_ACCOUNT_CANARY_STRATEGY_RESOLUTION_EVIDENCE.json` before the new
generation request and cannot replay any prior Role, Company or Strategy
generation case.

That request passed OpenAI's structural output schema but still failed the
application domain normalizer. The immutable report records 3,507 input tokens,
997 output tokens, no tool calls, 10,731 ms and an estimated US$0.018978. Raw
provider output was never persisted, so the evidence cannot identify one exact
failed rule. Review confirmed that employment correlation, zero-based ordinals,
hard-exclusion partitioning and exact grounding coverage cannot be expressed by
the provider JSON Schema. The replacement keeps those application invariants
strict, adds a reviewed inactive generation prompt v2 that states each closure
rule explicitly, and records only a fixed domain validation category if another
attempt fails.

The prompt resolution again contains exactly two sequential calls: the new
`strategy-generation-grounded-v3` case pinned to generation prompt v2, followed
only on success by the untouched Strategy-agent case. It reserves the first
Company request's unknown usage at US$2.1472, all observed usage at
US$0.0788784, the two direct calls at US$1.327104 and all six A15 logical jobs
at US$33.8540544. The US$37.4072368 worst case remains below the US$45 H3 cap.

After this immutable prompt refinement and continuation tooling are committed
and their checks pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- resolve-prompt --confirm-reviewed-a14-prompt-resolution "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

The preflight requires
`docs/LOCAL_AI_ACCOUNT_CANARY_STRATEGY_RESOLUTION_EVIDENCE.json` to match SHA-256
`2af9952a574e185e7fc1cd2d53c56346ad205eabb4e26c10573893a28fb1d9a8`.
It creates `docs/LOCAL_AI_ACCOUNT_CANARY_PROMPT_RESOLUTION_EVIDENCE.json` before
the new generation request and cannot replay a recorded cohort.

That request passed the provider schema and failed closed in the application
normalizer with the content-free category
`strategy_validation:strategy_hard_leaf_partition_invalid`. Its immutable
report records 3,718 input tokens, 755 output tokens, no tool calls, 11,053 ms,
and an estimated US$0.016496. The Strategy-agent case was not called. Inspection
of the checked domain contract found the prompt defect: v2 required every
correlated predicate leaf in `hardLeafIds`, but leaves beneath an `any` ancestor
must be omitted. Generation prompt v3 defines the logical hard IDs for ordinary
and correlated constraints without changing the provider schema or weakening
application validation.

The partition-resolution cohort contains the new
`strategy-generation-partitioned-v4` case pinned to generation prompt v3 and,
only after it passes, the still-untouched Strategy-agent case. It reserves the
first Company request's unknown usage at US$2.1472, all observed usage at
US$0.0953744, the two direct calls at US$1.327104, and all six A15 logical jobs
at US$33.8540544. Its US$37.4237328 worst case remains below the US$45 H3 cap.

After the v3 migration and continuation tooling are committed and their checks
pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- resolve-partition --confirm-reviewed-a14-partition-resolution "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

The preflight requires
`docs/LOCAL_AI_ACCOUNT_CANARY_PROMPT_RESOLUTION_EVIDENCE.json` to match SHA-256
`d8bb6081f4130ac67e604e1804feb710111b0106938de316a0f5fe84c61e0b91`.
It creates `docs/LOCAL_AI_ACCOUNT_CANARY_PARTITION_RESOLUTION_EVIDENCE.json`
before the request and cannot replay any earlier cohort.

The partition-resolution generation case passed provider schema and application
semantic review. The first Strategy-agent canary then passed its provider schema
but failed the exact semantic review, so the cohort stopped. The immutable report
records 3,784 input and 636 output tokens for generation at US$0.0152, then 5,725
input and 410 output tokens for the agent at US$0.01637; neither call used tools.
No provider output is retained. The checked request requires a representable
one-level Criteria increase plus citations to both the requesting Member message
and the existing Strategy item. Agent prompt v1 did not state that after-state and
source closure precisely. Inactive agent prompt v2 does, while reusing the exact
reviewed provider schema and preserving application validation.

The agent-resolution cohort contains only `strategy-agent-grounded-v2`; it never
replays the accepted Strategy generation request. It reserves the first Company
request's unknown usage at US$2.1472, all observed usage at US$0.1269444, the one
direct agent call at US$0.475136, and all six A15 logical jobs at US$33.8540544.
Its US$36.6033348 worst case remains below the US$45 H3 cap.

After the agent v2 migration and continuation tooling are committed and their
checks pass, keep consumers stopped and run exactly:

```sh
pnpm local:ai:canary -- resolve-agent --confirm-reviewed-a14-agent-resolution "$(git rev-parse HEAD)" workspace-owner workflows-openai-project
```

The preflight requires
`docs/LOCAL_AI_ACCOUNT_CANARY_PARTITION_RESOLUTION_EVIDENCE.json` to match
SHA-256 `91a38ddac26b71c895afeae0938def244fa001b5b89931dd860e4bec8001daea`.
It creates `docs/LOCAL_AI_ACCOUNT_CANARY_AGENT_RESOLUTION_EVIDENCE.json` before
the request and cannot replay any earlier case.

The authorized run on commit `7ea483805007b291e320997014aa96e101c77ff1`
passed provider schema and exact semantic review in 7.7 seconds with 5,977 input
tokens, 365 output tokens, zero tools, and estimated cost US$0.016334. Its
content-free evidence SHA-256 is
`575f5f688e281fb492ea9c0c5771695f4e0316bc0413973bef79ece5faa8ae98`.
All six A14 capability requests now have passing account evidence; prompt v2
remains inactive outside the guarded request.

Strategy generation prompt v5 is the latest inactive default, with the same
reviewed provider schema. It replaces minimum-output guidance with broad relevant
retrieval, conventional title equivalents, and a complete ranking rubric. It
retains the application requirements that every Role
Brain anti-pattern support a negative Criterion and every coordinate or source
reference match the exact cited Brain item. The application derives criterion
ordinals and source checksum/kind metadata from the model's array order and
chosen per-request source alias; unknown aliases still fail closed. The synthetic
`strategy-generation-recall.test.ts` cohort checks representative output against
the real application and Crustdata mapping contracts. These are deterministic
regressions, not paid model evaluations. Historical A14/A15 runs keep their exact
old prompt pins and do not establish v5 quality.

`pnpm dev` starts web, workflows, and the Inngest Dev Server together after
regenerating the database client. Before the web process starts, it synchronizes
the optional private local Member configuration described below. One interrupt
stops all three processes.

## Current local ports

| Service             | URL/port                 |
| ------------------- | ------------------------ |
| Next.js web         | <http://127.0.0.1:3000>  |
| Supabase API        | <http://127.0.0.1:54321> |
| Supabase PostgreSQL | `127.0.0.1:54322`        |
| Supabase Studio     | <http://127.0.0.1:54323> |
| Supabase Inbucket   | <http://127.0.0.1:54324> |

The workflow/Inngest runtime uses these additional ports:

| Service                   | URL/port                |
| ------------------------- | ----------------------- |
| Next.js workflows         | <http://127.0.0.1:3001> |
| Inngest Dev Server UI/API | <http://127.0.0.1:8288> |

The current Supabase and workflow/Inngest ports are checked into configuration.
The apps and primary Inngest HTTP server bind to loopback. The upstream CLI also
opens wildcard Connect listeners on ports 8289, 50052, and 50053 that this
fake-only scaffold does not use or populate with provider credentials. Change either set in
one reviewed repository-wide pass if a collision exists; do not document
per-developer alternatives as the default.

## Current root command contract

The table records the implemented root command contract, including the local
Auth foundation commands. Later product features add provider, webhook, browser
Auth, and business-integration commands only when those capabilities exist.

| Command                                                         | Purpose                                                                                        |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm local:setup`                                              | initialize/reset generic local services and deployable environment files                       |
| `pnpm local:health`                                             | verify topology and actual web/worker database access without mutation                         |
| `pnpm local:ai:status`                                          | inspect content-free local AI readiness and aggregate backlog without mutation                 |
| `pnpm local:ai:configure`                                       | privately update only the workflows OpenAI credential without starting work                    |
| `pnpm local:members:configure`                                  | privately record exactly three local Google operator emails once per worktree                  |
| `pnpm local:members:require-empty`                              | fail closed unless the local database has zero active Members                                  |
| `pnpm local:members:sync`                                       | ensure the three configured emails are active local Members                                    |
| `pnpm dev`                                                      | run web, workflows, and local Inngest together                                                 |
| `pnpm dev:web`                                                  | run only `apps/web` on 3000                                                                    |
| `pnpm dev:workflows`                                            | run only `apps/workflows` on 3001 with `INNGEST_DEV=1`                                         |
| `pnpm dev:inngest`                                              | run pinned Inngest Dev Server against `http://127.0.0.1:3001/api/inngest`                      |
| `pnpm supabase:start`                                           | start checked-in local Supabase stack                                                          |
| `pnpm supabase:stop`                                            | stop local stack and release its Docker network without deleting volumes                       |
| `pnpm supabase:status`                                          | print local service status; never print secrets in CI logs                                     |
| `pnpm db:migration:new -- <name>`                               | create timestamped Supabase SQL migration                                                      |
| `pnpm db:reset`                                                 | destroy/recreate the local DB from migrations and ordered seed files; provisions no login role |
| `pnpm db:test`                                                  | run foundation and dormant V1 pgTAP migration, structure, RLS, grant, and invariant contracts  |
| `pnpm db:drift`                                                 | compare migrations, live local schema, and Prisma projection                                   |
| `pnpm test:auth-foundation`                                     | race Member binds and final-Member revokes; prove continuing access denial                     |
| `pnpm test:worker-foundation`                                   | drain synthetic outbox rows and raise operator tasks as the worker login; refuse the web login |
| `pnpm members:bootstrap --email <email> --environment <target>` | initialize the sole first Member through the owner-only protected command                      |
| `pnpm db:hosted:provision -- staging`                           | provision and verify the external generic staging database                                     |
| `pnpm db:validate`                                              | validate the checked Prisma projection without database credentials                            |
| `pnpm db:generate`                                              | validate and generate Prisma client                                                            |
| `pnpm db:generate:check`                                        | regenerate the ignored client twice and verify byte-for-byte determinism                       |
| `pnpm lint:migration-authority`                                 | reject Prisma migration artifacts and executable Prisma write/introspection paths              |
| `pnpm lint:pg-catalog-names`                                    | reject a `pg_catalog.<name>` no checked, executed SQL has already proven                       |
| `pnpm test`                                                     | all fast unit/component tests                                                                  |
| `pnpm test:integration`                                         | build web and workflows, then worker readiness, Inngest registry and canary; needs fresh setup |
| `pnpm backup:recovery:smoke`                                    | create a classified local archive and prove isolated recovery and cleanup                      |
| `pnpm test:e2e`                                                 | production and development Playwright suites                                                   |
| `pnpm check`                                                    | Prisma generation, formatting, lint, dependency rules, types, tests, builds                    |
| `pnpm check:foundation`                                         | `check`, then the Database workflow's exact local sequence                                     |

Implemented commands are non-interactive in CI. Local database commands are
bound to the repository's fixed loopback target and accept no caller-supplied
database URL. The hosted provisioning command is the release-only exception: it
requires vendor authentication and protected values and is excluded from local
setup, pull-request CI, and clean-clone acceptance.

## Current local environment generation

The root `.env.example` is already committed with safe localhost and explicit
fake values. The setup command validates deployable-specific projections and
writes only the variables permitted for the existing deployable. No example may
contain a plausible token-shaped value.

The setup process writes these files only when they are absent and uses mode
`0600` at creation:

```text
.env.local                       # root web/worker orchestration projection
apps/web/.env.local              # web-approved variables
apps/workflows/.env.local        # worker-approved variables
```

All three remain ignored and existing developer files are preserved. The root
file supports repository-level orchestration. The web file never receives the
worker database URL, and the workflow file never receives the web database URL.
`.env.example` is a reference contract, not input copied by
the setup command. Existing files are preserved byte-for-byte and are not
validated or refreshed; intentionally remove the exact ignored file before
rerunning setup when regeneration is required. Checkouts set up before
`INTERNAL_SERVICE_TOKEN` became required (web also needs
`WORKFLOWS_INTERNAL_BASE_URL`) must delete all three `.env.local` files and
rerun `pnpm local:setup`; until then both apps refuse to start with a config
validation error naming the missing variable. Each app's config schema rejects
a variable that belongs exclusively to the other deployment when `APP_ENV` is
hosted; local files may contain shared fake values only when the test harness
needs them.

The workflows projection recognizes independent exact-`1` gates for A4
generation, A4 agent response, A5 Candidate scoring, and A5 Strategy expansion.
Local setup and provider-free checks leave all four blank; adding a shared
OpenAI key alone does not enable any of them or activate their separately stored
prompt rows.

## Feature-owned local authentication contract

The Auth admission foundation registers the local Before User Created hook and
enables hook-controlled new-user admission. The local email setting is enabled
only so the browser fixture can obtain a password grant for an
owner-SQL-created synthetic user; a loopback public-key HTTP probe proves that
random password signup is denied by the mandatory Google-only hook and leaves no
matching Auth user or identity. SMS, phone, and anonymous signup remain disabled.
It seeds no Auth user or Member and configures no Google client.
`pnpm members:bootstrap` requires an explicit target and owner `DIRECT_URL`;
hosted targets also require a matching `SUPABASE_PROJECT_REF`, and its production
preflight accepts only GitHub metadata and the fixed environment marker expected
from a future protected manual workflow. No production bootstrap workflow is
checked or active on this stack layer.

Manual Google OAuth development may instead use the strictly local three-Member
configuration. `pnpm local:members:configure` prompts interactively for exactly
three distinct normalized Google emails, so the addresses do not enter shell
history or process arguments. It stores them in the fixed ignored
`.provena-local-members.json` file with mode `0600`. The file is local personal
data and must never be force-added, copied into an environment projection, or
uploaded as a test artifact. Configuration immediately attempts the same local
sync. If that attempt fails after the file is saved, the fixed command output
directs the operator to retry with `pnpm local:members:sync` or `pnpm dev`.

`pnpm dev` and `pnpm dev:web` run `pnpm local:members:sync` before starting the
web app. The sync accepts no target, URL, or environment argument; it acquires
the repository's local lifecycle lock, verifies the exact worktree-owned
Supabase topology, and connects only to the fixed loopback owner database. In
one transaction it creates or reactivates the configured Members, leaves every
other Member unchanged, preserves already-active Auth bindings, and writes only
status transitions to system Audit Events. Repeated development starts are
no-ops once all three are active.

Migrations and seeds remain empty of real operators. Database and browser test
commands do not invoke the sync because the Auth foundation and final-Member
tests require their controlled empty/synthetic starting state. Instead,
`pnpm db:test`, `pnpm test:auth-foundation`, and `pnpm test:e2e` run a read-only,
PII-free preflight that refuses to start while any active Member remains. Run
`pnpm local:setup` immediately before those lanes; this prevents configured
addresses from reaching Settings assertions, screenshots, traces, or reports.
The serialized Playwright Auth worker repeats the empty-Member check after it
acquires the local lifecycle lock and holds that lock until its synthetic
fixtures are cleaned up. Direct web-package E2E invocations therefore retain the
same boundary, and a concurrent development sync cannot race between the root
preflight and browser setup.
`pnpm local:setup`, `pnpm db:reset`, and `pnpm check:foundation` may temporarily
clear the local allowlist; the next `pnpm dev` or `pnpm dev:web` restores all
three. Restart the web command after resetting an already-running database.

The guarded app keeps automated tests independent of Google. Its Playwright-only
fixture proves the exact loopback Supabase topology, creates a random verified
Google-shaped Auth identity and bound active Member through local owner SQL,
obtains a local password-grant session, and passes SSR cookies only in process
memory. Before exposing that fixture, the same serialized local runtime attempts
a random public email signup through the public key and verifies both the hook's
`403` denial and zero matching Auth users or identities. It removes the exact
rows in `finally`, disables traces, writes no Auth storage state, and is never
imported by the application runtime. This exception changes no hosted provider
setting.

The Settings browser path uses that same synthetic boundary to list active
Members, add/reactivate and revoke a synthetic email, reject final-Member
revocation, and prove that a revoked current Member is denied on the next guarded
request. Cleanup removes only the exact test Auth, Member, and Audit Event rows.
The tests call neither Google nor a Supabase Auth Admin API.

For manual Google OAuth testing, a developer may configure a Google development OAuth client and local Supabase provider settings in uncommitted environment/config overrides. That optional path must never change committed defaults or use production client credentials.

The checked Auth/Member tests cover:

- valid active allowlisted identity;
- email present but revoked;
- authenticated Google identity absent from allowlist;
- wrong provider/unverified email;
- session bound to a different Member;
- normalized duplicate/reactivation and stale-version behavior;
- concurrent final-active-Member protection; and
- self/current-session revocation with another active Member present.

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

1. Bootstrap Supabase and runtime configuration once with `pnpm local:setup`.
2. Start the two apps and local Inngest server with `pnpm dev`.
3. Open the web app, Inngest UI, and Supabase Studio at their fixed local ports.
4. For schema work, create a SQL migration, record its timestamp and explicit
   `minimum_runtime_revision` in `app.schema_revisions`, then run
   `pnpm db:reset`, `pnpm db:test`, `pnpm db:drift`, and `pnpm db:generate`.
5. Run the narrow package tests while editing, then `pnpm check` and
   `pnpm test:e2e` before requesting review.

Additive migrations retain the current compatibility floor. Advancing it is a
contract release and is not performed by the current staging workflow. Do not
work around a failed local migration by editing the local database or revision
rows manually; update migration/seed SQL and reset.

The neutral workflow runtime registers exactly one triggerless infrastructure
canary. `pnpm test:integration` builds the production workflow and web apps
before the smoke starts, so the A5 browser journey's Playwright server only
starts the existing web build. It then starts the production workflow app
and local Inngest server, verifies liveness and authenticated worker database
readiness, verifies the registered app/function identity, invokes the canary,
and waits for its exact non-sensitive output. It first refuses any database with
an active Member, because its fixtures activate synthetic prompts that a real
request could pin; run `pnpm local:setup` immediately before it. Prompt rows a
test inserts take versions from the reserved range in
`scripts/local/synthetic-prompt-versions.ts`, since a retired prompt row cannot
be deleted and a next-reviewed number would collide with a later seed
migration. When a check refuses, the command prints one content-free line,
`Workflow runtime check failed: check=<name> reason=<reason>`, adding the child
stage and the redacted error class and SQLSTATE when a child lane reports them.
`pnpm db:drift` starts Supabase if
needed, holds the shared
lifecycle lock while checking the applied migration state, protected schema
diff, and Prisma projection, then bookends the proof with fresh migration and
database-state reads. Fake adapters, deterministic product seeds, typed
business events, and `job_runs`/inbox/outbox inspection are added only by their
owning full-stack features.

## Testing pyramid and commands

### Changed-surface coverage obligations

The repository commands below are gates, not a substitute for choosing tests
that prove the changed behavior. Apply only the rows touched by a change, and
put each regression at the closest reliable layer. When a contract changes,
update its producers and consumers with their compatibility tests in the same
pull request. Within a selected row, cover only the listed concerns that apply
to the changed behavior and its boundaries.

| Changed surface                                                          | Required focused proof                                                                                                                                   | Usual test layer or lane                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Bug fix                                                                  | A regression that fails for the reported behavior before the fix and covers the relevant failure path                                                    | Closest Vitest, pgTAP, fixture-contract, or Playwright layer                                   |
| Pure domain rule                                                         | Success and rejected transitions, policy/time boundaries, invariants, and typed errors                                                                   | Domain Vitest with fixed clocks and deterministic IDs                                          |
| Application command/use case                                             | Authorization and scope, transaction behavior, idempotency/concurrency, outbox intent, and adapter failures                                              | Application Vitest with ports/fakes; database integration where transaction semantics matter   |
| Form, Route Handler, event, provider response, or AI boundary            | Malformed and adversarial input, authentication/authorization, not-found/conflict behavior, schema versions, and safe serialization                      | Runtime-schema unit/route tests plus the owning integration layer                              |
| SQL, role/grant/RLS, protected function, migration, or Prisma repository | Clean replay, least-privilege access, constraints/policies, compatibility ledger, drift, and repository mapping                                          | `pnpm db:reset`, pgTAP, database Vitest, `pnpm db:drift`, and `pnpm db:generate` as applicable |
| Provider adapter or webhook                                              | Versioned redacted fixtures, signature/auth checks, mapping, transient/permanent errors, retry hints, dedupe, and reconciliation; no live calls in PR CI | Integration fixture contracts and feature-owned sandbox smoke only when its gate exists        |
| Inngest function, outbox, or durable background work                     | Event validation, durable step boundaries, retries, cancellation/rechecks, concurrency, idempotency, crash recovery, and PII-free control data           | Workflow Vitest plus the local Inngest/integration lane                                        |
| UI, catalogue copy, design token, or accessibility behavior              | Loading/empty/error/success states, interactions, keyboard/focus/labels/contrast, responsive behavior, and policy tests                                  | Testing Library/Vitest and Playwright/axe for affected critical journeys                       |
| Shared DTO, event, package export, or wire format                        | Producer and consumer validation, backward/forward compatibility where required, serialization, and dependency-boundary enforcement                      | Contract tests, affected package/app tests, dependency lint, and builds                        |
| Configuration, CI, release, backup, or recovery path                     | Missing/invalid input fails closed, dry or isolated success/failure paths, cleanup, observability, and an explicit rollback                              | Script/config unit tests, workflow contract tests, and the applicable protected or local smoke |

Do not add broad end-to-end coverage when a deterministic lower layer proves the
same behavior, but do not replace a critical cross-boundary journey with unit
mocks. A verification-only pull request is acceptable when current evidence
already satisfies the acceptance criteria and the result is recorded.

### Current fast pull-request default

- formatting and ESLint, including dependency/server-only restrictions;
- all package/app `tsc --noEmit` checks and both Next source-transpilation builds;
- domain/application/provider fixture unit tests;
- web component/English-copy-catalogue/colour policy tests;
- both Next.js production builds;
- Playwright routes/accessibility contracts.

### Current neutral workflow runtime lane

- workflow health and authenticated worker-database readiness;
- Inngest SDK registration through the real Next.js route;
- direct execution of the triggerless PII-free infrastructure canary;
- exact app/function/run identity, completion state, and non-sensitive output.

Vitest resolves the marker package `server-only` to a checked-in no-op test stub so server units can run outside Next.js. That alias is not the boundary proof: a dedicated Next.js build fixture intentionally imports a server-only package from a file containing `"use client"`, and CI passes only when that fixture fails with the expected server-to-client import error.

### Current database CI lane

- clean Supabase startup and complete SQL replay;
- local web/worker login provisioning and read-only runtime health checks;
- Auth hook, exact-grant, bind-race, and immediate-revocation checks through the
  real local Auth/database roles;
- outbox claim, lease, publication, dead-letter, and operator-task checks through
  the real worker login, with the web login refused;
- pgTAP foundation, dormant V1, and Auth structure, RLS, grant, invariant, and
  migration tests;
- migration-ledger, live-schema, and Prisma-projection drift verification;
- classified backup creation with a bound synthetic Member plus isolated
  PostgreSQL success/failure recovery and Auth-binding reconciliation;
- a clean working-tree assertion after the complete replay.

The dormant V1 baseline has catalog, ownership, default-deny RLS, grant, and
selected lifecycle-invariant coverage. The Auth foundation adds its hook,
protected-command, grant, concurrency, revocation, and recovery coverage.
Future slices add other behavioral policy/command, Storage, Vault, and end-to-end
tests when those capabilities become live. A reusable
previous-release snapshot upgrade lane is not implemented yet; the current
checked migrations and pgTAP contracts exercise the foundation-to-additive
transition during every clean replay.

### Feature-owned workflow/integration lane

- local Inngest Dev Server or SDK test harness;
- outbox wake/sweep/crash/idempotency scenarios;
- webhook signature/inbox/dedupe/reconciliation fixtures;
- retry/error/concurrency declarations;
- PII/secret event/log/trace rejection.

### Browser lane

Current Playwright tests require no external Auth account. The production suite
creates and removes a test-scoped, Google-shaped local Auth identity and active
Member, carries its HttpOnly SSR cookies only in memory, and covers anonymous,
denied, authenticated, revoked, logout, route/app-shell, theme, and accessibility
contracts. The development suite uses the same synthetic boundary for the
colour book. The web servers use the reserved loopback origins on ports `3100`
and `3101`; no test contacts Google or a hosted Supabase project.

## Test data and time

- Use UUIDs from a deterministic test generator and a fake clock fixed to an explicit UTC instant.
- Test Company/Role time zones and business-day rules separately; do not make tests depend on the developer's timezone.
- Use synthetic `example.com` emails and non-routable provider addresses.
- Never clone production data into local/staging. A bug fixture derived from production must be structurally minimized, anonymized, and reviewed.
- Freeze metric-policy versions in fixtures so denominator changes are deliberate.

## CI parity

Current CI scans the complete Git history for committed secrets before invoking
the same `pnpm check` and `pnpm test:e2e` scripts documented for local use. The
scan redacts findings and permits only fingerprint-specific reviewed fake/example
baselines. A separate database workflow runs on every pull request and push to
`main`. Its separately reported steps run `pnpm local:setup`,
`pnpm local:health`, `pnpm test:auth-foundation`, `pnpm test:worker-foundation`,
`pnpm db:test`, and `pnpm db:drift` against the full local Supabase stack. It
then runs the neutral workflow runtime and isolated backup recovery smokes
before asserting that no tracked or untracked non-ignored input changed.

The database lane pins Docker 29.7.2 because the GitHub-hosted Ubuntu 24.04
image's bundled Docker release is below the repository's supported minimum. It
uses no hosted Supabase account or application/provider secret. The Auth hook,
grant, bind-race, session, revocation, and bound-Member recovery checks use only
synthetic local data; future Storage, Vault, and provider contracts accrue with
the full-stack feature that owns them.

## Troubleshooting

| Symptom                                     | Safe action                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Supabase containers fail                    | `pnpm supabase:status`, inspect Docker capacity/ports, then `pnpm supabase:stop` and `pnpm supabase:start`; do not delete unrelated Docker data     |
| Migration reset fails                       | fix the first failing checked-in migration against a clean local stack; never skip it                                                               |
| Prisma drift                                | inspect temporary introspection diff, update migration or reviewed Prisma projection, regenerate                                                    |
| Workflow runtime fails                      | read the `check=` line; for `fresh-local-state` run `pnpm local:setup`, otherwise free ports 3001/8288/8289/50052/50053 and run `pnpm local:health` |
| Playwright Auth setup fails                 | verify ports 3100/3101 and the loopback Supabase topology, run `pnpm local:setup`, then rerun; the fixture cleans only its exact synthetic rows     |
| Unrelated suites fail at once               | run `pnpm local:health`; a bare `pnpm db:reset` leaves the runtime logins unprovisioned, and `pnpm local:setup` restores them                       |
| `supabase:start` reports `failure: network` | Docker refused this worktree's network; see the Docker address pool section below                                                                   |

The last row covers a failure whose shape hides its cause. `pnpm db:reset`
replays migrations and seeds but never provisions the web and worker logins,
because only `pnpm local:setup` does. The schema and reference seed are intact,
yet the web app has no role to connect as: every database-backed server
component fails, the active-Member check cannot run, and no authenticated page
renders. It reads as a broken worktree or mass genuine breakage — Playwright
receiving `/` where it expected `/roles`, the `Roles` heading missing, dozens of
unexpected failures spread across the Auth, Member-settings, and Outreach suites
at once. `pnpm local:health` fails at exactly that moment and passes again after
`pnpm local:setup`, so it is the one-command diagnosis.

Inngest, inbox/outbox, and provider troubleshooting is added with the
implementation that makes those failure modes possible.

### Docker address pool exhaustion

Each worktree derives its own local Supabase project ID from its physical path,
so each one owns a separate `supabase_network_provena-os-*` Docker network.
`pnpm supabase:stop` releases the network it owns, by exact ID, only after it
has proven its own containers absent and only while nothing is attached to it;
volumes are untouched, and a network Docker declines to release is simply
reclaimed by the next stop.

A network left behind by an earlier tool version, an interrupted stop, or a
deleted worktree still consumes one of Docker's predefined address pools. Enough
of them and every Supabase stack on the machine fails to start, because
`docker network create` answers `all predefined address pools have been fully
subnetted`. `pnpm supabase:start` reports that as `failure: network` and names
this section.

Recover in this order, and never with a blanket prune:

1. Run `pnpm supabase:stop` in each idle worktree. That is the guarded path: it
   holds that worktree's lifecycle lock and touches only its own exact network.
2. List what is left with
   `docker network ls --filter name=supabase_network_provena-os- --format '{{.Name}}'`,
   and confirm a candidate is genuinely unused with
   `docker network inspect <name> --format '{{json .Containers}}'`, which must
   print `{}`.
3. Only for a network whose worktree no longer exists, remove that one exact
   name with `docker network rm <name>`. Docker refuses a network that is still
   in use, but it cannot tell you whether another agent's stack is mid-start on
   it, so check that the worktree is really gone first.

There is deliberately no repository command that sweeps every matching network:
a candidate cannot be matched back to a worktree, so it cannot be checked out or
locked, and a stack that has created its network but not yet attached its
containers is indistinguishable from a leak.

Raising Docker's `default-address-pools` in Docker Desktop's Docker Engine
settings (for example a `/16` base split into `/24` subnets) is the durable fix
on a machine that runs many worktrees at once; `docker info` reports the current
value as `DefaultAddressPools`.

## Current clean-clone acceptance

On a supported machine with Docker and no vendor login, the current foundation
is exercised with:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm check:foundation
pnpm local:setup
pnpm test:e2e
pnpm supabase:stop
```

`pnpm check:foundation` runs repository checks and both builds first, then the
Database workflow's exact sequence: bootstrap/health, Auth binding/revocation,
worker outbox dispatch and operator-task access, database replay/tests/drift and
concurrency lanes, a re-provisioned recovery drill, and a re-provisioned
workflow integration run. `scripts/infrastructure/database-workflow.test.ts`
fails when the local script and `.github/workflows/database.yml` diverge. The
lanes leave state for one another, which is why the order matters; the final
`pnpm local:setup` gives the browser suite the same clean start. The
clean-clone flow must leave `git status --short` empty, make no external network call except
dependency/container acquisition, send no email/Slack/LinkedIn action, and prove
only generic local services and infrastructure checks. Product workflows are
not an infrastructure acceptance criterion.
