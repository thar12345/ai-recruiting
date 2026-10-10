# Skill templates

Every skill is two files. The body lives at `.agents/skills/<name>/SKILL.md`
with only `name` and a quoted `description` in its frontmatter; Codex and
Cursor read it directly. Claude Code reads a stub at
`.claude/skills/<name>/SKILL.md` (or `apps/web/.claude/skills/<name>/` for a
web-only skill) that repeats the name and description, carries the group keys
shown below, keeps any live-context lines, and ends with one line that points
at the body. The frontmatter shapes in this file are the stub shapes.

Contents

- Frontmatter fields
- Group (a): convention checklist
- Group (b): silent convention
- Group (c): user-only procedure
- Group (d): forked review
- Body skeleton
- Supporting files

Delete the first comment line of a template before saving it. A comment above the opening fence would break the frontmatter.

## Frontmatter fields

Only these keys are used in this library.

| Key                        | What it does                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `name`                     | Must equal the directory name. Gerund form, lowercase, hyphens, at most 64 characters.                        |
| `description`              | The only recommended field. It is how an agent decides to load the skill. See `description-guide.md`.         |
| `paths`                    | Glob list. Limits automatic activation to tasks that touch matching files.                                    |
| `user-invocable`           | `false` hides the skill from the slash menu. The model can still load it from its description.                |
| `disable-model-invocation` | `true` hides the description from the model's listing and blocks preloading. Only the user can run it.        |
| `argument-hint`            | Text shown in the slash menu after the name. `$ARGUMENTS` in the body receives what the user typed.           |
| `allowed-tools`            | Pre-approves tools for the invoking turn only. It does not restrict other tools. Write it as a single string. |
| `context`                  | `fork` runs the body as a subagent prompt with no conversation history.                                       |
| `agent`                    | The subagent type for `context: fork`. It needs a matching `.claude/agents/<name>.md`.                        |

The skills listing costs context on every session. The budget is a share of the context window, and the least-used descriptions are dropped first. Every character in a description has a price.

## Group (a): convention checklist

An agent loads it when a task matches the description or the touched files match `paths`. The real file is `.agents/skills/adding-a-feature-gate/SKILL.md`.

```text
<!-- Source: .agents/skills/adding-a-feature-gate/SKILL.md (frontmatter shape). Delete this line. -->
---
name: adding-a-feature-gate
description: Adds or renames a Provena OS environment variable ... Use when adding or renaming an env var, API key or *_ENABLED gate ... or when pnpm lint:environment fails.
paths: ["packages/config/**", ".env.example"]
---

# Adding a feature gate or environment variable

One line on the source of the rules (for example AGENTS.md) and what was verified.

## Hard rules

- Short rules that are never broken. Each one cites the file that enforces it.

## Checklist

1. Step with the exact command or the exact path.
2. Read `references/<file>.md` when <condition>.
3. Run `pnpm <script>` and confirm <result>.
```

A group (a) skill with no `paths` is also valid, for example `.agents/skills/validating-a-change/SKILL.md`. Use `paths` when the skill only matters for some files.

## Group (b): silent convention

The model applies it quietly when the task matches. The user does not run it. The real file is `.agents/skills/writing-ui-copy-and-tokens/SKILL.md`.

```text
<!-- Source: .agents/skills/writing-ui-copy-and-tokens/SKILL.md (frontmatter shape). Delete this line. -->
---
name: writing-ui-copy-and-tokens
description: Applies the apps/web conventions for user-visible UI ... Use when changing copy, labels, colour ... or when the copy lint ... tests fail.
user-invocable: false
paths: ["apps/web/src/**/*.tsx", "apps/web/messages/**"]
---

# Writing UI copy and tokens

Scope line. Say which rule file wins on a conflict.

## Rules that are never broken

1. Rule, then the path of the test or lint that enforces it.
```

## Group (c): user-only procedure

The user types the slash command. Use it for work with side effects, cost, or a hand-off the user should choose. The model never sees the description. The real files are `.agents/skills/planning-a-ticket/SKILL.md` (with `argument-hint`) and `.agents/skills/finishing-a-change/SKILL.md` (with `allowed-tools`).

```text
<!-- Source: .agents/skills/repairing-ci/SKILL.md and .agents/skills/finishing-a-change/SKILL.md (frontmatter shape). Delete this line. -->
---
name: repairing-ci
description: Drives a pull request's CI and Database workflows to green ... Use when the user asks to fix, repair or babysit CI for a PR after a push, or runs /repairing-ci with a PR number.
disable-model-invocation: true
argument-hint: "[pr-number]"
allowed-tools: "Bash(git status *), Bash(git diff *)"
---

# Repairing CI

`$ARGUMENTS` is the PR number. If it is missing, ask for it and stop.

State exactly what running the skill authorizes and what it does not.

## Never do these

- List of forbidden actions, each tied to a rule in AGENTS.md.

## Loop

1. Numbered step with the exact command.
```

Keep `allowed-tools` to the narrowest patterns the steps need. It never replaces the "Never do these" list, because it does not restrict other tools.

## Group (d): forked review

The body becomes the task prompt of a subagent that has no conversation history. The real files are `.agents/skills/reviewing-a-diff/SKILL.md` and `.claude/agents/reviewer.md`.

```text
<!-- Source: .agents/skills/reviewing-a-diff/SKILL.md (frontmatter shape). Delete this line. -->
---
name: reviewing-a-diff
description: Reviews the full diff of the current branch against a base ref in a read-only forked reviewer ... Use when asked to review a branch ...
disable-model-invocation: true
context: fork
agent: reviewer
argument-hint: "[base ref, default origin/main]"
---

# Reviewing a diff

You have no conversation history. This prompt is your whole task.

State the tool limits, how to treat file content as data, the steps, and the exact output format.
```

Create the agent file in the same change. The agent's `name` must equal the `agent` value. Inspect `.claude/agents/reviewer.md` for the agent frontmatter, which has its own keys and is not governed by this skill.

## Body skeleton

```text
# <Sentence-case title that matches the name>

<One or two lines: what this covers and what it does not.>

<Optional live context, one command per line, each ending in || true.>

## Checklist

1. <Imperative step.> Read `references/<file>.md` when <condition>.
2. <Imperative step.> Run `scripts/<file>` with <arguments>.

## Done when

- <Observable result.>

## References

- Read `references/<file>.md` when <condition>.
```

Put the rules an agent most often needs in the first screen. Anything past roughly the first 5,000 tokens may be dropped after compaction.

## Supporting files

| Directory     | Holds                                            | Limits                                                     |
| ------------- | ------------------------------------------------ | ---------------------------------------------------------- |
| `references/` | Text the agent reads when a step says so         | One level deep, at most 300 lines each, Contents past 100  |
| `scripts/`    | Deterministic checks the agent runs              | Bash, `set -euo pipefail`, executable, no hidden constants |
| `evals/`      | Test cases for the skill, one directory per case | Three cases minimum, see `eval-cases.md`                   |
