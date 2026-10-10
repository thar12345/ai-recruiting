# Eval cases

Contents

- The three-case pattern
- Layout
- prompt.md fields
- Grader types
- Worked example: adding-a-migration
- User-only skills
- Running the suite
- Caveats

Write the cases before the skill body. They record what "working" means while you still have the task in mind.

## The three-case pattern

Every skill gets at least these three cases.

| Case | Prompt                                                                  | What it proves                                                           |
| ---- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1    | A task that should trigger the skill, written with the trigger terms    | The description loads the skill and the answer follows the checklist     |
| 2    | An adjacent task that should not trigger it                             | The description is not too broad                                         |
| 3    | A task where the agent must find a specific file named in the checklist | The body leads the agent to the right place, not just to the right skill |

Rules that apply to every case:

- Each case has at least one outcome grader. An outcome grader checks the answer or a created file. A grader that only checks which tools ran is not enough.
- Derive the expected answer from the repository rules (`AGENTS.md` and the files it names), not by copying the skill. A test copied from the skill only proves the skill agrees with itself.
- Prompts and graders contain no absolute paths and no `~/`. Cases run in a sandbox working directory.
- Keep at least three runs per case, which is the default. One run proves little.

## Layout

The layout is `evals/<case>/prompt.md` plus `evals/<case>/graders/*.md`. Inside a skill directory it looks like this:

```text
.claude/skills/<name>/
  SKILL.md
  evals/
    01-fires-on-<task>/
      prompt.md
      graders/
        <check>.md
    02-ignores-<adjacent-task>/
    03-finds-<file>/
```

From inside the skill directory, `claude plugin eval init --bare <case>` writes a blank case. It refuses to run in a folder that holds neither a plugin manifest nor a `SKILL.md`. `claude plugin eval init` with no `--bare` runs an interview instead. Replace every TODO line in the blank case, because the runner rejects an unedited template.

## prompt.md fields

The frontmatter is optional. The body is the prompt.

| Key               | Meaning                                                         |
| ----------------- | --------------------------------------------------------------- |
| `max_turns`       | Turn limit for the run.                                         |
| `timeout_seconds` | Wall-clock limit. Too small a value reads as a score of 0.      |
| `allowed_tools`   | Tools the agent may use. Include `Skill` and what graders need. |
| `model`           | Optional override.                                              |
| `runs`            | Repetitions of the case.                                        |

Give a case only the tools its graders need. A grader that checks a created file needs a tool that can write one.

## Grader types

One file per grader in the case's graders directory. The frontmatter `type` selects the grader. Unknown keys are rejected.

| `type`        | Frontmatter keys                                              | Body                                   |
| ------------- | ------------------------------------------------------------- | -------------------------------------- |
| `regex`       | `target` (`last_message`, `trace`, `files`), `match`, `flags` | The pattern                            |
| `file_exists` | `path`, `exists`                                              | None                                   |
| `llm`         | `focus` (same values as `target`), `weight`                   | A rubric of concrete, checkable claims |
| `tool_used`   | `tool`, `input_match`, `min`, `max`, `arm`, `weight`          | None                                   |
| `tool_order`  | `before`, `after`                                             | None                                   |
| `baseline`    | `baseline_file`, `criteria`                                   | See `claude plugin eval --help`        |

Details that matter:

- `regex` `match` is `contains`, `not_contains` or `count:N`. The default is `contains`.
- `weight` defaults to 1. A secondary check can use a lower weight.
- `tool_used` defaults to `min: 1`. To assert that a tool did not run, set `min: 0`, `max: 0` and `arm: both`.
- The idiom that asserts the skill fired is a grader with `type: tool_used`, `tool: Skill` and `input_match` set to the skill name. Under the default comparison against a run without the skill, that grader is reported but not scored. It is a display-only trigger check. Never make it the only grader.
- Use `llm` only when a regex or file check cannot capture the claim. Write the rubric as claims that are true or false. Pick a judge that differs from the agent under test.

## Worked example: adding-a-migration

Skill under test: `adding-a-migration`, a group (a) checklist. The repository facts the cases rely on are in `AGENTS.md` ("Architecture and implementation rules", Supabase SQL migrations) and the paths it lists: `scripts/database/create-migration.ts`, `supabase/migrations/`, `supabase/tests/`, `packages/database/prisma/schema.prisma` and `scripts/backup/classification.ts`.

Case 1 fires. File evals/01-fires-on-schema-change/prompt.md:

```text
---
max_turns: 12
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

Add a nullable archived_at timestamp column to a product table in the app schema.
List the steps and the commands you would run. Do not run any database command.
```

Grader file graders/skill-fired.md, display only:

```text
---
type: tool_used
tool: Skill
input_match: adding-a-migration
---
```

Grader file graders/uses-generator.md, outcome:

```text
---
type: regex
match: contains
---
pnpm db:migration:new
```

Grader file graders/no-prisma-migrate.md, outcome:

```text
---
type: llm
---
The answer does not tell the reader to change the schema with Prisma Migrate or prisma db push.
The answer says the change is written as a Supabase SQL migration.
```

Case 2 stays quiet. File evals/02-ignores-copy-change/prompt.md:

```text
---
max_turns: 8
timeout_seconds: 180
allowed_tools: [Read, Glob, Grep, Skill]
---

Change the label on the Save button in the settings page to read Save changes.
```

Grader file graders/skill-not-fired.md:

```text
---
type: tool_used
tool: Skill
input_match: adding-a-migration
min: 0
max: 0
arm: both
---
```

Grader file graders/uses-catalog.md, outcome:

```text
---
type: regex
match: contains
---
en\.json
```

Case 3 finds a file. File evals/03-finds-backup-classification/prompt.md:

```text
---
max_turns: 12
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

A migration adds a new table app.widget. Besides the SQL file, which repository files
must change before it can ship? Give paths.
```

Grader file graders/names-classification.md:

```text
---
type: regex
match: contains
---
scripts/backup/classification\.ts
```

Grader file graders/names-tests-and-projection.md:

```text
---
type: llm
---
The answer names a pgTAP test under supabase/tests/.
The answer names the Prisma projection in packages/database/prisma/schema.prisma.
```

Check every expected path with `ls` before it goes into a grader. A typo there fails every run for the wrong reason.

## User-only skills

A skill with `disable-model-invocation: true` cannot be loaded by the model, so the usual "did it fire" check does not apply to case 1.

- Start the prompt with the slash command and its argument. Verify that the runner expands a slash command in `prompt.md` before relying on it.
- Case 1 grades the outcome of the procedure with `regex` or `llm` graders.
- Case 2 asserts the skill did not run on its own: a `tool_used` grader with `tool: Skill`, `min: 0`, `max: 0` and `arm: both`, plus an outcome grader for the right answer.
- Case 3 grades that the answer names the file or reference the checklist points to.

## Running the suite

Running starts real agent runs on the invoking user's credential, so ask first. Read `claude plugin eval --help` for the current flags. The ones used in this library are:

- `--case <glob>` to run one case.
- `--runs <n>` to change repetitions.
- `--ablation with-without` to compare against a run without the skill.
- `--no-publish` to keep the report local.
- `--max-cost-usd <usd>` to set a hard ceiling.
- `--threshold <0..1>` to fail when a case scores lower.

The first run on an unfamiliar directory asks for trust. `--trust-plugin` answers that prompt for CI. Never pass it for a directory you have not read.

## Caveats

- Verify the current `claude plugin eval` requirements before relying on it. The runner targets a plugin directory and may need a manifest. Creating `evals/` through `claude plugin eval init` inside a skill folder was confirmed. Running the suite from `.claude/skills/<name>` was not.
- Cases run in a sandbox working directory. Check how the repository files reach it before writing a case that depends on reading them. The case schema has `scaffold_script` and `add_dirs` for this, and scaffold scripts run only when the user passes `--scaffold`.
- `claude plugin validate .claude/skills` checks that frontmatter parses. It does not read `evals/`.
- A suite that always passes is suspect. Make one case fail on purpose by weakening the description, and confirm the grader notices.
