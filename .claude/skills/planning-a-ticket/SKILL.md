---
name: planning-a-ticket
description: "Turns a Linear ticket (PRO-nnn) or a described task into a verified implementation plan with evidence, acceptance criteria, a PR stack and validation lanes, before code is written. Use when the user runs /planning-a-ticket or asks for a plan for work that is broad, risky or multi-PR."
disable-model-invocation: true
argument-hint: "[PRO-nnn or a short task description]"
---

Task: `$ARGUMENTS`

- Base commit: !`git rev-parse HEAD`
- Working tree: !`git status --short --branch`
- Date: !`date +%F`

Follow `.agents/skills/planning-a-ticket/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
