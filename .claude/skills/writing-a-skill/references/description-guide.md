# Description guide

Contents

- What a description is for
- The formula
- The trigger-term method
- Good and bad examples
- The three-prompt test
- When a skill never fires

## What a description is for

An agent sees only the name and description of every skill until it decides to load one. The description is the whole trigger. Two budgets apply:

- The limit is 400 characters per description in this library.
- The listing shares a budget of about one percent of the context window. When it is full, the least-used descriptions are dropped first. A long description costs every other skill.

For a group (c) skill with `disable-model-invocation: true`, the model never sees the description. The user reads it in the slash menu. Write it for a person, and keep the `Use when the user runs /<name>` clause so the intent is clear.

## The formula

```text
<Verb>s <object and outcome>. Use when <trigger term>, <trigger term>, or <failing check>.
```

- Third person. Start with a verb: "Adds", "Chooses", "Drives". Not "I", "You" or "This skill".
- The first sentence says what the skill does for the task. It does not list the steps.
- The second sentence starts with "Use when" and holds the words an agent will actually see.
- Never summarize the procedure. An agent that reads a summary follows it and skips the body.

## The trigger-term method

Collect the words from real work, not from the skill's own body.

1. Run `git log --oneline` and search it for past changes of this kind. Note the nouns in the subjects.
2. Open two or three real tickets or task descriptions. Note how people name the work, including wrong names.
3. Note file names and directories the work touches, for example `*.test.sql` or `apps/workflows/`.
4. Note the failing command or error text someone would paste, for example `pnpm lint:architecture`.
5. Note the named identifiers an agent greps for, for example a variable name pattern such as `*_ENABLED`.
6. Keep the six to ten terms that separate this skill from its neighbours. Drop words that every task in the repository contains, such as "code" or "change".
7. Put the terms in the "Use when" clause. If `paths` is set, do not repeat the globs as prose.

To see the library's current listing text and its cost, run `grep -H '^description:' .claude/skills/*/SKILL.md apps/web/.claude/skills/*/SKILL.md`. Read two or three before writing a new one, and check that the new one does not share trigger terms with a neighbour.

## Good and bad examples

These use a made-up skill, `adding-a-cron-job`, so they do not drift when real descriptions change.

| Kind | Text                                                                                                                                                                               | Why                                                                                     |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Bad  | Helps with cron jobs.                                                                                                                                                              | No outcome, no trigger terms, "helps with" is vague.                                    |
| Bad  | I can add a scheduled function. First I create the event contract, then I write the function, then I register it, then I add tests.                                                | First person. Summarizes the steps, so an agent follows it and skips the body.          |
| Bad  | Use this skill for anything involving background work, workflows, events, queues, jobs, schedules or timers in the repository.                                                     | Matches every background task, so it fires on the wrong ones and crowds out neighbours. |
| Bad  | Adds a recurring job. Use when needed.                                                                                                                                             | "When needed" gives no term to match.                                                   |
| Good | Adds a scheduled worker function that runs on a cron trigger and lists every file it must reach. Use when adding a cron, a nightly or hourly job, or changing the schedule of one. | States the outcome, names the trigger words, stays under the limit.                     |
| Good | Adds a scheduled worker function ... Use when adding a cron or nightly job, when `pnpm lint:architecture` rejects a workflow import, or when a cron never fires.                   | Adds a failing command and a symptom, which agents often paste.                         |

Notes:

- Name the neighbour when two skills are easy to confuse: "For a new event handler without a schedule, use `adding-an-inngest-function`." Do this only if it fits in the limit.
- Quote exact identifiers an agent will grep for. A pattern such as `*_ENABLED` matches more tasks than a prose description of it.
- Do not put the date, a version, or a count in a description.

## The three-prompt test

Before saving, write three prompts and decide for each whether the description makes an agent load the skill.

1. A prompt that must trigger, written with the trigger terms.
2. A prompt that must not trigger. Make it adjacent: it shares one word with the description but needs a different skill or none. If the description matches it, narrow the description.
3. A prompt that must trigger but uses different words, such as a synonym or a pasted error. If the description misses it, add that term.

Keep the three prompts. They become eval cases 1 and 2, and the third seeds case 3. See `eval-cases.md`.

## When a skill never fires

The most common first finding from an eval run is that the skill never fired. That is a description problem. Work through this in order:

1. Does the skill's `name` equal its directory name, and does the file parse? Run `claude plugin validate --strict .claude/skills`.
2. Is `disable-model-invocation: true` set by mistake? That hides the skill from the model.
3. Does `paths` exclude the files the task touches? A skill with `paths` activates only for matching files.
4. Do the trigger terms appear in the prompt? Compare the prompt with the "Use when" clause word by word.
5. Is the description so long that it was cut, or so general that a neighbour wins? Run `/skill-doctor` for listing cost and usage.
6. Shorten and sharpen the description, then rerun the failing prompt before touching the body.
