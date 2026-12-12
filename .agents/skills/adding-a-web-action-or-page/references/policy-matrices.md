# Policy matrices

Contents: what the test scans, adding a page, adding a route, adding an action module, gotchas, known gap.

File: `apps/web/src/lib/auth/route-authorization-policy.test.ts`. Run it alone with `pnpm --filter @provena/web exec vitest run src/lib/auth/route-authorization-policy.test.ts`. It reads source text, not behavior. Passing it does not prove the guard is correct, so also write the behavior tests.

The test uses two roots: `src/app` for pages and routes, and `src` for action modules. Paths in the lists are relative to those roots, sorted with the default string sort.

## What it checks

| Test                                         | Scans                                                                   | Rule                                                                                                                                                                                                                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| every human product leaf                     | every `page.tsx` under `src/app`                                        | Contains the exact import of `requireMember` and the exact text `await requireMember();`                                                                                                                                                                                   |
| (same test) public pages                     | a fixed set of two pages                                                | `(auth)/login/page.tsx` and `(auth)/not-authorized/page.tsx` must not contain `requireMember`                                                                                                                                                                              |
| `/v2` pages (same test)                      | every `page.tsx` under `src/app/v2`                                     | Imports a `@/features/v2/<area>/<name>-data` loader and has the exact `requireMember` import and call if and only if it is in the test's `wiredV2Pages` set. Unlisted pages contain none of `requireMember`, `@/lib/auth`, `@/lib/supabase`, `@provena/`, `createDatabase` |
| unknown-route page                           | `src/app/not-found.tsx`                                                 | Same import and call as a page                                                                                                                                                                                                                                             |
| every Route Handler enters the route matrix  | every `route.ts` under `src/app`                                        | The sorted list equals the hard-coded list of paths                                                                                                                                                                                                                        |
| Slack ingress order                          | `api/slack/events/handler.ts`                                           | Gate text, then `await readBoundedBody(`, then `verifySlackSignature(`, then `parseSlackRequest(`, then `store.acceptSlackEvent(`. No `@provena/integrations/slack/execution`                                                                                              |
| export attachment guard                      | the outreach export `route.ts`                                          | `await requireActiveMember()` appears before `await context.params` and before `database = createDatabase(`                                                                                                                                                                |
| every Server Action module enters the matrix | every `.ts`/`.tsx` under `src` whose source starts with `"use server";` | The sorted list equals the hard-coded list of modules                                                                                                                                                                                                                      |
| re-checks the current Member                 | the listed product action modules                                       | Imports `requireActiveMember` from `@/lib/auth/require-member`, and every `export async function` body contains `await requireActiveMember()`                                                                                                                              |

## New page

1. Create `page.tsx` with the exact import and `await requireMember();` (see `page-and-loader.md`).
2. No list to edit: the test finds it by scanning. It fails if either exact string is missing.
3. Do not add a page to the public set to make a test pass. Public pages are `login` and `not-authorized` only. A new public page is a product and security decision for the task to make.
4. A new `not-found.tsx` is not scanned, but the root one is checked by name.

## New `/v2` page, loader or action

`/v2` is a UI redesign preview on sample data. Its files reach the backend only through `apps/web/src/features/v2/<area>/<name>-data.ts` (loader) and `<name>-actions.ts` (action), enforced by `apps/web/src/features/v2/boundary.test.ts` through `apps/web/src/test/policies/v2-boundary-policy.ts`. A `/v2` action module is a normal Server Action module: add it to both action lists below.

1. Add the page path, relative to `src/app`, to `wiredV2Pages` in the page test (for example `v2/clients/page.tsx`). Give the page the exact `requireMember` import and `await requireMember();`, and have it import its loader.
2. Loaders and actions call `await requireActiveMember()` as a top-level statement, outside `try` and before `createDatabase`. The page-level `requireMember()` shares the request's cached result.
3. A loader returns `ready`, `empty`, `unavailable` (and `not_found` where it applies). The page draws each, and a failed read never renders as an empty list.
4. Components import a loader with `import type` only and never `@provena/*`. They may import an action.
5. Remove the screen's `?state=` preview and sample-data imports, and cover the same states with component tests on fixtures.
6. If the change needs an import the boundary allow-list lacks, extend the list in `v2-boundary-policy.ts` in the same change, with its own fixture case.

## New Route Handler

1. Add the path to the `toEqual([...])` list in the test "requires every Route Handler to enter the reviewed route matrix". Keep it sorted: a path starting with `(` sorts before `api/`.
2. Add a per-route test next to the list if the route has an order that matters, in the style of the Slack ingress test or the export guard test. Assert text positions with `indexOf` and `toBeLessThan`.
3. Check `apps/web/src/proxy.ts` (see `route-handler-order.md`). A route outside the session gate needs its own authentication and a proxy test.

## New Server Action module

1. Make sure the file starts with `"use server";` as its first statement. The scan is anchored at the start of the source (`/^\s*["']use server["'];/u`). A comment above the directive hides the module from the scan: the list assertion then fails on the missing entry, or the module goes unchecked if you leave it out.
2. Add the path (relative to `src`, for example `features/<area>/<name>-actions.ts`) in sorted position to the `expect(actionModules).toEqual([...])` list.
3. Add the same path to the `for (const file of [...])` list in "re-checks the current Member inside every product Server Action", unless the module is a sign-in action with no Member yet (only `lib/auth/actions.ts`).
4. In the module use only `export async function name(...)`. The check matches that exact form. An `export const name = async () =>` is not seen by the check and is not allowed here. The body check slices from the function name to the first `\n}\n`, so the call `await requireActiveMember()` must sit inside the function, not in a helper it calls.
5. Keep types, unions and constants in the sibling `*-action-state.ts`, never exported from the action module.
