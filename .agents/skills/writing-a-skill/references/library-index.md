# Library index

Contents

- How to read this index
- Skills
- Adding a row
- Keeping it true

## How to read this index

Groups are defined in `skill-template.md`: (a) convention checklist, (b) silent convention, (c) user-only procedure, (d) forked review.

Every body is at `.agents/skills/<name>/`. Location names where the Claude stub lives: `root` is `.claude/skills/<name>/` and `apps/web (nested)` is `apps/web/.claude/skills/<name>/`, which Claude Code loads when it first touches files under `apps/web/`.

Invocation is who starts the skill. "Model or user" means the description is listed for the model and the user can also type the slash command. "User only" means `disable-model-invocation: true`.

## Skills

| Name                            | Location          | Group | Invocation                                                                                                 | Purpose                                                                                                                                                                                                   |
| ------------------------------- | ----------------- | ----- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `adding-a-migration`            | root              | a     | Model or user                                                                                              | Writes a Supabase SQL migration with its grants, RLS, pgTAP, schema revision and projection.                                                                                                              |
| `shipping-a-prompt-version`     | root              | a     | Model or user                                                                                              | Governs versioned AI prompt rows, output schemas, model defaults and rollback.                                                                                                                            |
| `adding-an-inngest-function`    | root              | a     | Model or user                                                                                              | Adds a worker function, cron or outbox event with its contract, registration and tests.                                                                                                                   |
| `adding-a-provider-adapter`     | root              | a     | Model or user                                                                                              | Builds a provider adapter from port to fake, with validation and key gating.                                                                                                                              |
| `adding-a-feature-gate`         | root              | a     | Model or user                                                                                              | Adds an environment variable or enablement switch and every file it must reach.                                                                                                                           |
| `adding-a-web-action-or-page`   | apps/web (nested) | a     | Model or user                                                                                              | Adds a server action, page, Route Handler or loader that passes the guard and policy test.                                                                                                                |
| `writing-ui-copy-and-tokens`    | apps/web (nested) | b     | Model only, silent (`user-invocable: false`)                                                               | Applies catalog copy, type roles, semantic colour and accessibility rules to web UI.                                                                                                                      |
| `writing-browser-tests`         | apps/web (nested) | a     | Model or user                                                                                              | Writes Playwright specs and fixtures and decides what joins CI smoke.                                                                                                                                     |
| `testing-in-the-browser`        | root              | a     | Model or user                                                                                              | Signs a synthetic Member into the local web app and exercises a feature through the Playwright browser tools.                                                                                             |
| `attaching-visual-evidence`     | root              | a     | Model or user                                                                                              | Uploads browser test screenshots and video to the Linear ticket and links them from the PR.                                                                                                               |
| `changing-package-boundaries`   | root              | a     | Model or user                                                                                              | Changes package exports, dependencies and layer placement without breaking import rules.                                                                                                                  |
| `adding-a-feature-slice`        | root              | a     | Model or user                                                                                              | Routes a multi-layer capability through the layer order and hands off to the layer skills.                                                                                                                |
| `planning-a-ticket`             | root              | c     | User only, `[PRO-nnn or a short task description]`                                                         | Turns a ticket into a verified plan with acceptance criteria, a PR stack and lanes.                                                                                                                       |
| `implement`                     | root              | c     | User only, `[Linear project link or issue id] [planning and implementation models and effort] [overrides]` | Delivers a Linear project's tickets, or one issue, as validated, unmerged pull requests in dependency order.                                                                                              |
| `validating-a-change`           | root              | a     | Model or user                                                                                              | Chooses and orders the local checks and sets the evidence a hand-off carries.                                                                                                                             |
| `opening-a-pull-request`        | root              | a     | Model or user                                                                                              | Gates a PR before it opens or turns ready for review and records the Readiness evidence the PR readiness check enforces. Model-invocable by exception: its side effects need a task that asks for the PR. |
| `repairing-ci`                  | root              | c     | User only, `[pr-number]`                                                                                   | Drives a PR's CI and Database workflows to green, or reports the blocker.                                                                                                                                 |
| `debugging-with-evidence`       | root              | a     | Model or user                                                                                              | Reproduces a failure at the narrowest layer and traces it with sanitized evidence.                                                                                                                        |
| `maintaining-architecture-docs` | root              | a     | Model or user, `[what changed: a sentence, a PR number, or a branch]`                                      | Decides whether a change alters the architecture and updates only the affected docs in `docs/architecture`.                                                                                               |
| `finishing-a-change`            | root              | c     | User only                                                                                                  | Stages explicit paths, writes commits from the template and drafts the PR body.                                                                                                                           |
| `reviewing-a-diff`              | root              | d     | User only, forks to agent `reviewer`                                                                       | Reviews the branch diff read-only and reports ranked, actionable defects.                                                                                                                                 |
| `raising-the-schema-floor`      | root              | c     | User only                                                                                                  | Prepares a floor-raising migration and its maintenance bridge, and stops before hosted work.                                                                                                              |
| `running-ai-evals`              | root              | c     | User only                                                                                                  | Proves a prompt, model or effort change with eval fixtures, canaries and evidence files.                                                                                                                  |
| `operating-runbooks`            | root              | c     | User only                                                                                                  | Walks an operator through a hosted runbook with explicit approval gates.                                                                                                                                  |
| `preflighting-a-release`        | root              | c     | User only, `[staging\|production] [sha]`                                                                   | Checks release readiness read-only and writes a go or no-go report.                                                                                                                                       |
| `writing-a-skill`               | root              | c     | User only, `[skill-name]`                                                                                  | Creates or revises a library skill with verified paths and evals.                                                                                                                                         |
| `capturing-a-lesson`            | root              | c     | User only, `[what went wrong, in one sentence]`                                                            | Records a repeated mistake at the highest level the repository can enforce.                                                                                                                               |

The forked reviewer is defined in `.claude/agents/reviewer.md`. The architecture docs maintainer is defined in `.claude/agents/architecture-docs.md` and preloads `maintaining-architecture-docs`.

## Adding a row

1. Keep the table ordered as shown: layer skills first, then process skills, then the user-only tools.
2. Copy the `name`, group, flags and `argument-hint` from the skill's frontmatter. Do not retype them from memory.
3. Write the purpose as one line that does not repeat the steps.
4. Mark nested skills with `apps/web (nested)`.
5. Run `pnpm exec prettier --write .agents/skills/writing-a-skill/references/library-index.md`. Prettier realigns the table.

## Keeping it true

- Compare the table with the disk: `ls .agents/skills .agents/skills`. A name in one and not the other is a bug in the index or a skill that was never written.
- Compare flags with the files: `grep -H -E '^(user-invocable|disable-model-invocation|context|agent|argument-hint):' .agents/skills/*/SKILL.md .agents/skills/*/SKILL.md`.
- When a skill is renamed or deleted, change its row and search the other skills for its name with `grep -rn '<name>' .claude apps/web/.claude`.
- Do not add counts to this file. Count rows with `ls` when a number is needed.
