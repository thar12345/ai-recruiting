# Command reference

Every row is derived from root `package.json` `scripts`, `AGENTS.md` and the script named in the last column. Re-read `package.json` if a row looks stale, because the expansions change.

Contents:

- Static and unit gates
- Local stack commands
- Database and schema commands
- Stateful verification lanes
- Browser and runtime lanes
- Sequences

"Destroys local data" means the command resets, restores over, or leaves behind state that changes what a later command sees. All data here is disposable local Supabase data.

## Static and unit gates

| Script                      | Expands to                                                                                                                                             | Preconditions              | Destroys local data |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- | ------------------- |
| `check`                     | `db:generate:check`, `format:check`, `lint`, `typecheck`, `test`, `build:test`, `build:workflows:test`                                                 | Frozen install; no Docker  | No                  |
| `lint`                      | `lint:code`, `lint:dependencies`, `lint:architecture`                                                                                                  | Frozen install             | No                  |
| `lint:code`                 | web lint, workflows lint, then `eslint packages "scripts/**/*.ts" --max-warnings=0`                                                                    | None                       | No                  |
| `lint:dependencies`         | `depcruise --config dependency-cruiser.config.mjs apps packages`                                                                                       | None                       | No                  |
| `lint:architecture`         | `scripts/architecture/verify-boundaries.ts`, then `lint:migration-authority`, `lint:schema-compatibility`, `lint:pg-catalog-names`, `lint:environment` | None                       | No                  |
| `lint:schema-compatibility` | `scripts/database/verify-schema-revision.ts`                                                                                                           | None                       | No                  |
| `typecheck`                 | `db:generate`, `typecheck:scripts`, then every package `typecheck`                                                                                     | None                       | No                  |
| `typecheck:scripts`         | `tsc --project tsconfig.scripts.json --noEmit`                                                                                                         | None                       | No                  |
| `test`                      | `db:generate`, `test:scripts`, then package tests with `--workspace-concurrency=1`                                                                     | None                       | No                  |
| `test:scripts`              | `tsx --test scripts/**/*.test.ts`                                                                                                                      | None                       | No                  |
| `build:test`                | `scripts/test/run-provider-free.ts build-web`                                                                                                          | None                       | No                  |
| `build:workflows:test`      | `scripts/test/run-provider-free.ts build-workflows`                                                                                                    | None                       | No                  |
| `format:check`              | `prettier . --check`                                                                                                                                   | None                       | No                  |
| `format`                    | `prettier . --write`                                                                                                                                   | Rewrites files in the tree | No (edits files)    |
| `db:generate`               | `db:validate`, then `@provena/database` `prisma:generate`                                                                                              | None                       | No                  |
| `db:generate:check`         | `scripts/database/verify-prisma-generation.ts`                                                                                                         | None                       | No                  |

`pnpm check` also runs `db:generate` through `typecheck` and `test`. It does not run Playwright, local database or workflow validation, or backup recovery (`AGENTS.md`).

Package-level commands: `pnpm --filter @provena/database test` runs the package script `prisma:generate` then `vitest run`. `pnpm --filter @provena/database typecheck` runs `prisma:generate` then `tsc --noEmit` (`packages/database/package.json`).

## Local stack commands

| Script                        | Expands to                                                                | Preconditions                        | Destroys local data                                                                                                          |
| ----------------------------- | ------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `supabase:start`              | `scripts/database/local-supabase-cli.ts start`                            | Docker                               | No                                                                                                                           |
| `supabase:stop`               | `... stop`                                                                | Docker                               | No (keeps data volumes)                                                                                                      |
| `supabase:status`             | `... status`                                                              | Docker                               | No                                                                                                                           |
| `local:setup`                 | `db:generate`, then `scripts/local/setup.ts`                              | Docker                               | Yes: starts the stack, resets from migrations and seeds, provisions web and worker logins, writes missing `.env.local` files |
| `local:health`                | `db:generate`, then `scripts/local/health.ts`                             | Running, provisioned stack           | No. Fails with `The local infrastructure health check failed.`                                                               |
| `db:reset`                    | `supabase:start`, then `... reset`                                        | Docker                               | Yes, and provisions no logins                                                                                                |
| `db:seed`                     | `supabase:start`, then `scripts/seed/seed.ts`                             | After `local:setup`                  | Adds demo rows                                                                                                               |
| `local:members:configure`     | `scripts/members/local-members.ts configure`                              | Writes `.provena-local-members.json` | No                                                                                                                           |
| `local:members:sync`          | `... sync`                                                                | Running stack                        | Activates the configured Members                                                                                             |
| `local:members:require-empty` | `... require-empty`                                                       | Running stack                        | No. Fails with `Local tests require zero active Members. Run pnpm local:setup, then retry.`                                  |
| `dev`                         | `db:generate`, then `dev:web`, `dev:workflows`, `dev:inngest` in parallel | Running stack                        | Activates Members through `dev:web`, which runs `local:members:sync` first                                                   |

`local:setup` preserves existing `.env.local` files (`scripts/local/environment.ts` `writeIfAbsent`).

## Database and schema commands

| Script             | Expands to                                                       | Preconditions                   | Destroys local data                                                            |
| ------------------ | ---------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------ |
| `db:migration:new` | `scripts/database/create-migration.ts`                           | Snake-case name                 | No (creates a file)                                                            |
| `db:validate`      | `@provena/database` `prisma:validate`                            | None                            | No                                                                             |
| `db:test`          | `supabase:start`, `local:members:require-empty`, then `... test` | Provisioned stack; zero Members | No reset by the script. Fixtures from e2e can fail it                          |
| `db:drift`         | `supabase:start`, then `scripts/database/verify-drift.ts`        | Docker                          | Not a reset. The Database workflow runs `local:setup` after it, so do the same |

`db:drift` compares the local schema with the checked migrations and the Prisma projection (`scripts/database/verify-drift.ts`).

## Stateful verification lanes

All of these change local rows. The ones with `--confirm-disposable-local` refuse to run without that flag.

| Script                                              | Needs `local:members:require-empty` | Notes                                            |
| --------------------------------------------------- | ----------------------------------- | ------------------------------------------------ |
| `test:auth-foundation`                              | Yes                                 | `scripts/local/verify-auth-member-access.ts`     |
| `test:worker-foundation`                            | No                                  | `scripts/local/verify-worker-database-access.ts` |
| `test:ai-prompt-foundation`                         | No                                  | `scripts/local/verify-ai-prompt-lifecycle.ts`    |
| `test:candidate-review-concurrency`                 | Yes                                 | Pass `--confirm-disposable-local`; reset after   |
| `test:candidate-stage-concurrency`                  | No                                  | Flags are in the script; reset after             |
| `test:staging-ready-pool-admission-concurrency`     | No                                  | Pass `--confirm-disposable-local`                |
| `test:sending-release-authority-concurrency`        | No                                  | Pass `--confirm-disposable-local`                |
| `test:sending-release-effect-admission-concurrency` | No                                  | Pass `--confirm-disposable-local`                |
| `test:local-outreach-acceptance-concurrency`        | Yes                                 |                                                  |
| `test:campaign-sequence-concurrency-foundation`     | Yes                                 |                                                  |
| `test:sending-observation-concurrency`              | No                                  | Uses `--database-port=54322`                     |
| `test:enrollment-control-concurrency`               | No                                  | Chains four verifiers on port 54322              |
| `test:triage-acceptance`                            | No                                  | Port 54322 and `--confirm-disposable-local`      |
| `test:slack-decision-concurrency`                   | No                                  | CI-only. See the gotcha in `SKILL.md`            |

The reset points inside the sequences are deliberate. Do not drop a `local:setup` between lanes (`scripts/infrastructure/database-workflow.test.ts`).

## Browser and runtime lanes

| Script                                        | Expands to                                                                            | Preconditions                                                                                                   | Destroys local data                                           |
| --------------------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `test:e2e:install`                            | `@provena/web` `test:e2e:install` (Playwright Chromium)                               | Network                                                                                                         | No                                                            |
| `test:e2e`                                    | port preflight, `local:members:require-empty`, then every `@provena/web` browser lane | `local:setup` first; ports 3001, 3102, 3120, 8288 free                                                          | Yes: fixtures leave rows and synthetic Member-owned companies |
| `test:e2e:production`, `test:e2e:development` | same preflight, one lane each                                                         | Same                                                                                                            | Yes                                                           |
| `test:e2e:ci`                                 | same preflight, one `build:test`, then production and gates groups sequentially       | Same. Full sequential equivalent of the Regression browser matrix                                               | Yes                                                           |
| `test:e2e:ci:production`, `test:e2e:ci:gates` | same preflight, one `build:test` each, then the matching web CI group                 | Same. Regression runs each on a separate runner and database; do not run concurrently on the shared local stack | Yes                                                           |
| `test:integration`                            | `build:workflows:test`, then `scripts/local/verify-workflow-runtime.ts`               | `local:setup` immediately before; zero active Members; free ports                                               | Yes: activates synthetic prompts                              |
| `backup:recovery:smoke`                       | `scripts/backup/verify-production-backup-recovery.smoke.ts`                           | Docker; run before `test:integration` and `test:e2e`, or after a reset                                          | Yes: restore clears the local web and worker logins           |

`test:integration` refuses with: `The workflow runtime smoke test runs only against freshly provisioned local state with zero active Members. Run pnpm local:setup, then retry.` (`scripts/local/verify-workflow-runtime.ts`).

## Sequences

| Script                | Steps (see `package.json` for the exact string)                                                                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `check:database:core` | `local:setup`, `local:health`, auth, worker and prompt foundations, `db:test`, candidate review, `local:setup`, admission and authority lanes, outreach and campaign lanes, `db:drift`, `local:setup`, observation, enrollment, triage, Slack decision |
| `check:foundation`    | `check`, then the same as `check:database:core` with `backup:recovery:smoke`, `local:setup` and `test:integration` inserted after the observation lane                                                                                                 |

Run `pnpm local:setup` after either sequence and before `pnpm test:e2e` (`AGENTS.md`). Both reset local data.
