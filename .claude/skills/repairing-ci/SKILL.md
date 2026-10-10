---
name: repairing-ci
description: "Drives a pull request's CI and Database workflows to green for its current head, or reports the specific blocker, without weakening any check. Use when the user asks to fix, repair or babysit CI for a PR after a push, or runs /repairing-ci with a PR number."
disable-model-invocation: true
argument-hint: "[pr-number]"
---

PR number: `$ARGUMENTS`

Follow `.agents/skills/repairing-ci/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
