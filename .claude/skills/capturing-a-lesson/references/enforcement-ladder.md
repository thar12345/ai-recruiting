# The enforcement ladder in detail

Contents:

- Rung 1: a test or lint that fails CI
- Rung 2: a hook in `.claude/settings.json`
- Rung 3: a path-scoped rule in `.claude/rules/<name>.md`
- Rung 4: a step in an existing skill
- Rung 5: a line in `AGENTS.md`
- Rung 6: a comment in code
- Choosing between neighbours

Each rung says when it applies, a verified example in this repository, and how to add one. Walk from rung 1 down. Stop at the first rung that fits.

## Rung 1: a test or lint that fails CI

Use it when a script can decide pass or fail from files, configuration, or a deterministic run. Most mistakes that happen twice are checkable. A check costs nothing once it exists, and it protects humans and agents alike.

### Examples that exist today

| Check                                                      | What it pins                                                                                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/database/verify-schema-revision.ts`               | The compiled schema revision bounds match the checked, Git-tracked migrations. Run by `pnpm lint:schema-compatibility`.                     |
| `scripts/architecture/verify-boundaries.ts`                | Package and app import boundaries, using ESLint cases and fixtures under `scripts/architecture/fixtures/`. Run by `pnpm lint:architecture`. |
| `apps/web/src/lib/auth/route-authorization-policy.test.ts` | Every `page.tsx` calls `requireMember()` unless it is on a named public list, and the set of `route.ts` files is a fixed list.              |
| `apps/web/src/i18n/catalog-usage.test.ts`                  | `apps/web/messages/en.json` has no duplicate keys and no orphaned keys.                                                                     |
| `scripts/infrastructure/database-workflow.test.ts`         | The Database workflow and `pnpm check:database:core` run the same ordered steps.                                                            |
| `scripts/backup/classification.test.ts`                    | Every live `app` table has exactly one backup disposition in `scripts/backup/classification.ts`.                                            |

Other `verify-*.ts` scripts live under `scripts/` and `packages/config/scripts/`, for example `scripts/database/verify-migration-authority.ts`, `scripts/database/verify-pg-catalog-names.ts`, `scripts/architecture/verify-web-client-bundle.ts` and `packages/config/scripts/verify-environment-access.ts`. Static rules also live in `eslint.config.mjs` and `dependency-cruiser.config.mjs`.

### The inventory-test pattern

An inventory test enumerates the real set of things (pages, routes, tables, workflow steps, catalogue keys) and compares it with an explicit list or invariant. A new item fails the test until someone decides how it is handled. This turns "remember to also do X for every new Y" into a failing build. Prefer it when the mistake is "added a Y and forgot X".

Rules for a good inventory test:

- Enumerate from the file system, the database catalogue, or the parsed config. Never from a second hand-kept list.
- Pin the list in the test when the list is itself a decision, as the route-handler list does.
- Fail with a message that names the item and the fix.
- Do not loosen an assertion to make a new item pass. Add the item to the list on purpose, or fix the item.

### How to add one

1. Pick the narrowest layer that sees the mistake.
   - Repository scripts and CI wiring: a `node:test` file at `scripts/<area>/<name>.test.ts`. The root script `pnpm test:scripts` runs `tsx --test scripts/**/*.test.ts` and `pnpm test` includes it. Use `import test from "node:test"` and `import assert from "node:assert/strict"`, as `scripts/infrastructure/database-workflow.test.ts` does.
   - A package or the web app: a vitest file next to the code, for example `apps/web/src/i18n/catalog-usage.test.ts` (it starts with `// @vitest-environment node`). The package's own `test` script runs it.
   - A rule over many files with real logic: a `scripts/<area>/verify-<name>.ts` script with a sibling `verify-<name>.test.ts`, wired into a `lint:*` script in the root `package.json`. `scripts/database/verify-schema-revision.ts` and `verify-schema-revision.test.ts` are the model.
2. Write the failing case first. Reproduce the mistake in the smallest fixture, see the check fail, then make it pass.
3. Run the file alone:
   - `pnpm exec tsx --test scripts/<area>/<name>.test.ts`
   - `pnpm --filter @provena/web exec vitest run src/<path>.test.ts`
4. `pnpm lint:code` lints `scripts/**/*.ts` with `--max-warnings=0`, so a new script must lint clean.
5. Hand off to `validating-a-change` for the gates. A database object or workflow change also needs its database gates.

### What does not belong here

- A rule that needs a database, Docker, or a provider is a database-lane check (`supabase/tests/` pgTAP, `pnpm db:test`) and runs in the Database workflow, not in `pnpm check`. Say so in the hand-off.
- A rule about how the agent behaves, not about the files it produces. Use rung 2.

## Rung 2: a hook in `.claude/settings.json`

Use it when the behaviour must hold every time and no file check can see it, such as a command the agent runs or a moment in the session. A hook runs outside the model, so it does not depend on the model remembering.

- Existing example: the `SessionStart` entry in `.claude/settings.json` runs `scripts/claude-cloud/session-start.sh` on `startup|resume` with a 600 second timeout. Its logic is tested by `scripts/claude-cloud/session-start.test.ts`, which shows the right habit: move any non-trivial hook logic into a script and test it at rung 1.
- Events used for lessons: `PreToolUse` (before a tool runs, can ask or block), `PostToolUse` (after, can feed a reminder back), `Stop` (when the agent tries to finish, can send it back to work), `SessionStart` (setup and context).
- A matcher selects tool names such as `Bash` or `Write|Edit|MultiEdit`. A hook command receives the event as JSON on standard input, so `jq` reads `tool_input.command` or `tool_input.file_path`.
- Exit 0 allows. Exit 2 blocks (`PreToolUse`) or sends standard error back to the agent (`PostToolUse`, `Stop`). A `PreToolUse` command can also print `hookSpecificOutput` JSON with `permissionDecision` set to `ask`, `allow` or `deny`.
- Keep the command short. Past one line, put it in a script and test it.

Hooks change every session for every contributor, and they run with the user's permissions. Never add one without the user's agreement. Show the exact JSON, what it does, and its risk. The proposals are in `hook-recipes.md`. The project settings file is checked in, so the change is a normal reviewed diff.

Write the hook's message so it names the evidence: the failing check, not a person.

## Rung 3: a path-scoped rule in `.claude/rules/<name>.md`

Use it for a one-line rule that applies to some files and is not mechanically checkable. The rule loads only when the agent works on matching paths, so it costs nothing elsewhere. The directory does not exist yet. Creating it is fine, with the user's agreement.

The format and two sample files are in `rules-format.md`.

Before choosing this rung, ask whether a test could enforce the rule instead. The copy rule "user-visible text comes from `apps/web/messages/en.json`" is partly enforced by `apps/web/src/i18n/catalog-usage.test.ts`, so a rule file would only repeat `AGENTS.md`. Write a rule only for the part no test sees.

## Rung 4: a step in an existing skill

Use it when the lesson is a missing step in a procedure that a skill already owns. Example: `.claude/skills/finishing-a-change/SKILL.md` step 5 already says to check `git status --short` for untracked files and that new migrations must be tracked.

1. Find the skill that owns the procedure under `.claude/skills/` or `apps/web/.claude/skills/`.
2. Add one numbered step or one bullet in the right place. Do not add a new section for one rule.
3. Keep the skill within its limits: the `SKILL.md` body at most 150 lines, each reference file at most 300. If the step does not fit, move detail into a reference file.
4. Hand off to `writing-a-skill` for conventions: frontmatter, description wording, and size limits.
5. If no skill owns the procedure, do not create a skill for one lesson. Move down to rung 5 or 6, or write nothing.

## Rung 5: a line in `AGENTS.md`

Use it only for an always-true fact that every session needs and that no check, hook, rule or skill can carry. `AGENTS.md` is already long and every line is read every session, so this rung is the last resort for rules.

Test each candidate line:

- Is it true for every task, not one area? If it is area-specific, use rung 3 or 4.
- Is it a fact or constraint, not a procedure? Procedures belong in skills.
- Does it contradict or repeat an existing line? Read the whole file first and edit the existing line instead of adding a near-duplicate.
- Can it be one sentence? If not, it belongs lower.

Nested `AGENTS.md` files take precedence near the files they cover. Never hand-edit the generated block in `apps/web/AGENTS.md`. Always get the user's agreement before editing `AGENTS.md`.

## Rung 6: a comment in code

Use it only when the reason is non-obvious, or an external constraint, and it must sit at the point of use. Example: the comment in `scripts/database/migration-contract.ts` explaining that `--` ends option parsing but does not disable Git pathspec magic, which is why the filename is validated first.

`AGENTS.md` comment rules apply. A comment states rationale or a public contract. It does not restate the code, narrate the task or a pull request, act as a banner, keep commented-out code, or hold a vague `TODO`. A follow-up names the missing behaviour and links tracking when it exists.

## Choosing between neighbours

| Situation                                                    | Choose                                     |
| ------------------------------------------------------------ | ------------------------------------------ |
| A check exists but fires late                                | Rung 2 reminder, or move the check earlier |
| A check exists but its message hides the cause               | Improve that check's message (rung 1)      |
| The mistake is "forgot X after adding Y" and Y is enumerable | Rung 1 inventory test                      |
| The mistake is a command the agent should not run unprompted | Rung 2 `PreToolUse`                        |
| The mistake only happens in one directory                    | Rung 3, or rung 1 if checkable             |
| The mistake only happens during one workflow                 | Rung 4                                     |
| Nobody can say what the rule would check                     | Rung 5 or nothing; do not invent a check   |
