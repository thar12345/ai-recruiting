---
name: preflighting-a-release
description: "Checks, read-only, whether a staging or production release of a main commit is ready, and writes a go/no-go report with the exact dispatch the operator would run. Use when the user asks if a release is ready, wants a pre-release check, or runs /preflighting-a-release."
disable-model-invocation: true
argument-hint: "[staging|production] [sha]"
---

Target and sha: `$ARGUMENTS`

Follow `.agents/skills/preflighting-a-release/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
