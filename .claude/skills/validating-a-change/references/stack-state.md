# Stack state

What each local command does to the disposable Supabase stack, and the order that keeps it usable. Use it when a local check fails and you suspect state, not code.

Contents:

- Vocabulary
- What each command does
- Choreography by task
- The Members guard
- Concurrency and ownership
- Cloud and sandbox limits
- Reading a failure line

## Vocabulary

- Stack: the local Supabase containers owned by this worktree. `scripts/database/local-supabase-cli.ts` starts, stops and resets them.
- Runtime logins: the `provena_web_login` and `provena_worker_login` database roles that the web app and the worker connect as. They are created by `provisionRuntimeLogins` in `scripts/local/health.ts`.
- Active Member: a row in `app.members` with status `active`. Several guards need zero of them.
- Provisioned: migrations and seeds applied, runtime logins present, zero active Members, `.env.local` files present.

## What each command does

| Command                                  | Effect on state                                                                                                                                                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm local:setup`                       | Starts the stack, resets the database from checked migrations and seeds, provisions the runtime logins, verifies them, writes missing `.env.local` files. Leaves zero active Members (`scripts/local/setup.ts`).                                         |
| `pnpm db:reset`                          | Starts the stack and resets the database. Provisions no logins and writes no env files. The web app then has no role to connect as.                                                                                                                      |
| `pnpm local:health`                      | Read-only check of topology, public status, backup classification and both runtime profiles. Fails with `The local infrastructure health check failed.` (`scripts/local/health.ts`).                                                                     |
| `pnpm local:members:require-empty`       | Counts active Members and fails unless the count is `0` (`scripts/members/local-members.ts`).                                                                                                                                                            |
| `pnpm local:members:sync`                | Activates the Members configured in `.provena-local-members.json` (gitignored).                                                                                                                                                                          |
| `pnpm dev`                               | `dev:web` runs `local:members:sync` before the web app starts. Your configured Members become active again.                                                                                                                                              |
| `pnpm db:test`                           | Starts the stack if needed, requires zero active Members, then runs the pgTAP suites in `supabase/tests/`. Does not reset.                                                                                                                               |
| `pnpm db:drift`                          | Starts the stack, compares the schema with the checked migrations and the Prisma projection. The workflows run `local:setup` after it.                                                                                                                   |
| Browser fixtures (`test:e2e`)            | Create synthetic Members, companies and rows. They leave rows that pgTAP reads as unexpected state and companies owned by synthetic Members.                                                                                                             |
| Recovery drill (`backup:recovery:smoke`) | Seeds a synthetic source fixture, builds a backup, restores it into a scratch `provena_recovery_*` database, then cleans up (`scripts/backup/verify-production-backup-recovery.smoke.ts`). The restore clears local web and worker logins (`AGENTS.md`). |
| `pnpm test:integration`                  | Builds the workflows, then runs `scripts/local/verify-workflow-runtime.ts`, which activates synthetic prompts and a Role. It refuses any database with an active Member.                                                                                 |
| `pnpm supabase:stop`                     | Stops this worktree's containers and keeps the data volumes. It releases only this worktree's Docker network.                                                                                                                                            |

## Choreography by task

1. Migration SQL: `pnpm local:setup`, then `pnpm db:test`. For a quick recheck of runtime access without a reset, `pnpm local:health`.
2. Database objects or jobs: `pnpm check`, then `pnpm check:database:core`. It carries its own resets (after candidate review, after drift).
3. Workflow runtime: `pnpm local:setup`, then `pnpm test:integration` with nothing in between.
4. Browser behaviour: `pnpm local:setup`, `pnpm db:test`, `pnpm test:e2e`. If e2e ran first, run `pnpm local:setup` before `pnpm db:test`.
5. Recovery tooling: `pnpm backup:recovery:smoke` before `pnpm test:integration` and `pnpm test:e2e`, or after a reset. Run `pnpm local:setup` after it.
6. Full regression: `pnpm check:foundation`, then `pnpm local:setup`, then `pnpm test:e2e`.
7. After `pnpm dev`: `pnpm local:setup` before any guarded command.

When in doubt about the state, `pnpm local:health` tells you whether runtime access is intact. It does not tell you whether Members are active. `pnpm local:members:require-empty` does.

## The Members guard

Guarded by `pnpm local:members:require-empty`, directly or through the script: `db:test`, `test:e2e`, `test:e2e:production`, `test:e2e:development`, `test:e2e:ci`, `test:auth-foundation`, `test:candidate-review-concurrency`, `test:local-outreach-acceptance-concurrency`, `test:campaign-sequence-concurrency-foundation`. Verify against `package.json` before relying on this list.

`test:integration` has its own refusal text in `scripts/local/verify-workflow-runtime.ts`.

Exact failure text from `scripts/members/local-members.ts`:

`Local tests require zero active Members. Run pnpm local:setup, then retry.`

The fix is always `pnpm local:setup`. Do not deactivate Members by hand.

## Concurrency and ownership

- Supabase, web, workflow and Inngest services use fixed ports and shared Docker state (`AGENTS.md`). Serialize destructive database or server-backed tests when more than one agent shares a checkout.
- The e2e preflight needs ports 3001, 3102, 3120 and 8288 free (`scripts/test/require-provider-free-ports.ts`). It fails with `Provider-free test ports are already in use.`
- Stop only processes you started. Never kill a server you did not launch.
- `pnpm supabase:start` can report `failure: network` when idle worktrees hold Docker networks. Run `pnpm supabase:stop` in idle worktrees. Never run a blanket Docker prune (`scripts/database/local-supabase-cli.ts`).
- A shared system lock guards the Supabase lifecycle (`scripts/database/local-supabase-lock.ts`, lock root `.provena-os-local-supabase-locks-v1` in the home directory). A lock failure is a lifecycle failure category, not a code defect.

## Cloud and sandbox limits

- Claude cloud session: `scripts/claude-cloud/session-start.sh` installs Node, the frozen dependencies and Chromium, and starts Docker Engine. If it printed `Docker Engine is not installed; database and browser checks are unavailable here.` or `Docker Engine did not answer within 60s`, use GitHub CI for database and browser validation. Do not start `dockerd` by hand and do not touch container marker files.
- The hook sets `CI=1`. That does not satisfy the CI-only lane guard, which needs `CI=true` and `GITHUB_ACTIONS=true` (`packages/config/src/provider-free-test.ts`). Never fake those variables.
- Codex cloud: source `/workspace/.provena-tools/env.sh`, run from `/workspace/provena-os`, and run `pnpm check` with full sandbox access. A `uses one system lock` failure under the default workspace-write sandbox is the sandbox, not a regression (`scripts/database/local-supabase-lock.test.ts`). Docker there has exhausted the disk during Supabase installation, so use GitHub CI for database validation.
- A missing platform capability is a reported blocker, not permission to skip database or browser validation.

## Reading a failure line

| Line                                                                                                    | Source                                          | Meaning                                                                                             |
| ------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `The local infrastructure health check failed.`                                                         | `scripts/local/health.ts`                       | Stack down, unprovisioned, or classification drift                                                  |
| `Local infrastructure setup failed.`                                                                    | `scripts/local/setup.ts`                        | Start, reset or provisioning failed. A `Local Supabase start failure: <category>.` line precedes it |
| `Local tests require zero active Members. Run pnpm local:setup, then retry.`                            | `scripts/members/local-members.ts`              | Members are active                                                                                  |
| `Workflow runtime check failed: check=<name> reason=<reason>` (may add `stage=` and `cause=`)           | `scripts/local/workflow-runtime-diagnostics.ts` | Names the refusing check. Content-free by design                                                    |
| `Provider-free test ports are already in use.`                                                          | `scripts/test/require-provider-free-ports.ts`   | A needed port is held                                                                               |
| `Use private port 55832, or the explicitly admitted CI-owned database.`                                 | `scripts/local/slack-decision-concurrency.ts`   | CI-only lane refused outside GitHub Actions                                                         |
| `Local Supabase has an unsafe or unexpected Docker topology; run pnpm supabase:stop before continuing.` | `scripts/database/local-supabase-cli.ts`        | Stop this worktree's stack, then retry                                                              |
