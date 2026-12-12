# CI parity

Which local command mirrors which workflow job. Use it to decide what local evidence stands in for a CI job, and what only CI can prove.

Contents:

- The contract test
- CI workflow (`ci.yml`)
- Database workflow (`database.yml`)
- Regression workflow (`regression.yml`)
- PR readiness workflow (`pr-readiness.yml`)
- What local runs cannot prove
- Change classification

## The contract test

`scripts/infrastructure/database-workflow.test.ts` reads `package.json` and the workflow files and asserts:

- `check:database:core` has exactly the `pnpm` steps of the Database workflow. The first step is `local:setup`. The steps before the second and third `local:setup` are `test:candidate-stage-concurrency` (which follows `test:candidate-review-concurrency --confirm-disposable-local`) and `db:drift`. The last step is `test:slack-decision-concurrency`. The fast workflow's `foundation` job does not contain `backup:recovery:smoke` or `test:integration`.
- `check:foundation` is `check` followed by the exact steps of the Regression workflow. Its first 15 steps equal the Database workflow's first 15. The rest are `local:setup`, `test:sending-observation-concurrency`, `backup:recovery:smoke`, `local:setup`, `test:integration`, `test:enrollment-control-concurrency`, `test:triage-acceptance`, `test:slack-decision-concurrency`.
- The Regression workflow has `schedule` and `workflow_dispatch` triggers. Its browser matrix runs `pnpm test:e2e:ci:production` and `pnpm test:e2e:ci:gates` independently, with `max-parallel: 2`, `fail-fast: false`, a 75-minute limit per job and lane-specific artifacts. The groups partition all eight configs exactly once; the root wrappers retain both preflights and one provider-free build each. The sequential `pnpm test:e2e:ci` entry builds once and invokes both groups.

So these sequences are contracts. A change to `package.json` scripts or to a workflow must change the other side in the same diff, and this test must pass (`pnpm test:scripts`).

## CI workflow (`.github/workflows/ci.yml`)

Runs on `pull_request`, `workflow_dispatch` and `push`.

| Job (name)                                 | Runs                                                                                                         | Local equivalent                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `changes` (Classify changes)               | `scripts/ci-classify-changes.sh`                                                                             | See "Change classification"                     |
| `secrets` (Secret scan and audit)          | gitleaks over full history, then `pnpm install --frozen-lockfile && pnpm audit`                              | None in `pnpm check`. Report as not run locally |
| `docs_format` (Prose formatting)           | `pnpm format:check`, only when the diff is prose only                                                        | `pnpm format:check`                             |
| `static` (Static checks)                   | `pnpm db:generate && pnpm db:generate:check && pnpm format:check && pnpm lint && pnpm typecheck`             | The first five steps of `pnpm check`            |
| `unit_web` (Web unit tests)                | `pnpm db:generate && pnpm --filter @provena/web test`                                                        | Part of `pnpm test`                             |
| `unit_other` (Other unit and script tests) | `pnpm db:generate && pnpm test:scripts` and every other package's tests                                      | Part of `pnpm test`                             |
| `build` (Build checks)                     | `pnpm --workspace-root build` and `build:workflows` with no runtime secrets and no `.env.local`              | `pnpm build:test`, `pnpm build:workflows:test`  |
| `browser` (Browser smoke)                  | `local:setup`, `test:e2e:install`, `build:test`, `bash scripts/ci-browser-smoke.sh production`               | A subset of `pnpm test:e2e`                     |
| `browser_gates` (Browser gate smoke)       | same setup, `bash scripts/ci-browser-smoke.sh gates`                                                         | A subset of `pnpm test:e2e`                     |
| `verify` (Verify)                          | Requires every selected lane, then waits for the exact-SHA Database workflow (`scripts/ci-wait-database.sh`) | None. Read the PR checks                        |

`pnpm check` is the local union of `static`, `unit_web`, `unit_other` and `build`. CI's build job runs `build` and `build:workflows`, not the `:test` variants, and asserts that runtime variables and `.env.local` are absent. `pnpm build:test` and `pnpm build:workflows:test` are the provider-free local stand-ins (`scripts/test/run-provider-free.ts`). A build that passes locally with a populated `.env.local` is weaker evidence than the CI job.

## Database workflow (`.github/workflows/database.yml`)

Runs on `pull_request`, `workflow_dispatch` and `push` to `main`. A new run cancels an older one for the same ref.

| Job                                | Runs                                                                                    | Local equivalent             |
| ---------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------- |
| `changes`                          | `scripts/ci-classify-changes.sh`                                                        | See "Change classification"  |
| `foundation` (Database foundation) | The steps of `check:database:core`, then fails if `git status --porcelain` is not empty | `pnpm check:database:core`   |
| `recovery` (Backup recovery smoke) | `local:setup`, then `backup:recovery:smoke`. Runs only when `run_recovery` is true      | `pnpm backup:recovery:smoke` |
| `result` (Database result)         | Requires `foundation` and `recovery` to succeed when selected and be skipped when not   | None                         |

The `foundation` job's last step needs the GitHub-owned database. Locally, `pnpm test:slack-decision-concurrency` refuses unless `CI=true` and `GITHUB_ACTIONS=true` (`packages/config/src/provider-free-test.ts`) and the arguments admit port 54322 with `--ci-owned-database`, or use the private port 55832 (`scripts/local/slack-decision-concurrency.ts`). For that lane, the Database workflow result is the only valid evidence. Never set the variables by hand.

The clean-tree check means a local lane must not leave tracked or untracked files behind. Run `git status --short` after a stateful run.

## PR readiness workflow (`.github/workflows/pr-readiness.yml`)

Runs on pull request events only. Its `readiness` job (Readiness section) checks the PR body's Readiness section against the diff. The local equivalent is `pnpm pr:readiness -- --body-file <file> --base <base>` on the body saved to a file. `pnpm check` runs the checker's tests, not the check.

## Regression workflow (`.github/workflows/regression.yml`)

Runs nightly on a schedule and on `workflow_dispatch`.

| Job                                                       | Runs                                                                                                                                 | Local equivalent                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `foundation` (Full database regression)                   | The steps after `check` in `check:foundation`, with Playwright Chromium installed before `test:integration`, then a clean-tree check | `pnpm check:foundation`                                                |
| `browser` (Full browser regression, production and gates) | Each runner: `local:setup`, `test:e2e:install`, then `pnpm test:e2e:ci:production` or `pnpm test:e2e:ci:gates`                       | `pnpm test:e2e:ci` (both groups sequentially) after `pnpm local:setup` |

`test:e2e:ci` runs `build:test` once, then the production group and gates group (`apps/web/package.json`). Production contains only `playwright.config.ts`. Gates runs publish, sending-release, Slack, Triage, Triage reply-gate-off, chat-everyone and development, in that order. `test:e2e` runs the same suite set through `@provena/web` in its existing local order.

The CI groups have separate GitHub runners and local databases. Each root group command runs the port preflight and empty-Member guard, then its own provider-free build. Suites within each group stay sequential with one Playwright worker and unchanged retries, flaky-test failures and server-start timeouts. A failed group does not cancel the other. Each uploads reports and raw results as `regression-browser-<lane>-<run_attempt>`, including on failure. Keep local runs sequential against the shared stack.

## What local runs cannot prove

- Gitleaks and `pnpm audit` (`secrets` job).
- The `test:slack-decision-concurrency` lane.
- A build in an environment with no `.env.local` and no runtime variables.
- Any database or browser check in a Claude cloud session whose hook reported no Docker, or in a Codex cloud VM whose Docker exhausted its disk (`AGENTS.md`).

Attribute such evidence to GitHub CI, with the run and job names, and mark the local row "not run". For the PR loop itself, use `repairing-ci`.

## Change classification

`scripts/ci-classify-changes.sh` sets two outputs.

- `run_code=false` only when every changed file matches `docs/<path>.md` or `README.md`. Then CI runs only `docs_format` and the Database workflow skips `foundation`. Any other file, including `AGENTS.md`, selects the full code suite. An unknown or unusable comparison also selects it.
- `run_recovery=true` when code runs and the diff touches `scripts/backup/`, backup workflows, the backup infrastructure tests, `scripts/database/provision-hosted-database.ts`, the backup config files, or `package.json`. It is also true when the comparison is unknown.

Use this to predict which jobs the PR will run before you push.
