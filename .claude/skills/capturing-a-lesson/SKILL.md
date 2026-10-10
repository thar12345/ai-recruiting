---
name: capturing-a-lesson
description: "Records a repeated mistake at the highest level where the repository can enforce it (test or lint, hook, path-scoped rule, skill step, AGENTS.md line, or code comment) so AGENTS.md does not regrow. Use when an agent or person made the same mistake twice, or the user runs /capturing-a-lesson with one sentence."
disable-model-invocation: true
argument-hint: "[what went wrong, in one sentence]"
---

Lesson: `$ARGUMENTS`

Follow `.agents/skills/capturing-a-lesson/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
