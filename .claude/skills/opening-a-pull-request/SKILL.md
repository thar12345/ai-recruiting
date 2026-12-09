---
name: opening-a-pull-request
description: "Makes a pull request merge-ready before it opens or turns ready for review, whoever started the work, and records the evidence in the Readiness section that the PR readiness check enforces. Use when a task says to open, publish, ship or hand off a pull request, before running gh pr create, or before marking a draft PR ready for review."
---

- Branch: !`git branch --show-current`
- Changed files: !`(git diff --name-only origin/main...HEAD; git status --short) 2>/dev/null || true`

Follow `.agents/skills/opening-a-pull-request/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
