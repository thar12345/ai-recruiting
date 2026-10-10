---
name: adding-a-provider-adapter
description: "Adds or changes an adapter between an application port and an external provider so it fails closed, validates what it receives and cannot contact anyone twice. Use when adding an external provider call, endpoint, webhook or AI capability (OpenAI, Crustdata, Instantly, Slack, bounded HTTPS fetch) or changing an existing adapter's contract."
paths: ["packages/integrations/**", "packages/application/src/**"]
---

Follow `.agents/skills/adding-a-provider-adapter/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
