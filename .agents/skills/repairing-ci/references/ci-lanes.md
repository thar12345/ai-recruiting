# CI and Database lanes

## Contents

- How a PR gets its checks
- CI workflow jobs
- Database workflow jobs
- PR readiness workflow
- Not blocking
- Check names

Sources: `.github/workflows/ci.yml`, `.github/workflows/database.yml`, `scripts/ci-classify-changes.sh`, `scripts/ci-wait-database.sh`, `scripts/ci-browser-smoke.sh`, and the contract test `scripts/infrastructure/ci-workflow.test.ts`. Re-read the YAML if a job looks different from this page. The YAML is the authority.

## How a PR gets its checks

Both workflows run on `pull_request`, `workflow_dispatch` and pushes to `main`. They are independent runs. `CI` ends in a `Verify` job that also waits for the `Database` run of the same SHA, same event and same PR (`scripts/ci-wait-database.sh`). `Database` ends in `Database result`.

Both start with a `Classify changes` job (`scripts/ci-classify-changes.sh`). It writes `run_code` and `run_recovery`.

- `run_code=false` only when every changed file is a Markdown file under `docs/` or `README.md`. Any other file selects code checks. That includes Markdown elsewhere, such as under `.claude/`. A missing or unusable base or head selects code checks.
- `run_recovery=true` when code checks run and either the comparison is unknown, or a changed file matches the backup patterns in the script. The patterns cover `scripts/backup/`, the `backup*` and `recovery-drills` workflow files, two backup workflow tests, `scripts/database/provision-hosted-database.ts`, three backup config files, and any `package.json`.

A selected lane must succeed. A lane that was not selected must be `skipped`. `Verify` and `Database result` fail on anything else, including a skipped lane that should have run.

Local classification, read-only: `GITHUB_EVENT_NAME=pull_request CI_BASE_SHA=<base> CI_HEAD_SHA=<head> bash scripts/ci-classify-changes.sh`.

A new push cancels in-progress runs for the same ref (`concurrency` with `cancel-in-progress`). A `cancelled` result on an older SHA is expected and irrelevant. The status script only reads the current head.

## CI workflow jobs

| Job (check name)              | Runs when                    | What it runs                                                                                                                             | Local equivalent                                                           | Typical failure                                                             |
| ----------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `Classify changes`            | always                       | `scripts/ci-classify-changes.sh`                                                                                                         | command above                                                              | Fails only if the script itself is broken. Fix the script and its test.     |
| `Secret scan and audit`       | always                       | gitleaks over full history in Docker, then `pnpm install --frozen-lockfile && pnpm audit`                                                | `pnpm audit` (gitleaks needs Docker)                                       | A secret anywhere in history, or an audited vulnerability.                  |
| `Prose formatting`            | `run_code == false`          | `pnpm format:check`                                                                                                                      | `pnpm format:check`, fix with `pnpm format`                                | Unformatted Markdown.                                                       |
| `Static checks`               | `run_code == true`           | `pnpm db:generate && pnpm db:generate:check && pnpm format:check && pnpm lint && pnpm typecheck`                                         | run each of those in order                                                 | Format, lint, architecture checks, Prisma generation, types.                |
| `Web unit tests`              | `run_code == true`           | `pnpm db:generate && pnpm --filter @provena/web test`                                                                                    | same command                                                               | A Vitest failure in `apps/web`.                                             |
| `Other unit and script tests` | `run_code == true`           | `pnpm db:generate && pnpm test:scripts && pnpm --recursive --filter '!@provena/web' --filter '!provena-os' --if-present run test`        | same command                                                               | A failure in `scripts/**/*.test.ts` or any package except web.              |
| `Build checks`                | `run_code == true`           | Refuses if runtime secret names are set, then `pnpm --workspace-root build` and `pnpm --workspace-root build:workflows` with fixture env | `pnpm build:test` and `pnpm build:workflows:test` (provider-free wrappers) | Compile error, or a build that needs a runtime value.                       |
| `Browser smoke`               | `run_code == true`           | `pnpm local:setup`, `pnpm test:e2e:install`, `pnpm build:test`, `bash scripts/ci-browser-smoke.sh production`                            | needs Docker: same commands                                                | A smoke test fails, a title no longer matches, or the bundle scan fires.    |
| `Browser gate smoke`          | `run_code == true`           | same setup, then `bash scripts/ci-browser-smoke.sh gates`                                                                                | needs Docker: same commands                                                | Same as Browser smoke, for the gate specs.                                  |
| `Verify`                      | always, after all jobs above | Step "Require every selected CI lane", then "Require exact-SHA Database workflow"                                                        | none; read the lane it names                                               | An upstream lane failed or was skipped wrongly, or the Database run failed. |

Notes on selected jobs:

- **Static checks.** `pnpm lint` is `lint:code`, `lint:dependencies` and `lint:architecture`. `lint:architecture` runs `tsx scripts/architecture/verify-boundaries.ts`, then `lint:migration-authority`, `lint:schema-compatibility`, `lint:pg-catalog-names` and `lint:environment` (see `package.json`). `pnpm typecheck` runs `db:generate`, `typecheck:scripts`, then each package's `typecheck`.
- **Unit lanes.** The two unit jobs are split so that `apps/web` tests and everything else fail separately. The `--filter '!provena-os'` excludes the root package. `ci-workflow.test.ts` asserts that filter text, so do not reword it.
- **Build checks.** The job calls `pnpm --workspace-root build` directly. The first-name table scan in `scripts/test/run-provider-free.ts` is part of `pnpm build:test`, so in CI it fires in the browser jobs, not here. Locally `pnpm check` also runs it.
- **Browser jobs.** Both have `timeout-minutes: 20`. `scripts/ci-browser-smoke.sh` lists each selection first with `--list` and exits 1 with `Empty smoke selection: <label>` if it matches no test. It runs with `--retries=0`. The `production` set has 7 selections and `gates` has 2. Each selection is one spec file plus a `--grep` of an exact test title. Both jobs upload `apps/web/playwright-report/` and `apps/web/test-results/` as `browser-smoke-<run_attempt>` and `browser-gate-smoke-<run_attempt>` (kept 14 days).
- **Verify, step one.** Needs `changes` and `secrets` to be `success`. With `run_code=true`, six lanes must be `success` and `docs_format` `skipped`. With `run_code=false`, six lanes must be `skipped` and `docs_format` `success`. Any other value of `run_code` fails.
- **Verify, step two.** `scripts/ci-wait-database.sh` takes the newest `database.yml` run for the exact SHA and event (and PR number when set). It checks every 10 seconds, up to `CI_WAIT_ATTEMPTS` times (default 120, about 20 minutes). It exits 0 only on a completed run with `success`. Otherwise it prints `Database workflow <id> completed: <conclusion>` or `No successful Database workflow completed for <sha> (<event>).` and exits 1. If step one fails, step two never runs.

## Database workflow jobs

| Job (check name)        | Runs when                   | What it runs                                                                                       | Local equivalent                            | Typical failure                                                       |
| ----------------------- | --------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------- |
| `Classify changes`      | always                      | `scripts/ci-classify-changes.sh`                                                                   | command above                               | As in CI.                                                             |
| `Database foundation`   | `run_code == true`          | The ordered sequence in the YAML, ending with "Verify repository stayed clean". 25 minute timeout. | `pnpm check:database:core` (needs Docker)   | pgTAP pin, migration, concurrency check, drift, or a dirty tree.      |
| `Backup recovery smoke` | `run_recovery == true`      | `pnpm local:setup`, then `pnpm backup:recovery:smoke`. 25 minute timeout.                          | `pnpm backup:recovery:smoke` (needs Docker) | Backup or restore tooling change, or leftover state before the drill. |
| `Database result`       | always, after the two above | Requires `foundation` success when `run_code=true`, `recovery` success when `run_recovery=true`    | none; read the lane it names                | A selected lane failed, was cancelled, or was skipped wrongly.        |

Notes:

- `pnpm check:database:core` mirrors the `foundation` sequence, including its `pnpm local:setup` resets after Candidate Review and after drift. `scripts/infrastructure/database-workflow.test.ts` pins both orderings. A step added to the YAML needs the matching change in `package.json` and that test.
- The first step of the sequence is `pnpm local:setup`. A bare `pnpm db:reset` is not equivalent (`AGENTS.md`).
- The last step runs `git status --porcelain=v1 --untracked-files=all` and fails on any output. It prints the offending paths. See `failure-classes.md`.
- `pnpm test:integration` and `pnpm backup:recovery:smoke` have order rules against `pnpm test:e2e`. They are in `AGENTS.md` ("Validation contract"). Read them before running locally.

## PR readiness workflow

`.github/workflows/pr-readiness.yml` runs on pull request events only: opened, edited, reopened, synchronize, ready for review and converted to draft. Its one job, `Readiness section`, runs `scripts/infrastructure/verify-pr-readiness.ts` on the PR body against the diff. `gh pr checks <pr-number>` lists it as `Readiness section`, and `ci-status.sh` does not read it.

- Local equivalent: save the body to a file outside the repository and run `pnpm pr:readiness -- --body-file <file> --base <base>`.
- A failure's annotations name each Readiness line that does not hold. Completing them belongs to `opening-a-pull-request`. Editing the body reruns the check; never edit the workflow or the script to pass it.
- A draft, and a PR opened before the check reached `main`, get warnings and pass. Dependabot, Renovate, GitHub revert and `production-release` PRs are not checked (`.agents/skills/opening-a-pull-request/references/readiness-section.md`).

## Not blocking

`.github/workflows/regression.yml` is the nightly (`cron: "23 6 * * *"`) and manual `Regression` workflow. Its job `Full database regression` adds the recovery smoke, the workflow runtime check and Playwright artifacts to the foundation sequence. The local equivalent is `pnpm check:foundation`. It does not run on pull requests, `ci-status.sh` does not read it, and this skill does not wait for it. Do not dispatch it.

## Check names

GitHub shows each job as `<workflow name> / <job name>`, for example `CI / Static checks` and `Database / Database result`. The names above are the YAML `name:` values. `ci-workflow.test.ts` asserts the names `Verify` and `Database result`. Which checks the repository ruleset marks as required is hosted configuration and is not recorded in the repository files. Do not assume it. The status script counts the whole workflow, which is stricter than any one check.
