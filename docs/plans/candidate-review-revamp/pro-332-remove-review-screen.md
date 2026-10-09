# PRO-332 — Remove the review screen, Skip and the review passes from the web app

| Field                    | Value                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                                                                     |
| Owner                    | Shivam Suri (product); one Sonnet implementer                                                                                                                                                |
| Tracking                 | [PRO-332](https://linear.app/provena-os/issue/PRO-332) in [UI Revamp 1.0](https://linear.app/provena-os/project/ui-revamp-10-85b55518eaab); parent plan `../candidate-review-revamp.md` (P3) |
| Target                   | Sourcing tab review; no hosted activation                                                                                                                                                    |
| Target branch            | `feat/pro-329-candidate-review-foundation` (PR #705, the foundation; stacked PR)                                                                                                             |
| Verified repository base | `76bf2129b27d46760bc5c122d2d030131385a6be` (head of the foundation branch)                                                                                                                   |
| Last verified            | `2026-10-08`                                                                                                                                                                                 |
| Review cadence           | After each commit checkpoint                                                                                                                                                                 |

This plan is executed in the worktree `/Users/shivamsuri/provena_src/provena-os-pro-332`
on branch `feat/pro-332-remove-review-screen`. Every path below is relative to
that worktree root. Use the repository's Node and pnpm:

```sh
export PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"
node --version   # v24.19.0
pnpm --version   # 11.24.0
```

The implementer follows this plan exactly. Where it says "byte for byte", move
code without editing it. Owner decisions D1–D8 and plan decisions D9–D20 live
in `../candidate-review-revamp.md` and are not changed here; the planner's own
choices are marked **Q-n** and are final for this ticket.

## Outcome

The separate `/roles/[roleId]/review` screen, the Skip action and the pending
and skipped review passes are gone from the web app. The route survives as a
redirect onto the run's Sourcing results for one release (D19). The "Unfinished
candidate reviews" list counts undecided candidates and opens a run on
Decision = Undecided (D7). The web app calls neither
`skip_reviewed_candidate`, `load_candidate_review_queue` nor
`load_candidate_review_detail` anywhere a product path can reach, so PRO-333
can drop them. The boundary documentation describes the end state of
PRO-329, PRO-331 and PRO-332 and names PRO-333's retirement as the one
remaining database step.

### Success measures

- `grep -rn "skipReviewedCandidate\|/review?\|candidateReviewHref\|Product.Role.review\|review-screen\|scoped-review-query" apps --exclude-dir=node_modules --exclude-dir=.next`
  prints nothing.
- The handoff grep in §8 prints exactly the six readiness-stub lines named
  there and nothing else.
- `/roles/{id}/review?run={run}` lands on `/roles/{id}/sourcing?run={run}`;
  the bare route still lands on `/roles/{id}/sourcing`.
- The unfinished list reads "{n} undecided" and its action opens
  `/roles/{id}/sourcing?thread={strategyId}&run={runId}&resultsReview=undecided`.
- `pnpm check` green; the sourcing browser specs, `roles-dashboard.spec.ts`
  and the new `sourcing-unfinished-reviews.spec.ts` green on the production
  Playwright config; Prettier clean on every touched doc; `git diff --check`
  clean; every changed doc link resolves.

## Current evidence

Verified on the foundation head `76bf2129b` on 2026-10-08.

| Claim                                                                                                                                                                                                                                                                                                                                                    | Source/path                                                                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `review/page.tsx` parses `run`/`pass`/`candidate`/`after`, loads the Role, redirects an absent `run` to `/roles/{id}/sourcing`, otherwise loads the queue and renders `ReviewScreen`                                                                                                                                                                     | `apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx`                                                |
| `scoped-review-query.ts` exports `parseScopedId`, `ScopedId`, `CandidateReviewQuery`, `parseCandidateReviewQuery`, `candidateReviewHref`; importers: `review/page.tsx`, `sourcing/page.tsx` (`parseScopedId` only), `unfinished-review-runs.tsx` (`candidateReviewHref`), `candidate-review-data.ts`, `candidate-review-actions.ts`, `review-screen.tsx` | `grep -rn scoped-review-query apps/web/src`                                                                  |
| `review-screen.tsx` is the only renderer of `Product.Role.review.*` and of `Product.rejection.saved` / `Product.rejection.navigationUnavailable`; the rejection dialog renders every other `Product.rejection.*` key (errors through `t(\`errors.${state.code}\`)`)                                                                                      | `review-screen.tsx:126,200,848,729`; `candidate-rejection-dialog.tsx`                                        |
| `unfinished-review-runs.tsx` renders "{pending} pending · {skipped} skipped" and a "Resume review" / "Review skipped" link built by `candidateReviewHref` from `entryPass`/`entryResultId`, plus "View results" as a literal `/roles/{id}/sourcing?thread=&run=`                                                                                         | `apps/web/src/features/roles/components/sourcing/unfinished-review-runs.tsx:68-94`                           |
| `candidate-review-runs-data.ts` → `loadUnfinishedCandidateReviewRuns` → `private.load_unfinished_candidate_review_runs` (stays; D20) returns `pendingCount`, `skippedCount`, `entryPass`, `entryResultId`, `strategyId`, `threadTitle` per run                                                                                                           | `packages/application/src/candidate-review.ts:314-331`                                                       |
| `candidate-decision-actions.ts`'s `existingDecision()` still calls `loadCandidateReviewDetail`; the foundation plan assigned the swap to PRO-333, but PRO-333 must not touch `apps/web`                                                                                                                                                                  | `apps/web/src/features/roles/candidate-decision-actions.ts:80-107`; `pro-329-foundation.md` §11 "Packages"   |
| Both readiness route tests stub the whole `Database` with `satisfies Database`, so they must keep `loadCandidateReviewQueue`, `loadCandidateReviewDetail` and `skipReviewedCandidate` members until PRO-333 removes them from the port                                                                                                                   | `apps/web/src/app/api/ready/route.test.ts:599-605`; `apps/workflows/src/app/api/ready/route.test.ts:475-481` |
| `sourcing-actions.ts` revalidates `/roles/{id}/review` after activation and after a scoring rescore; its test asserts both                                                                                                                                                                                                                               | `sourcing-actions.ts:137,1592`; `sourcing-actions.test.ts:231-233,1302,1333-1335`                            |
| `route-authorization-policy.test.ts` lists `features/roles/candidate-review-actions.ts` once (line 136) in the `"use server"` module matrix                                                                                                                                                                                                              | `apps/web/src/lib/auth/route-authorization-policy.test.ts:136`                                               |
| `roles-dashboard.spec.ts` has the bare-route redirect case (`:235`) and a not-found case for `/roles/{random}/review` (`:1271`)                                                                                                                                                                                                                          | `apps/web/e2e/roles-dashboard.spec.ts`                                                                       |
| `candidate-review.spec.ts` is the only consumer of `readCandidateReviewReadFootprint` in `sourcing-fixture.ts`; every other helper it imports has other users                                                                                                                                                                                            | `grep -rl readCandidateReviewReadFootprint apps/web/e2e`                                                     |
| `createSourcingFixture` creates an Active Role, so a spec can approve a strategy and press Run without an activation step                                                                                                                                                                                                                                | `sourcing-fixture.ts:566,588`; `sourcing-run.spec.ts` `seedApprovedRole`                                     |
| The Decision filter is a `Select` whose trigger has `id="sourcing-results-review"` and label `results.filters.decision` ("Decision"); a decided row leaves an Undecided page with its confirmation (no observable badge first)                                                                                                                           | `results-filters.tsx:200-218`; `pro-329-foundation.md` §11 Corrections                                       |
| The production Playwright config ignores `*.live.spec.ts`, so `e2e/sourcing-*.spec.ts` on that config never spends provider budget                                                                                                                                                                                                                       | `apps/web/playwright.config.ts:19-23`                                                                        |

### Known gaps and assumptions

- **Foundation contract gap, resolved here (Q-1).** The frozen contract says
  PRO-333 replaces `existingDecision()`'s `loadCandidateReviewDetail` call,
  but PRO-333 must not touch `apps/web` and this ticket's handoff grep must
  show no web caller. This plan makes the swap in `candidate-decision-actions.ts`
  (a P1 file PRO-331 is forbidden to touch, so no collision) and records the
  correction in the foundation plan's §11.
- **Foundation contract gap, not resolvable here.** The two readiness route
  tests `satisfies Database` and so must keep the three retiring members until
  the port shrinks. The handoff grep therefore ends with exactly those six
  lines; PRO-333 must edit both test files together with the port, which its
  "must not touch `apps/web`" rule does not yet allow. This is reported, not
  worked around.
- The ticket's acceptance grep matches the literal `/review?`. A browser
  proof of the redirect must name the old URL, so both specs compose it as
  `` `/roles/${roleId}/review` + `?${params}` `` and never write the literal.
- `docs/plans/candidate-review-profile-photo.md` (status `Active`) names
  `review-screen.tsx` as the photo's renderer. It is dated evidence outside
  this ticket's doc list and is left alone; the report names it.

## Scope

### In scope

Everything in the Linear ticket's "Files this ticket owns" and documentation
lists, plus the two additions the code forced: the `existingDecision()` swap
and a new browser spec for the unfinished list and the redirect.

### Non-goals

Card view (PRO-331); dropping Skip/queue/detail SQL, pgTAP, `candidate-review.ts`,
`candidate-review-repository.ts`, `client.ts`, `scripts/local/verify-candidate-review-concurrency.ts`
(PRO-333); any migration or schema-floor line; bulk decisions, undo, AI
highlights, logos, keyboard shortcuts.

### Constraints

- Must not touch: `sourcing-results.tsx`, `sourcing-results.test.tsx`,
  `sourcing-results-data.ts` (+ test), `sourcing-results-view-model.ts`
  (+ test), every `results-*.tsx`, `candidate-decision-controls.tsx` (+ test),
  `candidate-decision-action-state.ts`, `candidate-rejection-dialog.tsx`,
  `candidate-profile-view-model.ts` (+ test), `sourcing-skeleton.tsx`, any
  card file, `packages/*`, `supabase/*`, `docs/SUPABASE_IMPLEMENTATION.md`,
  the schema-floor lines of `AGENTS.md`.
- `apps/web/messages/en.json`: deletions under `Product.Role.review` and
  `Product.rejection`, and edits under `Product.Role.sourcing.reviewRuns`
  only. PRO-331 adds keys under `Product.Role.sourcing.results.view` and
  `Product.Role.sourcing.candidateCard`; the hunks are disjoint.
- Approve and Reject keep their exact SQL contracts; nothing new writes.
- Copy comes from `en.json`; the unfinished list keeps its semantic
  utilities and type roles.

## Sources and decisions

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q-1  | **`existingDecision()` reads the review facets.** `loadSourcingRunReviewFacets` with one `resultId` and `includeProfiles: false`; the row's `decision` supplies action, `feedback.sourceText` and `feedback.note` exactly as the detail read did. Done here, not in PRO-333 (see Known gaps).                                                                                                                                                                     |
| Q-2  | **Redirect mapping (D19).** Valid `run` → `/roles/{id}/sourcing?run={run}`, with `thread={thread}` placed first when the URL carries a valid one; anything else → `/roles/{id}/sourcing`. `pass`, `candidate` and `after` are dropped: every decision is visible on the run and the Undecided filter is one click. Ids are lower-cased by `parseScopedId`. Temporary `redirect()` (307), not `permanentRedirect`, because the route is kept for one release only. |
| Q-3  | **The redirect still calls `requireMember()`** before reading the URL, as the old page did; it does not load the Role (an unknown Role reaches the Sourcing page's own `notFound()`, which `roles-dashboard.spec.ts:1271` already proves).                                                                                                                                                                                                                        |
| Q-4  | **Counts copy uses `{count, number}`**, not an ICU plural, following P-12: "undecided" does not inflect in English. Keys: `reviewRuns.counts` = `"{count, number} undecided"`, `reviewRuns.review` = `"Review undecided · {count, number}"`. `reviewRuns.resume` and `reviewRuns.reviewSkipped` are deleted.                                                                                                                                                      |
| Q-5  | **The unfinished list builds its href literally**, as its "View results" link already does, in the ticket's key order `thread`, `run`, `resultsReview`. It does not import `sourcingResultsHref` (that builder needs a whole `SourcingResultsPageQuery` and would add nothing).                                                                                                                                                                                   |
| Q-6  | **`Product.rejection.saved` is deleted with `navigationUnavailable`.** Both are rendered only by `review-screen.tsx`; leaving `saved` would fail `catalog-usage.test.ts`.                                                                                                                                                                                                                                                                                         |
| Q-7  | **`readCandidateReviewReadFootprint` is deleted** from `sourcing-fixture.ts`: its only caller is the deleted spec. The helper is a self-contained block; if a rebase onto PRO-331 conflicts there, keep PRO-331's hunk and re-apply the deletion.                                                                                                                                                                                                                 |
| Q-8  | **The browser proof of the list and the redirect is a new spec**, `apps/web/e2e/sourcing-unfinished-reviews.spec.ts`, owned by this ticket, rather than cases added to `sourcing-run.spec.ts` (which PRO-331's validation also runs). `roles-dashboard.spec.ts` gains only the URL-level `?run=` case the ticket names.                                                                                                                                           |
| Q-9  | **`sourcing/page.test.tsx`** keeps its "keeps the chat on the Role-wide review list" case (renamed "…unfinished-reviews list") and corrects the `loadCandidateReviewRunsData` mock to the real `CandidateReviewRunsData` shape. No `scoped-id` mock is needed.                                                                                                                                                                                                    |
| Q-10 | **`sourcing-actions.ts` stops revalidating `/roles/{id}/review`** (a redirect has nothing to revalidate); the two tests assert the `/roles/{id}/sourcing` revalidation that already happens beside it.                                                                                                                                                                                                                                                            |
| Q-11 | **`candidate-review-revamp.md` P3 row** is corrected to the real branch (`feat/pro-332-remove-review-screen`), base (`feat/pro-329-candidate-review-foundation`, PR #705, `76bf2129b…`) and status, and the progress log gains a row; the foundation plan's §11 gains a correction bullet for Q-1 and the readiness stubs.                                                                                                                                        |

## Architecture and contract impact

| Surface                  | Current behavior                                                    | Intended change                                                                                                     | Compatibility or failure concern                                                       |
| ------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Product/domain           | Review on `/review`; Skip defers; two passes                        | Review on the results table (and PRO-331's cards); no Skip; Decision filter; `/review` redirects                    | None to the domain; no write path changes                                              |
| Data/migrations          | —                                                                   | None                                                                                                                | No floor copy touched                                                                  |
| API/events/serialization | `candidate-review-actions.ts` (Approve/Skip/Reject with redirects)  | Deleted; `candidate-decision-actions.ts` reads a conflicting decision from the facets read                          | `existingDecision` output shape unchanged                                              |
| UI/copy/accessibility    | `Product.Role.review.*`, `reviewRuns.{counts,resume,reviewSkipped}` | Namespace deleted; `reviewRuns.{counts,review}` reworded; `Product.rejection.{saved,navigationUnavailable}` deleted | `catalog-usage.test.ts` proves no orphan; typed keys regenerate through `next typegen` |
| Providers/workflows      | None                                                                | None                                                                                                                | —                                                                                      |
| Config/security/privacy  | Profile reaches the Member's screen only                            | Same; the facets call in `existingDecision` never asks for profiles                                                 | —                                                                                      |
| Operations/observability | Sourcing read diagnostics on `candidate-review-data.ts`             | That loader is deleted; the facets read is already observed                                                         | —                                                                                      |

### Invariants

- No web code path calls the Skip command or the queue/detail reads; the
  only remaining names are `vi.fn()` members of the two readiness stubs.
- `skipped` is never written; a stored `skipped` row counts as undecided in
  the unfinished list (`pendingCount + skippedCount`) and opens under
  Decision = Undecided, which already filters by `pending` or `skipped`.
- A bookmark into the old screen lands on its run; nothing else about the
  URL is invented.

### Failure and degraded behavior

- The redirect page has no data read of its own; a malformed `run` or
  `thread` is simply dropped (bare Sourcing, or run-only).
- `existingDecision()` returns `undefined` when the facets read refuses,
  throws or omits the row; the conflict state then carries no
  `existingDecision`, as before.
- The unfinished list's unavailable alert and empty states are unchanged.

## Files

### Delete

| Path                                                                                                                                                                                                                                   | Note                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `apps/web/src/features/roles/components/review-screen.tsx`                                                                                                                                                                             | and `review-screen.test.tsx`                                  |
| `apps/web/src/features/roles/candidate-review-data.ts`                                                                                                                                                                                 | and `candidate-review-data.test.ts`                           |
| `apps/web/src/features/roles/candidate-review-actions.ts`                                                                                                                                                                              | and `candidate-review-actions.test.ts` (Skip action included) |
| `apps/web/e2e/candidate-review.spec.ts`                                                                                                                                                                                                | PRO-331 writes fresh card cases elsewhere                     |
| `readCandidateReviewReadFootprint` in `apps/web/e2e/sourcing-fixture.ts`                                                                                                                                                               | Q-7; the function only (lines 203–246 at the verified base)   |
| `Product.Role.review` (whole object), `Product.rejection.saved`, `Product.rejection.navigationUnavailable`, `Product.Role.sourcing.reviewRuns.resume`, `Product.Role.sourcing.reviewRuns.reviewSkipped` in `apps/web/messages/en.json` | Q-6, Q-4                                                      |

### Rename (with `git mv`)

| From                                                      | To                                              |
| --------------------------------------------------------- | ----------------------------------------------- |
| `apps/web/src/features/roles/scoped-review-query.ts`      | `apps/web/src/features/roles/scoped-id.ts`      |
| `apps/web/src/features/roles/scoped-review-query.test.ts` | `apps/web/src/features/roles/scoped-id.test.ts` |

### Create

| Path                                                               | Purpose                                               |
| ------------------------------------------------------------------ | ----------------------------------------------------- |
| `apps/web/src/app/(workspace)/roles/[roleId]/review/page.test.tsx` | Unit proof of the redirect mapping                    |
| `apps/web/e2e/sourcing-unfinished-reviews.spec.ts`                 | Browser proof of the unfinished list and the redirect |

### Change

`apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx` (rewritten as the redirect);
`apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx` (+ `page.test.tsx`);
`apps/web/src/features/roles/components/sourcing/unfinished-review-runs.tsx` (+ test);
`apps/web/src/features/roles/candidate-decision-actions.ts` (+ test);
`apps/web/src/features/roles/sourcing-actions.ts` (+ test);
`apps/web/src/lib/auth/route-authorization-policy.test.ts`;
`apps/web/messages/en.json`; `apps/web/e2e/roles-dashboard.spec.ts`;
`AGENTS.md`; `README.md`; `docs/PRD.md`; `docs/design_handoff_provena_os/README.md`;
`docs/plans/pro-268-skip-and-resume-review-runs.md`; `docs/plans/pro-271-approval-flow-acceptance.md`;
`docs/plans/candidate-review-revamp.md`; `docs/plans/candidate-review-revamp/pro-329-foundation.md`.

## 1. Unfinished list relink (commit 1)

### 1.1 `apps/web/messages/en.json` — `Product.Role.sourcing.reviewRuns`

Replace the object's `counts`, `resume` and `reviewSkipped` entries so the
object reads, in this key order:

```json
"reviewRuns": {
  "title": "Unfinished candidate reviews",
  "run": "Run {run, number}",
  "counts": "{count, number} undecided",
  "review": "Review undecided · {count, number}",
  "results": "View results",
  "more": "Show older runs",
  "unavailableTitle": "Saved review runs aren't available right now",
  "unavailableDescription": "Results above remain available. Reload to try this review history again.",
  "thread": "Chat: {title}"
}
```

(`title`, `run`, `results`, `more`, `unavailableTitle`,
`unavailableDescription`, `thread` keep their current text byte for byte.)

### 1.2 `unfinished-review-runs.tsx`

- Remove the import `import { candidateReviewHref } from "@/features/roles/scoped-review-query";`.
- Inside the `data.result.runs.map((run) => …)` callback, before the JSX,
  add `const undecided = run.pendingCount + run.skippedCount;` with the
  comment `// D4: a row stored as skipped before Skip was removed is undecided.`
- Replace the counts paragraph's call with `t("counts", { count: undecided })`.
- Replace the first `<Link>` (the `candidateReviewHref` one and its ternary
  label) with:

```tsx
<Link
  className={buttonVariants({ size: "sm" })}
  href={`/roles/${roleId}/sourcing?thread=${run.strategyId}&run=${run.runId}&resultsReview=undecided`}
>
  {t("review", { count: undecided })}
</Link>
```

- The "View results" link, the older-runs link, the unavailable alert and
  the empty returns are unchanged. `entryPass` and `entryResultId` are no
  longer read anywhere in the component.

### 1.3 `unfinished-review-runs.test.tsx`

Keep the two fixture objects as they are (the `CandidateReviewRunSummary`
type still requires `entryPass`/`entryResultId`; the component ignores
them). Rewrite the first case as
`"counts pending and skipped rows as undecided and opens each run on Decision = Undecided"`:

- `within(rows[0]!).getByText("60 undecided")` visible (57 + 3);
  `within(rows[1]!).getByText("2 undecided")` visible (0 + 2).
- `within(rows[0]!).getByRole("link", { name: "Review undecided · 60" })`
  has `href`
  `` `/roles/${roleId}/sourcing?thread=${pendingRun.strategyId}&run=${pendingRun.runId}&resultsReview=undecided` ``;
  the same for `rows[1]` with "Review undecided · 2" and `skippedRun`.
- `screen.queryByRole("link", { name: /Resume review|Review skipped/u })` is null.
- The "View results" loop and the "Show older runs" absence stay.

Every other case is unchanged.

### 1.4 Narrow check

`pnpm --filter @provena/web test -- unfinished-review-runs` and
`pnpm --filter @provena/web lint` green.

## 2. Redirect route and deletions (commit 2)

### 2.1 `apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx`

Replace the whole file with:

```tsx
import { redirect } from "next/navigation";

import { parseScopedId } from "@/features/roles/scoped-review-query";
import { requireMember } from "@/lib/auth/require-member";

/**
 * PRO-332 (D19). Candidate review lives on the Sourcing results section; this
 * route is kept for one release so a bookmark into the old review screen lands
 * on its run. The old pass, candidate and cursor have no equivalent and are
 * dropped: every decision is visible on the run, and Decision = Undecided is
 * one click.
 */
export default async function RoleReviewPage(
  props: PageProps<"/roles/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const run = parseScopedId(searchParams.run);
  if (run.kind !== "valid") redirect(`/roles/${roleId}/sourcing`);
  const thread = parseScopedId(searchParams.thread);
  const params = new URLSearchParams();
  if (thread.kind === "valid") params.set("thread", thread.value);
  params.set("run", run.value);
  redirect(`/roles/${roleId}/sourcing?${params.toString()}`);
}
```

(Commit 3 changes the import path to `@/features/roles/scoped-id`.)

### 2.2 `apps/web/src/app/(workspace)/roles/[roleId]/review/page.test.tsx` (new)

```tsx
// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((href: string) => {
    throw new Error(`NEXT_REDIRECT ${href}`);
  }),
  requireMember: vi.fn(async () => undefined),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireMember: mocks.requireMember,
}));

import RoleReviewPage from "./page";
```

Then `const roleId = "11111111-1111-4111-8111-111111111111"`,
`const run = "8a9c5a20-62e8-4b65-8ddb-646a271a2a83"`,
`const thread = "22222222-2222-4222-8222-222222222222"`, a helper
`render(searchParams)` that calls
`RoleReviewPage({ params: Promise.resolve({ roleId }), searchParams: Promise.resolve(searchParams) })`,
`beforeEach(() => vi.clearAllMocks())`, and one `describe("review route redirect")`
with `it.each` over:

| searchParams                                                                    | expected href                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `{ run }`                                                                       | `/roles/${roleId}/sourcing?run=${run}`                  |
| `{ run: run.toUpperCase(), pass: "skipped", candidate: thread, after: thread }` | `/roles/${roleId}/sourcing?run=${run}`                  |
| `{ run, thread }`                                                               | `/roles/${roleId}/sourcing?thread=${thread}&run=${run}` |
| `{ run, thread: "not-a-chat" }`                                                 | `/roles/${roleId}/sourcing?run=${run}`                  |
| `{}`                                                                            | `/roles/${roleId}/sourcing`                             |
| `{ run: "not-a-run" }`                                                          | `/roles/${roleId}/sourcing`                             |
| `{ run: [run, run] }`                                                           | `/roles/${roleId}/sourcing`                             |

Each case: `await expect(render(searchParams)).rejects.toThrow("NEXT_REDIRECT")`,
`expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(expected)`, and
`expect(mocks.requireMember).toHaveBeenCalledOnce()`. One more case asserts
order: with `requireMember` rejecting (`mockRejectedValueOnce(new Error("NEXT_REDIRECT /login"))`),
`redirect` is never called.

### 2.3 Deletions

`git rm` `review-screen.tsx`, `review-screen.test.tsx`, `candidate-review-data.ts`,
`candidate-review-data.test.ts`, `candidate-review-actions.ts`,
`candidate-review-actions.test.ts`, `apps/web/e2e/candidate-review.spec.ts`.

`apps/web/e2e/sourcing-fixture.ts`: delete the whole
`export async function readCandidateReviewReadFootprint(roleId: string) { … }`
block (Q-7). Nothing else in the file changes; run
`grep -n "readCandidateReviewReadFootprint" apps/web/e2e` and expect nothing.

### 2.4 `apps/web/src/lib/auth/route-authorization-policy.test.ts`

Delete the line `"features/roles/candidate-review-actions.ts",` (line 136 at
the verified base). The list is otherwise unchanged.

### 2.5 `apps/web/src/features/roles/sourcing-actions.ts` (+ test)

- Delete `revalidatePath(`/roles/${data.roleId}/review`);` (line 137) and
  `revalidatePath(`/roles/${input.data.roleId}/review`);` (line 1592).
- `sourcing-actions.test.ts`: at lines 231–233 replace the `/review`
  expectation with
  ``expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${roleId}/sourcing`);``.
  At line 1302 rename the case to
  `"posts only the exact run and job fence, wakes one new outbox event, and refreshes Sourcing"`;
  at lines 1333–1335 replace the `/review` expectation with the same
  `/sourcing` expectation.

### 2.6 `apps/web/messages/en.json`

- Delete the whole `Product.Role.review` object (every key under it).
- Delete `Product.rejection.saved` and `Product.rejection.navigationUnavailable`
  (Q-6). Every other `Product.rejection.*` key stays.
- Run `pnpm --filter @provena/web test -- catalog-usage`; it must pass with no
  further change. If it names another orphan, stop and report rather than
  deleting more: the keys above are the complete set this plan verified.

### 2.7 `apps/web/e2e/roles-dashboard.spec.ts`

After the existing two lines

```ts
await page.goto(`/roles/${fixture.activeRoleId}/review`);
await expect(page).toHaveURL(`/roles/${fixture.activeRoleId}/sourcing`);
```

(line 235–236) add, before the `toHaveCount(0)` assertion:

```ts
// D19: a bookmark into the old review screen lands on its run.
const bookmarkedRun = randomUUID();
const legacyReviewRoute = `/roles/${fixture.activeRoleId}/review`;
await page.goto(
  `${legacyReviewRoute}?${new URLSearchParams({ run: bookmarkedRun, pass: "pending" })}`,
);
await expect(page).toHaveURL(
  `/roles/${fixture.activeRoleId}/sourcing?run=${bookmarkedRun}`,
);
```

`randomUUID` is already imported in that spec. The literal `/review?` must
not appear (the acceptance grep). Keep the not-found case at line 1271
(`["review", "/review"]`) unchanged: an unknown Role now reaches the
Sourcing page's `notFound()` through the redirect, and the assertions still
hold.

### 2.8 Narrow check

`pnpm --filter @provena/web test -- review/page sourcing-actions route-authorization-policy catalog-usage`,
`pnpm --filter @provena/web lint`, `pnpm --filter @provena/web typecheck`
(this runs `next typegen`, which regenerates the typed message keys; a bare
`tsc` reports stale keys until it has run).

## 3. `scoped-id.ts` (commit 3)

- `git mv apps/web/src/features/roles/scoped-review-query.ts apps/web/src/features/roles/scoped-id.ts`
  and `git mv … scoped-review-query.test.ts … scoped-id.test.ts`.
- `scoped-id.ts`: keep `uuidPattern`, `ScopedId` and `parseScopedId` byte
  for byte (lines 1–13 at the verified base); delete `CandidateReviewQuery`,
  `parseCandidateReviewQuery` and `candidateReviewHref`.
- `scoped-id.test.ts`: keep the `describe("parseScopedId", …)` block byte
  for byte; change the import to `from "./scoped-id"` and import only
  `parseScopedId`; delete the `describe("candidate review query", …)` block.
- Update importers: `review/page.tsx` (§2.1) and
  `apps/web/src/app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.tsx`
  line 20 → `import { parseScopedId } from "@/features/roles/scoped-id";`.
- `sourcing/page.test.tsx`: change the `loadCandidateReviewRunsData` mock's
  resolved value (lines 77–80) to
  `{ status: "ready" as const, result: { outcome: "loaded" as const, runs: [], hasMore: false } }`
  and rename the case at line 337 to
  `"keeps the chat on the Role-wide unfinished-reviews list"`. Its assertions
  are unchanged.
- `grep -rn "scoped-review-query" apps` must print nothing.
- Narrow check: `pnpm --filter @provena/web test -- scoped-id sourcing/page`.

## 4. `existingDecision()` reads the facets (commit 4)

### 4.1 `apps/web/src/features/roles/candidate-decision-actions.ts`

- Import: replace `loadCandidateReviewDetail` with
  `loadSourcingRunReviewFacets` in the `@provena/application` import (keep
  alphabetical order: `approveReviewedCandidate`, `loadSourcingRunReviewFacets`,
  `rejectReviewedCandidate`).
- Module comment (lines 21–26): replace "They write exactly what the review
  screen's commands write, but stay on the page" with "They write exactly
  what `approve_reviewed_candidate` and `reject_reviewed_candidate` write,
  and stay on the page".
- Replace the body of `existingDecision` with:

```ts
try {
  const facets = await loadSourcingRunReviewFacets(database, {
    actorMemberId: actor.id,
    actorAuthUserId: actor.authUserId,
    roleId: target.roleId,
    runId: target.runId,
    resultIds: [target.resultId],
    includeProfiles: false,
  });
  if (facets.outcome !== "loaded") return undefined;
  const decision =
    facets.rows.find((row) => row.resultId === target.resultId)?.decision ??
    null;
  if (decision === null) return undefined;
  return {
    action: decision.action,
    reason:
      decision.feedback === null
        ? null
        : decision.feedback.note === null
          ? decision.feedback.sourceText
          : `${decision.feedback.sourceText} — ${decision.feedback.note}`,
  } as const;
} catch {
  return undefined;
}
```

Nothing else in the file changes.

### 4.2 `candidate-decision-actions.test.ts`

- Rename the hoisted mock `loadCandidateReviewDetail` → `loadSourcingRunReviewFacets`
  (in `mocks` and in `database()`).
- Approve "names the stored decision on a conflict" (line 229): the mock
  resolves `{ outcome: "loaded", run: {}, rows: [{ resultId: fields.resultId, decision: { action: "reject", actorMemberId: actor.id, actorDisplayName: "Other", occurredAt: new Date("2026-09-21T00:00:00Z"), feedback: { sourceKind: "standard", sourceText: "Too senior", note: "Context" } } }] }`;
  the expectation is unchanged (`reason: "Too senior — Context"`). Add
  `expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ roleId: fields.roleId, runId: fields.runId, resultIds: [fields.resultId], includeProfiles: false }))`.
- Reject "names the stored decision on a conflict" (line 499): the mock
  resolves the same shape with `decision: { action: "approve", …, feedback: null }`;
  expectation unchanged (`reason: null`).
- Add one approve case `"reports a conflict without a decision when the facets read refuses"`:
  `approveReviewedCandidate` → `{ outcome: "state_conflict" }`,
  `loadSourcingRunReviewFacets` → `{ outcome: "run_not_found" }`; expect
  `toEqual({ status: "error", code: "conflict" })` (`toEqual` ignores an
  `undefined` `existingDecision`).
- Narrow check: `pnpm --filter @provena/web test -- candidate-decision-actions`.

## 5. Browser spec (commit 5)

### 5.1 `apps/web/e2e/sourcing-unfinished-reviews.spec.ts` (new)

Imports: `randomUUID` from `node:crypto`; `expect, type Page` from
`@playwright/test`; `englishMessages` from `../messages/en.json`;
`expectNoAccessibilityViolations` from `./accessibility`; `test` from
`./authenticated-test`; `reviewCountsLine` from `./sourcing-review-locators`;
`createSourcingFixture, seedSourcingStrategy, settleQueuedSourcingRun, type SourcingRunResultFixtureRow`
from `./sourcing-fixture`.

Constants: `const sourcing = englishMessages.Product.Role.sourcing;`
`const reviewRuns = sourcing.reviewRuns;` `const decision = sourcing.results.decision;`
`const filters = sourcing.results.filters;` the one-filter `spec` object
exactly as `candidate-review.spec.ts` had it (`current_title` include
`["Engineer"]`, empty ranking, `sort: "stable"`), and the `requestRun(page, buttonName)`
helper byte for byte from that spec. Add:

```ts
/** The old review route, which now only redirects (D19). */
function legacyReviewRoute(roleId: string, query: URLSearchParams): string {
  return `/roles/${roleId}/review` + `?${query.toString()}`;
}

function candidateRows(count: number): SourcingRunResultFixtureRow[] {
  return Array.from({ length: count }, (_, index) => ({
    currentCompanyName: "Acme",
    currentTitle: "Engineer",
    fullName: `Candidate ${index + 1}`,
    headline: "Saved provider headline",
    linkedinUrl: `https://www.linkedin.com/in/pro-332-${index + 1}`,
    providerRank: index + 1,
  }));
}

async function completedRun(page: Page, memberId: string, rowCount: number) {
  const fixture = await createSourcingFixture(memberId);
  const strategy = await seedSourcingStrategy(
    fixture.roleId,
    memberId,
    spec,
    "Engineer",
    "No ranking criteria yet.",
  );
  await page.goto(`/roles/${fixture.roleId}/sourcing`);
  await page.getByRole("button", { name: sourcing.approval.approve }).click();
  await expect(
    page.getByRole("button", { name: sourcing.approval.undo }),
  ).toBeVisible();
  await requestRun(page, sourcing.run.run);
  const run = await settleQueuedSourcingRun(
    fixture.roleId,
    candidateRows(rowCount),
  );
  return {
    roleId: fixture.roleId,
    runId: run.runId,
    strategyId: strategy.strategyId,
  };
}
```

**Test 1** — `"lists an unfinished run as undecided and opens it on Decision = Undecided"`
(`test.setTimeout(120_000)`):

1. `const { roleId, runId, strategyId } = await completedRun(page, syntheticSession.ids.memberId, 3);`
2. `await page.goto(`/roles/${roleId}/sourcing`);`
3. `const card = page.locator('[data-slot="card"]').filter({ hasText: reviewRuns.title });`
   expect `card.getByText("3 undecided")` visible; expect
   `card.getByRole("link", { name: "Review undecided · 3" })` to have
   `href` `` `/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}&resultsReview=undecided` ``;
   expect `card.getByRole("link", { name: reviewRuns.results })` to have
   `href` `` `/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}` ``;
   expect `page.getByRole("link", { name: /Resume review|Review skipped/u })` count 0.
4. Click the "Review undecided · 3" link; `await expect(page).toHaveURL(…same href…)`;
   expect `page.locator("#sourcing-results-review")` to contain text
   `filters.decisionUndecided`; expect `page.getByText(reviewCountsLine(3, 0, 0))`
   visible; expect `page.getByRole("button", { name: decision.approve })` count 3.
5. Click `page.getByRole("button", { name: decision.approve }).first()`;
   expect `page.getByText(reviewCountsLine(2, 1, 0))` visible; expect the
   Approve buttons count 2 (the decided row leaves an Undecided page with its
   confirmation; §11 of the foundation plan).
6. `await page.reload();` expect `card.getByText("2 undecided")` visible and
   `card.getByRole("link", { name: "Review undecided · 2" })` visible (the
   list reads stored truth, not the page's own counts).
7. `await page.setViewportSize({ width: 320, height: 800 });` expect
   `card.getByRole("link", { name: "Review undecided · 2" })` visible;
   `await expectNoAccessibilityViolations({ attachmentName: "sourcing-unfinished-reviews-mobile-axe-results", page, testInfo });`

**Test 2** — `"redirects an old review bookmark onto the run's results"`
(`test.setTimeout(120_000)`):

1. `const { roleId, runId, strategyId } = await completedRun(page, syntheticSession.ids.memberId, 1);`
2. `await page.goto(legacyReviewRoute(roleId, new URLSearchParams({ run: runId.toUpperCase(), pass: "skipped", candidate: randomUUID(), after: randomUUID() })));`
   `await expect(page).toHaveURL(`/roles/${roleId}/sourcing?run=${runId}`);`
   expect `page.getByText(reviewCountsLine(1, 0, 0))` visible (it landed on
   that run's results).
3. `await page.goto(legacyReviewRoute(roleId, new URLSearchParams({ run: runId, thread: strategyId })));`
   `await expect(page).toHaveURL(`/roles/${roleId}/sourcing?thread=${strategyId}&run=${runId}`);`
4. `await page.goto(legacyReviewRoute(roleId, new URLSearchParams({ run: runId, thread: "not-a-chat" })));`
   `await expect(page).toHaveURL(`/roles/${roleId}/sourcing?run=${runId}`);`
5. `await page.goto(legacyReviewRoute(roleId, new URLSearchParams({ run: "not-a-run" })));`
   `await expect(page).toHaveURL(`/roles/${roleId}/sourcing`);`
6. `await page.goto(`/roles/${roleId}/review`);`
   `await expect(page).toHaveURL(`/roles/${roleId}/sourcing`);`

The spec runs on the default production config (no new Playwright config).

## 6. Documentation (commit 6)

Run `pnpm exec prettier --write` on every file below after editing; tables
reflow. Verify every relative link and path named here exists.

### 6.1 `AGENTS.md`

**Lines 12–30** (from "Keep current behavior distinct from target architecture."
through "remain deferred.") are replaced by:

> Keep current behavior distinct from target architecture. Candidate review
> happens on the Sourcing tab's results section (PRO-329, PRO-331, PRO-332): a
> completed run's rows are read from their persisted, run-pinned profile
> snapshots and scoring evidence, in the results table or, with
> `?resultsView=cards`, as profile cards of the same server-filtered page.
> Every reviewable row — run completed and not superseded, result eligible,
> candidacy surfaced, not suppressed, Role active, Role Brain approved and
> current — offers Approve and Reject; an active Member approves the candidate
> into the existing Ready pool or rejects them with a required standard,
> approved Role Brain anti-pattern, or custom reason, and the row then shows
> the stored decision in the controls' place — Approved or Rejected, the
> reason, who decided and when — read back through
> `private.load_sourcing_run_review_facets`. Rejection atomically saves
> feedback and a terminal decision for that Role's candidacy, without
> suppression or outreach; a stored decision cannot be reversed in this
> release. There is no Skip and no review pass: a Decision filter (All,
> Undecided, Approved, Rejected) narrows the run in SQL before pagination, and
> a row stored as `skipped` before Skip was removed reads and counts as
> undecided — `skipped` stays a legal stored value that nothing writes again.
> `/roles/[roleId]/review` is a redirect onto the run's results for one
> release. Sourcing lists unfinished completed runs with their undecided count
> and opens each on its results with Decision = Undecided, so older work
> remains resumable after a newer run finishes. Approval enters Ready; only
> the separate, explicit Publish selection creates campaign memberships and
> enrichment intent. Saved rejection feedback does not automatically change
> the sourcing strategy. Review reads the run's saved profile without paid
> profile enrichment, and that profile's provider photo renders on the
> candidate card with initials when the provider had none (snapshots saved
> before the 2026-10-05 normalizer fix carry none); bulk decisions, AI
> highlights and company logos remain deferred. The Skip command and the
> per-candidate queue and detail reads are retired at the database by
> PRO-333, the one remaining step; until then they exist with no web caller.

**Line 588–590**: "approving a reviewed candidate puts it in Ready without
publishing, and completed or partial review links to the Role-wide selector
without filtering or preselecting the source run." → "approving a reviewed
candidate puts it in Ready without publishing, and the results section's Ready
count links to the Role-wide selector without filtering or preselecting the
source run."

**Line 1413–1414**: "(the list now names each run's thread)" → "(the list
names each run's thread and opens its results on Decision = Undecided)".

**Line 1554–1556**: "Review renders the saved school detail as plain source
text from the run-pinned snapshot and makes no enrichment call." → "The
candidate card view renders the saved school detail as plain source text from
the run-pinned snapshot and makes no enrichment call."

No other `AGENTS.md` line changes; in particular the schema-floor sentence at
line 1443 is untouched. Afterwards `grep -n "skipped pass\|review card\|review screen\|Review skipped" AGENTS.md`
prints nothing.

### 6.2 `README.md`

**Route table** (lines 1208–1224): delete the `/roles/[roleId]/review` row.
Change the `/roles/[roleId]/sourcing` row's surface to:
"live stored strategy + chat with a real agent, `resolve` + `preview_people` + `explore_values` + `find_companies` + `web_search` tools + approval + run + results table and card view with inline Approve / Reject and a Decision filter".

**Paragraph at lines 1226–1256** ("Candidate review shares persisted progress
across Members. … for the finite-pass behavior.") is replaced by:

> Candidate review happens on the Sourcing results section: the table, or the
> card view behind `?resultsView=cards`, shows Approve and Reject on every
> reviewable row and the stored decision — the word, the reason, who decided
> and when — in their place afterwards. There is no Skip; a Decision filter
> (All, Undecided, Approved, Rejected) narrows the run before pagination, and
> a row stored as `skipped` before Skip was removed reads as undecided. Sourcing
> lists unfinished completed runs with their undecided count and opens each
> on its results with Decision = Undecided; a newer run does not replace those
> links. `/roles/[roleId]/review` redirects onto the run's results for one
> release. Sourcing strategy approval leaves a newly created Role in Draft. A
> Member explicitly activates it on Sourcing after choosing its time zone,
> which the card suggests from the Role's stored zone or else the browser's,
> with its current approved Role Brain and approved nonempty strategy.
> Activation stores the reviewed time zone with the Role transition, an
> idempotency receipt and a redacted audit; it starts no provider search,
> enrichment or publication. Run and decisions on saved completed runs require
> the Role to be Active. A historical completed Draft run stays readable and
> becomes reviewable through the same activation control, without another
> search. The results section's Ready count names candidates from that run
> currently in Ready and links to Outreach; Publish remains a separate action.
> The sourcing worker creates the surfaced candidacies that review can approve.
> A Member then selects the publication subset from Outreach's Role-wide Ready
> pool; unselected approvals remain Ready, while rejected and undecided
> candidates are absent from that selection. Review records rejection feedback
> without automatically changing the sourcing strategy or creating
> suppression; a stored decision cannot be reversed in this release. The
> candidate card shows the saved profile's provider photo, with initials when
> the provider had none (snapshots saved before the 2026-10-05 normalizer fix
> carry none). Bulk decisions, AI highlights, company logos and paid per-card
> profile enrichment remain deferred. The separate Candidates tab is still
> fixture-backed. The Skip command and the per-candidate queue and detail
> reads are retired at the database by PRO-333. See the
> [candidate review revamp plan](docs/plans/candidate-review-revamp.md) for
> the decisions, test coverage and rollback.

**Lines 840–842**: "The completed and partial review states link to Outreach,
whose selector remains Role-wide rather than filtering or preselecting the
source run." → "The results section's Ready count links to Outreach, whose
selector remains Role-wide rather than filtering or preselecting the source
run."

**Lines 1563–1565**: "`approve/reject/skip_reviewed_candidate`'s
`run_superseded` refusal is now named distinctly on the review screen too,
with a link back to Sourcing." → "`approve/reject_reviewed_candidate`'s
`run_superseded` refusal is named on the results section too, as a Role-level
banner with a link to the newest run and no controls on the superseded rows."

Afterwards `grep -n "review screen\|Review skipped\|skipped pass\|/review\`" README.md`
prints nothing.

### 6.3 `docs/PRD.md`

- **§3.3 boundary note** (lines 154–162) is replaced by:

  > **Current Approval Flow boundary (2026-10-08):** a completed sourcing run's
  > candidates are reviewed on the Sourcing results section (V1-SCR-7/8), in
  > the table or the card view, from their saved profiles and pinned scoring
  > evidence. Approve moves the candidacy into Ready; Reject atomically saves
  > the required reason, feedback and Role-specific terminal decision; the row
  > then shows the stored decision. Skip and the review passes were removed
  > (owner decision, 2026-10-08): a candidate is undecided until Approve or
  > Reject is stored, and a Decision filter narrows the run to undecided,
  > approved or rejected rows. Only the separate Publish selection creates
  > campaign membership and contact-enrichment intent. Stored feedback does not
  > automatically rewrite the current sourcing strategy. Reversing a stored
  > decision is a tracked follow-up (D5 in `plans/candidate-review-revamp.md`).
  > Bulk actions (V1-REV-9), company logos (V1-REV-11), AI highlights and paid
  > profile enrichment (V1-REV-13) remain target capabilities outside this
  > delivered slice.

- In the paragraph that follows it (lines 164–173) replace "The
  [Approval Flow acceptance plan](plans/pro-271-approval-flow-acceptance.md)
  records verification status and residual limits." with "The
  [candidate review revamp plan](plans/candidate-review-revamp.md) records
  the decisions, verification status and residual limits."
- **V1-REV-1** (line 175) → `- **V1-REV-1 (CPL):** The review queue is the Sourcing results section: the run's candidates as a table or, with a toggle, as profile cards. (Amended 2026-10-08; the one-card-at-a-time focus mode was removed — see `plans/candidate-review-revamp.md`.)`
- **V1-REV-4** (line 178) → `- **V1-REV-4 (CPL):** Two clearly separated buttons on every reviewable row and card: Approve, Reject. (Skip was removed 2026-10-08; a candidate is undecided until one of the two is stored.) Everything in V1 is clickable — no keyboard shortcuts (those arrive in V2 once the flows are settled — see V2-TRI-4).`
- **Line 413** (the chat-strip paragraph): "Pending, Skipped, Approved or
  Rejected" → "Pending, Approved or Rejected".
- **Line 423**: replace "A completed persisted run opens its saved profiles in
  the Review route. Approve atomically records the decision and moves the
  exact surfaced Candidacy into Ready. Reject requires a reason and atomically
  records feedback and the rejected decision for that Role. Skip durably
  defers the result without changing its surfaced Candidacy or starting
  enrichment, publication, or sending; unfinished runs remain discoverable on
  Sourcing." with "A completed persisted run's rows carry Approve and Reject
  in the results table and the card view. Approve atomically records the
  decision and moves the exact surfaced Candidacy into Ready. Reject requires
  a reason and atomically records feedback and the rejected decision for that
  Role. There is no Skip; a Decision filter shows the undecided rows, and
  unfinished runs remain discoverable on Sourcing."
- **V1-SCR-8**: heading (line 425) → `#### V1-SCR-8 — Review (on the Sourcing results section; table and card view)`.
  Line 427 (the current-slice paragraph) → "The current slice reviews the
  completed run's saved profiles and pinned scoring evidence on the results
  section: the table, or the card view behind a Table / Cards toggle
  (`?resultsView=cards`, URL only). Approve and Reject are live on every
  reviewable row and card and show the stored decision — the word, the reason,
  who decided and when — once persistence is confirmed; no row advances or
  disappears before that. Reject opens a dialog: a standard or current approved
  Role Brain reason saves on the second click; custom text uses Save. A
  Decision filter (All / Undecided / Approved / Rejected) narrows the run, and
  the Unfinished candidate reviews list on Sourcing opens a run on Undecided.
  Skip and the review passes were removed on 2026-10-08. Bulk decisions shown
  in the target design are not available yet."
  Line 429 "One large centered candidate card:" → "Each candidate card:".
  Line 435 "Three big buttons under the card: Approve · Reject · Skip." →
  "Approve · Reject in the card footer." Line 437 "A progress marker (“12 of
  87”) and an exit link." → "Whole-run counts (undecided · approved · rejected)
  above the cards." Line 439: "“Save & next.”" → "“Save.”" Line 441 "A toggle
  switches to the table view for bulk actions (V1-REV-9)." → "A toggle
  switches between the table and the card view; bulk actions on the table
  remain a target capability (V1-REV-9)."
- Lines 176–177, 179–187 (V1-REV-2/3/5–13) are unchanged; V1-REV-9 stays a
  target capability.

### 6.4 `docs/design_handoff_provena_os/README.md`

Line 132 `| Sourcing / Review Queue   | `/roles/[roleId]/sourcing`, `/roles/[roleId]/review` |`
→ `| Sourcing (strategy, results table, card view, review) | `/roles/[roleId]/sourcing` |`.
Prettier reflows the table.

### 6.5 `docs/plans/pro-268-skip-and-resume-review-runs.md` and `docs/plans/pro-271-approval-flow-acceptance.md`

In each file's header table change the `Status` value to
`` `Superseded` by [Candidate review revamp](candidate-review-revamp.md) (PRO-332, 2026-10-08): the review screen, Skip and the review passes were removed; Approve and Reject live on the Sourcing results table and card view ``.
Nothing else in either file changes (the body is history).

### 6.6 `docs/plans/candidate-review-revamp.md`

- Delivery table, P3 row: Branch `feat/pro-332-remove-review-screen`; Base
  branch/PR `feat/pro-329-candidate-review-foundation` (PR #705); Base SHA
  `76bf2129b27d46760bc5c122d2d030131385a6be`; Status `In progress`.
- Progress log: append
  `| \`2026-10-08\` | \`<this branch's final SHA>\` | P3 implemented on \`feat/pro-332-remove-review-screen\` (stacked on PR #705): review route redirects, screen/Skip/passes deleted, unfinished list opens Decision = Undecided, \`existingDecision()\` reads the facets, boundary docs rewritten; see \`candidate-review-revamp/pro-332-remove-review-screen.md\` | Open the PR against PR #705; PRO-333 starts after the handoff grep is posted |`.
- Completion checklist: tick "`pro-268` and `pro-271` plans marked Superseded…" only the Superseded half is done; leave the box unchecked and append "(Superseded marked by PRO-332; follow-ups not yet tracked)".

### 6.7 `docs/plans/candidate-review-revamp/pro-329-foundation.md`

Under "### Corrections after implementation" append one bullet:

> - **`existingDecision()` moved to the facets read in PRO-332**, not PRO-333:
>   PRO-333 must not touch `apps/web`, and PRO-332's handoff grep needs the web
>   app free of `loadCandidateReviewDetail`. The readiness route tests in both
>   apps still name `loadCandidateReviewQueue`, `loadCandidateReviewDetail` and
>   `skipReviewedCandidate` because their stubs `satisfies Database`; PRO-333
>   removes those members together with the port.

### 6.8 This plan

Fill §9 Validation evidence and §11 Progress log from the real runs.

## 7. Acceptance grep

```sh
grep -rn "skipReviewedCandidate\|/review?\|candidateReviewHref\|Product.Role.review\|review-screen\|scoped-review-query" apps --exclude-dir=node_modules --exclude-dir=.next
```

Must print nothing. (`Product.Role.sourcing.reviewRuns` does not match
`Product.Role.review`; "review screen's" with a space in
`candidate-decision-actions.test.ts:174` does not match `review-screen`; the
two browser specs compose the old URL without the literal `/review?`.)

## 8. Handoff grep for PRO-333

```sh
grep -rn "load_candidate_review_queue\|load_candidate_review_detail\|skip_reviewed_candidate\|loadCandidateReviewQueue\|loadCandidateReviewDetail\|skipReviewedCandidate" apps --exclude-dir=node_modules --exclude-dir=.next
```

Expected output: exactly six lines, three in
`apps/web/src/app/api/ready/route.test.ts` and three in
`apps/workflows/src/app/api/ready/route.test.ts`, each a `vi.fn()` member of
a stub that `satisfies Database`. Paste the verbatim output into the PR
description under "Handoff to PRO-333" with the sentence: "These stubs
implement the whole `Database` type and shrink with the port in PRO-333; no
product code in either app calls these names." Any other line is a defect in
this ticket.

## 9. Ordered steps and commits

Commit footer on every commit: a blank line then `Refs: PRO-332`. No
`Co-Authored-By` or other attribution trailer. Stage explicit paths. Wrap
body lines at 100 characters. If `pnpm format:check` touches a file in a
step, run `pnpm format` on it and amend that step's commit.

| #   | Work                                                                                                                                                                  | Commit message                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | §1: `reviewRuns` copy, `unfinished-review-runs.tsx` relink, its test. Narrow check §1.4.                                                                              | `feat(web): open unfinished candidate reviews on the results table`           |
| 2   | §2: redirect page + unit test, deletions, fixture helper, policy test, `sourcing-actions` revalidation + tests, en.json deletions, dashboard case. Narrow check §2.8. | `feat(web): redirect the review route and remove the review screen and skip`  |
| 3   | §3: `scoped-id.ts` (+ test) via `git mv`, importers, `sourcing/page.test.tsx`.                                                                                        | `refactor(web): keep only the scoped id parser from the review query module`  |
| 4   | §4: `existingDecision()` on the facets read + test.                                                                                                                   | `refactor(web): read a conflicting decision from the review facets`           |
| 5   | §5: `sourcing-unfinished-reviews.spec.ts`. Then **Checkpoint** (§10).                                                                                                 | `test(web): prove the unfinished list and the review redirect in the browser` |
| 6   | §6: every doc edit; §7 and §8 greps recorded; §9 and §11 of this plan filled; Prettier; `git diff --check`.                                                           | `docs: describe candidate review on the sourcing results`                     |

Commit 2's body names the deleted en.json keys (`Product.Role.review.*`,
`Product.rejection.saved`, `Product.rejection.navigationUnavailable`) and
says why `saved` went with the screen.

## 10. Validation gates

Order matters. Everything up to and including `pnpm check` needs no local
stack and no lock. Hold the lock only for the browser lane.

1. **Narrow, during steps 1–4** (no lock): the per-section commands named in
   §1.4, §2.8, §3 and §4.2, plus `pnpm --filter @provena/web lint`.
2. **Repository, after step 5** (no lock): `pnpm check` (format, lint,
   typecheck with `next typegen`, unit tests including `catalog-usage` and
   `route-authorization-policy`, both test builds). Fix before the browser
   lane; `pnpm check` also produces the production web build the Playwright
   config serves.
3. **Browser lane, after `pnpm check` is green** — inside the lock:

   ```sh
   LOCK=/private/tmp/claude-501/-Users-shivamsuri-provena-src-provena-os/950384d3-bf10-442a-896e-f5af1ca747e6/scratchpad/local-stack-lock.sh
   "$LOCK" acquire pro-332            # blocks until free
   # Stop any other worktree's stack: for each supabase_db_* container read its
   # workdir label and stop the ones that are not this worktree.
   for c in $(docker ps --format '{{.Names}}' | grep '^supabase_db_'); do
     echo "$c $(docker inspect "$c" --format '{{index .Config.Labels "com.supabase.cli.workdir"}}')"
   done
   # npx supabase stop --project-id provena-os-<hash>   # for every row whose workdir is not /Users/shivamsuri/provena_src/provena-os-pro-332
   pnpm local:setup
   pnpm --filter @provena/web exec playwright test \
     e2e/sourcing-unfinished-reviews.spec.ts e2e/roles-dashboard.spec.ts \
     e2e/sourcing-run.spec.ts e2e/sourcing-activation.spec.ts \
     e2e/sourcing-activation-journey.spec.ts e2e/sourcing-lineage.spec.ts \
     e2e/sourcing-pagination.spec.ts e2e/sourcing-approval.spec.ts \
     e2e/sourcing-chat.spec.ts e2e/sourcing-checklist.spec.ts \
     e2e/sourcing-scan.spec.ts e2e/sourcing-strategy.spec.ts \
     e2e/sourcing-threads.spec.ts
   # own stack: the supabase_db_provena-os-<hash> row whose workdir is this worktree
   npx supabase stop --project-id provena-os-<own hash>
   "$LOCK" release pro-332
   ```

   The default `playwright.config.ts` ignores `*.live.spec.ts`, so no
   provider budget is spent. If any spec fails, fix, re-run `pnpm check`
   outside the lock, then re-acquire and repeat only the browser lane. Do
   not run `pnpm check:database:core` (no database change) or the root
   `pnpm test:e2e` (every config; not required by the ticket) unless a
   failure needs them.

4. **Docs, after step 6** (no lock): `pnpm exec prettier --check` on every
   touched `.md`; `git diff --check`; for every link changed in §6, `ls` the
   target path; the §7 and §8 greps with their outputs pasted into §9 below.
5. `git status --short` shows only the intended paths; `git log --oneline main..HEAD`
   shows the foundation's commits followed by exactly these six.

Never claim a check passed that was not run.

## 11. Risk, rollout, and rollback

- Risk: a Member with an old bookmark lands on the run with Decision = All,
  not on the candidate they left; accepted by D19/Q-2. A row stored as
  `skipped` is reviewable from the table because the commands already accept
  `expectedReviewDisposition = 'skipped'` (D4).
- Rollout: PR targets `feat/pro-329-candidate-review-foundation` (PR #705)
  and merges after it; PRO-331 may merge before or after (disjoint en.json
  hunks; the second one rebases). PRO-333 starts once the §8 output is posted.
- Rollback: revert the six commits; no data is written or migrated by this
  ticket.

## 12. Validation evidence

| Scope      | Command or evidence                                                                                                                                                             | Result                                                                                                                                                                                                                                                                                                                                                             | SHA/date                               | Owner       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------- | ----------- |
| Narrow     | §1.4, §2.8, §3, §4.2 vitest runs (`pnpm exec vitest run <file>`; `pnpm test -- <name>` runs the whole suite); `pnpm --filter @provena/web lint` and `typecheck` after each step | Pass: 7, 180, 23 and 63 tests in the named files; lint and typecheck clean after steps 2-5                                                                                                                                                                                                                                                                         | `4dfc2d27d` 2026-10-08                 | Implementer |
| Repository | `pnpm check`                                                                                                                                                                    | Pass (exit 0) on the third run. Runs one and two stopped in `apps/web` vitest on timeouts in `publish-dialog.test.tsx`, `heyreach-export-sheet.test.tsx` and `sourcing-controls.test.tsx` while the machine load average was 77-136 from parallel agents; the three files pass together in isolation (106 tests) and the third full run passed all 184 web files   | `4dfc2d27d` + docs worktree 2026-10-08 | Implementer |
| Browser    | §10.3 Playwright command on `playwright.config.ts` after `pnpm local:setup` (stack held under the lock)                                                                         | 132 passed, 4 failed in 17.0 min under load: `sourcing-approval.spec.ts:286`, `sourcing-chat.spec.ts:580` and `:672`, `sourcing-threads.spec.ts:274`, all 5-second expectation timeouts in files this ticket did not touch. The four passed on a rerun at load 7. Both `sourcing-unfinished-reviews.spec.ts` cases and every `roles-dashboard.spec.ts` case passed | `4dfc2d27d` 2026-10-08                 | Implementer |
| Docs       | Prettier (`pnpm check` runs `format:check`; `docs/design_handoff_provena_os/` is in `.prettierignore`), `git diff --check` clean, link `ls`, §7 grep, §8 grep                   | §7 grep: only the two `skipReviewedCandidate: vi.fn()` readiness-stub lines (see §14 deviation); §8 grep: exactly six lines, all in the two readiness route tests                                                                                                                                                                                                  | docs commit 2026-10-08                 | Implementer |
| Remote CI  | CI workflow on the PR head (Database workflow unaffected: no migration)                                                                                                         | Planned                                                                                                                                                                                                                                                                                                                                                            |                                        | Owner       |

## 13. Open decisions

None for the implementer. Two items for the owner and PRO-333's planner,
reported rather than decided here:

| Item                                                                                                                                                                                                   | Who             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| PRO-333 must edit `apps/web/src/app/api/ready/route.test.ts` and `apps/workflows/src/app/api/ready/route.test.ts` when it shrinks the port; its "must not touch `apps/web`" rule needs that exception. | PRO-333 planner |
| `docs/plans/candidate-review-profile-photo.md` still names `review-screen.tsx` as the photo renderer; it is dated evidence and was left alone.                                                         | Owner           |

## 14. Progress log

| Date         | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                       | Next step                                                  |
| ------------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `2026-10-08` | `76bf2129b` | Plan written against the foundation head; no code                                                                                                                                                                                                                                                                                                                                                                                        | Implementer starts step 1                                  |
| `2026-10-08` | `4dfc2d27d` | Steps 1-5 committed (`ac24b25cd`, `5039803e9`, `1fab9e393`, `738c0f251`, `4dfc2d27d`); `pnpm check` and the §10.3 browser lane run as recorded in §12                                                                                                                                                                                                                                                                                    | Step 6 docs commit                                         |
| `2026-10-08` | docs commit | Step 6 docs. Deviations: the §7 grep cannot print nothing while §8 expects the two `skipReviewedCandidate` stub lines, so §7 prints exactly those two; README keeps one `/roles/[roleId]/review` mention (the redirect sentence the plan prescribes); `AGENTS.md` still names `skip_reviewed_candidate` once in the S5b `run_superseded` sentence, accurate until PRO-333 retires the command; the photo plan got a one-line update note | Open the PR against PR #705; post the §8 output to PRO-333 |

## 15. Completion and archive

- [ ] Steps 1–6 committed in order with the listed messages.
- [ ] `pnpm check` and the §10.3 browser lane green; evidence recorded in §12.
- [ ] §7 grep empty; §8 grep exactly six lines, pasted into the PR description.
- [ ] `AGENTS.md`, `README.md`, `docs/PRD.md`, the design handoff README, `pro-268`, `pro-271`, the parent plan and the foundation plan updated as in §6.
- [ ] PR opened against `feat/pro-329-candidate-review-foundation` by the owner's instruction only; PRO-333 notified with the §8 output.
