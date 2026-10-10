---
name: maintaining-architecture-docs
description: "Decides whether a change alters the architecture and, if it does, updates exactly the affected pages in docs/architecture in house style. Use when a change adds an AI capability, provider, integration, Inngest function or cron, table, state machine, gate, deployable or data flow, or when asked whether docs need an update."
argument-hint: "[what changed: a sentence, a PR number, or a branch]"
---

Change to classify: `$ARGUMENTS`.

- Changed files: !`(git diff --name-only origin/main...HEAD; git status --short) 2>/dev/null || true`
- Current docs: !`ls docs/architecture 2>/dev/null || true`

Follow `.agents/skills/maintaining-architecture-docs/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
