---
name: implementing-a-linear-project
description: "Delivers every ticket of a Linear project, or one Linear issue, as a validated pull request in dependency order, with a planner and an implementer agent per ticket, and never merges. Use when the user runs /implementing-a-linear-project with a project link, a project name or an issue id such as PRO-123, or asks to implement, ship or work through all the tickets in a Linear project."
disable-model-invocation: true
argument-hint: "[Linear project link or issue id] [planning and implementation models and effort] [overrides]"
---

Input: `$ARGUMENTS`

- Base commit: !`git rev-parse origin/main`
- Working tree: !`git status --short --branch`

Follow `.agents/skills/implementing-a-linear-project/SKILL.md`. Its `references/` and `scripts/` paths are relative to
that directory.
