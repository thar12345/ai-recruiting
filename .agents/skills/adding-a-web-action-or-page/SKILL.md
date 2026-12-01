---
name: adding-a-web-action-or-page
description: "Adds a Next.js server action, App Router page, Route Handler or server-only data loader in apps/web so it passes the Member guard, boundary lint and route authorization policy test. Use when a task says new server action, form action, page.tsx, route.ts, API route, webhook ingress, loader or *-data.ts under apps/web."
---

# Adding a web action, page or route

Rules from `AGENTS.md` that apply here: fail closed, validate every untrusted boundary at runtime, keep pages and handlers thin, and never add a bypass to make a test pass. PostgreSQL is the source of truth. The web layer passes the actor ids and maps outcomes. Company and role scope is enforced in SQL `private.*` doors that return `actor_forbidden`.

This Next.js version differs from older releases. Read the installed docs before writing code (`apps/web/AGENTS.md`):

- Actions: `apps/web/node_modules/next/dist/docs/01-app/02-guides/server-actions.md` and `apps/web/node_modules/next/dist/docs/01-app/01-getting-started/07-mutating-data.md`.
- Pages: `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md` (`params` and `searchParams` are Promises).
- Routes: `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md` and `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`.

Check `git status` first. If the task is a whole feature (schema, application command, UI, background work), start from `adding-a-feature-slice`. A missing SQL door is `adding-a-migration`.

## A. Server action

Read `references/server-action-template.md`, `references/action-state-template.md` and `references/action-test-template.md`. They are trimmed from the Sourcing tab's approve action; a live action of the same shape is `apps/web/src/features/chat/pack-decision-actions.ts`.

1. Create `apps/web/src/features/<area>/<name>-actions.ts`. Its first statement is `"use server";`, then `import "server-only";`. No comment above the directive (the policy test matches the start of the file).
2. Export only `export async function` actions. Put the state union, error codes and the frozen idle constant in `<name>-action-state.ts` with no server-only imports, so client components can import it.
3. Check the posted keys exactly: drop `$ACTION_*` keys, require the expected count, each key allowed, each posted once. Then parse with a strict zod schema (`.strict()`, `z.uuid()`). Bad input returns `{ status: "error", code: "invalid" }` before any database use.
4. Call `const actor = await requireActiveMember();` from `@/lib/auth/require-member`, outside any `try`, so its redirect is not swallowed. Never take an actor, company or role scope from the form. Pass `actorMemberId: actor.id` and `actorAuthUserId: actor.authUserId`. The template validates before it authenticates. Authenticating first is also accepted (`apps/web/src/features/companies/slack-channel-actions.ts`). Either way, call it before any database or provider work.
5. Open the database inside `try`: `createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" })`. Use `randomUUID()` for the correlation id. Close in `finally` with `.catch(() => undefined)`.
6. Map every outcome to a code. `actor_forbidden` to `forbidden`, conflicts to `conflict`, and anything unknown to `unavailable`. An unknown outcome is never success. After a confirmed write, a later throw still returns success.
7. Call `revalidatePath` inside its own `try`, so a failure cannot hide a stored write. Triage also calls `refresh()` (`apps/web/src/features/triage/triage-command-runner.server.ts`).
8. If the command enqueues background work, call `scheduleCommittedOutboxWake({ correlationId, outboxEventId })` from `@/server/a2-outbox-wake` after the commit. It uses `after()` and sends identifiers only. Hand off to `adding-an-inngest-function` for the consumer.
9. If a runtime gate applies, check it before any read or write using a `*.server.ts` helper that returns false on unreadable config (`apps/web/src/features/triage/triage-runtime-availability.server.ts`). Hand off to `adding-a-feature-gate` for a new gate.
10. Test it beside the action with `references/action-test-template.md`. Cover field attacks, invalid values with no database opened, the auth redirect, each outcome, a thrown command, config failure and close failure.
11. Add the module to both lists in `apps/web/src/lib/auth/route-authorization-policy.test.ts` (`references/policy-matrices.md`).
12. Run `pnpm --filter @provena/web test`, then hand off to `validating-a-change`.

## B. Page with a loader

Read `references/page-and-loader.md`.

1. Create `apps/web/src/app/(workspace)/<route>/page.tsx`. First statement `await requireMember();` with the exact import `import { requireMember } from "@/lib/auth/require-member";`. Type props with the global `PageProps<"/route">`.
2. Keep the page to parsing params, calling loaders and returning one screen. Examples: `apps/web/src/app/(workspace)/triage/page.tsx` and `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`.
3. Put each read in `apps/web/src/features/<area>/<x>-data.ts`: `import "server-only"`, `requireActiveMember()` outside `try`, database in `try`, close in `finally`. Return a frozen status union (`ready`, `not_found`, `unavailable`). Never throw to the page and never draw `unavailable` as zero.
4. Project results in `<x>-view-model.ts` (pure, serialisable). Do not hand raw records to client components.
5. Build `components/<x>-screen.tsx` to draw every status: loading skeleton, empty, unavailable, not found. Load independent regions separately (`Promise.all` or separate `Suspense`).
6. Copy and styles come from `apps/web/messages/en.json` and the registered tokens. `react/jsx-no-literals` fails literal text. Hand off to `writing-ui-copy-and-tokens`.
7. Test loaders in the node environment and screens with `renderWithIntl` (`apps/web/src/test/render-with-intl.tsx`).
8. Policy matrices: a new page needs no list edit. `apps/web/src/lib/auth/route-authorization-policy.test.ts` scans it and fails without the two exact `requireMember` strings. Never add a page to the public set (`references/policy-matrices.md`).
9. For visible behavior, hand off to `writing-browser-tests`.
10. Run `pnpm --filter @provena/web test`, then hand off to `validating-a-change`.

## C. Route Handler

Read `references/route-handler-order.md`.

1. Create `apps/web/src/app/<path>/route.ts`. Choose human session, provider ingress or operational. `apps/web/src/proxy.ts` gates everything else, but the route must still authenticate itself.
2. Human route: `await requireActiveMember()` first, then `await context.params` parsed with a strict schema, then the database. Refusals carry `Cache-Control: private, no-store`.
3. Ingress: gate, bounded body read, signature over the raw bytes, parse, then store. Never parse before verifying. Persist before any wake.
4. Export `runtime = "nodejs"`. Add `dynamic` and `maxDuration` for ingress. Inject dependencies through a factory so tests need no network. Log one content-free line.
5. Add the path to the route list in `apps/web/src/lib/auth/route-authorization-policy.test.ts` (`references/policy-matrices.md`). A route outside the proxy gate also needs `apps/web/src/proxy.ts` and `apps/web/src/proxy.test.ts` changes.
6. Run `pnpm --filter @provena/web test`, then hand off to `validating-a-change`.

## D. `/v2` screens

`/v2` pages run on sample data until wired. Loaders and actions live in `apps/web/src/features/v2/<area>/<name>-data.ts` and `<name>-actions.ts` and follow sections A and B, with three differences: components import a loader with `import type` only, a wired page must be listed in `wiredV2Pages` in the route policy test, and `apps/web/src/features/v2/boundary.test.ts` scans the files. Read the "New `/v2` page, loader or action" section of `references/policy-matrices.md`.

## Web limits that apply to every section

- Respect `apps/web/eslint.config.mjs`. Allowed: `@provena/config/web-public`, `web-server`, `web-readiness`; integrations only through `ingress`, `slack/interactive` and `slack/compose` subpaths; `jd-extraction` only in `apps/web/src/server/job-description-resolver.ts`. No computed dynamic imports, no deep `@provena/*/src` imports, no `@provena/testkit` or `@provena/workflows`. A new package export is `changing-package-boundaries`.
- While iterating, also run `pnpm --filter @provena/web lint` and `pnpm --filter @provena/web typecheck`. Run the policy test alone with `pnpm --filter @provena/web exec vitest run src/lib/auth/route-authorization-policy.test.ts`.
- `pnpm check`, database and browser gates belong to `validating-a-change`. Do not claim a check passed unless you ran it.
