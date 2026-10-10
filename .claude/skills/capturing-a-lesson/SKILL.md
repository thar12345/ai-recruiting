---
name: capturing-a-lesson
description: Records a repeated mistake at the highest level where the repository can enforce it (test or lint, hook, path-scoped rule, skill step, AGENTS.md line, or code comment) so AGENTS.md does not regrow. Use when an agent or person made the same mistake twice, or the user runs /capturing-a-lesson with one sentence.
disable-model-invocation: true
argument-hint: "[what went wrong, in one sentence]"
---

# Capturing a lesson

`$ARGUMENTS` is the lesson in one sentence, for example "agent forgot to git add the migration so lint:schema-compatibility failed". If it is empty, ask for it and stop.

The goal is to enforce the lesson at the highest level the repository can, and to write it at exactly one level. A lesson that lands in `AGENTS.md` by default makes that file grow, and a skill that collects rules becomes a rule dump. A check that fails is read by every agent. A paragraph in a long file is not.

This skill follows `AGENTS.md`. It never contradicts it. Comments follow the comment rules there. Secrets and personal data stay out of everything written here.

## The ladder

Highest rung first. The first rung that fits wins.

| Rung | Use when                                           | Where                                                                                                                               | Example                                                                                               |
| ---- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1    | A script can decide pass or fail                   | `node:test` file under `scripts/` (run by `pnpm test:scripts`), a vitest file in the package, or a `verify-*.ts` script in `lint:*` | `scripts/database/verify-schema-revision.ts`                                                          |
| 2    | It must hold every time, whatever the model judges | A hook in `.claude/settings.json`                                                                                                   | The `SessionStart` hook in `.claude/settings.json`, backed by `scripts/claude-cloud/session-start.sh` |
| 3    | It applies to some files only and fits in one line | `.claude/rules/<name>.md` with `paths:` frontmatter                                                                                 | No rule file exists yet. See `references/rules-format.md`                                             |
| 4    | A procedure is missing a step                      | An existing skill under `.claude/skills/` or `apps/web/.claude/skills/`                                                             | `.claude/skills/finishing-a-change/SKILL.md`, step 5, the untracked-migration check                   |
| 5    | An always-true fact that every session needs       | `AGENTS.md`                                                                                                                         | `AGENTS.md`, "Supabase SQL migrations are the sole DDL authority"                                     |
| 6    | A non-obvious reason must sit at the point of use  | A code comment                                                                                                                      | `scripts/database/migration-contract.ts`, the comment on Git pathspec magic                           |

Read `references/enforcement-ladder.md` for how to add each rung and the verified examples.

## Procedure

1. **State the mistake in three parts.** Write "symptom -> cause -> the earliest moment a check could have caught it". If any part is unknown, ask one question. Do not guess a cause. For an unexplained failure, hand off to `debugging-with-evidence` first.

2. **Look for existing enforcement.** Search `scripts/`, the package tests, `.claude/settings.json`, `.claude/rules/`, `.claude/skills/`, `apps/web/.claude/skills/` and `AGENTS.md` for the rule. If a check already exists and failed correctly, do not add a second one. The lesson is then about timing or a hidden cause, so continue from rung 2, or improve the existing check's message if that is the real gap.

3. **Walk the ladder from the top.** Ask in order:
   - Is it mechanically checkable? Rung 1.
   - Must it hold every time, whatever the model judges? Rung 2.
   - Does it apply to some files only? Rung 3.
   - Is it a missing step in a procedure? Rung 4.
   - Is it an always-true fact every session needs? Rung 5.
   - Is it a reason that only makes sense beside one line of code? Rung 6.
   - None of these: write nothing and tell the user the lesson does not earn a place.

4. **Get agreement where the rung changes every session.** A hook, a new rule file, or an `AGENTS.md` line affects every later session. Show the exact text and where it goes, then wait for a yes. Never edit `.claude/settings.json` without it. The block in `apps/web/AGENTS.md` is generated, so do not touch it.

5. **Write at exactly one rung.** Do not also add the rule to `AGENTS.md`, a skill and a rule file. If a lower rung needs a pointer, make it one line that names the enforcing check, never a restatement. If the user declines a hook, move down to the next rung that fits and write there instead.

6. **Cite the evidence, not a person.** The artifact names the failing check or the incident, for example `lint:schema-compatibility` or the CI step name. It never names who erred. It holds no secret, token, email or other personal data. Use synthetic values such as `example.invalid`.

7. **For rung 1, prove the check.** Show it failing on the mistake first, then passing on the fix. Keep the regression case in the test. For rung 2, run the command by hand with sample JSON input before asking the user to install it (`references/hook-recipes.md`).

8. **Validate and hand off.** Run the closest test, then hand off to `validating-a-change` for the gates that apply. For a docs-only rung, run `pnpm exec prettier --check` on the touched files and `git diff --check`. Hand off to `writing-a-skill` for a rung 4 edit, and to `finishing-a-change` to commit.

## Worked example

Lesson: "agent forgot to git add the migration so lint:schema-compatibility failed".

1. Symptom: `pnpm lint:schema-compatibility` failed with "The compiled schema compatibility range does not match checked migrations." (`scripts/database/verify-schema-revision.ts`). Cause: the new file in `supabase/migrations/` was untracked. The inventory reader rejects any migration that is not tracked by Git (`scripts/database/migration-contract.ts`, "Every Supabase migration must be tracked and not ignored by Git."). The verifier hides that cause behind its generic message. The earliest moment: the instant the migration file was written.
2. Existing enforcement: the verifier already runs in `pnpm lint:architecture`, and the Database workflow ends with "Verify repository stayed clean" (`.github/workflows/database.yml`). Rung 1 exists and worked. Adding another test would duplicate it.
3. The real gap is timing. The check ran late and its message did not name the cause. Must it hold every time? A reminder right after the file is written is not something to leave to judgment. That is rung 2.
4. Proposal: a `PostToolUse` hook on file edits that reminds when the path contains `supabase/migrations/` (recipe 2 in `references/hook-recipes.md`), optionally with the `Stop` check (recipe 3). Show the JSON, name the risk, and wait for agreement.
5. If the user declines, rung 3 does not fit because the reminder is not a one-line file rule. Rung 4 does: check that `adding-a-migration` carries the step (`finishing-a-change` step 5 already says new migrations must be tracked), and add it through `writing-a-skill` if not. Write at one rung only.
6. The hook message names `lint:schema-compatibility` as its evidence and names no person.

## Hook shape

Matches the existing `SessionStart` entry in `.claude/settings.json`: an event name, a list of matcher groups, and a list of command handlers. This is a proposal, not a change. Install only with the user's agreement.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.tool_input.command // \"\"' | grep -qE -- '--environment[ =]production' && printf '%s' '{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"ask\",\"permissionDecisionReason\":\"The command targets production.\"}}' || true",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

Read `references/hook-recipes.md` for three more recipes and each one's risk. Read `references/rules-format.md` when the answer is rung 3.
