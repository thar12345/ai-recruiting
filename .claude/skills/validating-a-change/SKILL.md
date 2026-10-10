---
name: validating-a-change
description: "Chooses and orders the local checks for a Provena OS diff, explains the local stack-state rules, and sets the evidence a hand-off must carry. Use when about to hand off, picking which checks to run, seeing many unrelated failures at once, or when a local check fails on stack state."
---

Changed files: !`(git diff --name-only origin/main...HEAD; git status --short) 2>/dev/null || true`

Follow `.agents/skills/validating-a-change/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
