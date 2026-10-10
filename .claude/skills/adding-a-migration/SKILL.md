---
name: adding-a-migration
description: "Adds or changes Provena database objects through Supabase SQL migrations, with the grants, RLS, pgTAP, schema revision, backup classification and Prisma projection each change needs. Use when a task touches DDL, a private.* function, a grant, a trigger, a schema revision or floor, supabase/migrations, supabase/tests or packages/database."
paths: ["supabase/migrations/**", "supabase/tests/**", "packages/database/**"]
---

Follow `.agents/skills/adding-a-migration/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
