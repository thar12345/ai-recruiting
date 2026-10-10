---
name: reviewing-a-diff
description: "Reviews the full diff of the current branch against a base ref in a read-only forked reviewer and reports only actionable defects, ranked by severity, tied to this repository's rules and CI enforcement points. Use when asked to review a branch, a stacked PR layer, or a pending change before handoff."
disable-model-invocation: true
context: fork
agent: reviewer
argument-hint: "[base ref, default origin/main]"
---

Base ref: `$ARGUMENTS` (default `origin/main`). You have no conversation history; this prompt is your whole task.

Read `.agents/skills/reviewing-a-diff/SKILL.md` and follow it as your whole task. Its `references/` and `scripts/` paths are relative to that
directory.
