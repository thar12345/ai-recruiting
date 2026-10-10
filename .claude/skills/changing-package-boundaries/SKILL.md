---
name: changing-package-boundaries
description: "Guides changes to Provena OS package exports, workspace dependencies and layer placement without breaking the import rules. Use when adding a package export or subpath, adding a workspace dependency, moving code between packages, importing something ESLint or dependency-cruiser rejects, or when lint:architecture, lint:dependencies or lint:code fails on an import."
paths:
  [
    "packages/*/package.json",
    "eslint.config.mjs",
    "dependency-cruiser.config.mjs",
    "scripts/architecture/**",
    "apps/*/eslint.config.mjs",
  ]
---

Follow `.agents/skills/changing-package-boundaries/SKILL.md`. Its `references/` and `scripts/` paths are relative to that
directory.
