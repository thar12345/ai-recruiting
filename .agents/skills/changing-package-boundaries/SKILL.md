---
name: changing-package-boundaries
description: "Guides changes to Provena OS package exports, workspace dependencies and layer placement without breaking the import rules. Use when adding a package export or subpath, adding a workspace dependency, moving code between packages, importing something ESLint or dependency-cruiser rejects, or when lint:architecture, lint:dependencies or lint:code fails on an import."
---

# Changing package boundaries

Rules: `AGENTS.md` ("TypeScript/package boundaries", "Respect workspace dependency direction"). The configs are the authority: `dependency-cruiser.config.mjs`, `eslint.config.mjs`, `apps/web/eslint.config.mjs`, `apps/workflows/eslint.config.mjs`.

## First rules

- A rejected import means the code is in the wrong layer. Move the code or define a port. Do not loosen a rule, widen an allow list, or add a disable comment to get an import through.
- Import another package only as `@provena/<pkg>` or a subpath listed in its `exports`. Never `@provena/*/src/**`, `@provena/*/generated/**`, or a relative path into another package.
- `import type` counts. ESLint rejects it. dependency-cruiser does not see it (erased at compile time), so ESLint is the only guard for type imports.
- Declare every `@provena/*` package you import in the importing package's `package.json`. The root `package.json` lists workspace dependencies, which can hide a missing one.

## Decision table: "I want to import X from Y"

| From (Y)                                          | Import (X)                                                 | Allowed?                                                        | If not, put the code in                                                                                                     |
| ------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `domain`                                          | any `@provena/*`, npm package or `node:` module            | No                                                              | Keep domain pure. Pass data in as arguments.                                                                                |
| `contracts`                                       | `domain` (and `zod`)                                       | Yes                                                             |                                                                                                                             |
| `contracts`                                       | application, database, integrations, config, observability | No                                                              | Move the shared type down into `domain` or `contracts`.                                                                     |
| `application`                                     | `contracts`, `domain`                                      | Yes                                                             |                                                                                                                             |
| `application`                                     | database, integrations, config, observability, SDKs        | No                                                              | Define a port in `application`. Implement it in `database` or `integrations`.                                               |
| `database`                                        | `application`, `domain`                                    | Yes                                                             |                                                                                                                             |
| `database`                                        | contracts, integrations, config, observability             | No                                                              | Use an `application` port type. Let the app map between shapes.                                                             |
| `integrations`                                    | `application`, `contracts`, `domain`                       | Yes                                                             |                                                                                                                             |
| `integrations`                                    | database, config, observability                            | No                                                              | Take settings as arguments. The app composes config and adapters.                                                           |
| `config`, `observability`                         | any `@provena/*`                                           | No                                                              | Keep them leaf packages. Pass values in.                                                                                    |
| `testkit`                                         | `domain`, `contracts`, `application`, `integrations`       | Declared dependencies only (see layer-matrix)                   | Anything else needs a reason in review.                                                                                     |
| any package                                       | an app                                                     | No                                                              | Move the shared code into a package.                                                                                        |
| an app                                            | package internals or a relative path into `packages/`      | No                                                              | Add a reviewed export (procedure A).                                                                                        |
| `apps/web` and `apps/workflows`                   | each other                                                 | No (one e2e fixture is exempt)                                  | Share through a package.                                                                                                    |
| web or workflows production `src`                 | `@provena/testkit`                                         | No (tests are exempt)                                           | Use the testkit only from `*.test.ts(x)`, or web `src/test/`.                                                               |
| `apps/web/src`                                    | `@provena/config`                                          | Only `web-public`, `web-server`, `web-readiness`                | A web-safe config subpath.                                                                                                  |
| `apps/workflows/src`                              | `@provena/config`                                          | Only `workflows`, `workflows-readiness`                         | A workflows config subpath.                                                                                                 |
| `apps/web/src`                                    | `@provena/integrations`                                    | Only `<provider>/ingress`, `slack/interactive`, `slack/compose` | Run the provider call in `apps/workflows`.                                                                                  |
| `apps/web/src/server/job-description-resolver.ts` | `@provena/integrations/jd-extraction`                      | Yes, this file only; never from a client file                   | Keep the call in that server module.                                                                                        |
| `apps/web/src/server/agent-chat-model.ts`         | `@provena/integrations/agent-chat/ai-sdk`                  | Yes, this file only; never from a client file                   | Keep the call in that server module.                                                                                        |
| `apps/web/src`                                    | `ai`, `@ai-sdk/*`                                          | `ai` for stream helpers and types only; never `@ai-sdk/*`       | Run the model call in the designated adapter file.                                                                          |
| anywhere                                          | `@provena/config` or `@provena/integrations` (bare root)   | No (no root export)                                             | Use a subpath.                                                                                                              |
| anywhere except the checklist evaluator           | `packages/domain/src/first-name-gender*`                   | No (one importer)                                               | Call the evaluator in `packages/application/src/sourcing-checklist-evaluator.ts`. Do not re-export the table from a barrel. |
| any file                                          | a cycle                                                    | No (`no-circular-dependencies`)                                 | Extract the shared piece into the lower layer.                                                                              |

Read `references/layer-matrix.md` for rule names and the cases tooling does not cover.

## A. Add a subpath export

1. Prefer the package barrel. `application` and `contracts` expose only `.`. `config` and `integrations` have no root, so every new entry is a subpath. Read `references/exports-map.md` for the naming pattern.
2. Add `"./<name>": "./src/<file>.ts"` to `exports` in `packages/<pkg>/package.json`. Point inside `src/`.
3. Start the entry with `import "server-only";` if it touches credentials, a provider SDK, or the database. Leave it off only for client-safe code (`config/web-public`, `integrations/slack/compose`).
4. Check each consumer against the table. Web and workflows narrow config and integrations further. A new `<provider>/ingress` is web-approved by the web pattern. Anything else for web needs an `apps/web/eslint.config.mjs` change, which widens the web trust boundary and needs explicit review.
5. Add cases to `scripts/architecture/verify-boundaries.ts`: an allowed case for each approved consumer, and a forbidden case for each app that must not reach it. Read `references/verify-boundaries-cases.md`.
6. Run the commands in "Run the checks".

## B. Add a workspace dependency

1. Check the table first. If the direction is not allowed, do not add the dependency. Use procedure C.
2. Add `"@provena/<pkg>": "workspace:*"` to `dependencies` of the consuming `package.json`. Use `devDependencies` for `@provena/testkit` in apps.
3. Do not add an npm package without a current requirement (`AGENTS.md`). If one is needed, pin an exact version like the other `packages/*` manifests. `domain` takes none.
4. Run `pnpm install` once to update `pnpm-lock.yaml`, then confirm `pnpm install --frozen-lockfile` passes. CI installs with the frozen flag and runs `pnpm audit` (`.github/workflows/ci.yml`).
5. A new layer edge also needs `dependency-cruiser.config.mjs` and `eslint.config.mjs` changes plus tests in `scripts/architecture/verify-boundaries.ts` and `scripts/architecture/fixtures/`. That is a rule change. State it in the review notes.
6. Run the commands in "Run the checks".

## C. Move a module across layers

1. List what the module imports. The lowest layer that allows all of them is its home. If it needs two layers that cannot meet, split it: pure rules to `domain`, schemas to `contracts`, use case and port to `application`, adapter to `database` or `integrations`.
2. Move the file and its tests together. Tests follow the same boundary rules as source.
3. Export it through the new package's barrel or a reviewed subpath. Update every importer to the public path. Delete the old export and any re-export shim.
4. Update `package.json` dependencies on both sides (procedure B). Remove a dependency that is no longer used.
5. If you moved the first-name table, the evaluator or a web-approved integration, re-read the rule that names the file. Its path lists are literal.
6. Run the commands in "Run the checks". Then read `references/layer-matrix.md` "Not covered by tooling".

## Run the checks

| Command                  | What it proves                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `pnpm lint:dependencies` | dependency-cruiser over `apps packages`: layer, public-export, cycle, testkit and app rules    |
| `pnpm lint:code`         | ESLint for web, workflows, `packages` and `scripts/**/*.ts`: import patterns and private paths |
| `pnpm lint:architecture` | `verify-boundaries.ts`, then migration, schema, catalog and `lint:environment` checks          |
| `pnpm lint`              | all three above                                                                                |
| `pnpm typecheck`         | resolution of every new export and dependency                                                  |
| `pnpm build:test`        | provider-free web build, then a scan of client chunks for the first-name table marker          |

Failure shapes:

- dependency-cruiser: `error <rule-name>: <from> → <to>`, then `x N dependency violations`.
- ESLint: `'<module>' import is restricted from being used by a pattern. <message>  no-restricted-imports`.
- `verify-boundaries.ts`: `<case name>: approved import was rejected` or `<case name>: forbidden import was accepted`.
- `no-unresolved-imports: packages/database/src/client.ts → ./generated/prisma/client.ts` means the Prisma client is not generated. Run `pnpm db:generate`. It is not a boundary problem.
- `lint:environment` (`packages/config/scripts/verify-environment-access.ts`) prints `<file>:<line> process.env.<NAME> is outside its reviewed bootstrap boundary`. It is the boundary for `process.env`. Code outside `@provena/config` reads settings through a config subpath.

A new package also needs its own `packageBoundary` and `privateCrossPackageBoundary` rules, an ESLint block, and cases in `verify-boundaries.ts`. The `packages/*` glob in `pnpm-workspace.yaml` already includes it.

Hand-offs: a new provider adapter subpath goes through `adding-a-provider-adapter`. A new feature gate or environment variable goes through `adding-a-feature-gate`. Before handing off, follow `validating-a-change` (`pnpm check` is the gate).
