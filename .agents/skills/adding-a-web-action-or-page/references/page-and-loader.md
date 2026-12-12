# Page, loader, states, view model and screen

Contents: page.tsx, loader, status unions, states, view model, screen, independent regions, gates, tests.

## page.tsx stays thin

A page under `apps/web/src/app/(workspace)/` does four things and no more:

1. Calls `await requireMember();` first. The policy test needs the exact import `import { requireMember } from "@/lib/auth/require-member";` and the exact text `await requireMember();`.
2. Parses `props.params` and `props.searchParams` (both are Promises in this Next.js version). Type the props with the global `PageProps<"/route">` helper that `next typegen` generates. See `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md`.
3. Calls loaders from `apps/web/src/features/<area>/`.
4. Returns one screen component.

Examples: `apps/web/src/app/(workspace)/triage/page.tsx` and `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`. Neither reads the database itself.

`requireMember` and `requireActiveMember` are wrapped in React `cache` (`apps/web/src/lib/auth/require-member.ts`), so a loader can call `requireActiveMember()` again in the same request without a second lookup.

## Loader: `features/<area>/<x>-data.ts`

A loader is server-only and never throws to the page. Skeleton (same shape as `apps/web/src/features/roles/role-workspace-data.ts`):

```ts
import "server-only";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { requireActiveMember } from "@/lib/auth/require-member";

export type ExampleData =
  | Readonly<{ status: "ready"; view: ExampleView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;

export async function loadExampleData(roleId: string): Promise<ExampleData> {
  const actor = await requireActiveMember(); // redirects are control flow: keep outside try
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const result = await loadExample(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    if (!result.ok) return Object.freeze({ status: "not_found" });
    return Object.freeze({ status: "ready", view: toExampleView(result) });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
```

Rules, each seen in the files named:

- Pass the Member id pair to the application function. Scope (company, role, assignment) is decided in the SQL `private.*` door, which returns `actor_forbidden` or `not_found`. Never filter by scope in the web layer.
- Forbidden and missing may read the same to the page. `apps/web/src/features/roles/role-chat-conversation-data.ts` maps both to `not_found`. `apps/web/src/features/roles/role-workspace-data.ts` redirects a forbidden actor to `/not-authorized`. Follow the nearest neighbouring loader.
- If the loader must catch around `requireActiveMember()`, rethrow with `unstable_rethrow` from `next/navigation`, as `apps/web/src/features/triage/triage-read.ts` does.
- Optional read diagnostics: `readDiagnostics: await sourcingReadReporter()` from `@/lib/sourcing-read-diagnostics`, used by the roles and triage loaders.
- Log failures with `webLogger` from `@/observability`: a correlation id, the stage and a content-free category. Never the error object, input or personal data.

## Status unions

Pick the smallest union that the screen must draw:

| Union                                          | Where                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `ready` / `not_found` / `unavailable`          | `apps/web/src/features/roles/role-chat-conversation-data.ts`, `apps/web/src/features/roles/role-workspace-data.ts` |
| `unavailable` carries a correlation id         | `TriageRegionData<View>` in `apps/web/src/features/triage/view-model.ts`                                           |
| `ready` / `unavailable`, inner `outcome` union | `apps/web/src/features/roles/sourcing-results-data.ts`                                                             |

`unavailable` is never drawn as zero or empty. `apps/web/src/features/triage/view-model.ts` shows counts as absent, not `0`, when the read failed. An honest empty result is a `ready` outcome (for example `no_completed_run` in `apps/web/src/features/roles/sourcing-results-data.ts`).

For triage-style regions, build on `runTriageRead` and `triageReadRefused` in `apps/web/src/features/triage/triage-read.ts`. For another area, write a small equivalent beside the loaders instead of importing triage internals.

## States every screen draws

- Loading: a skeleton in a `Suspense` fallback (`SourcingChatLandingSkeleton` in `apps/web/src/features/roles/components/sourcing-chat-landing.tsx`) or a segment `loading.tsx` file. The shared ones are `apps/web/src/app/(workspace)/loading.tsx` and `apps/web/src/app/loading.tsx`.
- Empty: `Empty` primitives from `@/components/ui/empty` (`apps/web/src/features/triage/components/inbox-states.tsx`).
- Unavailable: an alert or card that says the read failed and what to do next (`apps/web/src/features/roles/components/candidates-table.tsx`).
- Not found: `notFound()` from `next/navigation` in the page (see the sourcing page), or a not-found region.
- Error boundary: `apps/web/src/app/error.tsx` handles a thrown error. Throwing is for unrecoverable states only, as the sourcing page does for an unavailable workspace.

All copy is read through `useTranslations` from `apps/web/messages/en.json`. Hand off to `writing-ui-copy-and-tokens`.

## View model: `<x>-view-model.ts`

A pure module that turns an application result into a frozen, serialisable view for the screen. No database, no `server-only`, no React. Tests sit beside it (`apps/web/src/features/roles/role-candidates-view-model.test.ts`). Do not pass raw database records or provider payloads to client components. Next.js says to shape what a Server Function returns to what the UI renders (`apps/web/node_modules/next/dist/docs/01-app/02-guides/server-actions.md`, Security).

## Screen: `components/<x>-screen.tsx`

A component that takes the loader data as props and handles every status. It stays a Server Component unless it needs state. Make only the interactive leaves `"use client"`. Examples: `apps/web/src/features/roles/components/candidates-screen.tsx` (server composition) and `apps/web/src/features/triage/components/triage-page.tsx`.

A client form uses `useActionState` with the server action and the idle constant from the `*-action-state.ts` file, as `apps/web/src/features/roles/components/candidate-review/candidate-decision-controls.tsx` does.

## Independent regions

When regions can fail separately, load them separately.

- `apps/web/src/app/(workspace)/triage/page.tsx` uses `Promise.all` over four loaders, each returning its own status.
- The sourcing page, `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`, wraps the workspace, the Review step's results and its calibration card in their own `Suspense` boundaries, so a slow or failed results read never blocks the chat selector or the step switch.

## Gate closed

If a runtime gate hides the feature, check it first and read nothing when closed. `apps/web/src/app/(workspace)/triage/page.tsx` returns `TriageUnavailableScreen` when `triageInboxEnabled()` is false. The helper in `apps/web/src/features/triage/triage-runtime-availability.server.ts` wraps `loadWebServerConfig()` in try/catch and returns `false` when configuration is unreadable. Copy that fail-closed shape. For a new gate, hand off to `adding-a-feature-gate`.

## Tests

- Loader and `*.server.ts` tests: first line `// @vitest-environment node`, mock `server-only`, `@provena/config/web-server`, `@provena/database` and `@/lib/auth/require-member` (`apps/web/src/features/roles/role-workspace-data.test.ts`, `apps/web/src/features/triage/triage-runtime-availability.server.test.ts`).
- Screens and client components: default jsdom with `renderWithIntl` from `@/test/render-with-intl`, mocking the action module (`apps/web/src/features/roles/components/candidate-review/candidate-decision-controls.test.tsx`).
- Cover each status: ready, empty, not found, unavailable, and a closed gate.
- User-visible change: hand off to `writing-browser-tests`.
