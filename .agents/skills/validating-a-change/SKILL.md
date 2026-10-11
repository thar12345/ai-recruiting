---
name: validating-a-change
description: "Chooses and orders the local checks for a Provena OS diff, explains the local stack-state rules, and sets the evidence a hand-off must carry. Use when about to hand off, picking which checks to run, seeing many unrelated failures at once, or when a local check fails on stack state."
---

# Validating a change

Changed files: run `(git diff --name-only origin/main...HEAD; git status --short) 2>/dev/null || true` and read the output.

Rules come from `AGENTS.md` "Validation contract". Commands come from root `package.json`. Use Node `24.19.0` and pnpm `11.24.0` (`.node-version`), after `pnpm install --frozen-lockfile`.

## Quick answer

1. Any code change: `pnpm check` before handing off. It needs no Docker.
2. Docs only: `pnpm exec prettier --check <files>`, `git diff --check`, then verify every changed link, path and command.
3. Database objects or background jobs: add `pnpm check:database:core` on a disposable stack.
4. User-visible web: `pnpm local:setup`, `pnpm db:test`, `pnpm test:e2e`, then inspect states at phone and desktop widths with `testing-in-the-browser`.
5. Many unrelated failures at once: run `pnpm local:health`. If it fails, run `pnpm local:setup`.
6. Report exact commands and results. Never claim a check that did not run.
7. Architecture docs: unless the diff only touches tests, copy, styling or dependency versions, run `maintaining-architecture-docs` and carry its verdict line into the hand-off.

## Decision table

Match the changed files above to a row. Run the commands in order. Combine rows when the diff spans kinds.

| Kind of change                                                | Commands, in order                                                                                     | Needs                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| Any code change                                               | `pnpm check`                                                                                           | Frozen install only                                    |
| Docs only (`*.md`)                                            | `pnpm exec prettier --check <files>`; `git diff --check`; verify links, paths, commands, status claims | Nothing                                                |
| Migration SQL                                                 | `pnpm local:setup`; `pnpm db:test`; `pnpm local:health` to recheck without a reset                     | Docker; zero active Members                            |
| Prisma projection                                             | `pnpm db:generate`; `pnpm db:generate:check`; `pnpm db:drift`                                          | `db:drift` starts Supabase, so Docker                  |
| Schema revision or compatibility                              | `pnpm lint:schema-compatibility`                                                                       | Nothing                                                |
| Repository or adapter code                                    | `pnpm --filter @provena/database test`; `pnpm --filter @provena/database typecheck`                    | Nothing                                                |
| Scripts, verifiers, workflow contracts, backup classification | `pnpm test:scripts`                                                                                    | Nothing                                                |
| Database objects or background jobs                           | `pnpm check`; `pnpm check:database:core`                                                               | Docker; disposable stack; last lane is CI-only         |
| Full regression                                               | `pnpm check:foundation`; then `pnpm local:setup`                                                       | Docker; last lane is CI-only                           |
| Backup or recovery tooling                                    | `pnpm test:scripts`; `pnpm backup:recovery:smoke`; then `pnpm local:setup`                             | Docker; run before integration and e2e, or after reset |
| Workflow runtime                                              | `pnpm local:setup`; `pnpm test:integration` immediately after                                          | Docker; zero active Members; free ports                |
| User-visible web behaviour                                    | `pnpm check`; `pnpm local:setup`; `pnpm db:test`; `pnpm test:e2e`; inspect viewports                   | Docker; `pnpm test:e2e:install` once; free ports       |
| After `pnpm db:reset` or the recovery drill                   | `pnpm local:setup`                                                                                     | Docker                                                 |

For architecture, boundary, migration and prompt work, also follow the matching skill: `changing-package-boundaries`, `adding-a-migration`, `shipping-a-prompt-version`.

Read `references/command-reference.md` for what each script expands to and whether it destroys local data.

## Gotchas (symptom -> cause -> fix)

- Every page fails, or many unrelated tests fail at once -> a bare `pnpm db:reset` replays migrations but provisions no web or worker logins (`README.md` "Troubleshooting") -> `pnpm local:health` fails here; run `pnpm local:setup`.
- `Local tests require zero active Members. Run pnpm local:setup, then retry.` -> `local:members:require-empty` (`scripts/members/local-members.ts`) guards `db:test`, `test:e2e*`, `test:auth-foundation`, and several concurrency lanes -> run `pnpm local:setup`.
- Member guard fails after a dev session -> `pnpm dev` runs `local:members:sync`, which re-activates your configured Members -> run `pnpm local:setup` after `pnpm dev`.
- `pnpm db:test` fails on unexpected rows after e2e -> browser fixtures leave rows pgTAP reads as unexpected state -> run `db:test` before e2e, or `pnpm local:setup` between them.
- Recovery drill fails on a foreign key -> e2e fixtures left companies owned by synthetic Members, and the restore clears their auth identities -> run `pnpm local:setup`, then `pnpm backup:recovery:smoke`.
- e2e fails in `findActiveMember` with `RuntimeDatabaseError` -> the drill cleared local logins, or only `db:reset` ran -> run `pnpm local:setup`.
- `Provider-free test ports are already in use.` -> ports 3001, 3102, 3120 or 8288 are held (`scripts/test/require-provider-free-ports.ts`) -> stop only processes you started.
- `Use private port 55832, or the explicitly admitted CI-owned database.` -> `pnpm test:slack-decision-concurrency`, the last lane of `check:database:core` and `check:foundation`, runs only when `CI=true` and `GITHUB_ACTIONS=true` (`scripts/local/slack-decision-concurrency.ts`, `packages/config/src/provider-free-test.ts`) -> report every earlier lane, state that this lane is covered by the Database workflow, and never set those variables locally.
- `Workflow runtime check failed: check=... reason=...` -> `scripts/local/workflow-runtime-diagnostics.ts` names the refusing check -> fix that check, then `pnpm local:setup` and retry.
- `failure: network` from `pnpm supabase:start` -> Docker address pools are exhausted by idle worktrees -> `pnpm supabase:stop` in idle worktrees. Never run a blanket Docker prune.
- Missing-variable error at app start -> existing `.env.local` files are never overwritten -> delete the root, `apps/web` and `apps/workflows` ones, rerun `pnpm local:setup`.
- Destructive commands collide -> Supabase, web, workflow and Inngest use fixed ports and shared Docker state -> serialize them, and stop only processes you started.
- Claude cloud session, SessionStart hook said Docker is missing -> database and browser checks cannot run (`scripts/claude-cloud/session-start.sh`) -> use GitHub CI results and say so.
- Codex sandbox, `uses one system lock` fails in `pnpm check` -> the sandbox blocks the lock path (`scripts/database/local-supabase-lock.test.ts`) -> run `pnpm check` with full sandbox access.

Read `references/stack-state.md` before any command that resets, restores or starts the local stack.

## Sequences are contracts

`check:database:core` equals the Database workflow steps. `check:foundation` equals `pnpm check` plus the Regression workflow steps. `scripts/infrastructure/database-workflow.test.ts` pins both, so do not reorder or shorten them by hand. Read `references/ci-parity.md` for the mapping of local commands to workflow jobs.

## Report template

Never claim a check ran or passed when it did not. Do not hide a failure with a skipped test, looser assertion, sleep, larger timeout, swallowed error or regenerated snapshot without explaining the behaviour change.

```text
Command: pnpm db:test
Exit: 0
Summary: pgTAP suites passed after pnpm local:setup
Log: <path to saved output, or "terminal only">
Not run: pnpm test:slack-decision-concurrency (CI-only; Database workflow covers it)
```

Give one block per command, plus a "Not run" line for each skipped check and the reason. End with the `maintaining-architecture-docs` verdict line, or `Docs: not classified (tests, copy, styling or dependency versions only)`.

## Hand-offs

- A PR is open and CI is red: use `repairing-ci`.
- A check fails and the cause is not stack state: use `debugging-with-evidence`.
- Everything is green and the change is ready to land: use `finishing-a-change`.
