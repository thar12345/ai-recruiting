# Naming templates per layer

Use `<area>` for a product area (for example `triage`, `sourcing`, `outreach`), `<capability>` for a use case, `<concept>` for a domain idea and `<x>` for a screen or action name. Copy the nearest sibling before inventing a new shape. Every path below was checked against the repository.

## Contents

- Packages
- Database
- Workflows
- Web
- Tests and scripts
- Wiring checklist per new file

## Packages

| Layer        | Source                                                                                  | Test                                                                                      | Also touch                                                                                                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain       | `packages/domain/src/<concept>.ts`, or `packages/domain/src/<area>/<concept>.ts`        | `packages/domain/test/<concept>.test.ts`, or `packages/domain/test/<area>/`               | Export from `packages/domain/src/index.ts`. Shared cases: `packages/domain/src/<concept>.vectors.json` read by `packages/domain/test/<concept>-conformance.test.ts` (see `company-suppression.vectors.json`). |
| Contracts    | `packages/contracts/src/<thing>.ts`                                                     | `packages/contracts/test/<thing>.test.ts`, samples in `packages/contracts/test/fixtures/` | Re-export from `packages/contracts/src/index.ts`. Event names and envelopes go in `packages/contracts/src/outbox-events.ts`.                                                                                  |
| Application  | `packages/application/src/<capability>.ts`, or `packages/application/src/<area>/<x>.ts` | `packages/application/test/<capability>.test.ts`, or `packages/application/test/<area>/`  | Export from `packages/application/src/index.ts`. Ports sit beside the use case or in `<area>/ports.ts` or `<capability>-port.ts`. Shared cases: `packages/application/test/<x>.vectors.json`.                 |
| Database     | `packages/database/src/<capability>-repository.ts`                                      | `packages/database/test/<capability>-repository.test.ts`                                  | Factory `create<Capability>Repository(execute, createError)`. Wire in `packages/database/src/client.ts`. Export from `packages/database/src/index.ts`. Shared row helpers: `<area>-repository-values.ts`.     |
| Integrations | `packages/integrations/src/<area>/<provider>-<role>.ts`                                 | `packages/integrations/test/<area>/<provider>-<role>.test.ts`                             | Add the public path to `exports` in `packages/integrations/package.json`. Share failure mapping, do not copy it.                                                                                              |
| Testkit      | `packages/testkit/src/<area>-fakes.ts`                                                  | Used by the consumer's tests                                                              | Re-export from `packages/testkit/src/index.ts`.                                                                                                                                                               |

Packages import each other only through their public `@provena/*` exports. Never deep-import `src` or generated files. For a new package edge or export, open `changing-package-boundaries`.

## Database

| Item                | Pattern                                                                                                                                                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Migration           | Create it with `pnpm db:migration:new <snake_name>`. The file is `supabase/migrations/<14-digit timestamp>_<snake_name>.sql`. The name matches `^[a-z][a-z0-9]*(_[a-z0-9]+)*$` and is at most 100 characters (`scripts/database/create-migration.ts`). |
| pgTAP               | `supabase/tests/<NNN>_<snake_name>.test.sql`. Take the number one above the highest existing prefix: `ls supabase/tests \| sed 's/_.*//' \| sort -n \| tail -1`.                                                                                       |
| Product tables      | Schema `app`.                                                                                                                                                                                                                                          |
| Protected functions | Schema `private`, named `<verb>_<noun>`, for example `private.approve_reviewed_candidate`. A web door grants execute to `provena_web`. A worker door grants it to `provena_worker`. An internal body grants nothing.                                   |
| Related files       | `packages/database/prisma/schema.prisma` (projection) and `scripts/backup/classification.ts` (backup class).                                                                                                                                           |

Open `adding-a-migration` for the full list.

## Workflows

| Item         | Pattern                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Function     | `apps/workflows/src/inngest/<verb-noun>.ts`, with `createVerbNoun(inngest, ports...)` and the test `<verb-noun>.test.ts` beside it. Function id `<verb-noun>-v1`. |
| Registration | Add the function in `apps/workflows/src/app/api/inngest/route.ts`.                                                                                                |
| Helper       | `apps/workflows/src/lib/<x>.ts` and `<x>.test.ts`. Adapter selection lives here (for example `triage-classifier-ai.ts`).                                          |
| Event        | Name `provena/<noun>.<verb>.requested.v1`. Schema and registry entry in `packages/contracts/src/outbox-events.ts`.                                                |

Open `adding-an-inngest-function`.

## Web

Feature folder: `apps/web/src/features/<area>/`.

| File                              | Role                                                                                                     |
| --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `<x>-actions.ts`                  | `"use server"` actions. Validate input, require the member, call the use case, map outcomes.             |
| `<x>-action-state.ts`             | Client-safe state union and error codes. No `server-only` imports.                                       |
| `<x>-data.ts`                     | Server read for a page. Loads through the application layer.                                             |
| `<x>-view-model.ts`               | Pure mapping from stored rows to display shapes.                                                         |
| `components/<x>-screen.tsx`       | The screen. Further components live in `components/` or a subfolder (`components/sourcing/`).            |
| `<name>.server.ts`                | Server-only helper (for example `triage-command-runner.server.ts`).                                      |
| `<area>-browser-contract.test.ts` | Pins how the Playwright configs and gates fit the suite (for example `triage-browser-contract.test.ts`). |
| `*.test.ts`, `*.test.tsx`         | Unit tests, beside the file.                                                                             |

Other web files:

- Route: `apps/web/src/app/(workspace)/<route>/page.tsx` with `page.test.tsx` beside it. Keep it thin.
- Copy: `apps/web/messages/en.json`, never literals in components.
- Tokens: `apps/web/src/app/globals.css` and `apps/web/src/design-system/colour-registry.ts`.

Open `adding-a-web-action-or-page` and `writing-ui-copy-and-tokens`.

## Tests and scripts

| Item                 | Pattern                                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser story        | `apps/web/e2e/<area>-<story>.spec.ts`                                                                                                                                                                                          |
| Browser fixture      | `apps/web/e2e/<area>-fixture.ts`, plus locators such as `sourcing-review-locators.ts`                                                                                                                                          |
| Gate-specific config | `apps/web/playwright.<name>.config.ts` (for example `playwright.triage.config.ts`)                                                                                                                                             |
| Blocking smoke       | One `run_selected` line in `scripts/ci-browser-smoke.sh`, only for a blocking path                                                                                                                                             |
| Race verifier        | `scripts/local/verify-<area>-concurrency.ts`, a `test:<area>-concurrency` script in `package.json`, and the step in `.github/workflows/database.yml`. `scripts/infrastructure/database-workflow.test.ts` checks the sequences. |

Open `writing-browser-tests`.

## Wiring checklist per new file

A new file is not done until the step that makes it reachable is done:

- Domain, contracts, application, database module: its `index.ts` export.
- Repository: its entry in `client.ts` and its `index.ts` export.
- Integration adapter: its `exports` entry in `packages/integrations/package.json`.
- Fake: its re-export from `packages/testkit/src/index.ts`.
- Inngest function: its registration in `apps/workflows/src/app/api/inngest/route.ts`.
- Event: its registry entry in `packages/contracts/src/outbox-events.ts`.
- Message key: its entry in `apps/web/messages/en.json`.
- Concurrency verifier: its `package.json` script and database workflow step.
