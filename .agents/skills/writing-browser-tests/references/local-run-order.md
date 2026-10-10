# Local run order for browser tests

Source of truth: "Validation contract" in `AGENTS.md`, with `README.md` ("Troubleshooting") and `package.json`. If this file disagrees with them, they win.

Contents:

- Before you start
- The order
- Running one spec
- Why the order matters
- When Docker is not available
- Failure signatures

## Before you start

- Use Node `24.19.0` and pnpm `11.24.0`, and install with `pnpm install --frozen-lockfile`.
- The local Supabase, web, workflow and Inngest services use fixed ports and shared Docker state. Serialize destructive database or server-backed tests when more than one agent shares a checkout. Stop only processes you started.
- `pnpm test:e2e`, `pnpm test:e2e:production`, `pnpm test:e2e:development` and `pnpm test:e2e:ci` first run `tsx scripts/test/require-provider-free-ports.ts` (ports 3001, 3102, 3120 and 8288 must be free) and `pnpm local:members:require-empty` (zero active Members). They then call the web script.
- `local:members:require-empty` fails when your dev Members exist. `pnpm local:setup` clears them, and the next `pnpm dev` restores your three configured Members (`README.md`).

## The order

Run these in order. Skip a step only when its reason does not apply.

1. `pnpm test:e2e:install` once per machine. It installs Playwright's Chromium.
2. `pnpm local:setup`. It resets the local database and provisions the web and worker logins.
3. `pnpm db:test`, if you also need the pgTAP suites. Run it before the browser suite.
4. `pnpm backup:recovery:smoke`, only when you changed backup or recovery tooling. Run it before the browser suite, or after a reset.
5. `pnpm local:setup` again. `AGENTS.md` requires it after step 4, and after `pnpm check:database:core` or `pnpm check:foundation`. After step 3 alone it asks only that `pnpm db:test` come first; running it again is safe.
6. `pnpm test:e2e`. For a narrower run use `pnpm test:e2e:production` or `pnpm test:e2e:development`. For every suite in nightly order use `pnpm test:e2e:ci`.
7. For a story that also needs the integration suite, run `pnpm local:setup` immediately before `pnpm test:integration`. It refuses a database with any active Member.

Then report the exact commands and results (`AGENTS.md`, Work and debugging loop, step 7).

## Running one spec

The `pnpm test:e2e` wrappers chain several commands, so they are not a way to filter. To run one file or one title, work from `apps/web/` the way `scripts/ci-browser-smoke.sh` does:

- Build first: `pnpm --workspace-root run build:test`. The production, sending-release, slack, triage and gate-off suites all start `next start` on an existing build.
- Then run `pnpm exec playwright test --config=<config> e2e/<file>.spec.ts --grep '<title>'` from `apps/web/`.
- Add `--list` first to see what the selection matches. An empty selection means a wrong config or a wrong title.
- Running a config directly skips the root port preflight. The synthetic Member runtime still requires zero active Members.
- Reports land in `apps/web/playwright-report/<reportName>/` and `apps/web/test-results/<reportName>/`.

Before you hand off, run the whole suite that owns your spec at least once, not only the single title.

## Why the order matters

| Rule                                                                    | Reason, from `AGENTS.md`                                                                                                                 |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm local:setup`, not `pnpm db:reset`                                 | `db:reset` replays migrations and seeds but does not provision the web and worker logins. No authenticated page renders afterward.       |
| `pnpm db:test` before the browser suite, or reset between               | The browser fixtures leave rows that the pgTAP suites read as unexpected state.                                                          |
| `pnpm backup:recovery:smoke` before the browser suite, or after a reset | The fixtures leave companies owned by synthetic Members. The restore clears their auth identities, and the drill fails on a foreign key. |
| `pnpm local:setup` after that drill and before the browser suite        | The drill clears the local web and worker logins. The suite then fails in `findActiveMember` with `RuntimeDatabaseError`.                |
| `pnpm local:setup` after `check:database:core` or `check:foundation`    | Both reset local data and need the logins restored before browser tests.                                                                 |
| Zero active Members                                                     | The fixtures activate synthetic prompts and Members that a real request could pin.                                                       |

`pnpm check` does not include Playwright, local database or workflow validation, or backup recovery. Browser CI runs a smoke selection on every pull request and the full matrix nightly and on manual dispatch (`.github/workflows/regression.yml`).

## When Docker is not available

In a Claude Code on the web session, the checked `SessionStart` hook (`scripts/claude-cloud/session-start.sh`) installs Chromium and starts Docker Engine when it can. If the hook reported no Docker, use GitHub CI for the browser result. Do not start `dockerd` by hand, touch container marker files or point tests at a hosted database. Say plainly in the PR that browser tests ran in GitHub, not locally.

## Failure signatures

- Many unrelated tests fail at once, or Playwright lands on `/` instead of `/roles`: the logins are missing. Run `pnpm local:health`, then `pnpm local:setup`.
- `Provider-free test ports are already in use.`: a leftover process holds 3001, 3102, 3120 or 8288. Stop only a process you started.
- A `Workflow runtime check failed: check=... reason=...` line comes from `pnpm test:integration` and names the refusing check.
- `Synthetic authenticated browser setup failed.`: a fixed message from `apps/web/e2e/authenticated-test.ts`. Check the base URL origin, the local Supabase status and that the Member allowlist is empty.
- `Empty smoke selection: <label>`: a smoke title no longer matches.
