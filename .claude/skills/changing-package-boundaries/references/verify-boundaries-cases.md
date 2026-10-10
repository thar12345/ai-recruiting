# verify-boundaries cases

`scripts/architecture/verify-boundaries.ts` is the test for the boundary configs. `pnpm lint:architecture` runs it first (`tsx scripts/architecture/verify-boundaries.ts`). It prints nothing and exits 0 on success. Run it alone with `pnpm exec tsx scripts/architecture/verify-boundaries.ts`.

## Contents

- What the file does
- ESLint cases
- Dependency-cruiser fixtures
- Add an ESLint case
- Add a dependency-cruiser fixture
- What is and is not covered today

## What the file does

1. Reads `packages/integrations/package.json` and asserts `exports` has `./jd-extraction` and has no `.`.
2. Builds three `ESLint` instances, one per config: root `eslint.config.mjs`, `apps/web/eslint.config.mjs`, `apps/workflows/eslint.config.mjs`.
3. For each instance, lints synthetic source text with `verifyEslintCases(eslint, filePath, cases)`.
4. Runs `depcruise` against small fixture trees and asserts exit status and rule names.

## ESLint cases

A case is:

```ts
type ImportCase = {
  allowed: boolean;
  name: string;
  ruleId?: "no-restricted-imports" | "no-restricted-syntax";
  source: string;
};
```

`verifyEslintCases` calls `eslint.lintText(source, { filePath })` and asserts:

- No fatal parse error (`fatalErrorCount` is 0). A bad snippet fails with the ESLint message.
- It keeps only messages whose `ruleId` equals `ruleId ?? "no-restricted-imports"`.
- `allowed: true` means that list is empty. `allowed: false` means it is not.

The `filePath` selects which config block applies, because the blocks match by file glob. Pick a path the block would match:

| Instance and working directory                   | `filePath` used today                         | What it exercises                              |
| ------------------------------------------------ | --------------------------------------------- | ---------------------------------------------- |
| root config, cwd = repository root               | `packages/testkit/src/fixture.ts`             | public-boundary patterns and bare roots only   |
| web config, `process.chdir(webRoot)`             | `src/features/fixture.ts`                     | web config, integrations, testkit rules        |
| web config                                       | `src/server/job-description-resolver.ts`      | the `jd-extraction` exemption and client rules |
| web config                                       | `src/server/actions/jd-extraction-fixture.ts` | `jd-extraction` rejected outside the resolver  |
| workflows config, `process.chdir(workflowsRoot)` | `src/inngest/fixture.ts`                      | workflows config, testkit, React rules         |

The app configs use relative globs (`src/**/*.{ts,tsx}`), so the script changes the working directory to the app and restores it in a `finally` block. Keep that pattern.

Use `ruleId: "no-restricted-syntax"` for dynamic `import()`, re-exports, and `"use client"` files. Static `import` cases use the default `no-restricted-imports`.

Write the `source` as the smallest snippet that triggers the rule: `import "@provena/config/web-public";`. Use `void import("...")` for dynamic imports. Use `declare const name: string;` to build a computed specifier. Start the source with `"use client";\n` to make a client component.

## Dependency-cruiser fixtures

`runDependencyFixture(...inputs)` runs `depcruise --config dependency-cruiser.config.mjs <inputs>` with `cwd` set to `scripts/architecture/fixtures/`. That folder's `dependency-cruiser.config.mjs` spreads the root config and swaps `tsConfig` for the fixtures' `tsconfig.json`. That tsconfig maps `@provena/*` to `./packages/*/src/index.ts`, so only barrel imports resolve. Subpath exports cannot be exercised here.

The rule paths are relative (`^packages/domain/`, `^apps/`), so a fixture must sit at a matching path under the fixtures folder.

| Assertion today                             | Inputs                                                                      | Expected                                                                                                   |
| ------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| approved public export passes               | `apps/web/public.ts`, `packages/contracts/src/public.ts`                    | status 0                                                                                                   |
| relative imports into another package fail  | `apps/web/private.ts`, `packages/contracts/src/private.ts`                  | status not 0; output matches `apps-use-public-package-exports` and `contracts-uses-public-package-exports` |
| an app importing the first-name table fails | `apps/web/first-name-gender.ts`, `packages/domain/src/first-name-gender.ts` | status not 0; output matches `first-name-gender-table-has-one-importer`                                    |
| a cycle fails                               | `packages/domain/src/cycle-a.ts`                                            | status not 0; output matches `no-circular-dependencies`                                                    |

Fixture files are tiny: `import "../../packages/database/src/index.ts";` followed by `export {};`.

## Add an ESLint case

1. Pick the instance and `filePath` from the table above. Add a new `verifyEslintCases` call only when no existing path reaches the block you changed (for example, a `packages/application/src/fixture.ts` path to test an `application` layer rule).
2. Add an `allowed: true` case for the import you approved, in the context where it is approved.
3. Add an `allowed: false` case for each neighbour that must stay closed: the other app, the sibling subpath, the dynamic form, the re-export form.
4. Use a descriptive `name`. It prefixes every failure message.
5. Run `pnpm exec tsx scripts/architecture/verify-boundaries.ts`. Then run `pnpm lint:code`.
6. A forbidden case proves little without an allowed twin on the same `filePath`. Make sure both exist.

Typical sets:

- New web-approved integrations subpath: allowed static case, allowed dynamic literal case (`ruleId: "no-restricted-syntax"`), and a forbidden case for a sibling that looks similar.
- New workflows-only subpath: forbidden static and dynamic cases in the web `src/features/fixture.ts` context, like `slack/execution`.
- New config subpath: a forbidden case in each app that must not read it, as the existing `web config/${subpath}` and `workflows config/${subpath}` loops do. Add the new name to the matching array.
- Changed layer rule: an allowed and a forbidden case in a new root-config call.

## Add a dependency-cruiser fixture

1. Add the smallest files under `scripts/architecture/fixtures/` at paths that match the rule's `from` and `to` regexes.
2. Add a `runDependencyFixture(...)` call, assert `status` is `0` or not `0`, and `assert.match` the rule name against `stdout + stderr`.
3. Keep an allowed twin so the rule cannot pass by failing everything.
4. Fixtures are excluded from `tsconfig.scripts.json` and are not passed to the root `depcruise` run, so they do not break `pnpm lint:dependencies` or `pnpm typecheck`. They are still linted by ESLint under `scripts/**/*.ts`.

## What is and is not covered today

Re-read the file before relying on this list.

- Covered by ESLint cases: the bare roots and private paths in the root config; the full web integrations and config allow lists; the `jd-extraction` exemption; the workflows config allow list; testkit and React in both apps.
- Not covered by any case: the layer patterns (`internalPackages(...)` blocks for contracts, application, database, integrations), `frameworkImports`, and most dependency-cruiser rules (`*-package-boundary`, `domain-has-no-runtime-dependencies`, `packages-do-not-import-deployables`, `deployables-do-not-import-each-other`, `workflows-does-not-import-web`, the two testkit rules). A change to those rules should add a case or fixture.

The client-bundle check is separate. `scripts/architecture/verify-web-client-bundle.ts` exports `findMarkerInClientChunks(staticDirectory, marker)`. `scripts/test/run-provider-free.ts build-web` (`pnpm build:test`) calls it on `apps/web/.next/static` after the provider-free build, with the first-name table marker. Its unit tests are in `scripts/architecture/verify-web-client-bundle.test.ts` and run under `pnpm test:scripts`.
