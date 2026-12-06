# PR title and body

Source: `.github/PULL_REQUEST_TEMPLATE.md` and `AGENTS.md` (section "Git, commits, and pull requests"). Use every section. Keep the HTML comments out of the final body or leave them in, but do not delete a section.

## Title

- Short, imperative, outcome-focused.
- No conventional-commit prefix. Write "Block sends to suppressed contacts", not "fix(outreach): ...".
- Do not put model names, ticket secrets, or personal data in it.

## Summary

Lead with the outcome and why it matters. Bullets stay scoped to this PR. Do not list every file. If the branch is a harness-assigned `claude/...` name, that is fine and needs no mention in the body.

## Validation

List exact commands and results. The template format is "`command` - result".

Counts as evidence:

- A command you ran in this work, with the real outcome: `pnpm check` and its pass or fail, a test file path with the pass count.
- A CI result for the current head, attributed to GitHub, from `bash scripts/codex/ci-status.sh PR_NUMBER`.
- A viewport inspection for UI work, stating the sizes checked.

Does not count:

- A command you expect would pass.
- A check run before later edits, unless you say which commit it covered.
- Output copied from another branch or an earlier session.

Rules:

- Write "not run" with the reason for any relevant check that was skipped. Example: Docker unavailable, so `pnpm check:database:core` is left to the Database workflow.
- Never write "passed" for something not run. If a command failed and the failure is unrelated, say so with the output summary.
- Match checks to the change per `AGENTS.md` ("Validation contract"): `pnpm check` for any code change, `pnpm test:e2e` for user-visible web behavior, `pnpm check:database:core` for database objects or background jobs, `pnpm backup:recovery:smoke` for backup tooling. For documentation-only changes: Prettier on touched files, `git diff --check`, and verified links and paths.
- Keep output content-free. No logs with personal data or secrets.

## Risk and rollback

Cover data, security, configuration, migrations, and external side effects. Use "N/A" only when none apply.

- Risk: name what could go wrong in production and who is affected. For a migration, name the compatibility window and any schema revision change.
- Rollback: how to undo. "Revert this PR" is enough when there is no migration or data change. A forward-only migration needs a stated recovery path.
- State whether any provider call, outreach, deployment, or hosted database action happened. A code task does not authorize those (`AGENTS.md`, "Security and authority").

## Readiness

Filled from `opening-a-pull-request`: the plan, the skills followed, the forked review, the tests added, the browser evidence, the docs verdict, the lesson and any out-of-scope change. Read `.agents/skills/opening-a-pull-request/references/readiness-section.md` for each line's accepted form, and run `pnpm pr:readiness -- --body-file <file>` on the draft. The `PR readiness` workflow fails a ready-for-review PR whose section is incomplete, so a PR still missing evidence opens as a draft.

## Visual evidence

Required for user-visible UI changes: before and after screenshots or recordings, at the viewport sizes inspected. Otherwise "N/A". Screenshots must use synthetic data. Capture them with `testing-in-the-browser` and upload them with `attaching-visual-evidence`, which puts them on the Linear ticket and links it here. The `PR readiness` workflow fails a ready-for-review PR that changes user-visible web files and leaves this "N/A".

## Stack

For an independent PR leave `Base: main` and the rest "N/A".

For a stack:

- Target each PR at its immediate predecessor branch and set `Base` to it.
- Name the PR or branch under `Depends on`.
- Name later PRs under `Follow-ups`.
- Keep every layer green on its own.

`Plan` points to the plan document or ticket plan when there is one, otherwise "N/A". Do not link a path that does not exist.

## Tracking

The Linear ticket (`PRO-123` shape) or GitHub issue number. "N/A" when none exists. Do not invent one.

## Never in the body

AI attribution, "Generated with" lines, session links, model names, secrets, personal data, raw logs.

## After the draft

Stop. Pushing and opening the PR need the user's words. Once the PR exists, hand off to `repairing-ci` for the CI repair loop. Record exact validation evidence, residual risks, external side effects, and rollback before asking for review, and wait for both the CI and Database workflows (`AGENTS.md`).
