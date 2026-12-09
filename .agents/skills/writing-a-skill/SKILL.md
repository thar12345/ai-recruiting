---
name: writing-a-skill
description: "Creates or revises a skill in this repository's library so it follows the library conventions, cites verified paths and has evals before it is trusted. Use when the user runs /writing-a-skill, or asks to add, rewrite or audit a SKILL.md under .agents/skills or its Claude stub under .claude/skills."
---

# Writing a skill

The skill to write or revise is the text given after the skill name. If none was given, ask for the name and stop until you have it.

- Existing skills: run `ls .agents/skills`.
- Skill files changed: run `git status --short .agents .claude apps/web/.claude`.

Edit only the target skill directory and its row in `references/library-index.md`. Running this skill is not permission to commit. Hand off to `finishing-a-change` for that.

## Rules that decide everything

- Every path a skill cites must be one you listed or read in this session. Never cite from memory. Write directories with a trailing slash so the checker sees them.
- Every command must exist in the root `package.json`. Copy it exactly.
- A skill holds procedure. Facts that are always true belong in `AGENTS.md`. Do not copy its text into a skill. Name its section instead.
- No dates, no time words, no counts that change. Say how to find the live value.
- Plain English, short sentences, no em-dashes, no banner comments, no model names, no AI attribution.
- Never invent an API, table or capability because a document describes it. Verify it in the code (`AGENTS.md`, "Sources of truth").

## Procedure

1. **Name and scope.** Read `references/library-index.md`. If a skill already covers the job, revise it instead of adding an overlap.
   - The directory name equals the `name` field.
   - Use gerund form (`adding-a-migration`), lowercase, hyphens, at most 64 characters. `implement` is the one exception, kept short because the owner types it as a slash command.
   - Never use "helper", "utils" or a reserved word (`anthropic`, `claude`).
2. **Decide if it is a skill.** A skill is a procedure an agent loads on demand.
   - Always-true fact or one-line rule: `AGENTS.md`. Keep it short, because every session loads it.
   - Rule for certain files only: `.claude/rules/*.md` with a `paths:` list.
   - Something that must happen every time: a hook in `.claude/settings.json`.
   - Isolated, verbose or independent-review work: a subagent in `.claude/agents/<name>.md`.
   - Framework knowledge: the installed docs. `apps/web/AGENTS.md` points at `apps/web/node_modules/next/dist/docs/`.
   - Mistake made twice: hand off to `capturing-a-lesson` to pick the level.
3. **Pick location and group.** Read `references/skill-template.md`.
   - The body always lives at `.agents/skills/<name>/SKILL.md`, which Codex and Cursor read. Its frontmatter is only `name` and a quoted `description`.
   - Claude Code reads a stub instead: `.claude/skills/<name>/SKILL.md`, or `apps/web/.claude/skills/<name>/SKILL.md` for a web-only skill (it loads when Claude first touches files there). The stub repeats the name and description, carries the Claude-only keys (`paths`, `disable-model-invocation`, `argument-hint`, `allowed-tools`, `context`, `agent`), any live-context lines, and one line pointing at the body. `scripts/architecture/verify-skills-tree.test.ts` keeps the two in step.
   - A user-only skill also gets `.agents/skills/<name>/agents/openai.yaml` with `policy.allow_implicit_invocation: false`, which is how Codex reads `disable-model-invocation`.
   - Group (a) convention checklist: `name`, `description`, optional `paths`.
   - Group (b) silent convention: add `user-invocable: false`.
   - Group (c) user-only procedure with side effects or cost: `disable-model-invocation: true`, optional `argument-hint`, optional `allowed-tools` as one string.
   - One exception: a gate every agent must reach unprompted stays model-invocable even with side effects, takes its authority only from the task, says so in its first screen, and may follow user-only bodies as steps. `opening-a-pull-request` is the example.
   - Group (d) forked review: `context: fork` and `agent: <name>` with a matching `.claude/agents/<name>.md`.
   - Use no other frontmatter key.
4. **Write the description first.** Read `references/description-guide.md`.
   - Third person. At most 400 characters. State what the skill does, then "Use when" with the words an agent would see in a task.
   - Never summarize the steps. An agent that reads the summary skips the body.
   - Test it mentally against three prompts: one that must trigger, one that must not, one that must trigger in different words. Rewrite until all three come out right.
5. **Write three eval cases before the body.** Read `references/eval-cases.md`. Write one prompt that should trigger the skill, one that should not, and one where the agent must find a specific file from the checklist. Put them in `evals/<case>/` inside the skill directory.
6. **Draft the body.**
   - At most 150 lines. After compaction only the first 5,000 tokens of an invoked skill are kept, so put the most important instructions first.
   - Use a numbered checklist. Name the tool or command in each step.
   - Say "Read `references/<file>` when ..." for material to read and "Run `scripts/<file>` ..." for material to execute.
   - Link another skill by exact name only where a step hands off to it. Never copy its checklist.
   - Never put Claude Code's live context lines (an exclamation mark before a backticked command) or its arguments placeholder in the canonical body; Codex shows them as literal text. Write "run `<command>` and read the output" and "the text given after the skill name" instead, and keep the live versions in the Claude stub only.
7. **Move bulk into `references/`.** One level deep. At most 300 lines per file. Add a Contents list at the top past 100 lines. A template lifted from a real file opens with a comment naming the source path. No secrets, personal data or hosted identifiers: write a placeholder and say where to read the value.
8. **Add a script only for a deterministic check.** Bash with `set -euo pipefail`, executable, no hidden constants. The skill must say "Run `scripts/<file>` with its arguments".
9. **Verify every path and limit.** Run `bash .agents/skills/writing-a-skill/scripts/check-skill.sh <skill-dir>`. It checks frontmatter keys, name, description length, line limits, cited paths, `pnpm` script names, scripts, em-dashes and the number of evals. Fix every FAIL line.
10. **Format.** Run `pnpm exec prettier --write <skill-dir>`, then `pnpm exec prettier --check <skill-dir>`. `pnpm format:check` is part of `pnpm check`, so an unformatted skill fails CI.
11. **Validate.** Run `claude plugin validate --strict .agents/skills`, then the same for `.claude/skills` and `apps/web/.claude/skills`. Pass the parent directory. A folder that holds a `SKILL.md` is read as a plugin and asks for a manifest.
    - It catches unparseable frontmatter and a missing description. It does not check names, unknown keys or description length. Step 9 does.
    - Ask the user to run `/skill-doctor` for listing cost and usage, and `/doctor` or `/context` for listing size. You cannot run slash commands.
12. **Run the evals only with the user's approval.** `claude plugin eval` starts real agent runs on the user's credential. Verify the current `claude plugin eval` requirements before relying on it: it targets a plugin directory and may need a manifest. If a case shows the skill never fired, fix the description first.
13. **Add the row** to `references/library-index.md`. Then hand off to `finishing-a-change`.

## A skill is done when

- The frontmatter validates and step 9 prints OK.
- Every cited path exists and prettier passes.
- The three evals exist.
- The description was tested against at least one prompt that must not trigger it.

## References

- Read `references/skill-template.md` when choosing a group or starting a file. It has a skeleton for each group and what every field does.
- Read `references/description-guide.md` when writing or fixing a description, or when a skill does not fire.
- Read `references/eval-cases.md` when writing evals or reading eval results.
- Read `references/library-index.md` when checking for overlap, and when adding the new row.
- Run `scripts/check-skill.sh <skill-dir>` from the repository root for the convention check in step 9.
