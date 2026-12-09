# Readiness section

Source: the Readiness section of `.github/PULL_REQUEST_TEMPLATE.md` and the rules in `scripts/infrastructure/verify-pr-readiness.ts`. The test beside that script keeps the template, this file and the check in step.

## What the check enforces

It reads the body of every pull request with two exemptions: a production release request into `production-release`, and one GitHub's Revert button opened, whose body starts `Reverts <owner>/<repo>#<number>` and whose every commit exactly undoes a commit already on the base. A forged revert line, a revert with extra edits, a revert of a revert (which re-lands the change), a forward fix or a merge pushed onto the branch each make it an ordinary pull request, which needs the full Readiness section. A person can keep the exemption by updating the branch with GitHub's "Update with rebase". No author is exempt, bots included. A pull request opened before the check reached `main` only gets warnings. So does a draft. On any other PR that is ready for review it fails on any of these:

- The `## Readiness` section is missing, or a line is missing, repeated, empty, `TODO`, or still holds a template slot such as `<reason>`.
- A line other than Out of scope says only `N/A`, `None`, `No`, `Not needed` or `Not run`, or any line ends at a colon with no reason after it.
- Review does not contain `Final pass: No material finding`, or opens with a not-done form (listed below).
- Docs does not start with `No documentation change:`, `Documentation change needed:` or `Not classified:` followed by a reason.
- Docs says a change is needed but the diff changes nothing under `docs/architecture/`.
- The diff changes user-visible web files (any file under `apps/web/` except tests, `apps/web/e2e/` and Markdown, because dependencies, build config, API routes, server modules and the proxy all shape what screens show; or `landing-page/` apart from Markdown), and Browser evidence does not start with `Not user-visible:` and a reason, yet opens with a not-done form or does not name both `phone` and `desktop`. Visual evidence that is empty or opens with a not-done form fails too.

The not-done forms, judged on the first line after one leading list bullet: `N/A` as a word, whatever follows it; `None` or `Nothing` followed by punctuation or nothing; `Not run`, `Not checked`, `Not captured`, `Not tested`, `Not done`, `Not yet`, `Not available`, `Not applicable`; `Pending`, `Skipped`, `TODO` or `TBD` followed by a colon, a period or nothing, so a state named Pending is evidence. A line that opens with a plain `No`, such as `No console errors`, is not one.

It cannot judge whether a line is true. That is the reviewer's and the owner's job, so write only what happened.

## Lines and accepted forms

| Line             | Write                                                                                                     | When it does not apply                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Planning         | The plan's link (ticket comment, PR body section) or where the brief holds it                             | `Not needed:` and which step 1 test it fails                          |
| Skills           | The layer and process skills followed, by name                                                            | Never empty: at least `validating-a-change`                           |
| Review           | Rounds run, findings fixed and where, then `Final pass: No material finding`, plus any nits left          | Never. No clean pass means a draft                                    |
| Tests added      | Test files or cases, and the behaviour each proves                                                        | `None:` and why, for example docs only                                |
| Browser evidence | States checked, at phone and desktop widths                                                               | `Not user-visible:` and why; `N/A:` only with no web file in the diff |
| Docs             | The `maintaining-architecture-docs` verdict line                                                          | `Not classified:` tests, copy or styling                              |
| Lesson           | The test, check, hook, skill step or line that `capturing-a-lesson` added, or the proposal awaiting a yes | `None:` and why, for example not a regression                         |
| Out of scope     | Each change beyond the task and why it rides here                                                         | `None`                                                                |

## Example

Synthetic content for a user-visible bug fix.

```markdown
## Readiness

- Planning: Not needed: one bounded fix, no migration, provider or shared state.
- Skills: `adding-a-web-action-or-page`, `writing-ui-copy-and-tokens`, `writing-browser-tests`, `validating-a-change`
- Review: 2 rounds. Round 1 raised 1 should-fix (no empty-state test), fixed in the second commit. Final pass: No material finding.
- Tests added: `apps/web/src/features/roles/components/roles-screen.test.tsx` gains the empty and error states; `apps/web/e2e/roles-dashboard.spec.ts` gains the phone-width check.
- Browser evidence: Empty, filled and error states at phone (390 by 844) and desktop (1280 by 800); console clean.
- Docs: No documentation change: a bug fix in one screen.
- Lesson: None: not a regression.
- Out of scope: None
```

## When the check fails

- Do the missing work, then update the line. Never reword a line to satisfy the pattern.
- A review that cannot run in this host, or a browser lane with no Docker, leaves the PR a draft. Say which and why in the body and the report.
- After editing an open PR's body, the workflow reruns on its own. Read the result with `gh pr checks <number>`.
