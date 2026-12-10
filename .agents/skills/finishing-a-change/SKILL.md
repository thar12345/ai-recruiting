---
name: finishing-a-change
description: "Stages explicit paths, writes template-conformant commits, and drafts the pull request body from real validation evidence without pushing or opening anything. Use when a finished change in provena-os is ready to commit, or the user asks for commit messages or a PR description."
---

# Finishing a change

The user ran this skill, or a task that asks for a pull request reached it through `opening-a-pull-request`, which is permission to commit. It is not permission to push, open or edit a PR, merge, or deploy. `AGENTS.md` says implementation authority does not imply those actions (section "Git, commits, and pull requests"). Push or open the PR only when the user's same instruction says so.

Never use `git add -A`, `git add .`, `--no-verify`, `git reset --hard`, or `git push`. Never rewrite a branch that was already pushed or that someone else shares. Never merge your own PR.

## Procedure

1. **Confirm the branch.** Run `git branch --show-current` and `git status --short --branch`.
   - Allowed names are `<type>/<kebab-summary>` with type one of `feat`, `fix`, `docs`, `test`, `refactor`, `infra`, `build`, `ci`, `chore` (`AGENTS.md`).
   - A cloud session branch such as `claude/<name>` is assigned by the harness. Keep it as-is, do not rename it, and mention it in the PR draft.
   - On `main`, stop and ask the user for a branch. Do not commit to `main`.
   - Note any commits already ahead of the upstream. Those are pushed history for amend purposes.

2. **Review the whole diff against the real base.** Read `references/diff-review-checklist.md` first. The base is `origin/main`, or the predecessor branch for a stack. Run `git diff origin/main...HEAD --stat`, then read the diff and `git diff` for uncommitted work. For a deeper pass, hand off to `reviewing-a-diff`. Fix real defects before committing.

3. **Confirm validation evidence exists.** `AGENTS.md` requires `pnpm check` before handing off a code change. Do not run checks here. If the evidence is missing, hand off to `validating-a-change` and stop. Never write "passed" for a command that was not run in this work. The evidence also needs a `maintaining-architecture-docs` verdict line for any diff beyond tests, copy, styling or dependency versions. If it is missing, run that skill first, and commit any `docs/architecture` edit with the code it describes.

4. **Group into logical commits.** One reason to change per commit. Keep a migration with the code that needs it, and tests with the behavior they cover. Do not mix unrelated cleanup. Do not absorb changes you did not make: if `git status` shows files you did not touch, leave them out and tell the user.

5. **Stage explicit paths.** Run `git add <path> <path>` for each commit.
   - Check `git status --short` for untracked files. New migrations under `supabase/migrations/` and new tests must be tracked.
   - Leave out generated output, logs, `.env*` files, and local settings. They are ignored in `.gitignore`, including `/packages/database/src/generated/prisma/`.
   - The Database workflow ends with "Verify repository stayed clean" (`.github/workflows/database.yml`). It fails on any untracked or modified file after the run, so a forgotten generated file or fixture surfaces there.
   - Run `git diff --cached --stat` and confirm only the intended paths are staged.

6. **Write the message from the template.** Read `references/commit-message.md`. Format: `<type>(<optional-scope>): <lowercase imperative summary>`. Add a body only when the subject is not enough. Add `Refs: PRO-123` when a ticket exists.

7. **Commit.** Use one `-m` per paragraph so the body keeps its wrapping.

   ```text
   git commit -m "fix(outreach): block sends to suppressed contacts" \
     -m "The scheduler checked suppression after reserving the send slot, so a late
   suppression could still reach the provider. Check it before the reservation and fail closed." \
     -m "Refs: PRO-123"
   ```

   Do not add trailers other than `Refs:`. Do not pass `--no-verify`. Amend only a commit you made in this run and have not pushed.

8. **Recheck state.** Run `git status --short --branch` and `git log --oneline origin/main..HEAD`. The tree must be clean. If files remain, decide whether each belongs in a commit or is a stray, and report strays.

9. **Draft the PR body.** Read `references/pr-body.md`. Fill every section of `.github/PULL_REQUEST_TEMPLATE.md` from the real record. Print the title and body in your reply for the user to copy.

10. **Stop and hand off.** Report the commits, the branch, the draft, and anything unvalidated. Ask whether to push and open the PR. After the PR exists and the user wants CI watched, hand off to `repairing-ci`.

## Attribution

`.claude/settings.json` sets `attribution.commit` and `attribution.pr` to empty and `sessionUrl` to false. The commit template forbids AI attribution. So:

- No `Co-Authored-By` trailers.
- No "Generated with" lines or session links.
- No model or tool names in commit messages, PR titles, PR bodies, or code comments.

## Never in a commit or PR body

Secrets, credentials, personal data, generated logs, or real message bodies and profiles (`.github/COMMIT_MESSAGE_TEMPLATE.md`). Use synthetic identifiers in examples.

## Filled PR body example

Synthetic content. Title: `Block sends to suppressed contacts before reserving a slot`

```markdown
## Summary

- Suppression is now checked before the send slot is reserved, so a late suppression cannot reach the provider.
- Adds a regression test for suppression arriving between enrolment and scheduling.

## Validation

- `pnpm exec vitest run packages/application/src/outreach` - 14 passed
- `pnpm check` - passed
- `pnpm check:database:core` - not run: Docker is unavailable in this session. Left to the Database workflow.

## Readiness

- Planning: Not needed: one bounded fix in one use case.
- Skills: `validating-a-change`
- Review: 1 round by the forked reviewer. Final pass: No material finding.
- Tests added: a regression test for suppression arriving between enrolment and scheduling.
- Browser evidence: N/A: no web change.
- Docs: No documentation change: a bug fix.
- Lesson: None: not a regression.
- Out of scope: None

## Risk and rollback

- Risk: sends that were previously reserved and then suppressed are now rejected earlier. No schema change.
- Rollback: revert this PR. No data repair is needed.

## Visual evidence

N/A

## Stack

- Base: `main`
- Plan: N/A
- Depends on: N/A
- Follow-ups: N/A

## Tracking

PRO-123
```

## References

- Read `references/commit-message.md` when writing any commit message or choosing a scope.
- Read `references/pr-body.md` when drafting the PR title or body, or when the PR is part of a stack.
- Read `references/diff-review-checklist.md` before the first commit and again if the diff changed after review.
