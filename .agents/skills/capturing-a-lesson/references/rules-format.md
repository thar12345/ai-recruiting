# Path-scoped rules

A rule file is a short markdown file in `.claude/rules/` that loads only when the agent works on files that match its `paths:` globs. It is the right home for a one-line rule that applies to a subset of the repository and that no test can check.

The directory `.claude/rules/` does not exist yet. Creating it is fine, with the user's agreement, because the file loads for every contributor.

## Format

```text
---
paths:
  - "<glob>"
  - "<glob>"
---

One sentence stating the rule.

Why: the failing check or incident, in one sentence.
```

- The file name is a short kebab-case topic, for example `fixtures-synthetic-data.md`.
- `paths:` is a YAML list of globs relative to the repository root. Quote every glob. A bare `*` at the start of a YAML value is a syntax error.
- A rule file without `paths:` loads in every session and costs the same as an `AGENTS.md` line. Do not write one. If the rule is always true, use rung 5 deliberately instead.
- Keep the body to a few lines. If it needs a procedure, it is a skill step (rung 4). If a script could check it, it is a test (rung 1).
- Cite the failing check or incident in the body. Name no person. Hold no secret or personal data.
- One rule per file. A file that collects rules for an area is a rule dump.

## Before writing one

1. Search `.claude/rules/`, `AGENTS.md` and the skills for the same rule. Edit the existing line if one exists.
2. Confirm the globs match real files with `git ls-files '<glob>' | head`. A glob that matches nothing never loads.
3. Confirm no test already pins it. For copy and colour, `apps/web/src/i18n/catalog-usage.test.ts` and the design-system checks already catch part of the rule, so write only the uncovered remainder.
4. Show the user the file text and path, then wait for agreement.

## Example 1: synthetic fixture data

The directories `packages/contracts/test/fixtures`, `packages/integrations/test/fixtures` and `supabase/tests/fixtures` exist. `AGENTS.md` ("Security and authority") says to use synthetic fixtures and never paste personal data. The existing tests already use the reserved domain `example.invalid`, for example `packages/database/test/client.test.ts`.

File `.claude/rules/fixtures-synthetic-data.md`:

```text
---
paths:
  - "**/fixtures/**"
  - "**/test/**"
---

Use synthetic values in fixtures: addresses at `example.invalid`, invented names, and no real tokens, profiles or message bodies.

Why: AGENTS.md requires synthetic fixtures and sanitized test artifacts, and a copied real record cannot be un-leaked from history.
```

Treat this file as illustrative. Add it only if a real incident of real data in a fixture occurred, and then prefer a rung 1 scan if one can be written.

## Example 2: copy comes from the message catalogue

`AGENTS.md` ("Architecture and implementation rules") says user-visible and accessibility copy comes from `apps/web/messages/en.json`. `apps/web/src/i18n/catalog-usage.test.ts` catches duplicate and orphaned keys, but not a literal string typed into a component.

File `.claude/rules/web-copy-from-catalogue.md`:

```text
---
paths:
  - "apps/web/src/**/*.tsx"
---

User-visible and accessibility text comes from `apps/web/messages/en.json` through the translation helpers. Do not type literal copy in a component.

Why: a literal string skips review of product voice and is never found by the orphaned-key check in `apps/web/src/i18n/catalog-usage.test.ts`.
```

If this mistake repeats, first ask whether a lint rule could flag JSX text literals. That would be rung 1 and would replace this file. Hand off to `writing-ui-copy-and-tokens` for the copy conventions themselves.
