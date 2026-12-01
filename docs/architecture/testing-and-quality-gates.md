# Testing and quality gates

## Layers

| Layer                       | Location                                                                                                                                                                                                  | Command                                                                            | What it proves                                                                                                                                                                                                                                                                                                              | State needed                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Package unit tests (Vitest) | `packages/*/test/*.test.ts`                                                                                                                                                                               | `pnpm test`, `pnpm --filter @provena/<pkg> test`                                   | Domain invariants, use cases over ports, adapter parsing with injected executors, contract schemas.                                                                                                                                                                                                                         | None.                                                 |
| Shared vectors              | `packages/domain/src/company-suppression.vectors.json`, `packages/application/test/sourcing-*.vectors.json`                                                                                               | Package tests and `pnpm test:scripts`                                              | One case list runs in several places, including byte-equal in SQL.                                                                                                                                                                                                                                                          | None.                                                 |
| App tests                   | `apps/web/src/**/*.test.ts(x)` (jsdom), `apps/workflows/src/**/*.test.ts` (`@inngest/test`)                                                                                                               | `pnpm test`                                                                        | Components, actions, route handlers. Function id, retries, concurrency, triggers, terminal and failure paths.                                                                                                                                                                                                               | None.                                                 |
| Script tests (`node:test`)  | `scripts/*/*.test.ts`                                                                                                                                                                                     | `pnpm test:scripts`                                                                | Verifiers, local tooling, workflow YAML contracts, backup classification, migration parser, eval cores.                                                                                                                                                                                                                     | None.                                                 |
| Policy and inventory tests  | See below                                                                                                                                                                                                 | Inside `pnpm test` and `pnpm test:scripts`                                         | Repository-wide rules.                                                                                                                                                                                                                                                                                                      | None.                                                 |
| Static architecture gates   | `scripts/architecture/`, `dependency-cruiser.config.mjs`, `eslint.config.mjs`, `scripts/database/verify-*.ts`, `packages/config/scripts/verify-environment-access.ts`                                     | `pnpm lint`, `pnpm db:generate:check`                                              | Layer direction, public exports, migration authority, schema revision bounds, catalog names, environment access, Prisma freshness.                                                                                                                                                                                          | None.                                                 |
| Provider-free builds        | `scripts/test/run-provider-free.ts`                                                                                                                                                                       | `pnpm build:test`, `pnpm build:workflows:test`                                     | Both apps build with every provider key and gate blank. The first-name table marker is absent from web client chunks.                                                                                                                                                                                                       | None.                                                 |
| pgTAP                       | `supabase/tests/NN_*.test.sql`, `supabase/tests/fixtures/`                                                                                                                                                | `pnpm db:test`                                                                     | DDL, grants, RLS, per-role privileges, door outcomes and refusals.                                                                                                                                                                                                                                                          | Docker, local Supabase, zero active Members.          |
| Database foundation         | `scripts/local/verify-auth-member-access.ts`, `verify-worker-database-access.ts`, `verify-ai-prompt-lifecycle.ts`                                                                                         | `pnpm test:auth-foundation`, `test:worker-foundation`, `test:ai-prompt-foundation` | Real login roles: Member binding and revocation, worker doors work and the web login cannot call them, prompt lifecycle stays inside one capability.                                                                                                                                                                        | `pnpm local:setup` stack.                             |
| Concurrency verifiers       | `scripts/local/verify-*-concurrency.ts`, `scripts/local/slack-decision-concurrency.ts`                                                                                                                    | `pnpm test:*-concurrency`                                                          | Races at the database boundary serialize: replay, state conflict, revocation.                                                                                                                                                                                                                                               | Disposable stack, guard flags.                        |
| Acceptance stories          | `scripts/local/verify-triage-acceptance.ts` and `apps/workflows/testkit/verify-triage-phase*-acceptance.ts`                                                                                               | `pnpm test:triage-acceptance`                                                      | Triage stories against real SQL and worker functions.                                                                                                                                                                                                                                                                       | Disposable stack.                                     |
| Drift                       | `scripts/database/verify-drift.ts`                                                                                                                                                                        | `pnpm db:drift`                                                                    | Migrations match the live schema, and Prisma projection matches introspection.                                                                                                                                                                                                                                              | Docker.                                               |
| Workflow integration        | `scripts/local/verify-workflow-runtime.ts`, `apps/workflows/testkit/verify-*-integration.ts`, `scripts/client-connect/verify-simulated-assistant-integration.ts`                                          | `pnpm test:integration`                                                            | The production workflows build serves the exact function registry to the Dev Server. Canary, outbox dispatch, provider reconcile and per-capability journeys run for real. The simulated client assistant signs in to the connector's OAuth routes and runs its tools over HTTP against a build with the connector gate on. | `local:setup` right before, zero Members, free ports. |
| Browser (Playwright)        | `apps/web/e2e/*.spec.ts`, `apps/web/playwright*.config.ts`                                                                                                                                                | `pnpm test:e2e`, `pnpm test:e2e:ci`                                                | User journeys, gate-on and gate-off server states, axe checks.                                                                                                                                                                                                                                                              | `local:setup`, zero Members, Chromium, free ports.    |
| Backup recovery smoke       | `scripts/backup/verify-production-backup-recovery.smoke.ts`                                                                                                                                               | `pnpm backup:recovery:smoke`                                                       | Backup login, dump, restore into an isolated database, row counts.                                                                                                                                                                                                                                                          | Fresh `local:setup` stack.                            |
| Provider-free AI evals      | `packages/integrations/test/*-evaluation.test.ts`, `scripts/local/agent-chat-evaluation.test.ts`, `scripts/local/fit-judge-evaluation.test.ts`, `scripts/local/move-read-evaluation.test.ts` and fixtures | `pnpm --filter @provena/integrations test`, `pnpm test:scripts`                    | Recorded model output replays and scores with no key.                                                                                                                                                                                                                                                                       | None.                                                 |
| Live canaries               | `scripts/local/{ai-account,sourcing}-canary*.ts`, `scripts/local/exa-spend-ledger.ts`, `scripts/local/canary-evidence/LOCAL_*_EVIDENCE.json`                                                              | `pnpm local:ai:canary`, `local:sourcing:canary`                                    | Real account, pipeline and model behavior with spending caps and chained evidence.                                                                                                                                                                                                                                          | Real keys, explicit approval. Never in CI.            |

## Testkit

`packages/testkit` exports `.` and `./crust-capability-discovery-fake`
(`packages/testkit/package.json`).

- One fake per port, in `*-fakes.ts` files: sourcing, triage, Company Brain,
  campaign copy, outbox (`InMemoryOutbox`, `RecordingEventPublisher`,
  `RecordingOperatorAlerts`), provisioning, sending, webhooks and contact
  enrichment. A fake imports a pure contract subpath so it uses the real parser.
- Agent tools: `FakeAgentToolPorts` and `agentToolContext` in
  `packages/testkit/src/agent-tool-fakes.ts` implement `AgentToolPorts` over
  synthetic Members, Companies and Roles, and over the sourcing runs, results,
  profiles and Brain text in `packages/testkit/src/agent-sourcing-fakes.ts`. A
  per-method scenario forces `actor_forbidden`, `not_found` or a throw, and
  `calls` records every port that ran. The tool tests live in `packages/testkit/test/agent-tools.test.ts` because
  `agent-tools` cannot depend on the testkit.
- Agent model and evals: `FakeAgentModel` in
  `packages/testkit/src/agent-model-fake.ts` plays scripted steps and
  `FakeAgentTurnStore` in `agent-turn-store-fake.ts` stands in for the runner's
  doors. `agentModelScenarios` in `agent-model-scenarios.ts` names whole turns.
  `runAgentEvalTurn` and `scoreAgentEvalCase` in `agent-chat-eval.ts` run one
  turn of the real runner and toolbox around any model port and score it against
  a data-only expectation.
- Client context corpus: `clientContextSyncCorpus` in
  `packages/testkit/src/client-context-fixtures.ts` is one synthetic Company with
  two Roles, the items a client's assistant would find for them, and two connections
  with different allowed sources.
  Each item records which connection sends it and what intake answers. Four
  adversarial items (a planted instruction, a mention of age and gender, a source
  the connection does not allow, a near-duplicate) record their outcome and what the
  builds must do with them. It reuses the segments of `companyBrainCorpus` and
  `roleBrainCorpus` word for word. It holds no email address, link, ISO date or long
  digit run, which `packages/testkit/test/client-context-sync-corpus.test.ts` proves
  with the domain's free-text detectors.
- Clock: `TestClock` and `testUuid` in `packages/testkit/src/clock.ts`. Leases,
  backoff and outbox jitter depend on time and row UUIDs.
- Personal-data canary: `packages/testkit/src/personal-data-canary.ts` holds
  synthetic emails, phones, LinkedIn URLs, bodies and credentials.
  `assertNoPersonalData` runs the domain's event allowlist and free-text detectors
  and names path and kind, never the value.
  `packages/testkit/test/personal-data-canary.test.ts` holds the positive
  controls that make it fail on injected data, and the chat route test reads the
  lines the real logger factory writes
  (`apps/web/src/app/api/chat/turns/handler.test.ts`).
- Conformance: `packages/testkit/src/provider-effect-conformance.ts` defines
  scenarios without a runner, so the in-memory fake and the worker database adapter
  answer the same questions. `src/sending-sync-cases.ts` is shared the same way.
- Production code cannot import it. ESLint `no-restricted-imports`,
  dependency-cruiser rules `web-does-not-import-testkit` and
  `workflows-does-not-import-testkit`, and
  `scripts/architecture/verify-boundaries.ts` enforce this. Apps list it only as a
  dev dependency. `apps/workflows/testkit/` sits outside `src/` for integration
  drivers.

## Provider-free principle

Builds and tests run with every provider credential and gate blank.

- `PROVIDER_FREE_TEST_ENVIRONMENT_POLICY` in
  `packages/config/src/provider-free-test.ts` classifies every workflows variable
  as `blank` or `preserve` and throws at import if one is unclassified.
  `PROVIDER_FREE_TEST_OVERRIDES` blanks provider keys, secrets and gates.
- Applied by `scripts/test/run-provider-free.ts`, every Playwright web server in
  `apps/web/playwright.shared.ts`, every child process of
  `scripts/local/verify-workflow-runtime.ts`, and the end-to-end worker fixtures.
- Enforced by `scripts/test/provider-free-environment.test.ts` (hostile values are
  blank in child processes and beat `.env.local`),
  `packages/config/test/provider-free-test.test.ts`, the
  `*-browser-contract.test.ts` files that pin each suite's gate set, and
  `pnpm lint:environment`.
- Runtime adapters fail closed. A gate without its key selects an `unavailable*`
  twin, checked by `apps/workflows/src/app/api/inngest/route.test.ts`.
- `scripts/test/require-provider-free-ports.ts` refuses to start end-to-end when
  its ports are held.
- Web-only gates such as `TRIAGE_INBOX_ENABLED` are not in the policy. Each
  Playwright config pins them.

## Policy and inventory tests

- `apps/web/src/lib/auth/route-authorization-policy.test.ts`: route and
  `"use server"` inventories and the `requireMember` rule.
- `apps/web/src/test/policies/colour-policy.test.ts` and
  `localized-copy-policy.test.ts`: tokens only, no raw copy.
- `apps/web/src/i18n/catalog-usage.test.ts` and `catalogs.test.ts`: catalog use.
- `apps/web/src/features/*/*-browser-contract.test.ts`: suite gates and ports.
- `apps/workflows/src/app/api/inngest/route.test.ts`: registered ids equal the ids
  the deploy workflows assert. The same ids are pinned in
  `scripts/infrastructure/staging-deployment-workflow.test.ts`,
  `production-deployment-workflow.test.ts` and
  `scripts/local/verify-workflow-runtime.test.ts`.
- `packages/contracts/test/outbox-events.test.ts`: event name lists.
- `scripts/backup/classification.test.ts`: every live table has one backup
  disposition.
- `scripts/database/migration-contract.test.ts`: filenames, timestamps, one outer
  transaction, tracked and no symlinks.
- `scripts/database/sourcing-chat-prompt-schema-drift.test.ts`: prompt schema
  equals contracts.

## Concurrency verifiers

Blocked-pid pattern: an owner client and two runtime clients connect. Client A
runs `begin` and a door call. Client B calls the same door. The observer polls
`pg_catalog.pg_blocking_pids` until A appears, then A commits. The test asserts the
sorted outcome pair, such as `approved,replayed`, and throws if B never blocked.
See `scripts/local/verify-candidate-review-concurrency.ts`.

Guard flags: `--confirm-disposable-local` is required by mutating lanes,
`--database-port` pins the target, and `slack-decision-concurrency.ts` accepts only
a private port or the CI-owned database inside GitHub Actions. Several lanes run
`local:members:require-empty` first.

## Simulated client assistant

`pnpm local:client-connect:simulate` (`scripts/client-connect/simulate-assistant.ts`)
stands in for the assistant of a client of Provena, for local runs, tests and demos.

1. It reads the sign-in challenge of the connector, registers a client, and
   authorizes through the connector's own routes (`/oauth/register`,
   `/oauth/authorize`, `/oauth/token`) with the MCP client SDK. Tokens stay in
   memory.
2. Pressing Allow is the one step it does another way. `scripts/client-connect/simulated-consent.ts`
   calls the application commands the consent page calls, through the web runtime's
   database login, after it verifies the local Supabase stack. It releases that
   port, and the local Supabase lock the port holds, as soon as sign-in ends, so a
   long-lived mode holds no lock.
3. It syncs `clientContextSyncCorpus` over MCP: it reads the open asks, sends each
   item for each open ask in parts of at most the chosen size, reports a result for
   each ask and reads again until nothing is open. The planning rules are in
   `scripts/client-connect/simulated-sync.ts`.

It runs once, on an interval (`--mode poll`), or when a local stand-in for the bell
fires it (`--mode fired`: `POST /fire` with a bearer token on `127.0.0.1`, with
fires during a sync collapsed into one follow-up). A guard refuses every address that
is not `http:` on `127.0.0.1`, `localhost` or `[::1]` with a port, before any request
or database call. Output is closed counts and reasons only.

`scripts/client-connect/seed-client-context-sync.ts` makes the same state through the
database doors alone. The integration check seeds one Company with it and requires
the same projected state as the Company the simulator synced. The connector's gate is closed under
the provider-free policy, so the check starts its own workflows server with
`MCP_CONNECT_ENABLED` set before the main server starts.

## Command contract

| Command                    | Runs                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`               | `db:generate:check`, `format:check`, `lint`, `typecheck`, `test` (scripts and every workspace), `build:test`, `build:workflows:test`. No Docker.                                                                                                  |
| `pnpm check:database:core` | The steps of the Database workflow `foundation` job, in order, with resets after candidate review, drift and Slack decision concurrency. It includes `check:training-export`, the seeded dry run of the training dataset export, after `db:test`. |
| `pnpm check:foundation`    | `pnpm check` plus the Regression foundation sequence, including recovery smoke and workflow integration.                                                                                                                                          |
| `pnpm lint`                | `lint:code`, `lint:dependencies`, `lint:architecture` (boundary verifier, migration authority, schema compatibility, catalog names, environment access).                                                                                          |

`scripts/infrastructure/database-workflow.test.ts` parses the `run: pnpm ...` lines
of `database.yml` and `regression.yml` and asserts they equal the `package.json`
chains. Stack-state rules: `pnpm local:setup` resets the database and provisions
the logins, a bare `pnpm db:reset` does not. Database and browser lanes need zero
active Members. The LinkedIn concurrency lanes share one reset: the stage lane
runs first because its fixture ids are fixed, the lanes whose workers claim
rows globally run next, and each lane revokes its own synthetic Members so the
next lane's guard still passes. Run `db:test` before browser suites and recovery smoke before
browser and integration suites, then `local:setup` again. Details are in the
`validating-a-change` skill.

## What an architecture change must add

| Change                       | Test-system additions                                                                                                                           | Skill                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| New migration                | pgTAP file; `schema-compatibility.ts` constants; backup classification entry; Prisma projection and drift; proven catalog names; producer check | `adding-a-migration`            |
| Contended write              | A blocked-pid verifier, a `package.json` script, both workflows and chains kept equal                                                           | `adding-a-migration`            |
| New Inngest function         | Function unit test; route test gate cases; ids in route, deploy workflow tests and runtime manifest; event lists in contracts                   | `adding-an-inngest-function`    |
| New provider                 | Adapter with injectable sender; testkit fake; sanitized fixtures; failure cases; provider-free policy entry                                     | `adding-a-provider-adapter`     |
| New web action or route      | Entry in the authorization policy test; `requireMember` recheck; catalog copy                                                                   | `adding-a-web-action-or-page`   |
| New gate or environment name | Policy entry and overrides; Playwright pins; browser-contract tests; environment inventory                                                      | `adding-a-feature-gate`         |
| New browser journey          | A spec in the right suite; optionally an exact-title smoke line                                                                                 | `writing-browser-tests`         |
| New prompt version           | Migration with hashes; drift test for sourcing chat; pgTAP pin                                                                                  | `shipping-a-prompt-version`     |
| Architecture documentation   | Update the affected pages in this directory                                                                                                     | `maintaining-architecture-docs` |

## Known gaps

- `scripts/database/verify-outbox-event-producers.ts` and
  `verify-migration-writers.ts` run in no gate.
- pgTAP file numbers repeat across files, and nothing checks uniqueness.
- `pnpm test:sending-launch-recovery` is defined in `package.json` and runs in no
  gate or workflow.
