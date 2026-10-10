---
name: operating-runbooks
description: "Provides step-by-step operational runbooks as references, each step labelled with whether it needs explicit approval, for alarms, restores, backlogs, provider and credential incidents, sending authority, Member bootstrap, Triage enablement and failed releases. Use when a user names a runbook or reports an operational incident."
argument-hint: "[runbook name, or 'list']"
disable-model-invocation: true
---

Requested: `$ARGUMENTS`

Follow `.agents/skills/operating-runbooks/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
