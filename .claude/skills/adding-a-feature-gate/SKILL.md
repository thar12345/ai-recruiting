---
name: adding-a-feature-gate
description: "Adds or renames a Provena OS environment variable, provider API key or exact-1 enablement switch, and lists every file it must reach. Use when adding or renaming an env var, API key or *_ENABLED gate (TRIAGE_CLASSIFIER_ENABLED, SLACK_CLIENT_APPROVAL_ENABLED), editing .env.example, or when pnpm lint:environment fails."
paths: ["packages/config/**", ".env.example"]
---

Follow `.agents/skills/adding-a-feature-gate/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
