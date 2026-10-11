---
name: delivering-a-project
description: "Takes a Linear project or a list of PRO-nnn tickets from plan to one pull request per ticket, running independent tickets in parallel and stacking dependent ones. Use when the user runs /delivering-a-project or asks to deliver, build or implement a whole project or a set of tickets."
disable-model-invocation: true
argument-hint: "[Linear project, or PRO-nnn ids]"
---

Project: `$ARGUMENTS`

- Base commit: !`git rev-parse HEAD`
- Working tree: !`git status --short --branch`

Follow `.agents/skills/delivering-a-project/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
