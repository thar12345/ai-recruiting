---
name: opening-a-pull-request
description: "Makes a pull request merge-ready before it opens or turns ready for review, whoever started the work, and records the evidence in the Readiness section that the PR readiness check enforces. Use when a task says to open, publish, ship or hand off a pull request, before running gh pr create, or before marking a draft PR ready for review."
---

# Opening a pull request

A pull request opens ready for review only when it could merge as it stands: planned, built through the layer skills, tested, checked in the browser when users see it, independently reviewed, documented and green. Run this before every `gh pr create` and before turning a draft ready, whatever the brief listed.

The `PR readiness` workflow (`.github/workflows/pr-readiness.yml`) runs `scripts/infrastructure/verify-pr-readiness.ts` on every PR and fails one that is ready for review while its Readiness section misses a line. Drafts only get warnings. `references/readiness-section.md` lists the pull requests it exempts.

Authority comes from the task, not from this skill (`AGENTS.md`, "Git, commits, and pull requests"). A task that asks for a pull request covers creating its branch, committing, pushing the branch, opening it, and pushing CI fixes to that branch in step 13 (`AGENTS.md`, "CI repair during an active cloud task"). Nothing here covers merging, auto-merge, deploying, hosted database work or real outreach. When the task did not ask for a PR, make no commit: run steps 1 to 11 on the working tree, stop, and report the draft body.

Several skills named below are user-only, so a skill tool may refuse to load them. Read `.agents/skills/<name>/SKILL.md` and follow it instead.

## Never do these

- Open a PR ready for review while any of steps 1 to 11 is unmet. Open it with `--draft`, say what is missing in its body, and report it.
- Write a Readiness line you did not earn: a review that did not run, a width you did not check, a verdict you did not reach.
- Review your own diff in place of the forked reviewer, or tell the reviewer what to find.
- Skip, loosen or delete a test or check, edit the readiness workflow or script, or make a PR look like an exempt one to get past it.
- Add a migration, dependency, feature flag or file outside the task's scope without asking first.
- Merge, or turn on auto-merge.

## Procedure

Base: `origin/main`, or the predecessor branch for a stack. Run `git fetch origin` first.

Every step runs for every diff, but a narrow diff shrinks them. A docs-only diff writes `None:` under Tests added and `N/A:` or `Not user-visible:` under Browser evidence, each with the reason, and takes the docs lane in step 5. A dependency-only diff runs `pnpm check`, writes `Not classified:` under Docs, and still needs step 4 when it changes a file under `apps/web/`, because a new version can change what a screen shows.

1. **Plan.** Read `.agents/skills/planning-a-ticket/SKILL.md` and apply its step 1. If the work needs a plan and the task carries none, write it before code and settle its open decisions with the owner. Record the plan's link, or `Not needed:` and why, under Planning.
2. **Build through the layer skills.** Run `git diff --name-only <base>...HEAD` and match every path to its skill: `adding-a-feature-slice` routes a change across layers, and the layer skills (`adding-a-migration`, `raising-the-schema-floor`, `adding-an-inngest-function`, `adding-a-provider-adapter`, `adding-a-feature-gate`, `adding-a-web-action-or-page`, `writing-ui-copy-and-tokens`, `changing-package-boundaries`, `shipping-a-prompt-version`) own their checklists. Follow each one the diff touches. List them under Skills.
3. **Test the behaviour.** Prove each acceptance criterion and failure path at the narrowest layer: vitest beside the code, pgTAP under `supabase/tests/`, `node:test` under `scripts/`. A bug fix gets a regression test that fails without the fix. Browser behaviour worth keeping gets a Playwright spec through `writing-browser-tests`. List the files under Tests added.
4. **Check what users see.** When the diff changes any file under `apps/web/` other than tests, `apps/web/e2e/` and Markdown, or the public home page in `landing-page/`, follow `testing-in-the-browser` at phone (390 by 844) and desktop (1280 by 800) widths, then `attaching-visual-evidence`. Record the states and both widths under Browser evidence, and fill Visual evidence. If nothing on screen changed, write `Not user-visible:` and why.
5. **Validate.** Follow `validating-a-change` for every lane the diff needs: `pnpm check` for any code change, and its docs lane for a docs-only diff. A lane the runtime cannot run is reported as not run, with the reason, never as passed.
6. **Classify the docs.** Follow `maintaining-architecture-docs` unless the diff only touches tests, copy, styling or dependency versions. Put its verdict line under Docs and land any page edit in this PR. Otherwise write `Not classified:` and why.
7. **Capture the lesson.** When the change fixes a regression or repeats a past mistake, read `.agents/skills/capturing-a-lesson/SKILL.md` and record it at the highest rung that fits. Its hook, rule-file and `AGENTS.md` rungs need the owner's yes. Record what landed, or `None:` and why, under Lesson.
8. **Check the scope.** Run `git diff --stat <base>...HEAD` and `git status --short`. Every changed file must serve the task. Revert stray edits. List any kept extra and why under Out of scope, or `None`.
9. **Get an independent review** of the finished diff. When the task asks for a PR, commit first: read `.agents/skills/finishing-a-change/SKILL.md` and follow its steps 1 and 4 to 8, except that on `main` you create a `<type>/<kebab-summary>` branch instead of stopping. Otherwise run `git add --intent-to-add <path>` for each new file, because the reviewer's diff leaves out untracked files. Start a read-only agent with no conversation history and send it only: "Read `.agents/skills/reviewing-a-diff/SKILL.md` and follow it as your whole task. Base ref: <base>." In Claude Code that agent is `reviewer` (`.claude/agents/reviewer.md`); in another host, a fresh read-only subagent or session. Then:
   - Verify each finding against the code. Fix every blocking and should-fix finding at its cause, with a test where its severity guide asks for one. Rerun step 5 for what the fix changed, and step 4 when the fix changes what users see, so Validation and Browser evidence describe the final tree.
   - Re-review with a new agent on the updated diff. Repeat until a pass reports `No material finding`. Nits may stay when you name them. Any file changed after that pass, by a fix or anything else, needs a new pass.
   - A should-fix you decline needs its reason in the code, where the next reviewer can weigh it, never in the reviewer's prompt. If it comes back, or a third pass still finds a blocking issue, keep the PR draft and ask the owner.
   - Record the rounds under Review, ending with `Final pass: No material finding`.
10. **Draft the body.** Follow step 9 of `finishing-a-change`. Fill every section of `.github/PULL_REQUEST_TEMPLATE.md`, then Readiness from steps 1 to 9. Read `references/readiness-section.md` for each line's accepted form.
11. **Check the body.** Save it to a file outside the repository and run `pnpm pr:readiness -- --body-file <file> --base <base>`. Fix every problem it prints by doing the missing work, not by rewording. Work that changes a file goes back through steps 4, 5 and 9 for what it changed. It reads only committed changes, so with nothing committed apply its user-visible rule by hand.
12. **Open.** Push the branch and run `gh pr create --title <title> --body-file <file>`, with `--base <predecessor>` for a stack (`.agents/skills/finishing-a-change/references/pr-body.md`). Add `--draft` when step 11 still prints a problem. To turn a draft ready later, rerun step 11 on the current body, then run `gh pr ready <number>`.
13. **Drive CI green.** Read `.agents/skills/repairing-ci/SKILL.md` and follow it until `CI` and `Database` succeed for the head, then confirm with `gh pr checks <number>` that the `PR readiness` workflow's `Readiness section` check passed. A CI fix changes a file after the clean pass, so it goes back through step 5 for what it changed, step 4 when users see it, and step 9 for a new pass. Then rerun step 11 and edit the body so every Readiness line matches the head.

## Splitting the work

- The review in step 9 always runs in a separate agent. Its independence is the point.
- Hand a search that reads many files to a read-only subagent and keep only its conclusion.
- Split implementation only when the plan has slices that touch different files and need nothing from each other. Give each subagent its own worktree and branch, stacked when one builds on another, and run this skill on every resulting PR.
- Use a multi-agent workflow, such as reviewers fanned out by dimension or one implementer per ticket, only when the task or the user asks for it; it costs far more. Suggest it for a diff that spans a migration, a background job and UI.
- Never let two agents use the local stack at once. Supabase, web, workflow and Inngest share fixed ports and Docker state (`AGENTS.md`, "Validation contract"). Give the database and browser lanes to one agent at a time.
- Treat a subagent's report as a claim. Read its diff and rerun its evidence before it reaches the body.

## Done when

- `pnpm pr:readiness -- --body-file <file> --base <base>` prints no problem.
- The PR is open and ready for review, and `CI`, `Database` and `PR readiness` succeeded for its head.
- The report names the PR, the review result, and every check not run with its reason.

## References

- Read `references/readiness-section.md` when filling the Readiness section or when the check prints a problem.
