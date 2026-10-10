---
name: writing-a-skill
description: "Creates or revises a skill in this repository's library so it follows the library conventions, cites verified paths and has evals before it is trusted. Use when the user runs /writing-a-skill, or asks to add, rewrite or audit a SKILL.md under .agents/skills or its Claude stub under .claude/skills."
disable-model-invocation: true
argument-hint: "[skill-name]"
---

Skill to write or revise: `$ARGUMENTS`

- Existing skills: !`ls .agents/skills 2>/dev/null || true`
- Skill files changed: !`git status --short .agents .claude apps/web/.claude 2>/dev/null || true`

Follow `.agents/skills/writing-a-skill/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
