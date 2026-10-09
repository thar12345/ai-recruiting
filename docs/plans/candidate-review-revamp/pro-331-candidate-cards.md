# PRO-331 — Card view toggle and candidate cards on the Sourcing results

| Field                    | Value                                                                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                                                                                                                 |
| Owner                    | Shivam Suri (product); one Sonnet implementer                                                                                                                                                            |
| Tracking                 | [PRO-331](https://linear.app/provena-os/issue/PRO-331) in [UI Revamp 1.0](https://linear.app/provena-os/project/ui-revamp-10-85b55518eaab); parent plan `docs/plans/candidate-review-revamp.md` slice P2 |
| Target                   | Sourcing tab results section; no hosted activation, no migration                                                                                                                                         |
| Target branch            | `feat/pro-329-candidate-review-foundation` (PR #705); retarget to `main` once that PR merges                                                                                                             |
| Verified repository base | `76bf2129b27d46760bc5c122d2d030131385a6be` (head of `feat/pro-329-candidate-review-foundation`)                                                                                                          |
| Last verified            | `2026-10-08`                                                                                                                                                                                             |
| Review cadence           | After the foundation PR merges (rebase) and after this PR's CI runs                                                                                                                                      |

This plan is written for one implementer who has no other guidance. Every file,
prop, message key and test is named. Where a choice was open the recommended
option is taken and recorded as a planner decision (P-1 to P-16); no owner
decision (D1–D8 in the parent plan) is changed.

## Outcome

The Sourcing results section gains a Table / Cards toggle. In the card view
the same server-filtered page of candidates renders as profile cards modelled
on the owner's reference card: avatar or initials, name, location, a LinkedIn
link in the header, a Match-evidence block where the reference has "Overview"
(D1), no contact block (D2), experience grouped by employer with nested roles,
date ranges and durations, education with degree, and an Approve · Reject
footer with no checkbox and no Maybe (D3). Cards read each row's saved,
run-pinned profile snapshot through the foundation's facet read with
`p_include_profiles = true`, and decisions reuse the foundation's
`CandidateDecisionControls` unchanged, so approving or rejecting from a card
writes exactly what the table row writes.

### Success measures

- `?resultsView=cards` renders cards for the same page; tabs, Company / Score
  / Decision filters, pagination and the toggle itself carry the view in every
  link; the toggle is keyboard operable with visible labels.
- A v4 snapshot card shows photo or initials, name, location, LinkedIn link,
  Match evidence, grouped experience with unit-tested durations, and education;
  a v1/v2 card says its richer details were not saved; nothing on a card
  promises email, phone, a logo or an overview.
- Approve and Reject from a card behave exactly as from the row (same
  component, same Server Actions, same footprints); focus stays inside the
  card after the reason dialog closes.
- A card whose profile could not be read still shows its header, evidence,
  controls and one "Profile details aren't available right now" line; a facet
  failure shows the foundation's alert and no controls.
- Nothing from a profile reaches a log, an event or a provider request.
- `pnpm check` and the two browser specs are green; 320px and dark-mode
  screenshots were inspected.

## Current evidence

| Claim                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Evidence                                                                                                             | Source/path                                                                                                                                                             | Verified at            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `?resultsView=table\|cards` is parsed, carried by `sourcingResultsHref` (omitted when `table`) and part of the query signature; nothing renders it yet                                                                                                                                                                                                                                                                                                                                                                                                | `view: rawView === "cards" ? "cards" : "table"`; `if (state.view !== "table") params.set("resultsView", state.view)` | `apps/web/src/features/roles/sourcing-results-view-model.ts`                                                                                                            | `76bf2129b` 2026-10-08 |
| The loader calls the facet read once per page with `includeProfiles: false`; `toSourcingResultsReviewRowView` already copies `row.profile` (`SourcingReviewFacetsProfile \| null`) onto `SourcingResultsReviewRowView.profile`                                                                                                                                                                                                                                                                                                                        | `loadReviewFacets(...)` and the view-model mapper                                                                    | `apps/web/src/features/roles/sourcing-results-data.ts`, `sourcing-results-view-model.ts`                                                                                | same                   |
| A loaded profile is `{ status: "loaded"; schemaVersion; profile: CandidateReviewProfile }` or `{ status: "unsupported_profile" }`; the profile carries `fullName`, `headline`, `currentTitle`, `currentCompanyName`, `location`, `photoUrl` (https only), `linkedinUrl`, `currentEmployment[]`, `pastEmployment[]` (`employerName`, `title`, `startDate`, `endDate` as `PartialCalendarDate \| null`), `schools[]` (`name`, `degree`, `description`, `location` + truncation flags, year-precision dates), `richerDetailsSaved`, `collectionEvidence` | Types                                                                                                                | `packages/application/src/sourcing-review-facets.ts`, `packages/application/src/candidate-review.ts:76-115`                                                             | same                   |
| The shell renders `ResultsTable` inside the loaded branch; summary line, band tabs, `ResultsFilters`, the unavailable alert / Role banner, `ResultsPagination`, the counts line and the Outreach link are the shell's own                                                                                                                                                                                                                                                                                                                             | Component                                                                                                            | `apps/web/src/features/roles/components/sourcing/sourcing-results.tsx`                                                                                                  | same                   |
| `ResultsTable` props are `{ query, roleId, t, threadId, view, requirementLabels, review, onDecided? }`; it mounts `CandidateDecisionControls` only when `review !== null && row.review !== null && (row.review.decision !== null \|\| row.review.reviewable)`; the shell passes no `onDecided`                                                                                                                                                                                                                                                        | Component                                                                                                            | `results-table.tsx`                                                                                                                                                     | same                   |
| `CandidateDecisionControls` props are `{ row, roleId, runId, reasons, threadId?, onDecided? }`; it renders the stored badge itself, focuses its own `role="status"` region after a save, and the Reject dialog returns focus to its trigger on close                                                                                                                                                                                                                                                                                                  | Component                                                                                                            | `candidate-decision-controls.tsx`, `candidate-rejection-dialog.tsx`                                                                                                     | same                   |
| `results-evidence.tsx` exports `Translate`, `eligibilityText`, `AlsoInStatus`, `matchText`, `checklistScoreText`, `WhyChips`, `tierText`, `reasonText`, `trajectoryText`, `tenureText`, `matchOrScoreColumnKey`                                                                                                                                                                                                                                                                                                                                       | Module                                                                                                               | `results-evidence.tsx`                                                                                                                                                  | same                   |
| `formatCandidateReviewDate(value, locale)` renders "Oct 2025" for month precision, "2021" for year precision; `orderCandidateReviewHistory` sorts newest first by `endDate ?? startDate` (latest day bound), nulls last, equal dates in source order                                                                                                                                                                                                                                                                                                  | Module                                                                                                               | `apps/web/src/features/roles/candidate-profile-view-model.ts`                                                                                                           | same                   |
| `partialDateDayBounds` gives inclusive earliest/latest calendar days for year, month and day precision and `null` for a malformed value                                                                                                                                                                                                                                                                                                                                                                                                               | Module                                                                                                               | `packages/domain/src/partial-date-months.ts`                                                                                                                            | same                   |
| The employer name rule used for merging stints is `employerName.trim().toLowerCase()`                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `normalizedEmployerKey`                                                                                              | `packages/application/src/sourcing-profile-facts.ts:267-275`                                                                                                            | same                   |
| `ToggleGroup`/`ToggleGroupItem` (Base UI) take `value: readonly string[]`, `onValueChange(groupValue: string[])`, `disabled`; the single-select precedent is the sequence preview's sender picker                                                                                                                                                                                                                                                                                                                                                     | Component and precedent                                                                                              | `apps/web/src/components/ui/toggle-group.tsx`, `features/outreach/components/sequence-preview.tsx:324-349`, `node_modules/@base-ui/react/toggle-group/ToggleGroup.d.ts` | same                   |
| `lucide-react@^1.34` exports `Table2` and `LayoutGrid` but no `Linkedin` brand icon                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `node -e "require('lucide-react')"` check: `Linkedin` false, `Table2`/`LayoutGrid` true                              | `apps/web/package.json`                                                                                                                                                 | same                   |
| The old review screen's avatar renders `AvatarImage` with `alt=""`, `decoding="async"`, `referrerPolicy="no-referrer"` and initials fallback (`name.split(/\s+/u).slice(0, 2).map(p => p[0]?.toUpperCase()).join("")`); its test stubs `Image` so jsdom reports a load                                                                                                                                                                                                                                                                                | Component and test                                                                                                   | `review-screen.tsx:59-64,284-292`, `review-screen.test.tsx:330-400`                                                                                                     | same                   |
| Type roles `type-section-title`, `type-card-title`, `type-caption`, `type-label` are registered; `Badge` has `success`/`destructive`/`warning`/`outline`; `Card`, `CardHeader`, `CardContent`, `CardFooter`, `Avatar`, `Empty`, `Skeleton` primitives exist                                                                                                                                                                                                                                                                                           | CSS and components                                                                                                   | `apps/web/src/app/globals.css:96-150`, `components/ui/*`                                                                                                                | same                   |
| The catalogue usage test attributes a `t("literal")` call to the `useTranslations("scope")` scopes of the same file (and `const x = useTranslations("scope")` bindings to `x("literal")`); keys reachable only through a `t` passed as a prop are not newly attributed by the receiving file                                                                                                                                                                                                                                                          | Test                                                                                                                 | `apps/web/src/i18n/catalog-usage.test.ts`                                                                                                                               | same                   |
| ESLint flags a ternary or logical expression whose child is a string literal or template inside JSX (`t(cond ? "a" : "b")` is refused); `cond ? t("a") : t("b")` and lookup tables of full keys are accepted                                                                                                                                                                                                                                                                                                                                          | `catalogBackedCopyRestrictions`                                                                                      | `apps/web/eslint.config.mjs:137-190`                                                                                                                                    | same                   |
| Browser fixture rows (`SourcingRunResultFixtureRow`) carry `photoUrl`, `location`, `headline`, `employment.current/past` with `PartialCalendarDate` entries, `schools` and `profileSchemaVersion` 1–4; `settleQueuedSourcingRun` persists them through the real scorer                                                                                                                                                                                                                                                                                | Fixture                                                                                                              | `apps/web/e2e/sourcing-fixture.ts:1045-1200,1249`                                                                                                                       | same                   |
| `sourcing-run.spec.ts` seeds an approved strategy, requests a run, settles rows, and asserts approve/reject footprints with `readCandidateApprovalFootprint` / `readCandidateRejectionFootprint`; its dark-mode case uses `test.use({ colorScheme: "dark", viewport: { width: 320, height: 900 } })`                                                                                                                                                                                                                                                  | Spec                                                                                                                 | `apps/web/e2e/sourcing-run.spec.ts`                                                                                                                                     | same                   |
| The shell's test fixtures (`data()`, `row`, `run`, `reviewRow()`, `reviewRun`) live in `results-test-fixtures.ts`; `sourcing/page.test.tsx` mocks `loadSourcingResultsData` with an untyped object, so a new required key on `SourcingResultsData` does not break it                                                                                                                                                                                                                                                                                  | Files                                                                                                                | `results-test-fixtures.ts`, `app/(workspace)/roles/[roleId]/(role-tabs)/sourcing/page.test.tsx:82-85`                                                                   | same                   |

### Known gaps and assumptions

- The reference card's durations ("Jul 2024 → Oct 2025 (1 yr 4 mos)",
  "Sep 2021 → Apr 2022 (8 mos)", "Jun 2021 → Sep 2021 (4 mos)") count calendar
  months inclusively (July through October is four months after the first
  year). P-2 fixes that arithmetic so the card reproduces the reference's own
  figures.
- Snapshots saved before the 2026-10-05 normalizer fix carry no photo; the
  card shows initials for them (parent plan, known gaps).
- The browser lane cannot produce an `unsupported_profile` row (the fixture's
  `profileSchemaVersion` is `1 | 2 | 3 | 4`, all decodable) or a facet-read
  failure; both are proven at the component layer (P-14).
- The foundation PR has not merged. This branch targets it; when it merges,
  rebase onto `main` and retarget the PR. If the foundation's `en.json`
  hunks move, the rebase is mechanical (this ticket only adds two objects).

## Scope

### In scope

- The Table / Cards toggle on the results section (URL only, default table).
- The card view: `CandidateCardGrid` and `CandidateCard`, the pure
  `candidate-card-view-model.ts`, and the data loader's profile load when the
  view is cards.
- Approve / Reject from a card through the frozen controls.
- Message keys under `Product.Role.sourcing.results.view` and
  `Product.Role.sourcing.candidateCard`.
- Unit, component, shell and browser tests for all of the above.

### Non-goals

- Bulk decisions, multi-select, AI highlights, company logos, contact
  enrichment, keyboard shortcuts, undo (parent plan non-goals).
- Any change to the frozen foundation modules (`results-table.tsx`,
  `results-filters.tsx`, `results-evidence.tsx`, `results-pagination.tsx`,
  `results-band-tabs.tsx`, `candidate-decision-controls.tsx`,
  `candidate-decision-actions.ts`, `candidate-decision-action-state.ts`,
  `candidate-rejection-dialog.tsx`, `candidate-profile-view-model.ts`,
  `sourcing-results-view-model.ts`), to anything PRO-332 or PRO-333 owns, to
  `packages/*`, `supabase/*`, `AGENTS.md`, `README.md` or `docs/PRD.md`.
- A card-specific Suspense skeleton (P-9).

### Constraints

- Profile content crosses from the database to the Member's screen only. The
  loader never logs it; the card renders it as text (never markup); no event,
  request or test attachment carries it beyond the page screenshot the
  existing specs already take.
- Copy comes from `apps/web/messages/en.json`; colours are semantic utilities
  only; type roles from `docs/TYPOGRAPHY.md`; meaning never by colour alone.
- The facet read accepts at most 100 ids; the page size is at most 100, so one
  read per page always fits.
- No browser storage; the view lives in `?resultsView=` alone (D6).
- Commits follow `.github/COMMIT_MESSAGE_TEMPLATE.md` with a `Refs: PRO-331`
  footer and no AI attribution or `Co-Authored-By` trailer.

## Sources and decisions

| Question                                     | Authority                                                             | Consequence for this plan                                                                                      |
| -------------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| What a decision writes                       | `approve/reject_reviewed_candidate`, PRO-329 controls                 | Unchanged; the card mounts the same component with the same props.                                             |
| Card contents and what stands in for missing | Owner D1–D3, D8; plan D16, D17                                        | Evidence block, no contact block, Approve · Reject footer; grouped experience with durations; same page.       |
| Frozen contracts                             | `pro-329-foundation.md` §11 and its corrections; the branch code      | No `router.refresh()`, no `onDecided` added by the shell; `ResultsTable` and the shell split are the contract. |
| Colour, type, copy                           | `docs/COLOUR_SYSTEM.md`, `docs/TYPOGRAPHY.md`, `docs/LOCALIZATION.md` | Semantic utilities, registered type roles, ICU plurals for durations and counts.                               |

### Planner decisions (recommended option taken; none changes an owner decision)

| ID   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P-1  | `asOfUtc` (today's UTC calendar day, `YYYY-MM-DD`) is computed once in `loadSourcingResultsData` and carried on `SourcingResultsData`'s ready branch; the shell passes it to the grid. No clock in the view-model or the component.                                                                                                                                                                                                                                             |
| P-2  | A stint's duration is the inclusive count of calendar months from the start's earliest month to the end's latest month (or `asOfUtc`'s month for an open current stint): `(endYear - startYear) * 12 + (endMonth - startMonth) + 1`, formatted as whole years and remaining months. This reproduces every figure on the reference card. A count below 1 (end before start), an unknown start, an unknown end on a past stint, or a malformed value yields `null` (no duration). |
| P-3  | Ordering is `[...orderCandidateReviewHistory(currentEmployment), ...orderCandidateReviewHistory(pastEmployment)]` — current roles first, then past, each newest first. Consecutive entries whose `employerName.trim().toLowerCase()` agree form one group; an entry with no employer name is always its own group; a return to an earlier employer after another employer is a new group.                                                                                       |
| P-4  | Footer precedence: the same `decisionContent` rule the table uses (controls or stored badge) → `AlsoInStatus` for a duplicate row → `eligibilityText(...)` otherwise. The last branch is what gives an awaiting row "Scoring…" and also names a suppressed, errored or banner-withheld row honestly instead of leaving the footer empty. A row with no content at all renders no footer element.                                                                                |
| P-5  | The installed lucide has no brand icons, and a hand-drawn LinkedIn mark would be a trademark copy. The header "LinkedIn icon link" is a small outline link-button showing lucide `ExternalLinkIcon` plus the visible word "LinkedIn", with `aria-label` from the existing `results.linkedinLink` ("LinkedIn profile for {name}"), `target="_blank"`, `rel="noreferrer"`.                                                                                                        |
| P-6  | Header lines: name (`h3.type-card-title`), then the row's `headline` when non-null, then the profile's `location` when non-null (both `type-caption text-muted-foreground`). A profile-unavailable card shows name and headline only, from row data.                                                                                                                                                                                                                            |
| P-7  | Each card is an `<article aria-labelledby={headingId}>` wrapping the `Card` primitive; the grid is a `<ul>` labelled with the existing `results.caption` message, one `<li>` per card.                                                                                                                                                                                                                                                                                          |
| P-8  | The toggle sits to the right of `ResultsFilters` in one `flex flex-wrap items-end justify-between gap-3` row, is disabled while a navigation is pending, keeps the current page and filters, and ignores a press on the already-pressed item (Base UI would otherwise empty the group).                                                                                                                                                                                         |
| P-9  | `sourcing-skeleton.tsx` is not changed: the results Suspense fallback is three bars regardless of view, and a view-specific fallback would need the query threaded into the server page for no user benefit.                                                                                                                                                                                                                                                                    |
| P-10 | `results-test-fixtures.ts` is not a frozen contract (it is the shared test fixture file beside the shell test this ticket owns); the one additive edit is `asOfUtc: "2026-01-15"` in `data()` so every existing fixture satisfies the widened type.                                                                                                                                                                                                                             |
| P-11 | Match-evidence labels reuse `results.columns.*`; a checklist run shows Score + Why (chips), a legacy run shows Match + Tier and, only when `run.judgementCriteriaCount > 0`, Reason — the same rule the table applies; every run shows Growth trajectory and Tenure. Values come from `results-evidence.tsx` unchanged.                                                                                                                                                         |
| P-12 | Education lines are plain text in the reference's order (name, year range, degree, location, description) with no "Degree:" / "Location:" prefix; a role renders its title on one line and the dated range with its duration on the caption line beneath, so the card survives 320px without truncating titles.                                                                                                                                                                 |
| P-13 | The ticket's `durationText(start, end, asOfUtc)` is split so the pure view-model stays copy-free: `stintDuration(...)` returns `{ years, months, totalMonths } \| null` and the component composes "1 yr 4 mos" from ICU messages.                                                                                                                                                                                                                                              |
| P-14 | `unsupported_profile` and a facet-read failure are proven in `candidate-card.test.tsx` and `sourcing-results.test.tsx`; the browser spec covers v1 ("details not saved") and v4 rows only.                                                                                                                                                                                                                                                                                      |
| P-15 | `pnpm check:database:core` is not run: this slice adds no SQL object, migration or background job.                                                                                                                                                                                                                                                                                                                                                                              |
| P-16 | `personInitials(name)` lives in the view-model with the old screen's algorithm (first character of the first two whitespace-separated parts, upper-cased); the employer square uses the same function on the employer name.                                                                                                                                                                                                                                                     |

## Architecture and contract impact

| Surface                  | Current behavior                        | Intended change                                                            | Compatibility or failure concern                              |
| ------------------------ | --------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Product/domain           | Review on the results table only        | A second presentation of the same page; decisions unchanged                | None                                                          |
| Data/migrations          | Facet read without profiles             | `includeProfiles: query.view === "cards"`; no SQL change                   | None; profiles stay inside the page read                      |
| API/events/serialization | None                                    | None                                                                       | None                                                          |
| UI/copy/accessibility    | Table; no toggle                        | Toggle; cards; new keys under `results.view` and `candidateCard`           | Keys rendered once; articles labelled; no colour-only meaning |
| Providers/workflows      | None                                    | None                                                                       | None                                                          |
| Config/security/privacy  | Profile reaches the screen only         | Same; photo loads with `referrerPolicy="no-referrer"`; description is text | Never log or attach profile content                           |
| Operations/observability | Sourcing read diagnostics on the loader | Same reporter; the profile flag changes nothing in diagnostics             | None                                                          |

### Invariants

- A card offers a decision control only where the table row would; the
  command remains the authority.
- `onDecided` is never passed by the shell (foundation correction); the action's
  own revalidation refreshes counts.
- Profile snapshot content renders as text (`whitespace-pre-wrap`), never as
  markup, and never leaves the page read / screen pair.
- The URL is the only state: `resultsView` is omitted when `table`.

### Failure and degraded behavior

- Facet read fails or refuses (`data.review.status === "unavailable"`): the
  shell's existing warning alert shows; every row's `review` is `null`, so each
  card renders header and evidence from row data, the
  "Profile details aren't available right now" line, and no control.
- A row's `profile` is `unsupported_profile` or `null`: the same unavailable
  line replaces experience and education; controls and the badge still mount
  from the row's review facet.
- A photo fails to load: Base UI's `Avatar` shows the initials fallback.
- Approve/Reject errors (`conflict`, `superseded`, `unavailable`) render inside
  the controls exactly as in the table.

## Delivery graph

One PR, one branch, six commits in order (section 7). It targets
`feat/pro-329-candidate-review-foundation` and is retargeted to `main` when
PR #705 merges.

| ID  | Outcome                              | Branch                         | Base branch/PR                                    | Base SHA                                   | Depends on | Owner  | Status  |
| --- | ------------------------------------ | ------------------------------ | ------------------------------------------------- | ------------------------------------------ | ---------- | ------ | ------- |
| P2  | Card view toggle and candidate cards | `feat/pro-331-candidate-cards` | `feat/pro-329-candidate-review-foundation` (#705) | `76bf2129b27d46760bc5c122d2d030131385a6be` | PRO-329    | Sonnet | Planned |

## Concurrency and conflict map

| Path or resource                                                                                                                         | Writers          | Rule                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/messages/en.json`                                                                                                              | PRO-331, PRO-332 | PRO-331 only adds `Product.Role.sourcing.results.view` and `Product.Role.sourcing.candidateCard`; PRO-332 deletes `Product.Role.review.*`. Disjoint hunks; whoever merges second rebases. |
| Files in **Files → Create / Change** below                                                                                               | PRO-331          | Owned by this ticket after the foundation.                                                                                                                                                |
| Frozen foundation modules, `review/`, `review-screen.tsx`, `unfinished-review-runs.tsx`, `sourcing/page.tsx`, `packages/*`, `supabase/*` | others           | Never edited here.                                                                                                                                                                        |
| Local Supabase / web / workflows / Inngest stack (ports 54321/54322/3100/8288)                                                           | all worktrees    | Machine-wide; every gate that uses it runs inside the lock in section 8.                                                                                                                  |

### Handoff contract

- Report the component and view-model names (`CandidateCard`,
  `CandidateCardGrid`, `candidate-card-view-model.ts`), the spec run and the
  merge commit.
- Stop this worktree's stack and release the lock before reporting.

## Files

### Create

- `apps/web/src/features/roles/candidate-card-view-model.ts`
- `apps/web/src/features/roles/candidate-card-view-model.test.ts`
- `apps/web/src/features/roles/components/sourcing/candidate-card.tsx`
- `apps/web/src/features/roles/components/sourcing/candidate-card.test.tsx`
- `apps/web/src/features/roles/components/sourcing/candidate-card-grid.tsx`
- `apps/web/e2e/sourcing-candidate-cards.spec.ts`

### Change

- `apps/web/src/features/roles/sourcing-results-data.ts` (+ `.test.ts`)
- `apps/web/src/features/roles/components/sourcing/sourcing-results.tsx` (+ `.test.tsx`)
- `apps/web/src/features/roles/components/sourcing/results-test-fixtures.ts` (one line, P-10)
- `apps/web/messages/en.json` (additions only)
- `docs/plans/candidate-review-revamp/pro-331-candidate-cards.md` (this file: evidence and log)

Nothing is renamed or deleted. `sourcing-skeleton.tsx` is untouched (P-9).

## 1. Data loading — `apps/web/src/features/roles/sourcing-results-data.ts`

1. Widen the ready branch of `SourcingResultsData` with one key, documented:

   ```ts
   /** PRO-331 (P-1). Today's UTC calendar day, `YYYY-MM-DD`, read once on the
    * server so the card view's open-ended stint durations are measured against
    * one injected date rather than a clock in the browser. */
   asOfUtc: string;
   ```

2. `loadReviewFacets` gains a sixth parameter `includeProfiles: boolean` and
   passes it through as `includeProfiles`. Replace its docstring's last
   sentence with: "Profiles are requested only for the card view, which reads
   them from the same page-scoped facet."

3. In `loadSourcingResultsData`, immediately after the `runInvalid` guard:
   `const asOfUtc = new Date().toISOString().slice(0, 10);`. Add `asOfUtc` to
   all three `status: "ready"` returns (the two `no_completed_run` returns and
   the loaded one). Call
   `loadReviewFacets(database, actor, roleId, result.run.id, ids, page.view === "cards")`.

4. Nothing else changes: the same `Promise.all` with the requirement labels,
   the same `try`/`catch` fallback, the same `toSourcingResultsView(result, facets)`
   (the mapper already carries `profile`).

### 1.1 `sourcing-results-data.test.ts`

Keep every existing case. Add inside `describe("review facets (PRO-329)")`:

- `"reads profiles only for the card view (PRO-331)"`: call with
  `{ ...page, view: "cards" }` → `loadSourcingRunReviewFacets` called with
  `expect.objectContaining({ includeProfiles: true })`; call again with
  `page` (table) → `includeProfiles: false`.
- `"attaches a loaded profile to its row"`: facets outcome whose row carries
  `profile: { status: "loaded", schemaVersion: 4, profile: <a minimal CandidateReviewProfile: fullName "Jane Doe", every other scalar null, empty arrays, richerDetailsSaved true, collectionEvidence counts 0> }`
  with `view: "cards"` → `result.view.rows[0]?.review?.profile` matches
  `{ status: "loaded", profile: { fullName: "Jane Doe" } }`.
- `"carries an unsupported profile as such"`: `profile: { status: "unsupported_profile" }`
  → `result.view.rows[0]?.review?.profile` equals `{ status: "unsupported_profile" }`.

Add at the top level of `describe("sourcing results data")`:

- `"names today's UTC day for the card view (PRO-331)"`:
  `vi.useFakeTimers(); vi.setSystemTime(new Date("2026-10-09T23:30:00Z"));`
  → `result.asOfUtc === "2026-10-09"` for the loaded return; then with the
  `no_completed_run` mock → `asOfUtc` also `"2026-10-09"`; `vi.useRealTimers()`
  in `afterEach`.

### 1.2 `results-test-fixtures.ts`

In `data()` add `asOfUtc: "2026-01-15",` beside `threadId`. No other change.

## 2. View-model — `apps/web/src/features/roles/candidate-card-view-model.ts`

Pure, framework-free, no `next-intl`, no clock. Imports:
`CandidateReviewPosition` (type) from `@provena/application`,
`partialDateDayBounds` and `PartialCalendarDate` (type) from `@provena/domain`,
`orderCandidateReviewHistory` from `./candidate-profile-view-model`.

```ts
/** PRO-331 (P-2). A stint's length in whole years and remaining months. */
export type CandidateCardDuration = Readonly<{
  years: number;
  months: number;
  totalMonths: number;
}>;

export type CandidateCardRole = Readonly<{
  title: string | null;
  startDate: PartialCalendarDate | null;
  endDate: PartialCalendarDate | null;
  /** True for an entry from `currentEmployment`: an open end reads "Now". */
  current: boolean;
  duration: CandidateCardDuration | null;
}>;

export type CandidateCardEmployerGroup = Readonly<{
  employerName: string | null;
  /** Initials for the neutral square that stands in for a logo; null when the
   * employer is not recorded. */
  initials: string | null;
  roles: readonly CandidateCardRole[];
}>;

export function personInitials(fullName: string): string;
export function stintDuration(
  start: PartialCalendarDate | null,
  end: PartialCalendarDate | null,
  current: boolean,
  asOfUtc: string,
): CandidateCardDuration | null;
export function groupEmployerStints(
  current: readonly CandidateReviewPosition[],
  past: readonly CandidateReviewPosition[],
  asOfUtc: string,
): readonly CandidateCardEmployerGroup[];
```

Rules:

- `personInitials`: `fullName.trim().split(/\s+/u).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("")`; `""` for an empty name.
- `stintDuration`:
  1. `startBounds = start === null ? null : partialDateDayBounds(start)`; if
     `null` → return `null`.
  2. End month: if `end !== null`, `partialDateDayBounds(end)?.latest` (null →
     return `null`); else if `current`, `partialDateDayBounds({ precision: "day", value: asOfUtc })?.latest`
     (null → return `null`); else return `null`.
  3. `totalMonths = (endLatest.year - startEarliest.year) * 12 + (endLatest.month - startEarliest.month) + 1`;
     if `totalMonths < 1` → `null`; else
     `{ years: Math.floor(totalMonths / 12), months: totalMonths % 12, totalMonths }`.
- `groupEmployerStints`:
  1. `ordered = [...orderCandidateReviewHistory(current).map(toRole(true)), ...orderCandidateReviewHistory(past).map(toRole(false))]`
     where `toRole(current)(p)` builds a `CandidateCardRole` with
     `duration: stintDuration(p.startDate, p.endDate, current, asOfUtc)`.
     Keep the employer name beside each role while grouping (a local tuple).
  2. Walk `ordered`; `key = employerName === null ? null : employerName.trim().toLowerCase()`.
     Start a new group when there is no previous group, when `key === null`,
     when the previous group's key is `null`, or when the keys differ;
     otherwise push the role onto the previous group. A group's
     `employerName` is the first role's name as stored (untrimmed);
     `initials = employerName === null ? null : personInitials(employerName)`.
  3. Return frozen arrays.

### 2.1 `candidate-card-view-model.test.ts`

Use fixed dates; `asOfUtc = "2026-01-15"`. Helper `pos(employer, title, start, end)`
building a `CandidateReviewPosition` with month-precision dates unless stated.

`personInitials`: `"River Bista" → "RB"`, `"Cher" → "C"`, `"  anne-marie   o'neil  " → "AO"`,
`"" → ""`, `"A B C" → "AB"`.

`stintDuration`:

- `"2024-07" → "2025-10"` → `{ years: 1, months: 4, totalMonths: 16 }`
- `"2021-09" → "2022-04"` → `{ 0, 8, 8 }`; `"2021-06" → "2021-09"` → `{ 0, 4, 4 }`
- `"2022-04" → "2023-11"` → `{ 1, 8, 20 }`
- open end, `current: true`, start `"2025-10"` → `{ 0, 4, 4 }` (as of 2026-01-15)
- open end, `current: false` → `null`
- year precision `"2019" → "2021"` → `{ 3, 0, 36 }`
- day precision `"2024-07-15" → "2025-10-03"` → `{ 1, 4, 16 }`
- same month `"2025-10" → "2025-10"` → `{ 0, 1, 1 }`
- end before start `"2025-10" → "2024-07"` → `null`
- unknown start → `null`; malformed start `{ precision: "month", value: "2024-13" }` → `null`
- open current end with malformed `asOfUtc` `"today"` → `null`

`groupEmployerStints`:

- current `[Rippling Senior SDR 2025-10 → null]`, past `[Rippling SDR 2024-07 → 2025-10, Ping Identity AM 2022-04 → 2023-11, Ping Identity Outbound 2021-09 → 2022-04, Ping Identity Inbound 2021-06 → 2021-09]`
  → two groups `["Rippling", "Ping Identity"]`, role counts `[2, 3]`, first
  role `current: true` with duration `totalMonths 4`, second role duration 16.
- past given out of order (`Inbound` first) → still newest first within the group.
- a return: past `[Ping 2023 → 2024, Rippling 2022 → 2023, Ping 2020 → 2022]` → three groups `["Ping", "Rippling", "Ping"]`.
- case and whitespace: `" rippling "` and `"Rippling"` consecutive → one group whose `employerName` is the first role's stored name.
- no employer: two consecutive roles with `employerName: null` → two groups, each `initials: null`.
- empty inputs → `[]`.
- equally dated promotions keep source order (two roles ending `"2025-10"` at one employer: the first stays first).

## 3. Components

### 3.1 `candidate-card.tsx` (`"use client"`)

Imports: `useId` from React; `useLocale`, `useTranslations` from `next-intl`;
`Building2Icon`, `ExternalLinkIcon` from `lucide-react`; `Avatar`,
`AvatarFallback`, `AvatarImage`; `buttonVariants`; `Card`, `CardContent`,
`CardFooter`, `CardHeader`; `CandidateDecisionControls` from
`./candidate-decision-controls`; `AlsoInStatus`, `checklistScoreText`,
`eligibilityText`, `matchOrScoreColumnKey`, `matchText`, `reasonText`,
`tenureText`, `tierText`, `trajectoryText`, `WhyChips`, `type Translate` from
`./results-evidence`; `formatCandidateReviewDate` from
`@/features/roles/candidate-profile-view-model`; `groupEmployerStints`,
`personInitials`, `type CandidateCardDuration`, `type CandidateCardRole` from
`@/features/roles/candidate-card-view-model`; the view types from
`@/features/roles/sourcing-results-view-model`; `CandidateReviewProfile` (type)
from `@provena/application`; `cn` from `@/lib/utils`.

```ts
export type CandidateCardProps = Readonly<{
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  review: SourcingResultsReviewRunView | null;
  requirementLabels: Readonly<Record<string, string>>;
  roleId: string;
  threadId: string | null;
  asOfUtc: string;
  t: Translate;
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>;
export function CandidateCard(props: CandidateCardProps): React.ReactNode;
```

Inside: `const tc = useTranslations("Product.Role.sourcing.candidateCard");`
(the binding name `tc` matters: the catalogue test resolves `tc("...")` calls
against that scope), `const locale = useLocale();`,
`const headingId = useId();`, and
`const profile: CandidateReviewProfile | null = row.review?.profile?.status === "loaded" ? row.review.profile.profile : null;`.

Structure (classes exact; order exact):

```tsx
<article aria-labelledby={headingId} className="flex h-full min-w-0 flex-col">
  <Card className="h-full min-w-0 break-words">
    <CardHeader>
      <div className="flex min-w-0 items-start gap-3">
        <Avatar size="lg">
          <AvatarImage alt="" decoding="async" referrerPolicy="no-referrer" src={profile?.photoUrl ?? undefined} />
          <AvatarFallback>{personInitials(row.fullName)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <h3 className="type-card-title break-words" id={headingId}>{row.fullName}</h3>
          {row.headline === null ? null : <p className="type-caption break-words text-muted-foreground">{row.headline}</p>}
          {profile?.location == null ? null : <p className="type-caption break-words text-muted-foreground">{profile.location}</p>}
        </div>
        {row.linkedinUrl === null ? null : (
          <a aria-label={t("results.linkedinLink", { name: row.fullName })} className={cn(buttonVariants({ size: "sm", variant: "outline" }), "shrink-0")} href={row.linkedinUrl} rel="noreferrer" target="_blank">
            <ExternalLinkIcon aria-hidden="true" />
            {tc("linkedin")}
          </a>
        )}
      </div>
    </CardHeader>
    <CardContent className="flex flex-1 flex-col gap-4">
      <MatchEvidence ... />            {/* section 3.1.1 */}
      {profile === null ? (
        <p className="text-sm text-muted-foreground">{tc("profileUnavailable")}</p>
      ) : (
        <>
          <Experience ... />           {/* 3.1.2 */}
          <Education ... />            {/* 3.1.3 */}
        </>
      )}
    </CardContent>
    {footer === null ? null : <CardFooter className="flex flex-wrap items-start gap-2">{footer}</CardFooter>}
  </Card>
</article>
```

`profile?.location == null` is written as `profile === null || profile.location === null`
(the codebase avoids loose equality).

#### 3.1.1 `MatchEvidence` (local component in the same file)

```tsx
<section aria-labelledby={evidenceId} className="space-y-2">
  <h4 className="type-section-title" id={evidenceId}>{tc("evidence")}</h4>
  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
    {isChecklist ? (
      <>
        <dt className="type-caption text-muted-foreground">{t(matchOrScoreColumnKey(true))}</dt>
        <dd className="min-w-0 break-words">
          {checklistScoreText(t, row)}
          {row.notFullyScored ? <span className="block type-caption text-muted-foreground">{t("results.tier.notFullyScored")}</span> : null}
        </dd>
        <dt className="type-caption text-muted-foreground">{t("results.columns.why")}</dt>
        <dd className="min-w-0"><WhyChips requirementLabels={requirementLabels} row={row} t={t} /></dd>
      </>
    ) : (
      <>
        <dt ...>{t(matchOrScoreColumnKey(false))}</dt>
        <dd ...>{matchText(t, row)}</dd>
        <dt ...>{t("results.columns.tier")}</dt>
        <dd ...>{tierText(t, row, run.status)}</dd>
        {run.judgementCriteriaCount > 0 ? (<><dt ...>{t("results.columns.reason")}</dt><dd ...>{reasonText(t, row, run.status)}</dd></>) : null}
      </>
    )}
    <dt ...>{t("results.columns.trajectory")}</dt>
    <dd ...>{trajectoryText(t, row)}</dd>
    <dt ...>{t("results.columns.tenure")}</dt>
    <dd ...>{tenureText(t, row)}</dd>
  </dl>
</section>
```

`isChecklist = run.kind === "checklist"`; `evidenceId = useId()`.

#### 3.1.2 `Experience`

`groups = groupEmployerStints(profile.currentEmployment, profile.pastEmployment, asOfUtc)`.

```tsx
<section aria-labelledby={experienceId} className="space-y-2">
  <h4 className="type-section-title" id={experienceId}>{tc("experience")}</h4>
  {groups.length === 0 ? (
    <p className="text-sm text-muted-foreground">{tc("noWorkHistory")}</p>
  ) : (
    <ul className="space-y-3">
      {groups.map((group, index) => (
        <li className="min-w-0" key={`${group.employerName ?? ""}-${index}`}>
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted type-caption font-semibold text-muted-foreground">
              {group.initials ?? <Building2Icon className="size-3.5" />}
            </span>
            <p className="min-w-0 font-medium break-words">{group.employerName ?? tc("unknownCompany")}</p>
          </div>
          <ul className="mt-1 ml-3 space-y-1 border-l pl-4">
            {group.roles.map((role, roleIndex) => (
              <li className="min-w-0" key={`${role.title ?? ""}-${roleIndex}`}>
                <p className="break-words">{role.title ?? tc("unknownTitle")}</p>
                <p className="type-caption text-muted-foreground">{roleRange(role)}</p>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  )}
  {collection notes for currentEmployment then pastEmployment: for each evidence block,
   `omittedByLimitCount > 0` → <p className="text-sm text-muted-foreground">{tc("omittedHistory", { count })}</p>;
   `invalidWithinLimitCount > 0` → same with tc("invalidHistory")}
</section>
```

`roleRange(role)`:

- `start = formatCandidateReviewDate(role.startDate, locale) ?? tc("unknownStart")`
- `end = role.endDate !== null ? (formatCandidateReviewDate(role.endDate, locale) ?? tc("unknownEnd")) : role.current ? tc("now") : tc("unknownEnd")`
- `duration = durationText(role.duration)`; return
  `duration === null ? tc("range", { start, end }) : tc("rangeWithDuration", { start, end, duration })`.

`durationText(d: CandidateCardDuration | null): string | null` (local):
`null → null`; `years > 0 && months > 0 → tc("duration.yearsMonths", { years, months })`;
`years > 0 → tc("duration.years", { years })`; otherwise `tc("duration.months", { months })`.
Write this as an `if` chain, not a ternary inside `tc()`.

#### 3.1.3 `Education`

```tsx
<section aria-labelledby={educationId} className="space-y-2">
  <h4 className="type-section-title" id={educationId}>{tc("education")}</h4>
  {profile.schools.length === 0 ? (
    <p className="text-sm text-muted-foreground">{tc("noEducation")}</p>
  ) : (
    <ul className="space-y-3">
      {profile.schools.map((school, index) => (
        <li className="min-w-0" key={`${school.name}-${index}`}>
          <p className="font-medium break-words">{school.name}</p>
          {school.startDate === null && school.endDate === null ? null : (
            <p className="type-caption text-muted-foreground">{tc("range", { start: formatCandidateReviewDate(school.startDate, locale) ?? tc("unknownStart"), end: formatCandidateReviewDate(school.endDate, locale) ?? tc("unknownEnd") })}</p>
          )}
          {school.degree === null ? null : <p className="text-sm break-words whitespace-pre-wrap">{school.degree}</p>}
          {school.location === null ? null : <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">{school.location}</p>}
          {school.description === null ? null : <p className="mt-1 text-sm break-words whitespace-pre-wrap">{school.description}</p>}
          {(school.degree !== null && school.degreeTruncated === true) || (school.location !== null && school.locationTruncated === true) || (school.description !== null && school.descriptionTruncated === true) ? (
            <p className="type-caption text-muted-foreground">{tc("shortenedText")}</p>
          ) : null}
        </li>
      ))}
    </ul>
  )}
  {!profile.richerDetailsSaved ? <p className="text-sm text-muted-foreground">{tc("detailsNotSaved")}</p> : null}
  {schools collection notes (omitted, invalid) exactly as in 3.1.2}
</section>
```

#### 3.1.4 Footer (P-4)

```ts
const decisionContent =
  review !== null && row.review !== null && (row.review.decision !== null || row.review.reviewable) ? (
    <CandidateDecisionControls onDecided={onDecided} reasons={review.rejectionReasons} roleId={roleId} row={row.review} runId={run.id} threadId={threadId} />
  ) : null;
const footer =
  decisionContent ??
  (row.alsoIn !== null ? (
    <span className="text-sm"><AlsoInStatus alsoIn={row.alsoIn} roleId={roleId} t={t} threadId={threadId} /></span>
  ) : (
    <span className="text-sm">{eligibilityText(t, row.eligibility, run.status, row.fullyScored)}</span>
  ));
```

`footer` is never `null` with this definition, so the `CardFooter` always
renders; keep the `footer === null` guard out (remove it from the sketch
above) and render `<CardFooter ...>{footer}</CardFooter>` unconditionally.

### 3.2 `candidate-card-grid.tsx` (no directive; it is a client module by import)

```ts
export function CandidateCardGrid({
  query,
  roleId,
  t,
  threadId,
  view,
  requirementLabels,
  review,
  asOfUtc,
  onDecided,
}: Readonly<{
  query: SourcingResultsPageQuery;
  roleId: string;
  t: Translate;
  threadId: string | null;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  requirementLabels: Readonly<Record<string, string>>;
  review: SourcingResultsReviewRunView | null;
  asOfUtc: string;
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>): React.ReactNode;
```

- Empty page: render `ResultsEmptyCard` (import from `./results-table`) with
  the same `title`/`description` resolution `ResultsTable` uses
  (`view.pagination.totalCount === 0 && hasActiveResultsFilters(query, isChecklist)`
  → `results.filters.noMatches*`; else checklist → `results.band.empty*`;
  else `results.emptyAfterRun*`). Copy that expression; `hasActiveResultsFilters`
  is imported from `./results-filters`.
- Otherwise:

  ```tsx
  <ul
    aria-label={t("results.caption", { returnedCount: view.run.returnedCount })}
    className="grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
  >
    {view.rows.map((row) => (
      <li className="min-w-0" key={row.resultId}>
        <CandidateCard
          asOfUtc={asOfUtc}
          onDecided={onDecided}
          requirementLabels={requirementLabels}
          review={review}
          roleId={roleId}
          row={row}
          run={view.run}
          t={t}
          threadId={threadId}
        />
      </li>
    ))}
  </ul>
  ```

### 3.3 Shell — `sourcing-results.tsx`

1. Imports: `LayoutGridIcon`, `Table2Icon` from `lucide-react`; `ToggleGroup`,
   `ToggleGroupItem` from `@/components/ui/toggle-group`; `CandidateCardGrid`
   from `./candidate-card-grid`.
2. Add a local component after `ReviewBanner`:

   ```tsx
   /** PRO-331 (D6, P-8). Table or cards, in the URL alone. */
   function ResultsViewToggle({
     busy,
     navigate,
     query,
     t,
   }: Readonly<{
     busy: boolean;
     navigate: (next: SourcingResultsPageQuery) => void;
     query: SourcingResultsPageQuery;
     t: Translate;
   }>) {
     return (
       <ToggleGroup
         aria-label={t("results.view.label")}
         disabled={busy}
         onValueChange={(value) => {
           // Pressing the pressed item would otherwise empty the group.
           const [next] = value;
           if ((next === "table" || next === "cards") && next !== query.view) {
             navigate({ ...query, view: next });
           }
         }}
         size="sm"
         value={[query.view]}
         variant="outline"
       >
         <ToggleGroupItem value="table">
           <Table2Icon aria-hidden="true" />
           {t("results.view.table")}
         </ToggleGroupItem>
         <ToggleGroupItem value="cards">
           <LayoutGridIcon aria-hidden="true" />
           {t("results.view.cards")}
         </ToggleGroupItem>
       </ToggleGroup>
     );
   }
   ```

3. Replace the bare `<ResultsFilters .../>` with:

   ```tsx
   <div className="flex flex-wrap items-end justify-between gap-3">
     <ResultsFilters ... unchanged props ... />
     <ResultsViewToggle busy={navigationPending} navigate={navigate} query={effectiveQuery} t={t} />
   </div>
   ```

4. Replace the `<ResultsTable .../>` element with:

   ```tsx
   {effectiveQuery.view === "cards" ? (
     <CandidateCardGrid
       asOfUtc={data.asOfUtc}
       query={effectiveQuery}
       requirementLabels={data.requirementLabels}
       review={reviewRun}
       roleId={roleId}
       t={t}
       threadId={data.threadId}
       view={data.view}
     />
   ) : (
     <ResultsTable ... exactly as today ... />
   )}
   ```

   `data` is narrowed to the ready branch inside this JSX branch (the
   surrounding ternary tested `data.status === "unavailable"` and
   `data.view.outcome`); if TypeScript does not narrow, use the same
   `data.status === "ready" ? data.x : fallback` form the existing props use.
   No `onDecided` is passed to either (foundation correction).

5. Everything else is unchanged: summary, tabs, alert/banner, pagination,
   counts line, Outreach link, polling, canonicalisation.

## 4. `apps/web/messages/en.json` (additions only)

Inside `Product.Role.sourcing.results`, insert after the `"review"` object:

```json
"view": {
  "label": "View",
  "table": "Table",
  "cards": "Cards"
},
```

Inside `Product.Role.sourcing`, insert after the `"results"` object:

```json
"candidateCard": {
  "evidence": "Match evidence",
  "experience": "Recent experience",
  "education": "Education",
  "linkedin": "LinkedIn",
  "now": "Now",
  "range": "{start} → {end}",
  "rangeWithDuration": "{start} → {end} ({duration})",
  "duration": {
    "yearsMonths": "{years, plural, one {# yr} other {# yrs}} {months, plural, one {# mo} other {# mos}}",
    "years": "{years, plural, one {# yr} other {# yrs}}",
    "months": "{months, plural, one {# mo} other {# mos}}"
  },
  "unknownStart": "Start date not recorded",
  "unknownEnd": "End date not recorded",
  "unknownTitle": "Title not recorded",
  "unknownCompany": "Company not recorded",
  "noWorkHistory": "No work history saved",
  "noEducation": "No education saved",
  "omittedHistory": "{count, plural, one {# additional returned entry was omitted by the saved-profile limit.} other {# additional returned entries were omitted by the saved-profile limit.}}",
  "invalidHistory": "{count, plural, one {# returned entry was incomplete or unreadable and could not be saved.} other {# returned entries were incomplete or unreadable and could not be saved.}}",
  "detailsNotSaved": "Degree, location, and school description details were not saved in this older profile.",
  "shortenedText": "Saved source text was shortened by Provena.",
  "profileUnavailable": "Profile details aren't available right now"
},
```

Every key is rendered by `candidate-card.tsx` (`tc(...)`) or the shell
(`t("results.view.*")`); the catalogue usage test proves it. No key is
removed or reworded. `Product.Role.review.*` is not touched (PRO-332 deletes
it). After editing, run `pnpm --filter @provena/web typecheck` so
`next typegen` regenerates the typed keys.

## 5. Accessibility, 320px, dark mode

- The toggle is a Base UI toggle group of two real buttons with visible
  labels and `aria-pressed`; the group is labelled "View"; arrow keys move
  between items and Enter/Space press them. No shortcut is added (D18).
- Each card is an `article` named by its `h3`; sections are `h4` with
  `aria-labelledby`; the LinkedIn link's accessible name contains its visible
  text; the avatar image is decorative (`alt=""`); the employer square is
  `aria-hidden`.
- Decision controls, the stored badge, the dialog focus trap and focus return
  are the frozen component's. After a successful save the component focuses
  its own `role="status"` region inside the card; after Cancel/Escape the
  dialog returns focus to the Reject trigger inside the card.
- Narrow widths: `min-w-0` and `break-words` on the card and every text
  block, `flex-wrap` on header and footer, the grid is one column below `sm`;
  no horizontal overflow at 320px (asserted in the spec).
- Dark mode through tokens only (`bg-card`, `bg-muted`, `text-muted-foreground`,
  `border-l`, badge variants); no literal colour anywhere in the new files.
- Loading: the existing results skeleton (P-9). Empty: `ResultsEmptyCard`
  with the table's own copy. Error: the shell's existing unavailable states.

## 6. Tests

### 6.1 `candidate-card-view-model.test.ts`

Exactly the cases in section 2.1.

### 6.2 `candidate-card.test.tsx`

Setup mirrors `results-table.test.tsx`: `vi.mock("@/features/roles/candidate-decision-actions", ...)`
with `approveCandidateFromResultsAction` / `rejectCandidateFromResultsAction`
as `vi.fn()` (hoisted `mocks` so success can be mocked), `renderWithIntl`, a
`Harness` that calls `useTranslations("Product.Role.sourcing")` and renders
`<CandidateCard asOfUtc="2026-01-15" requirementLabels={{}} review={reviewRun} roleId={roleId} run={run} t={t} threadId={threadId} {...props} />`.
Stub `Image` as `review-screen.test.tsx:330-355` does for the photo cases.

Fixture `riverProfile: CandidateReviewProfile` (schema v4): `fullName "River Bista"`,
`headline "Senior SDR"`, `currentTitle "Senior Sales Development Representative"`,
`currentCompanyName "Rippling"`, `location "New York, New York, United States"`,
`photoUrl "https://images.example.test/river.jpg"`,
`linkedinUrl "https://www.linkedin.com/in/river-bista"`,
`currentEmployment [{ employerName: "Rippling", title: "Senior Sales Development Representative", startDate: {month, "2025-10"}, endDate: null }]`,
`pastEmployment [Rippling "Sales Development Representative" 2024-07→2025-10; "Ping Identity" "Associate Account Manager" 2022-04→2023-11; "Ping Identity" "Outbound Sales Development Representative" 2021-09→2022-04; "Ping Identity" "Inbound Sales Development Representative" 2021-06→2021-09]`,
`schools [{ name: "Baruch College", degree: "Bachelor of Arts - BA", degreeTruncated: false, description: null, descriptionTruncated: false, location: "New York", locationTruncated: false, startDate: {year,"2017"}, endDate: {year,"2021"} }]`,
`richerDetailsSaved true`, `collectionEvidence` all counts `0`/`received` as lengths.
`riverRow = { ...row, fullName: "River Bista", headline: "Senior SDR", linkedinUrl: "https://www.linkedin.com/in/river-bista", review: reviewRow(row.resultId, { profile: { status: "loaded", schemaVersion: 4, profile: riverProfile } }) }`.

Cases:

1. **renders a v4 profile in every section** — `getByRole("article", { name: "River Bista" })`;
   `getByRole("heading", { level: 3, name: "River Bista" })`; text
   "Senior SDR" and "New York, New York, United States"; the link named
   "LinkedIn profile for River Bista" has `href`, `target="_blank"`,
   `rel="noreferrer"` and visible text "LinkedIn"; heading "Match evidence"
   with terms "Match", "Tier", "Reason", "Growth trajectory", "Tenure" and
   values "79.9999", "Tier 2", "Strong match", "Steady growth — 1 promotion in 3.9 yrs",
   "avg 2.9 yrs"; heading "Recent experience"; employer headings in order
   `["Rippling", "Ping Identity"]` (query the `font-medium` employer
   paragraphs via `within(section)`); role lines
   "Oct 2025 → Now (4 mos)", "Jul 2024 → Oct 2025 (1 yr 4 mos)",
   "Apr 2022 → Nov 2023 (1 yr 8 mos)", "Sep 2021 → Apr 2022 (8 mos)",
   "Jun 2021 → Sep 2021 (4 mos)"; heading "Education" with "Baruch College",
   "2017 → 2021", "Bachelor of Arts - BA", "New York"; buttons "Approve" and
   "Reject".
2. **shows the photo without a referrer and hides the initials** — `img[data-slot="avatar-image"]`
   has `src`, `referrerpolicy="no-referrer"`, `decoding="async"`, `alt=""`;
   `preloads` equals `[{ referrerPolicy: "no-referrer", src }]`; `queryByText("RB")` null.
3. **keeps the initials when the provider saved no photo** — `photoUrl: null`
   → "RB" visible and no `img[data-slot="avatar-image"]`.
4. **says an older snapshot's details were not saved** — profile with
   `richerDetailsSaved: false`, `schools: []`, empty employment →
   "Degree, location, and school description details were not saved in this older profile.",
   "No education saved", "No work history saved".
5. **renders the description as text and notes shortened source text** —
   description `"Robotics lab\n<a href='https://x.example'>Society</a>"` with
   `descriptionTruncated: true` → the exact text is in the document, no
   `link` role named "Society", "Saved source text was shortened by Provena."
   visible, and the description paragraph has class `whitespace-pre-wrap`.
6. **names omitted and unreadable entries** — `collectionEvidence.pastEmployment = { omittedByLimitCount: 2, invalidWithinLimitCount: 1, receivedCount: 7 }`
   → "2 additional returned entries were omitted by the saved-profile limit."
   and "1 returned entry was incomplete or unreadable and could not be saved.".
7. **shows a checklist run's score and Why chips** — `run: { ...run, kind: "checklist", judgementCriteriaCount: 0 }`,
   row with `band: "match"`, `displayedScore: 83.2`, `checklistEvidence` with
   one requirement `{ id: "req-1", status: "pass", judgement: null, evidence: all-null detail }`,
   `requirementLabels: { "req-1": "SDR title" }` → terms "Score" and "Why",
   "83.2", badge text "SDR title · Met"; no "Tier".
8. **footer precedence** (`it.each`): a duplicate row (`alsoIn` set, `eligibility: "duplicate"`, `review: null`)
   → link "“Fintech SDRs”" and text "Also in “Fintech SDRs” · Approved", no
   buttons; an awaiting row (`eligibility: "awaiting_judgement"`, `review: null`)
   → "Scoring…"; a suppressed row with `review: reviewRow(..., { reviewable: false, unavailableReason: "suppressed" })`
   → "Suppressed", no buttons; a decided row (`decision: { action: "reject", reasonText: "Too senior", note: null, actorDisplayName: "Synthetic Operator", occurredAt: "2026-09-21T12:00:00.000Z", actorMemberId }`, `reviewable: false`, `reviewDisposition: "rejected"`)
   → "Rejected", "Too senior", "by Synthetic Operator · Sep 21, 2026", no buttons.
9. **profile unavailable** (`it.each` over `review.profile = { status: "unsupported_profile" }`,
   `review.profile = null`, and `review: null`) → heading "River Bista",
   "Senior SDR", "Match evidence" present, "Profile details aren't available right now"
   present, no "Recent experience" / "Education" headings; buttons present in
   the first two cases and absent in the third; with `review={null}` as the
   run facet, also absent.
10. **approves from the card** — `mocks.approve.mockResolvedValue({ status: "success", decision })`;
    click Approve inside the article → "Approved" and the `status` region
    inside the article; the posted `FormData` carries `resultId`, `candidacyId`,
    `profileSnapshotId`, `strategyVersionId`, `expectedLockVersion "0"`,
    `expectedReviewDisposition "pending"`.
11. **has no contact, overview, logo or bulk controls** — `queryByRole("checkbox")`
    null; `queryByText(/Overview|Contact information|Maybe/u)` null; the
    only `img` in the container is the avatar image.

### 6.3 `sourcing-results.test.tsx` — new `describe("SourcingResults card view (PRO-331)")`

Use `reviewableRow` from the inline-review block and a `cardRow` =
`reviewableRow` with a loaded v4 profile (the River fixture may be shared from
a small `candidate-card-test-fixtures.ts`? No — keep it inline in each test
file; the shell test needs only `fullName`, one current role and one school).

1. **offers Table and Cards with Table pressed by default** — `getByRole("group", { name: "View" })`;
   button "Table" `aria-pressed="true"`, "Cards" `"false"`; `getByRole("table")` present.
2. **navigates to the card view keeping run, chat, page and filters** —
   `mocks.search = \`run=${runId}&resultsPage=2&resultsReview=undecided\``,
   render with `{ ...query, page: 2, review: "undecided" }`; click "Cards" →
   `mocks.push` called once with
   `` `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}&resultsPage=2&resultsReview=undecided&resultsView=cards` ``, `{ scroll: false }`.
3. **ignores a press on the pressed view** — click "Table" → `push` not called.
4. **renders the page as cards with the shared tabs, filters, counts and pagination** —
   render `data({ rows: [cardRow] })` with `{ ...query, view: "cards" }` →
   `getByRole("article", { name: "Jane Doe" })`, `queryByRole("table")` null,
   "Cards" pressed, combobox "Decision" present, "1–1 of 1 candidates",
   "2 undecided · 1 approved · 1 rejected", heading "Recent experience".
5. **returns to the table from the card view** — same render; click "Table" →
   `push` with `` `/roles/${roleId}/sourcing?run=${runId}&thread=${threadId}` ``.
6. **approves from a card without a second refresh** — `mocks.approve` success;
   click Approve inside the article → "Approved"; `mocks.refresh` and
   `mocks.push` not called.
7. **shows the empty state in the card view** — `rows: []`, zero pagination,
   `view: "cards"` → "No candidates found" and no article.
8. **shows the unavailable alert and no control in the card view when the review read failed** —
   `review: { status: "unavailable" }`, `view: "cards"` → the alert title,
   the article, "Profile details aren't available right now", no Approve.

Existing cases are unchanged (the fixture gains `asOfUtc`).

### 6.4 `apps/web/e2e/sourcing-candidate-cards.spec.ts`

Imports as `sourcing-run.spec.ts` (`englishMessages`, `expectNoAccessibilityViolations`,
`test`, fixture helpers). Copy `seedApprovedRole`, `requestRun` and the
`oneFilterSpec` constant from that spec (a spec cannot import another spec).
Local locators:

```ts
const view = sourcing.results.view;
const card = sourcing.candidateCard;
function candidateCard(page: Page, name: string): Locator {
  return page.getByRole("article", { name, exact: true });
}
async function routeFixturePhotos(page: Page) {
  await page.route("https://images.example.test/**", (route) =>
    route.request().url().endsWith("/broken.jpg")
      ? route.abort()
      : route.fulfill({
          status: 200,
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#96704f"/></svg>',
        }),
  );
}
```

Fixture rows (all `profileSchemaVersion: 4` unless stated; `providerRank` in order):

- `river`: fullName "River Bista", headline "Senior SDR", location "New York, New York, United States", photoUrl `https://images.example.test/river.jpg`, linkedinUrl `https://www.linkedin.com/in/river-bista`, currentCompanyName "Rippling", currentTitle "Senior Sales Development Representative", employment current `[Rippling / that title / start {month "2025-10"} / end null]`, past `[Rippling "Sales Development Representative" 2024-07→2025-10, "Ping Identity" "Associate Account Manager" 2022-04→2023-11, "Ping Identity" "Outbound Sales Development Representative" 2021-09→2022-04, "Ping Identity" "Inbound Sales Development Representative" 2021-06→2021-09]`, schools `[{ name: "Baruch College", degree: "Bachelor of Arts - BA", startDate {year "2017"}, endDate {year "2021"} }]`.
- `casey`: fullName "Casey Returns", photoUrl `https://images.example.test/broken.jpg`, employment current `[Ping Identity "Account Executive" 2024-02→null]`, past `[Rippling "SDR" 2023-01→2024-01, Ping Identity "BDR" 2021-01→2022-12]`, schools `[]`.
- `older`: fullName "Older Snapshot", `profileSchemaVersion: 1`, no photo, no employment, no schools.
- `plain(rank)`: `{ currentCompanyName: "Ramp", currentTitle: "Founding AE", fullName: \`Candidate ${rank}\`, linkedinUrl, providerRank: rank, profileSchemaVersion: 4 }`.

Tests:

**A. "renders the page as cards and carries the view in every link"** (`testInfo`)

1. Seed, request, settle `[river, casey, older, ...plain(4..27)]` (27 rows).
2. `routeFixturePhotos`; `goto(\`/roles/${roleId}/sourcing?run=${runId}&resultsView=cards\`)`.
3. `expect(page.getByRole("button", { name: view.cards })).toHaveAttribute("aria-pressed", "true")`;
   `getByRole("table")` count 0; `getByRole("article")` count 25.
4. River card: `img[src="https://images.example.test/river.jpg"]` visible,
   `referrerpolicy="no-referrer"`, `naturalWidth > 0` (same evaluate as the
   old spec); text "New York, New York, United States"; link
   "LinkedIn profile for River Bista" with `href`, `target="_blank"`,
   `rel="noreferrer"`; headings "Match evidence", "Recent experience",
   "Education"; "Rippling" once and "Ping Identity" once as employer lines;
   `getByText("Jul 2024 → Oct 2025 (1 yr 4 mos)")`,
   `getByText("Apr 2022 → Nov 2023 (1 yr 8 mos)")`,
   `getByText("Sep 2021 → Apr 2022 (8 mos)")`,
   `getByText("Jun 2021 → Sep 2021 (4 mos)")`, `getByText(/^Oct 2025 → Now \(/u)`;
   "Baruch College", "Bachelor of Arts - BA", "2017 → 2021".
5. Casey card: "CR" visible (broken photo → initials); "Ping Identity"
   appears twice as an employer line (a return is a new group) and
   "Rippling" once, in order Ping Identity, Rippling, Ping Identity.
6. Older card: "OS" visible; `card.detailsNotSaved`; `card.noEducation`;
   `card.noWorkHistory`.
7. No bulk or contact UI: `page.getByRole("checkbox")` count 0;
   `page.getByText(/Overview|Contact information/u)` count 0;
   `page.getByRole("button", { name: "Maybe" })` count 0.
8. Light 320 inspection: `setViewportSize({ width: 320, height: 900 })`;
   overflow `scrollWidth - clientWidth <= 1`; `expectNoAccessibilityViolations`
   (`attachmentName: "sourcing-candidate-cards-320-axe"`); screenshot attached
   as `sourcing-candidate-cards-320`; back to 1280×900.
9. Links carry the view: page-size combobox → "50" → URL matches
   `/resultsPageSize=50/` and `/resultsView=cards/`, articles count 27; back
   to "25"; the `link` named `sourcing.results.pagination.next` has `href`
   matching `/resultsView=cards/`; click it → URL has `resultsPage=2` and
   `resultsView=cards`, articles count 2; Decision combobox → "Undecided" →
   URL has `resultsReview=undecided` and `resultsView=cards`.
10. Toggle: click "Table" → URL does not match `/resultsView=/`, `getByRole("table")`
    visible; keyboard: `page.getByRole("button", { name: view.cards }).focus()`,
    `page.keyboard.press("Enter")` → URL matches `/resultsView=cards/` and
    articles visible; `page.getByRole("group", { name: view.label })` visible.
11. Reload → still cards (`aria-pressed` on Cards, articles present).

**B. "approves and rejects from a card with the row's footprints and keeps focus in the card"** (`testInfo`)

1. Seed, request, settle `[plain(1), plain(2), plain(3)]`; goto cards URL;
   `expect(getByText(countsLine(3, 0, 0)))`.
2. `before = readCandidateApprovalFootprint`; `sourcingUrl = page.url()`;
   card 1 → click Approve → `card.getByText(decision.approved, { exact: true })`
   and `/^by Synthetic Operator ·/u` visible; URL unchanged; no Approve / no
   Reject button in the card; `expect(card.getByRole("status")).toBeFocused()`;
   footprint `{ reviewActions: +1, ready: +1, memberships same, enrichmentOutbox same }`;
   `countsLine(2, 1, 0)` visible.
3. Card 2 → click Reject → dialog visible → `page.keyboard.press("Escape")` →
   dialog count 0 and `expect(card2.getByRole("button", { name: rejection.trigger })).toBeFocused()`;
   rejection footprint unchanged. Click Reject again → chip
   `rejection.standards.too_senior` → "Rejected" and "Too senior" visible in
   card 2; `card2.getByRole("status")` focused; rejection footprint
   `{ reviewActions +1, rejectionFeedback +1, rejected +1 }` against the
   footprint read before the chip.
4. Card 3 → Reject → fill `rejection.customLabel` with
   "Missing the required customer discovery experience" → click
   `rejection.save` → that text visible in card 3; `countsLine(0, 1, 2)`.
5. Reload → card 1 "Approved", card 2 "Too senior", card 3 the custom text;
   no Approve or Reject button anywhere; screenshot attached
   `sourcing-candidate-cards-decided`.

**C. dark mode at phone width** — `test.describe` with
`test.use({ colorScheme: "dark", viewport: { width: 320, height: 900 } })`:

1. Seed, request, settle `[river, plain(2)]`; `routeFixturePhotos`; goto cards URL;
   `countsLine(2, 0, 0)`.
2. Approve River's card → "Approved" visible.
3. Open Reject on Candidate 2 → `expectNoAccessibilityViolations`
   (`sourcing-candidate-cards-dialog-dark-320-axe`), screenshot
   `sourcing-candidate-cards-dialog-dark-320`; choose `too_senior` → "Rejected".
4. Overflow false; `expectNoAccessibilityViolations`
   (`sourcing-candidate-cards-dark-320-axe`); screenshot
   `sourcing-candidate-cards-dark-320`.

## 7. Ordered steps and commits

Run `PATH="$HOME/.nvm/versions/node/v24.19.0/bin:$PATH"` in every shell. Work
only in `/Users/shivamsuri/provena_src/provena-os-pro-331` on
`feat/pro-331-candidate-cards`. Before step 1 run `git status --short` and
`pnpm install --frozen-lockfile` if `node_modules` is incomplete.

| Step | Work                                                                                                      | Narrow check                                                                                                   | Commit subject                                                                | Body (wrapped at 100 columns) and footer                                                                                                                                                                                                                |
| ---- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Section 1: loader `asOfUtc` + `includeProfiles`, its test, the one-line fixture edit                      | `pnpm --filter @provena/web test -- sourcing-results-data sourcing-results results-table`                      | `feat(web): read saved profiles for the Sourcing card view`                   | "The card view reads each row's run-pinned profile through the same page-scoped facet read, only when the URL asks for cards, and carries today's UTC day so open-ended stints are measured against one injected date." + `Refs: PRO-331`               |
| 2    | Section 2: view-model + test                                                                              | `pnpm --filter @provena/web test -- candidate-card-view-model`                                                 | `feat(web): group a saved profile's stints and durations for candidate cards` | "Consecutive stints at one employer nest under one heading, newest first; a return is a new group. Durations count calendar months inclusively, as the reference card does, and are null where a date is unknown." + `Refs: PRO-331`                    |
| 3    | Sections 3.1, 3.2, 4: `candidate-card.tsx`, `candidate-card-grid.tsx`, en.json, `candidate-card.test.tsx` | `pnpm --filter @provena/web typecheck && pnpm --filter @provena/web test -- candidate-card catalog-usage i18n` | `feat(web): render Sourcing candidates as profile cards`                      | "A card shows the saved snapshot only: photo or initials, name, location, a LinkedIn link, the row's match evidence, grouped experience, education, and the same Approve and Reject controls the table row mounts." + `Refs: PRO-331`                   |
| 4    | Section 3.3 + 6.3: shell toggle and branch, shell tests                                                   | `pnpm --filter @provena/web test -- sourcing-results && pnpm --filter @provena/web lint`                       | `feat(web): switch the Sourcing results between the table and cards`          | "The view lives in `?resultsView=` alone, default table; tabs, filters, counts, banner and pagination are shared by both presentations." + `Refs: PRO-331`                                                                                              |
| 5    | Section 6.4: browser spec                                                                                 | Section 8 gates 3–5 (inside the lock)                                                                          | `test(web): prove the Sourcing card view in the browser`                      | "Cards for the same page, the view carried in every link, grouped experience with the expected durations, the provider photo without a referrer, and decisions from a card with the row's own footprints, at 320px and in dark mode." + `Refs: PRO-331` |
| 6    | Fill section 9 (validation evidence) and the progress log of this file                                    | `pnpm exec prettier --check docs/plans/candidate-review-revamp/pro-331-candidate-cards.md && git diff --check` | `docs(plans): record the PRO-331 implementation evidence`                     | "Commands, results and screenshots inspected for the card view." + `Refs: PRO-331`                                                                                                                                                                      |

Stage explicit paths for every commit. No `Co-Authored-By`, no AI
attribution. Do not push unless the owner asks.

## 8. Validation gates, in order

1. After each step, the narrow check in the table above.
2. `pnpm check` (no lock needed; roughly 10–15 minutes). Fix anything it
   reports before continuing.
3. Acquire the stack lock and prepare the stack:

   ```bash
   /private/tmp/claude-501/-Users-shivamsuri-provena-src-provena-os/950384d3-bf10-442a-896e-f5af1ca747e6/scratchpad/local-stack-lock.sh acquire pro-331
   # Stop any other worktree's stack:
   for c in $(docker ps --format '{{.Names}}' | grep -E '^supabase_db_'); do
     docker inspect "$c" --format '{{index .Config.Labels "com.supabase.cli.workdir"}}'
   done
   # For each workdir that is not this worktree: npx supabase stop --project-id provena-os-<hash>
   # (the project id is the suffix of the container name after `supabase_db_`).
   npx supabase start
   pnpm local:setup
   ```

4. Build and run the two specs:

   ```bash
   pnpm --workspace-root run build:test
   cd apps/web && pnpm exec playwright test e2e/sourcing-candidate-cards.spec.ts e2e/sourcing-run.spec.ts
   ```

   Open `apps/web/test-results/production/**/sourcing-candidate-cards-320.png`,
   `…-dark-320.png` and `…-dialog-dark-320.png` with the Read tool and inspect
   them: one column of cards, no clipped text, the toggle and filters wrapped,
   the dialog readable. Record what was seen in section 9.

5. Stop this worktree's stack and release the lock:

   ```bash
   npx supabase stop --project-id <this worktree's id, from `npx supabase status` or the container name>
   /private/tmp/claude-501/-Users-shivamsuri-provena-src-provena-os/950384d3-bf10-442a-896e-f5af1ca747e6/scratchpad/local-stack-lock.sh release pro-331
   ```

   Hold the lock for gates 3–5 only. If a spec fails, release the lock while
   fixing code, then re-acquire.

6. `git status --short` must show only the files in **Files**; `git log --oneline feat/pro-329-candidate-review-foundation..HEAD` must show the six commits.

`pnpm check:database:core`, `pnpm db:test` and `pnpm test:integration` are not
run (P-15).

## 9. Validation evidence

| Scope      | Command or evidence                                                                                                                                     | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                     | SHA/date          | Owner       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ----------- |
| Narrow     | `pnpm exec vitest run candidate-card-view-model candidate-card sourcing-results sourcing-results-data results-table catalog-usage i18n` (in `apps/web`) | Passed                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `0a9ec42f8` 10-08 | Implementer |
| Repository | `pnpm check`                                                                                                                                            | Every stage up to the web unit run passed. That run failed only `publish-dialog.test.tsx > caps 501 explicit checkbox events` (15 s timeout) while the machine load average was 50-114 from parallel agents; the file passes alone (21 of 21) and the full web suite fails the same single test on the unchanged foundation branch. `pnpm build:test` and `pnpm build:workflows:test` were run by hand and pass. See the progress log for the final rerun. | `0a9ec42f8` 10-08 | Implementer |
| Browser    | `playwright test e2e/sourcing-candidate-cards.spec.ts e2e/sourcing-run.spec.ts` after `pnpm local:setup` and `build:test`                               | 19 passed (3 new, 16 existing)                                                                                                                                                                                                                                                                                                                                                                                                                             | `0a9ec42f8` 10-08 | Implementer |
| Visual     | Light 1280, light 320, dark 320 and dark 320 with the Reject dialog, read from the spec's screenshots                                                   | One column below `sm`, no clipped or horizontally overflowing text, toggle wraps under the filters, evidence, nested experience and education legible, dialog readable; the dark Rejected badge needed a card-coloured footer to reach 4.5:1 (found by axe, fixed)                                                                                                                                                                                         | `0a9ec42f8` 10-08 | Implementer |
| Remote CI  | CI workflow on the PR head                                                                                                                              | Planned                                                                                                                                                                                                                                                                                                                                                                                                                                                    |                   | Owner       |

## 10. Documentation and observability

None beyond this plan's evidence and log. PRO-332 owns the README /
AGENTS.md / PRD boundary rewrite that names the card view. The parent plan's
progress log gets one line when this PR merges (owner).

## 11. Risk, rollout, and rollback

- Risk: the facet read with profiles returns up to 100 raw snapshots per page
  read; it is one database call the loader already makes, now with a flag,
  and only for `?resultsView=cards`.
- Risk: a rebase onto `main` after the foundation merges; the only shared
  file with PRO-332 is `en.json` and the hunks are disjoint.
- Rollout: none; no gate, no migration.
- Rollback: revert the PR; no data is written by this slice.

- Risk (foundation, not changed here): after a Reject chip the dialog's
  `onRecorded` effect does not run if the revalidated row (with its stored
  decision) renders first, because the controls then drop the dialog. The stored
  badge still shows, but the `status` region is not focused and focus falls to
  the page. The table has the same behaviour; the card inherits it.

## 12. Open decisions

None. Every product question is answered by D1–D8 and D16–D18 in the parent
plan; the planner's own choices are P-1 to P-16 above.

Foundation-contract gaps found while planning: none. The frozen contracts
(`SourcingResultsReviewRowView.profile`, `includeProfiles`, `ResultsTable`'s
prop shape, `CandidateDecisionControls`, `results-evidence.tsx`'s exports and
`candidate-profile-view-model.ts`) are sufficient as they stand on
`76bf2129b`.

## 13. Progress log

| Date         | SHA         | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Next step                 |
| ------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| `2026-10-08` | `76bf2129b` | Plan written against the foundation branch head; no code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Implementer starts step 1 |
| `2026-10-08` | `0a9ec42f8` | Steps 1-5 implemented; deviations: `results.view` keys land with the shell commit so each commit passes the catalogue test; sections carry no `aria-labelledby` (axe `landmark-is-unique` fails on repeated landmark names across cards); card footer is `bg-card` (dark Rejected badge contrast); the stack is started by `pnpm local:setup` alone (a prior manual `supabase start` takes the ports under another project id and makes it fail); the browser spec asserts approve focus and Escape focus return but not focus after a Reject chip, because the foundation unmounts the dialog when the revalidated row arrives first (see risk) | Owner review              |

## 14. Completion and archive

- [x] Steps 1–6 committed in order with the listed messages.
- [x] Gates 1–6 run; evidence and inspected screenshots recorded in section 9.
- [x] Stack stopped and lock released.
- [ ] PR opened against `feat/pro-329-candidate-review-foundation` and retargeted to `main` once #705 merges (owner's instruction only).
