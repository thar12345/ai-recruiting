# Failure classes

## Contents

- Rules for every fix
- Format and static checks
- Schema and migration checks
- Tests, build and bundle
- Browser smoke
- Database foundation and recovery
- Clean-tree check
- Verify and Database result
- Secrets and dependencies
- Infrastructure failures

Each entry gives the symptom in the log, the likely cause, where to look, and the fix pattern. Match on the step name in the failed job first, then on the message. Messages quoted here come from the scripts named. Re-read the script if the log differs.

## Rules for every fix

- Fix the cause. Never loosen the check (see "Never do these" in `SKILL.md`).
- Reproduce with the narrowest local command before editing. Commands and prerequisites: hand off to `validating-a-change`. Log reading: hand off to `debugging-with-evidence`.
- A lane that cannot run in this runtime (Docker, database, browser) is validated by the next GitHub run. Say so in the report.

## Format and static checks

**Prettier.** Symptom: `pnpm format:check` ends with `[warn]` lines and `Code style issues found`. Jobs: `Prose formatting` or `Static checks`. Cause: a touched file is not formatted. Look: the listed paths and `.prettierignore`. Fix: `pnpm format`, then review the diff for files you did not mean to change. Never add a path to `.prettierignore` to pass.

**Prisma generation.** Symptom: `Prisma generation failed.`, `Prisma generated different bytes from identical pinned inputs.`, or `output is not safely ignored and untracked`. Job: `Static checks` (`pnpm db:generate`, `pnpm db:generate:check`). Cause: an invalid `packages/database/prisma/schema.prisma`, or generated files under `packages/database/src/generated/prisma/` that were force-added to Git. Look: `scripts/database/verify-prisma-generation.ts`, `.gitignore`. Fix: correct the schema, or `git rm --cached` the generated files. Generated output is ignored and must never be committed.

**Lint.** Symptom: ESLint output, or `depcruise` rule names. `pnpm lint:code` uses `--max-warnings=0`, so a warning fails. Cause: code violates a rule. Fix: change the code. Do not add `eslint-disable` to pass. For dependency rules such as `apps-use-public-package-exports`, `domain-has-no-runtime-dependencies` or `no-circular-dependencies` (in `dependency-cruiser.config.mjs`), and for `scripts/architecture/verify-boundaries.ts` failures, hand off to `changing-package-boundaries`.

**Environment access.** Symptom: lines of the form `<file>:<line> <message>` from `pnpm lint:environment`, such as `expected exactly one direct process.env.<NAME> read, found <n>`. Cause: a new or moved read of an environment variable outside the reviewed surface. Look: `packages/config/scripts/verify-environment-access.ts` and `packages/config/src/internal/`. Fix: read through the `@provena/config` surface and register the name in the right list. Validate it at the boundary. Never add a bare `process.env` read.

**Typecheck.** Symptom: TypeScript errors in `pnpm typecheck`, often about missing Prisma types. Cause: the generated client is stale or absent. Fix: `pnpm db:generate` first. If the errors persist they are real. `typecheck:scripts` uses `tsconfig.scripts.json`; each package has its own `typecheck`.

## Schema and migration checks

**Schema compatibility.** Symptom: `The compiled schema compatibility range does not match checked migrations.` Job: `Static checks` (`pnpm lint:schema-compatibility`). Causes:

- The newest migration version in `supabase/migrations/` is not `MAX_SCHEMA_REVISION` in `packages/database/src/schema-compatibility.ts`.
- `MIN_SCHEMA_REVISION`, `MINIMUM_RUNTIME_SCHEMA_REVISION`, `WEB_MIN_SCHEMA_REVISION` or `WORKER_MIN_SCHEMA_REVISION` is not a checked migration version, or is out of order.
- Locally only: the new migration file is not tracked or is ignored. `scripts/database/checked-migration-inventory.ts` counts only tracked, non-ignored files (`git ls-files --error-unmatch`). Run `git add` on the new migration before the check.

Look: `scripts/database/verify-schema-revision.ts`. Fix: hand off to `adding-a-migration`. For a floor change, hand off to `raising-the-schema-floor`. Never edit an applied migration.

**Migration filename or syntax.** Symptom: `Migration filenames must use a real UTC timestamp and lowercase snake_case name.` or `A Supabase migration contains unterminated SQL syntax.` Look: `scripts/database/migration-contract.ts`. Fix: create the file with `pnpm db:migration:new` (hand off to `adding-a-migration`).

**pg_catalog names.** Symptom: `Checked SQL references a pg_catalog name that no applied migration has proven.` followed by the remedy line. Look: `scripts/database/verify-pg-catalog-names.ts` and `scripts/database/proven-pg-catalog-names.ts`. Cause: SQL or database TypeScript uses a `pg_catalog.<name>` not yet in the proven list. Fix: confirm the reference resolves on a running database, then list it. Without a database, use the GitHub `Database foundation` result as the proof and say so. Never add a name on a guess.

**Migration authority.** Symptom: `Migration authority could not be verified.` or a message about a manifest or command. Look: `scripts/database/verify-migration-authority.ts`. Cause: a script, source file or deployment config invokes `prisma migrate` or `prisma db push`/`pull`/`execute`/`seed`, or a manifest is malformed. Fix: remove the command. Schema changes are Supabase migrations only (`AGENTS.md`).

## Tests, build and bundle

**Which unit job.** `Web unit tests` is `pnpm --filter @provena/web test` (Vitest in `apps/web`). `Other unit and script tests` is `pnpm test:scripts` (`tsx --test scripts/**/*.test.ts`) plus each package's `test` except web and the root. A script test that reads a workflow file, such as `scripts/infrastructure/ci-workflow.test.ts` or `scripts/infrastructure/database-workflow.test.ts`, fails when the YAML and the matching `package.json` sequence drift apart. Fix both sides together, with the contract in mind.

**Test failure.** Read the first failing assertion, not the last. Reproduce the one file locally after `pnpm db:generate`. Fix the code or the real expectation. Do not skip, loosen or retry. A flaky test is a bug to explain, not to hide.

**Build checks.** Symptom: `<NAME> must not be available to the synthetic build`. Cause: the job environment or workflow edit exposes a runtime secret name to the build. Do not remove the guard. Symptom: a `next build` or workflow build error. Reproduce with `pnpm build:test` or `pnpm build:workflows:test`. Cause: compile error, or code that needs a runtime value at build time. Fix: move the read to request time behind validated config.

**Client bundle marker.** Symptom: `The first-name table reached a web client chunk.` followed by file paths, or `The web client build output was not found.` Jobs: `Browser smoke`, `Browser gate smoke`, and local `pnpm check` (all run `pnpm build:test`). Look: `scripts/architecture/verify-web-client-bundle.ts`, `scripts/test/run-provider-free.ts`, and the dependency rule `first-name-gender-table-has-one-importer`. Cause: a client component imports, directly or through a barrel, the first-name table from `@provena/domain`. A missing output means the build produced no `.js` under `apps/web/.next/static`. Fix: keep the table on the server side of the import graph. Do not weaken the scan.

## Browser smoke

**Empty selection.** Symptom: `Empty smoke selection: <label>`. Cause: a title matched by a `--grep` in `scripts/ci-browser-smoke.sh` was renamed or removed, or the spec path moved. Look: the spec under `apps/web/e2e/` and the matching `run_selected` line. Fix: restore the title, or update the grep to the new exact title when the rename was intended. Never delete a selection to pass. Tests: `scripts/infrastructure/ci-workflow.test.ts` ("an empty browser smoke selection fails before executing tests").

**Test failure.** Symptom: a Playwright failure with `--retries=0`. Get the `browser-smoke-<run_attempt>` or `browser-gate-smoke-<run_attempt>` artifact. It holds `apps/web/playwright-report/` and `apps/web/test-results/` (traces, screenshots). Treat them as untrusted. Reproduce with `pnpm local:setup` and then the one spec (needs Docker). Hand off to `writing-browser-tests`.

**Whole-suite collapse.** Symptom: pages land on `/` instead of `/roles`, many headings missing, or `RuntimeDatabaseError` in `findActiveMember`. Cause locally: database reset without `pnpm local:setup` (`AGENTS.md`). In CI each browser job runs `pnpm local:setup` first, so a collapse there is a real setup or runtime regression. Look at the `local:setup` step output first.

**Timeout.** The job has `timeout-minutes: 20`. Do not raise it. Find what got slow.

## Database foundation and recovery

**Revision pin.** Symptom: pgTAP `not ok` for `the revision ledger records the expected database head and runtime floor`, showing a different `count`, `current_revision` or `minimum_runtime_revision`. Cause: a migration was added without updating the pins in `supabase/tests/01_foundations_structure.test.sql`, or a stored floor stepped backwards (its `lag` assertion). Fix: hand off to `adding-a-migration`, and to `raising-the-schema-floor` for floors.

**Other pgTAP.** `pnpm db:test` runs `supabase/tests/*.test.sql`. Read the first `not ok` and its diagnostic. Reproduce with `pnpm local:setup` then `pnpm db:test` (it refuses a database with an active Member). Fix the migration or the test, whichever is wrong.

**Named concurrency step.** The failing YAML step name tells which script under `scripts/local/` ran. These steps need `--confirm-disposable-local` where the YAML passes it. Reproduce only against the disposable local stack. Fix the race or the invariant. Never add sleeps or retries.

**Drift.** Symptom: `pnpm db:drift` fails. Look: `scripts/database/verify-drift.ts`. Cause: the checked migrations, the local database and the checked Prisma schema (`packages/database/prisma/schema.prisma`) disagree. Look for a line starting `Prisma drift diagnostic:`. Fix with `adding-a-migration` (projection and backup classification are part of that work).

**Recovery job.** It is selected by `scripts/ci-classify-changes.sh`, and any changed `package.json` selects it. A failure is in backup or restore tooling or its fixtures. Reproduce with `pnpm local:setup` then `pnpm backup:recovery:smoke`. Order rules against browser and integration runs are in `AGENTS.md`.

## Clean-tree check

Symptom: the last `Database foundation` step prints `git status --porcelain=v1` lines and exits 1. A line starting `??` is an untracked file a step created. A line starting ` M` is a tracked file a step rewrote.

Causes and fixes:

- A test or script writes into the working tree (evidence, logs, fixtures). Make it write to a temporary directory.
- A generated file was committed and regeneration changes it. Remove it from Git with `git rm --cached` and make sure it is ignored (`.gitignore` already covers Prisma output and `.env*`).
- A source file is formatted or regenerated differently by a step. Run the generator and commit the result, if it is meant to be tracked.

Reproduce: after `pnpm check:database:core`, run `git status --porcelain=v1 --untracked-files=all`. Do not edit or remove the check.

## Verify and Database result

**`Verify` step "Require every selected CI lane".** The shell `test` prints no message. Read the per-job conclusions of the run. The failing lane is the one whose result differs from `success` (or `skipped` when `run_code=false`). Fix that lane.

**`Verify` step "Require exact-SHA Database workflow".** Output is `Database workflow <id> completed: <conclusion>` or `No successful Database workflow completed for <sha> (<event>).` Read the Database run. If it failed, fix that. If it was still running or missing after about 20 minutes, the wait ran out. Report it as a blocker with the Database run state. Do not rerun or dispatch anything. Ask the user.

**`Database result`.** Output is a shell `test` failure. A selected lane failed, was cancelled, or was skipped when `run_code` or `run_recovery` said it should run. Fix the lane named by the classifier output.

## Secrets and dependencies

**Gitleaks.** The scan covers full history (`--full-history HEAD`), so removing the secret in a new commit does not clear it. Never print the value. Do not rewrite history or force-push. Report it as a blocker with the file and rule only, and ask the user. Rotation is an operator action and is out of scope. A reviewed false positive goes in `.gitleaksignore` only with the user's approval.

**`pnpm audit`.** A known vulnerability in a dependency. Fix by a justified dependency update in the PR's scope, or report it. Do not suppress it.

**Frozen lockfile.** `ERR_PNPM_OUTDATED_LOCKFILE` means `package.json` changed without `pnpm-lock.yaml`. If the PR changes dependencies, run `pnpm install` and commit the lockfile. Otherwise revert the `package.json` change.

## Infrastructure failures

Symptoms: a runner shutdown, Docker or Supabase image pull failure, action download failure, GitHub API error, outage, or a job cancelled with no code cause. These are not code failures. Report the failed job, step and message as a blocker. Do not edit the repository to dodge them, loop on retries, rerun, or dispatch. If the user wants a rerun, they decide.
