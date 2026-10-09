# Candidate review revamp implementation plan

| Field                    | Value                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| Status                   | `Active`                                                                                                   |
| Owner                    | Shivam Suri (product); one Sonnet implementer per slice                                                    |
| Tracking                 | Linear project [UI Revamp 1.0](https://linear.app/provena-os/project/ui-revamp-10-85b55518eaab) (P-PRO-18) |
| Target                   | Sourcing tab review, no hosted activation required                                                         |
| Target branch            | `main`                                                                                                     |
| Verified repository base | `fbb4ea16b9a3de8ce5420bc49378a908506a0573`                                                                 |
| Last verified            | `2026-10-08`                                                                                               |
| Review cadence           | After each slice merges                                                                                    |

## Outcome

Candidate review moves into the Sourcing results section. The separate
`/roles/[roleId]/review` screen, its one-card-at-a-time queue, Skip and the
pending/skipped review passes go away. In their place:

- the existing results **table** gains an Approve and a Reject control on every
  reviewable row; once a decision is stored the controls are replaced by the
  decision ("Approved", "Rejected · reason");
- a **card view** toggle renders the same page of candidates as profile cards
  modelled on the reference design the owner supplied (avatar, name, location,
  evidence, grouped experience with date ranges and durations, education, and
  Approve / Reject in the footer), reading each row's saved, run-pinned profile
  snapshot;
- Reject still opens the existing reason dialog (standard reasons, approved Role
  Brain anti-patterns, custom text) and saves exactly as today.

Nothing about what a decision _is_ changes: Approve still writes
`cpl_approved` and Ready, Reject still saves a required reason as a
`cpl_rejection` feedback event and a terminal Role-specific decision, neither
creates suppression, membership or outreach work, and Publish remains the
separate explicit step. This plan changes where a decision is made and removes
one way of deferring it.

### Success measures

- A Member can approve or reject every reviewable candidate of a completed run
  from the results table and from the card view without leaving the Sourcing
  tab, and a reload shows the stored decision in the row's place.
- The old review route, the Skip action and the pending/skipped pass UI are
  gone from the web app, its messages and its tests; the AGENTS.md / README
  boundary paragraphs describe the new surface.
- The card view renders only data the saved snapshot actually carries (no
  invented overview, contact details or logos) and reads honestly where a field
  is missing.
- `pnpm check`, `pnpm check:database:core` and the affected Playwright specs are
  green on every slice.

## Current evidence

| Claim                                                                                                                                                                                                                                                               | Evidence or reproduction                                                | Source/path                                                                                                                                                                                                                     | Verified at             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Review is a separate route `/roles/[roleId]/review?run=&pass=&candidate=&after=` rendering one candidate at a time with Approve, Skip, Reject, Previous/Next and whole-run counts                                                                                   | Read the route and screen                                               | `apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx`, `apps/web/src/features/roles/components/review-screen.tsx` (1,201 lines), `apps/web/src/features/roles/scoped-review-query.ts`                                   | `fbb4ea16b9` 2026-10-08 |
| The results table footer links into it ("Open the saved profiles from completed Run N", "N pending · N skipped", "Review · N remaining", "Review skipped · N") using `loadCandidateReviewQueue` loaded beside the page                                              | Read the component and loader                                           | `apps/web/src/features/roles/components/sourcing/sourcing-results.tsx:1389-1442`, `apps/web/src/features/roles/sourcing-results-data.ts:166-173`                                                                                | same                    |
| A results-page row carries derived facts only: no `reviewDisposition`, no decision, no `profileSnapshotId`, no `candidacyLockVersion`, no photo, no employment or education. Only a duplicate row's `alsoIn.decision` names a decision, and that is the Candidacy's | `resultRowKeys` (exact-key reader) and `SourcingRunResultRow`           | `packages/database/src/sourcing-run-repository.ts:506,676`, `packages/application/src/sourcing-run.ts:574-629`, `supabase/migrations/20261008010000_sourcing_results_also_in.sql`                                               | same                    |
| The full saved profile (v1–v4: name, headline, current title/company, location, https photo URL, LinkedIn URL, current/past employment with month-precision dates, schools with degree/location/description, collection evidence) is read one result at a time      | `private.load_candidate_review_detail` → `decodeCandidateReviewProfile` | `packages/application/src/candidate-review.ts:76-115,561`, `packages/application/src/sourcing-run-normalizer.ts`, `supabase/migrations/20260922004517_skip_and_resume_candidate_review.sql:379`                                 | same                    |
| Not stored, by design: email, phone, skills, summaries, role descriptions, field of study, company logos, headcount. `companyId` is stored per stint but dropped by the review decoder                                                                              | Normalizer allow-list and decoder                                       | `packages/application/src/sourcing-run-normalizer.ts:20-40`, `docs/plans/candidate-review-profile-photo.md` (logos blocked on Crunchbase)                                                                                       | same                    |
| Approve / Reject / Skip are three `security definer` commands with a shared 12-argument prefix, an idempotency scope per Member, lock-version and expected-disposition fencing, and a closed refusal set including `run_superseded`                                 | Function text and `decisionRefusals`                                    | `supabase/migrations/20260921200113_*.sql`, `20260921221332_*.sql`, `20260922004517_*.sql`, `20260929000000_sourcing_run_lineage.sql:1615-1660`, `packages/database/src/candidate-review-repository.ts:293`                     | same                    |
| A row can hold one terminal decision; approved or rejected rows refuse every further command (`state_conflict`); there is no undo                                                                                                                                   | `review_actions_one_terminal_idx` and the expected-disposition check    | `supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql:1413`, approve/reject bodies                                                                                                                          | same                    |
| `review_disposition in ('pending','approved','rejected','skipped','not_reviewable')`; `skipped` is written only by `skip_reviewed_candidate`, and read by the queue, the unfinished-runs list, the detail read, `alsoIn.decision` and lineage carry-forward         | Check constraint and greps                                              | baseline `:1331`, `20261008010000_*.sql:249`, `20260929000000_*.sql:1418-1426`                                                                                                                                                  | same                    |
| Rejection reasons: five hard-coded standard codes (catalog v1), current approved Role Brain `anti_pattern` items, or custom text ≤ 2,000 chars; saved as `feedback_events.kind = 'cpl_rejection'` with the source text snapshotted                                  | Domain validator and SQL                                                | `packages/domain/src/candidate-review-reason.ts`, `apps/web/src/features/roles/components/candidate-rejection-dialog.tsx`, `apps/web/messages/en.json` `Product.rejection.*`                                                    | same                    |
| Only the detail read exposes who decided and when (`decision.actorMemberId`, `occurredAt`); `app.members.display_name` exists; `reviewed_at` is stored on the row                                                                                                   | Column list                                                             | baseline `:209`, `:1397-1410`                                                                                                                                                                                                   | same                    |
| The Sourcing tab lists unfinished completed runs (lineage tips with pending or skipped rows) with Resume / Review skipped / View results links                                                                                                                      | Component and read                                                      | `apps/web/src/features/roles/components/sourcing/unfinished-review-runs.tsx`, `private.load_unfinished_candidate_review_runs` (`20261008000000_*.sql:4114`)                                                                     | same                    |
| Schema head and all runtime floors are `20261008010000`                                                                                                                                                                                                             | `MAX_SCHEMA_REVISION` and friends                                       | `packages/database/src/schema-compatibility.ts:2-5`, `AGENTS.md`, `docs/SUPABASE_IMPLEMENTATION.md`                                                                                                                             | same                    |
| No table/card view toggle exists anywhere in `apps/web`; `ToggleGroup` (outline, sm) is the single-select segmented-control precedent and `Tabs` the URL-backed one; no browser storage is used for product state                                                   | grep for `ToggleGroup`, `localStorage`                                  | `apps/web/src/components/ui/toggle-group.tsx`, `sourcing-results.tsx` (`ResultsBandTabs`), `features/outreach/components/sequence-preview.tsx:324`                                                                              | same                    |
| PRD V1-REV-4 names three buttons incl. Skip and says no keyboard shortcuts in V1; V1-REV-9 asks for a table view with bulk actions; V1-SCR-8 describes the one-card focus mode and "a toggle switches to the table view"                                            | PRD text                                                                | `docs/PRD.md:178,183,425-441`                                                                                                                                                                                                   | same                    |
| Tests that reference the review screen, Skip or the passes: 1 e2e spec entirely, 5 e2e specs partly, 7 web unit/component files, 1 database package test, 4+ pgTAP suites                                                                                           | grep (see **Concurrency and conflict map**)                             | `apps/web/e2e/candidate-review.spec.ts`, `sourcing-run.spec.ts`, `sourcing-activation*.spec.ts`, `sourcing-lineage.spec.ts`, `sourcing-pagination.spec.ts`, `roles-dashboard.spec.ts:235`, `supabase/tests/156-159,178,183,184` | same                    |

### Known gaps and assumptions

- The reference card shows an "Overview" paragraph, email/phone/LinkedIn
  icons, company logos and a Yes / Maybe / No footer. The saved snapshot has no
  overview, no contact data and no logos; "Maybe" is Skip under another name.
  What stands in for each is decided (D1–D3 below: match evidence, no contact
  block, Approve · Reject only); the owner confirmed on 2026-10-08.
- `load_candidate_review_detail` refuses a row that is not fully evaluated
  (`inconsistent_evidence`), one call per row. The card view needs one page of
  profiles at once, so a new protected page-scoped read is required (P1).
- Skipped rows exist in hosted data? Unknown; the plan treats `skipped` as a
  legal stored value forever and never rewrites it (D4).
- The review photo fix (`candidate-review-profile-photo.md`, P1 of PRO-323) is
  on `main` as the normalizer's `basic_profile` read; snapshots saved before it
  carry no photo and the card shows initials for them.

## Scope

### In scope

- Inline Approve / Reject on every reviewable results row, with the stored
  decision shown in their place afterwards.
- A table / cards view toggle on the results section; the card view.
- Reuse of the rejection dialog and its reasons from a row and from a card.
- A Decision filter (All / Undecided / Approved / Rejected) over the run, so
  the "resume review" entry point survives without a review pass (D7).
- Removal of the `/review` route, the review screen, Skip, the pass cursor,
  their Server Actions, loaders, messages and tests; relinking the unfinished
  reviews list; docs and PRD updates (P3, in parallel with the card view).
- Retiring the Skip and queue/detail database commands once nothing calls them.

### Non-goals

- Bulk decisions (V1-REV-9), multi-select checkboxes, AI highlights
  (V1-REV-13), company logos (V1-REV-11), paid per-card enrichment, contact
  enrichment at review time, keyboard shortcuts (V1-REV-4 says none in V1).
- Undoing a stored decision (D5 recommends no; see follow-ups).
- Changing what Approve and Reject write, Publish, the Ready pool, suppression
  or the Candidates tab.
- Photos or cards on the Outreach Members table.

### Constraints

- Approve and Reject keep their exact SQL contracts and fences; no bypass is
  added so a happy-path test passes. Role active, Role Brain approved and
  current, run completed and not superseded, row eligible, candidacy surfaced,
  no suppression — all still refuse at the door.
- Every new read is active-Member-pair checked, `security definer`, granted to
  `provena_web` only, keys checked exactly by the TypeScript reader, with pgTAP.
- Profile content crosses from the database to the Member's screen only; it is
  never put in an event, a log or a model request.
- Copy lives in `apps/web/messages/en.json`; colours are semantic utilities;
  type roles come from `docs/TYPOGRAPHY.md`; meaning is never colour alone.
- A migration moves the schema head and the runtime floors; old web builds must
  be retired before it is applied (Operations runbook cutover), as every floor
  move here already requires.

## Sources and decisions

| Question                          | Authority                                                             | Consequence for this plan                                                                              |
| --------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| What a decision writes            | PRD §3.3 boundary note; `approve/reject_reviewed_candidate`           | Unchanged. The plan only moves the controls.                                                           |
| Skip, passes, one-card focus mode | Owner's request (2026-10-08) supersedes PRD V1-REV-1/4, V1-SCR-8      | PRD lines are amended in P4; Skip and the passes are removed, not hidden.                              |
| Rejection reasons                 | PRD V1-REV-5/6/7, `candidate-review-reason.ts`                        | The dialog and reasons are reused verbatim; "two clicks" holds (Reject, then a chip).                  |
| Card contents                     | PRD V1-REV-2/11/12 and the saved snapshot                             | Only stored fields render; missing ones read honestly (D1–D3).                                         |
| Colour, type, copy                | `docs/COLOUR_SYSTEM.md`, `docs/TYPOGRAPHY.md`, `docs/LOCALIZATION.md` | Success/destructive badges for Approved/Rejected with the word always present; ICU plurals for counts. |
| Database contract                 | ADR 0001, `docs/DATABASE_ARCHITECTURE.md`                             | One migration per slice that touches SQL; grants, RLS, pgTAP, revision and floor moves included.       |

## Product decisions

Each decision names the chosen option and a one-line reason. D1–D8 were put
to the owner and answered on 2026-10-08 (every answer was the recommended
option); D9–D20 follow from the code, the PRD and repository conventions.

| ID  | Decision                                                               | Recommended option                                                                                                                                                                                                                                                                                                                                                                                                                     | Status           |
| --- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| D1  | What replaces the reference card's "Overview" block                    | A **Match evidence** block: the row's score (checklist: displayed score + Why chips; legacy: Tier + ranking reason) plus trajectory and tenure facts — the same data the table and the old screen already show, and the only grounded "why" we have. No AI summary.                                                                                                                                                                    | Owner 2026-10-08 |
| D2  | What replaces "Contact information" (email / phone / LinkedIn icons)   | Omit the block; LinkedIn is an icon link in the card header. Email and phone are enriched only at Publish, so showing disabled icons would promise data review never has.                                                                                                                                                                                                                                                              | Owner 2026-10-08 |
| D3  | What the card's checkbox and "Maybe" map to                            | Neither exists: no checkbox (bulk select is out of scope) and no Maybe (it is Skip). Footer is **Approve · Reject**, the table's own vocabulary.                                                                                                                                                                                                                                                                                       | Owner 2026-10-08 |
| D4  | Already-skipped rows after Skip is removed                             | They are **undecided**: the row shows Approve / Reject, counts fold `skipped` into "undecided", `skipped` stays a legal stored value, and no migration rewrites data or history. Approve/Reject already accept `expectedReviewDisposition = 'skipped'`.                                                                                                                                                                                | Owner 2026-10-08 |
| D5  | Can a decision be undone?                                              | No, in this project. The database allows one terminal decision per row; a stale click shows the stored decision by name. A "Reverse decision" command (new transitions, must refuse once published) is a tracked follow-up, not folded in here.                                                                                                                                                                                        | Owner 2026-10-08 |
| D6  | Does the table/cards toggle persist?                                   | URL only: `?resultsView=cards`, default table, so a link shares the view; nothing is remembered across sessions and no browser storage is introduced (the codebase deliberately uses none).                                                                                                                                                                                                                                            | Owner 2026-10-08 |
| D7  | Decision filter and the unfinished-reviews list                        | Add a **Decision** filter (All / Undecided / Approved / Rejected, default All) beside Company and Score, applied in SQL before pagination. The Sourcing "Unfinished candidate reviews" list stays and its one action opens that run's results with Decision = Undecided.                                                                                                                                                               | Owner 2026-10-08 |
| D8  | Do Near-miss rows get the same controls?                               | Yes. A Near-miss is an eligible Candidacy the old screen already reviewed; both tabs show the same controls and the same decision display.                                                                                                                                                                                                                                                                                             | Owner 2026-10-08 |
| D9  | Which rows are reviewable                                              | Exactly the rows the commands accept: run `completed` and not superseded, `eligibility = 'eligible'`, disposition `pending` or `skipped`, candidacy `surfaced`, not suppressed, Role active, Role Brain approved and current. Awaiting-judgement, duplicate ("Also in …"), suppressed and error rows show their status text and no controls. A not-fully-scored checklist row is reviewable (it was admitted on its provisional band). | Decided          |
| D10 | Role-level reasons (Role inactive, Brain not approved, run superseded) | One banner above the table/cards (with the existing "Review Role activation on Sourcing" / "Go to the newest run" links) instead of a caption on every row; rows render without controls.                                                                                                                                                                                                                                              | Decided          |
| D11 | Optimistic or confirmed decision display                               | Confirmed only, as PRO-266 decided: the control reads "Approving…" / the dialog "Saving rejection…" until the Server Action returns the receipt; the row then shows the decision from the receipt and `router.refresh()` reconciles counts. No optimistic flip, no advance to a next row.                                                                                                                                              | Decided          |
| D12 | What a decided row shows                                               | "Approved" (success badge) or "Rejected" (destructive badge) with the saved reason text (and note) beneath, and a caption "by {Member display name} · {date}". The word is always present; colour is supplementary.                                                                                                                                                                                                                    | Decided          |
| D13 | Reject dialog                                                          | Reuse `CandidateRejectionDialog`: drop the `pass` / `afterResultId` fields, rename "Save & next" to "Save", close on success, return focus to the row/card. Chips still save on the second click.                                                                                                                                                                                                                                      | Decided          |
| D14 | Rows after a decision with a filter active                             | A row never disappears mid-click. After the confirmed save `router.refresh()` re-reads the page; with Decision = Undecided the decided row then leaves the page, which is what that filter means. Pagination keys are unchanged.                                                                                                                                                                                                       | Decided          |
| D15 | Concurrency                                                            | Each row/card carries its own idempotency key, lock version and expected disposition from the page read; a conflict names the stored decision (existing `existingDecision` path); `superseded` names the newer run with a link. Two Members deciding the same row: second sees the first's decision.                                                                                                                                   | Decided          |
| D16 | Card experience grouping                                               | Stints grouped under consecutive same-employer headings (newest first), roles nested with "Mon YYYY → Mon YYYY (N yr N mo)" computed in a pure web view-model from the stored month-precision dates; an open end reads "Now"; unknown dates read as today's review screen says. Employer initials in a neutral square stand in for a logo.                                                                                             | Decided          |
| D17 | Card view page and data                                                | The card view shows the same server-filtered page (25/50/100) and the same tabs/filters/pagination; profiles come from the new page-scoped read (P1), loaded only when `resultsView=cards`.                                                                                                                                                                                                                                            | Decided          |
| D18 | Keyboard                                                               | No shortcuts (PRD V1-REV-4). All controls are real buttons in DOM order; the dialog traps focus and returns it; decision badges are text, not controls.                                                                                                                                                                                                                                                                                | Decided          |
| D19 | Old `/review` links                                                    | The route becomes a redirect to `/roles/[roleId]/sourcing?run=` (plus `thread` when resolvable) for one release so bookmarks land on the run; the screen and its loaders are deleted.                                                                                                                                                                                                                                                  | Decided          |
| D20 | Database retirement                                                    | `skip_reviewed_candidate`, both `load_candidate_review_queue` overloads and `_unchecked`, and `load_candidate_review_detail` (+ `_unchecked`) are dropped in a final slice after no web build calls them. `load_unfinished_candidate_review_runs` stays. The check constraint keeps `skipped`.                                                                                                                                         | Decided          |

## Architecture and contract impact

| Surface                  | Current behavior                                                  | Intended change                                                                                                                                                                                | Compatibility or failure concern                                                                 |
| ------------------------ | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Product/domain           | Decision from a separate screen; Skip defers                      | Decision from the results row or card; no Skip                                                                                                                                                 | None to the domain; `candidate-review-reason.ts` unchanged                                       |
| Data/migrations          | Row read has no review facet or profile; one-per-row detail read  | P1: new page-scoped read `private.load_sourcing_run_review_facets`; `load_sourcing_run_results_filtered_page` gains a 12-arg overload with `p_review`; floors move. P4: drop Skip/queue/detail | Two floor moves (P1, P4); each needs the documented maintenance cutover                          |
| API/events/serialization | Server Actions redirect into the review queue                     | Row-scoped Server Actions return a receipt state; no redirect; no new events                                                                                                                   | Idempotency keys still client-generated per row/card                                             |
| UI/copy/accessibility    | `Product.Role.review.*`, footer link, unfinished list with passes | `Product.Role.sourcing.results.{review,view,decision}` and `Product.Role.sourcing.candidateCard.*`; `Product.Role.review.*` deleted                                                            | ICU plurals; badge word + colour; container-query table rows keep sr-only labels; cards at 320px |
| Providers/workflows      | None                                                              | None                                                                                                                                                                                           | —                                                                                                |
| Config/security/privacy  | Profile reaches the Member's screen only                          | Same; the page read is active-pair checked and web-granted only                                                                                                                                | Photo URLs render with `referrerPolicy="no-referrer"` as today                                   |
| Operations/observability | Sourcing read diagnostics on the review loaders                   | Same reporter on the new read                                                                                                                                                                  | Runbook cutover notes for both floor moves                                                       |

### Invariants

- A results row offers a decision control only when the command would accept
  it, and the command remains the authority (every refusal code is rendered,
  none is bypassed).
- A row holds at most one terminal decision; the UI never shows a control over
  a stored decision.
- `skipped` is never written again, is still readable, and counts as undecided
  everywhere (counts, filter, "Also in" label).
- Profile snapshot content is rendered as text, never injected as markup, and
  never leaves the page read / screen pair.
- Publish, Ready, suppression and the Candidacy lifecycle are untouched.

### Failure and degraded behavior

- Review-facet read fails: the table and cards still render from the results
  page; a non-blocking alert says review controls are unavailable; no controls
  are shown.
- Profile read fails in card view: cards render the header and evidence from
  row data with "Profile details aren't available right now" where the
  experience and education would be.
- Action returns `conflict`: the row shows the stored decision by name (from
  `existingDecision`) and the controls go. `superseded`: banner with link.
  `unavailable` (uncertain): the control offers "Retry same request" with the
  same idempotency key, as the dialog does today.
- Role inactive / Brain not approved: banner; rows without controls.

## Delivery graph

One foundation slice lands every shared contract; the three slices after it
branch from `main` once it has merged and can be implemented at the same
time, each by its own agent in its own worktree. The only serial edge after
the foundation is P3 → P4: the database cannot drop the Skip, queue and
detail functions until the web code that calls them is gone.

```text
P1 (foundation) ──┬──► P2 (card view)
                  ├──► P3 (remove review screen + Skip, docs) ──► P4 (retire SQL)
                  └──► P4 is also based on P1 (floor baseline, pgTAP 185)
```

| ID  | Outcome                                                                                                 | Branch                              | Base branch/PR                                       | Base SHA                                   | Depends on | Owner  | Status      | Ticket (Linear project [UI Revamp 1.0](https://linear.app/provena-os/project/ui-revamp-10-85b55518eaab)) |
| --- | ------------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------- | ------------------------------------------ | ---------- | ------ | ----------- | -------------------------------------------------------------------------------------------------------- |
| P1  | Foundation: facets read + Decision filter in SQL, shared decision controls, Approve/Reject in the table | `feat/review-foundation`            | `main`                                               | `fbb4ea16b9a3de8ce5420bc49378a908506a0573` | N/A        | Sonnet | Planned     | [PRO-329](https://linear.app/provena-os/issue/PRO-329)                                                   |
| P2  | Card view toggle and candidate cards                                                                    | `feat/review-card-view`             | `main` + P1                                          | P1 merge commit                            | P1         | Sonnet | Planned     | [PRO-331](https://linear.app/provena-os/issue/PRO-331)                                                   |
| P3  | Remove the review screen, Skip and the passes from the web app; boundary docs                           | `feat/pro-332-remove-review-screen` | `feat/pro-329-candidate-review-foundation` (PR #705) | `76bf2129b27d46760bc5c122d2d030131385a6be` | P1         | Sonnet | In progress | [PRO-332](https://linear.app/provena-os/issue/PRO-332)                                                   |
| P4  | Retire Skip and the queue/detail reads at the database                                                  | `feat/pro-333-retire-review-skip`   | `feat/pro-332-remove-review-screen` (PR #709)        | P3 merge commit                            | P1, P3     | Sonnet | Done        | [PRO-333](https://linear.app/provena-os/issue/PRO-333)                                                   |
| —   | (absorbed into P1)                                                                                      | —                                   | —                                                    | —                                          | —          | —      | Canceled    | [PRO-330](https://linear.app/provena-os/issue/PRO-330)                                                   |

### Stack and merge-order rules

- P1 is the only predecessor of P2 and P3; P4 is blocked by P1 and P3. P2, P3
  and P4 each target `main` (not each other) and must be green on
  `main + P1` on their own, in any merge order among P2 and P3.
- P1 may be delivered as two stacked PRs by the same agent (database and
  packages first, then web) if its size calls for it; the parallel slices
  start only after the whole of P1 is on `main`.
- Migrations: P1 carries `20261009000000_sourcing_review_facets.sql` and
  moves the head and all floors to `20261009000000`. P4 carries the only
  other migration, timestamped when it branches (any value later than P1's;
  `20261010000000` is reserved for it) and moves the head and floors again.
  P2 and P3 carry no migration and never touch a floor copy.
- Every slice is green on its own: P2 without P3 leaves the old screen
  reachable beside the cards (harmless); P3 without P2 leaves the table as
  the only review surface (sufficient, since P1 made it live).
- The one file two parallel slices touch is `apps/web/messages/en.json`: P2
  adds keys under `Product.Role.sourcing.results.view` and
  `Product.Role.sourcing.candidateCard`; P3 deletes `Product.Role.review.*`
  and the dead `Product.rejection.navigationUnavailable`. The hunks are
  disjoint; whichever merges second rebases, and the catalogue tests
  (`catalog-usage.test.ts`, every key rendered once) prove the result.
- Each slice includes its own tests. The AGENTS.md / README / PRD boundary
  rewrite belongs to P3 alone and describes the end state of P1–P4; P1 and
  P4 touch only the schema-floor lines of `AGENTS.md` and
  `docs/SUPABASE_IMPLEMENTATION.md`.

## Concurrency and conflict map

File ownership after P1 has merged. A slice edits only the paths it owns;
"must not touch" lists the paths another parallel slice owns.

| Path or resource                                                                                                                                                                                                                                                                                                                                                                                  | Owner after P1   | Also touched by                                                                | Rule                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `supabase/migrations/*`, `packages/database/src/schema-compatibility.ts` and every floor copy (`schema-compatibility.test.ts`, `scripts/database/provision-hosted-database.ts` + test, `.github/workflows/deploy-staging.yml`, `scripts/infrastructure/staging-deployment-workflow.test.ts`, `supabase/tests/01,02,63,184,185`, the floor line in `AGENTS.md`, `docs/SUPABASE_IMPLEMENTATION.md`) | P4               | P1 (before)                                                                    | Only P1 and P4 carry migrations; P4 branches after P3 and rebases on `main`.             |
| `supabase/tests/156,157,158,159,178,183,184`                                                                                                                                                                                                                                                                                                                                                      | P4               | —                                                                              | P1 adds `185_*` only.                                                                    |
| `packages/application/src/candidate-review.ts`, `packages/database/src/candidate-review-repository.ts` (+ test), `scripts/local/verify-candidate-review-concurrency.ts`                                                                                                                                                                                                                           | P4               | —                                                                              | P1 adds new files beside them and only wires `client.ts` / `index.ts`.                   |
| `apps/web/src/features/roles/components/sourcing/sourcing-results.tsx` (shell) and `sourcing-results.test.tsx`                                                                                                                                                                                                                                                                                    | P2               | P1 (before)                                                                    | P1 splits the file; P2 adds the toggle and the cards branch; P3 does not touch it.       |
| `apps/web/src/features/roles/components/sourcing/results-table.tsx`, `results-filters.tsx`, `results-pagination.tsx`, `results-band-tabs.tsx`, `results-evidence.tsx`, `candidate-decision-controls.tsx` (+ test), `candidate-rejection-dialog.tsx`                                                                                                                                               | P1               | —                                                                              | Frozen contracts for P2; P2 imports, never edits.                                        |
| `apps/web/src/features/roles/sourcing-results-view-model.ts` (+ test)                                                                                                                                                                                                                                                                                                                             | P1               | —                                                                              | Both URL keys (`resultsReview`, `resultsView`) land in P1 so neither P2 nor P3 edits it. |
| `apps/web/src/features/roles/sourcing-results-data.ts` (+ test)                                                                                                                                                                                                                                                                                                                                   | P2               | P1 (before)                                                                    | P1 swaps the queue read for the facet read; P2 adds the profile load for the cards view. |
| `apps/web/src/features/roles/candidate-decision-actions.ts` (+ test), `apps/web/src/lib/auth/route-authorization-policy.test.ts`                                                                                                                                                                                                                                                                  | P1               | P3 (removes the old module from the policy list)                               | Serial by construction (P1 first).                                                       |
| `apps/web/src/features/roles/candidate-profile-view-model.ts` (+ test; renamed from `candidate-review-view-model.ts` in P1)                                                                                                                                                                                                                                                                       | P1               | —                                                                              | P2 imports it; P3 deletes its old importer (`review-screen.tsx`) only.                   |
| `apps/web/src/features/roles/components/sourcing/candidate-card.tsx`, `candidate-card-grid.tsx`, `candidate-card-view-model.ts` (+ tests), `sourcing-skeleton.tsx`, `apps/web/e2e/sourcing-candidate-cards.spec.ts`                                                                                                                                                                               | P2               | —                                                                              | New files.                                                                               |
| `apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx`, `review-screen.tsx` (+ test), `candidate-review-data.ts` (+ test), `candidate-review-actions.ts` (+ test), `scoped-review-query.ts` (+ test) → `scoped-id.ts`, `unfinished-review-runs.tsx` (+ test), `sourcing/page.tsx` (+ test), `sourcing-actions.test.ts`, `apps/web/e2e/candidate-review.spec.ts`, `roles-dashboard.spec.ts` | P3               | P1 edits `review-screen.tsx` minimally (new dialog props) before P3 deletes it | Serial by construction (P1 first).                                                       |
| `apps/web/e2e/sourcing-run.spec.ts`, `sourcing-activation.spec.ts`, `sourcing-activation-journey.spec.ts`, `sourcing-lineage.spec.ts`, `sourcing-pagination.spec.ts`, `sourcing-fixture.ts`                                                                                                                                                                                                       | P1               | —                                                                              | They assert the footer link P1 replaces; nobody else edits them.                         |
| `apps/web/messages/en.json`                                                                                                                                                                                                                                                                                                                                                                       | P1, then P2 + P3 | disjoint sections                                                              | See the merge-order rule above.                                                          |
| `AGENTS.md` boundary paragraphs, `README.md`, `docs/PRD.md`, `docs/design_handoff_provena_os/README.md`, `docs/plans/pro-268-*.md`, `docs/plans/pro-271-*.md`                                                                                                                                                                                                                                     | P3               | —                                                                              | P1/P4 touch only the floor lines of `AGENTS.md` and `docs/SUPABASE_IMPLEMENTATION.md`.   |
| Local Supabase stack, ports 8288/54322                                                                                                                                                                                                                                                                                                                                                            | all              | —                                                                              | One stack per worktree; `check:database:core` resets data; stop it when done.            |

### Handoff contract

- P1 reports the final SQL signatures, the `SourcingReviewFacets*` types, the
  `CandidateDecisionControls` props, the split module names and the merge
  commit; P2, P3 and P4 branch from `main` at or after that commit.
- P3 reports that no web code references `load_candidate_review_queue`,
  `load_candidate_review_detail` or `skip_reviewed_candidate`; P4 starts
  only then.
- Disposable local database state is reset with `pnpm local:setup` before
  the browser suite; each worktree stops its own stack when it finishes.

## Slice details

### P1 — Foundation: facets read, Decision filter, shared controls, Approve / Reject in the table

**Outcome:** Inline review is live on the results table, and every contract
the parallel slices consume exists: the page-scoped review read, the SQL
Decision filter, both URL keys, the split results modules, the shared
decision controls and Server Actions, the renamed profile view-model.

**Base branch/PR:** `main` · **Base SHA:** `fbb4ea16b9a3de8ce5420bc49378a908506a0573` · **Depends on:** N/A

**Owned paths and resources:** see the conflict map (every row marked P1).

**Behavior and boundaries — database and packages (may be the first of two stacked PRs):**

- Migration `20261009000000_sourcing_review_facets.sql`:
  - `private.load_sourcing_run_review_facets(p_actor_member_id uuid, p_actor_auth_user_id uuid, p_role_id uuid, p_run_id uuid, p_result_ids uuid[], p_include_profiles boolean) returns table (outcome text, run_json jsonb, row_json jsonb)`, `security definer`, granted to `provena_web` only, active-pair checked as `load_candidate_review_queue` is (`actor_forbidden`, `role_not_found`, `run_not_found`, `invalid_request`).
  - `run_json`: `runId`, `runSuperseded` (a child run with `status = 'completed'`), `roleActive`, `roleBrainApproved` (latest approved = current), `undecidedCount` (actionable rows with disposition `pending` or `skipped`), `approvedCount`, `rejectedCount`, `unavailableCount`, `readyCount` (distinct `cpl_approved` candidacies from this run) under the queue read's own "actionable" definition, and `rejectionReasons` `{standardCatalogVersion, standards, brainVersionId, brain[{itemId, stableKey, text}]}` as the detail read builds it.
  - one `row_json` per requested id in the run (others omitted): `resultId`, `candidacyId`, `profileSnapshotId`, `strategyVersionId`, `candidacyLockVersion` (text), `reviewDisposition`, `reviewable`, `unavailableReason` (`already_decided` | `role_inactive` | `role_brain_not_approved` | `ineligible` | `candidate_changed` | `suppressed` | `run_superseded` | null), `decision` (`{action, actorMemberId, actorDisplayName, occurredAt, feedback{sourceKind, sourceText, note} | null} | null` from `review_actions` + `members.display_name` + `feedback_events.structured_feedback_json`), and with the flag only `profileSchemaVersion` + raw `profile`. A not-fully-evaluated row is returned `reviewable = false`, `candidate_changed`, never refused. At most 100 ids; an empty array returns `run_json` only.
  - `private.load_sourcing_run_results_filtered_page` gains a 12-arg overload with `p_review` (`all` | `undecided` | `approved` | `rejected`; `undecided` = disposition in (`pending`,`skipped`)) applied before pagination; the 11-arg signature stays as a wrapper pinned to `all`; row keys unchanged. Head and all floors move; `supabase/tests/185_sourcing_review_facets.test.sql`.
- `packages/contracts`: `SourcingResultsReviewFilter`. `packages/application/src/sourcing-review-facets.ts`: port, use case, types; the page command gains `review`. `packages/database/src/sourcing-review-facets-repository.ts` with an exact-key reader; `client.ts` wiring; `sourcing-run-repository.ts` calls the 12-arg overload.

**Behavior and boundaries — web (the second stacked PR, or the same one):**

- `sourcing-results-view-model.ts`: `review` (`?resultsReview=`, default `all`) **and** `view` (`?resultsView=`, `table` | `cards`, default `table`) in the query keys, parser, `sourcingResultsHref` (omit defaults) and signature. P1 renders nothing for `view` yet; P2 consumes it.
- `sourcing-results-data.ts`: replace `loadCandidateReviewQueue` with the facet read (no profiles) in its own `try`; `review: {status:"ready"; run; rows} | {status:"unavailable"}`.
- Split `sourcing-results.tsx` into `results-table.tsx` (`ResultsTable`), `results-filters.tsx` (with the new Decision `Select`), `results-pagination.tsx`, `results-band-tabs.tsx`, `results-evidence.tsx` (`WhyChips`, `whyDetails`, `matchText`, `checklistScoreText`, `tierText`, `reasonText`, `trajectoryText`, `tenureText`, `eligibilityText`, `AlsoInStatus`) and the shell `sourcing-results.tsx` (card, summary, tabs, filters, counts line, Role-level banner, unavailable alert, the table, pagination, the scoring-repair block, polling).
- `candidate-decision-actions.ts` (`"use server"`): `approveCandidateFromResultsAction`, `rejectCandidateFromResultsAction` — exact-key validation without `pass`/`afterResultId`, same use cases, `revalidatePath('/roles/{roleId}','layout')`, no redirect, success carries the receipt's decision. Registered in `route-authorization-policy.test.ts`.
- `candidate-decision-controls.tsx`: Approve button + Reject dialog trigger for a reviewable row; "Approving…"; decided badge (`success` "Approved" / `destructive` "Rejected", the word always present) with reason/note and "by {name} · {date}"; per-row errors for `conflict` (+ `existingDecision`), `superseded` (link), `unavailable` ("Retry same request", same key); one idempotency key per mount, fresh after a refusal; props `{row, roleId, runId, reasons, onDecided}`.
- `candidate-rejection-dialog.tsx`: drop `pass`/`afterResultId`, post to the new action, `saveNext` → `save`, close on success, report the receipt. `review-screen.tsx` is edited only to pass the new props (it still uses the old approve/skip actions; P3 deletes it).
- `results-table.tsx`: a **Decision** column after Status mounting the controls for reviewable rows; `alsoIn.decision === 'skipped'` reads "Pending".
- Shell: counts line "{undecided} undecided · {approved} approved · {rejected} rejected" (ICU plurals) + "Go to Outreach · N Ready from this run"; Role-level banner for `!roleActive` / `!roleBrainApproved` / `runSuperseded` (existing copy); unavailable alert; `router.refresh()` after a confirmed save; the old footer block and `candidateReviewHref` import removed.
- `candidate-review-view-model.ts` → `candidate-profile-view-model.ts` (+ test), importers updated.
- `en.json`: add `Product.Role.sourcing.results.decision.*`, `results.columns.decision`, `results.filters.decision*`, `results.review.{counts,outreach}`, `Product.rejection.save`; remove `results.review.{action,reviewSkipped,description}` and `Product.rejection.saveNext`.
- Tests: `candidate-decision-controls.test.tsx`, `candidate-decision-actions.test.ts`, `sourcing-results.test.tsx` (+ the extracted modules' cases), view-model and data tests; e2e rewrites of `sourcing-run`, `sourcing-activation`, `sourcing-activation-journey`, `sourcing-lineage`, `sourcing-pagination`.

**Acceptance criteria:**

- [ ] pgTAP: actor scoping; `undecided = pending + skipped` equals the queue read's counts; decided rows carry action, actor name, time, reason; awaiting/duplicate/suppressed/decided/superseded rows `reviewable = false` with the right reason; profiles only with the flag; 101 ids refused; web-only grants; the overload filters and the wrapper is unchanged (`184_*` passes).
- [ ] Approve from a row stores `cpl_approved` and shows "Approved · by {name} · {date}" with no navigation; reload shows the same. Reject via chip / Brain / custom saves and shows "Rejected · reason"; the rejection footprint proves nothing else was written.
- [ ] No controls for awaiting, duplicate, suppressed, error, decided rows, evaluating/failed runs, a Draft Role or a superseded run (banner). Near-miss rows have the same controls.
- [ ] Conflict names the stored decision; a dropped response retried with the same key records exactly one action; two Members on one row → the second sees the first's decision.
- [ ] Decision filter narrows in SQL, survives page links, and a decided row leaves an Undecided page only after the confirmed refresh.
- [ ] `?resultsView=cards` parses and round-trips through `sourcingResultsHref` (rendering is P2).
- [ ] `pnpm check`, `pnpm db:test`, `pnpm check:database:core`, the five rewritten specs green; 320px and dark mode inspected.

**Validation:** `pnpm db:test`; `pnpm check:database:core`; `pnpm check`; `pnpm test:e2e -- sourcing-run sourcing-activation sourcing-activation-journey sourcing-lineage sourcing-pagination` after `pnpm local:setup`.

**Documentation and observability:** floor lines in `AGENTS.md` and `docs/SUPABASE_IMPLEMENTATION.md`, function inventory, runbook cutover note. The boundary paragraphs are P3's.

**Risk, rollout, and rollback:** Floor move needs the cutover. Rollback: revert the web commit; a forward migration dropping the function and overload and restoring the previous floor (no data written).

**Handoff:** signatures, types, module and component names, merge commit.

### P2 — Card view toggle and candidate cards

**Outcome:** The results section switches to profile cards of the same page; decisions use P1's controls.

**Base branch/PR:** `main` after P1 · **Depends on:** P1

**Owned paths and resources:** `sourcing-results.tsx` + test (toggle and branch), `sourcing-results-data.ts` + test (profiles when `view === "cards"`), `sourcing-skeleton.tsx`, new `candidate-card.tsx` (+ test), `candidate-card-grid.tsx`, `candidate-card-view-model.ts` (+ test), new e2e `sourcing-candidate-cards.spec.ts`, en.json additions under `results.view` and `candidateCard`. Must not touch: `results-table.tsx`, `results-filters.tsx`, `results-evidence.tsx`, the controls, the dialog, the view-model, anything P3 or P4 owns.

**Behavior and boundaries:**

- Toggle: `ToggleGroup` (`variant="outline"`, `size="sm"`, `aria-label` "View") with "Table" / "Cards" items (lucide `Table2` / `LayoutGrid` + visible labels) beside the filters; `navigate({...query, view})`; the shell renders `CandidateCardGrid` instead of `ResultsTable` when `view === "cards"`. Tabs, filters, counts line, banner, pagination and the unavailable alert are shared.
- Data: when the view is cards the facet read is called with profiles; each row carries the decoded `CandidateReviewProfile` or `unsupported_profile`; bounded to the page; nothing cached in the browser.
- `candidate-card-view-model.ts` (pure): `groupEmployerStints(current, past)` — newest first (reuse `orderCandidateReviewHistory`), consecutive stints with the same normalized employer (trim, case-fold, the `sourcing-profile-facts.ts` name rule) under one heading with nested roles; `durationText(start, end, asOfUtc)` — earliest day of the start month to the latest day of the end month or `asOfUtc`, whole months, ICU plurals "1 yr 4 mos"; null for an unknown date; `asOfUtc` injected.
- `candidate-card.tsx`: header (`Avatar` with `referrerPolicy="no-referrer"`, `decoding="async"`, initials fallback; name `type-card-title`; location `type-caption`; LinkedIn icon link with `aria-label`); **Match evidence** (checklist: displayed score + `WhyChips`; legacy: Tier + ranking reason; both: trajectory and tenure from `results-evidence.tsx`); **Recent experience** grouped with an employer-initials square (`bg-muted text-muted-foreground`, no logo), roles "Title · Mon YYYY → Mon YYYY (1 yr 4 mos)", open end "Now", the existing unknown-date and omitted/invalid-history copy; **Education** (name, degree, year range, location, description as `whitespace-pre-wrap` text, "shortened" / "details not saved" notes); footer `CandidateDecisionControls` for a reviewable row, decided badge, "Also in …" for a duplicate, "Scoring…" for an awaiting row. Profile unavailable → header from row data, evidence, footer, one "Profile details aren't available right now" line.
- Grid `grid gap-4 sm:grid-cols-2 xl:grid-cols-3`, `min-w-0`, `break-words`, 320px, dark mode via tokens; each card an `article` labelled by its heading.

**Acceptance criteria:**

- [ ] `?resultsView=cards` renders cards for the same page; tabs, filters, pagination and the toggle carry in every link; keyboard operable with visible labels.
- [ ] A v4 card shows photo/initials, name, location, LinkedIn, evidence, grouped experience with unit-tested durations, education; v1/v2 shows "details not saved"; no email/phone/logo/overview UI exists.
- [ ] Approve and Reject from a card behave exactly as from the row; focus returns to the card after the dialog.
- [ ] A card whose profile could not be read still shows header, evidence, controls and the unavailable line.
- [ ] `pnpm check`; `pnpm test:e2e -- sourcing-candidate-cards sourcing-run` green; 320px and dark mode inspected.

**Validation:** as above. **Documentation:** none beyond the plan log (P3 writes the README line). **Rollback:** revert.

### P3 — Remove the review screen, Skip and the passes from the web app; boundary docs

**Outcome:** The old surface and Skip are gone from the web app; the docs describe the end state of P1–P4.

**Base branch/PR:** `main` after P1 · **Depends on:** P1

**Owned paths and resources:** the P3 rows of the conflict map. Must not touch: `sourcing-results*.ts(x)`, the results modules, cards, packages, migrations, floor lines.

**Behavior and boundaries:**

- Delete `review-screen.tsx` (+ test), `candidate-review-data.ts` (+ test), `candidate-review-actions.ts` (+ test, Skip included), `scoped-review-query.ts` (+ test) — `parseScopedId` moves to a new `apps/web/src/features/roles/scoped-id.ts` (+ test) and `sourcing/page.tsx` and `unfinished-review-runs.tsx` import it from there; delete `apps/web/e2e/candidate-review.spec.ts`.
- `review/page.tsx` becomes a redirect: valid `run` → `/roles/{roleId}/sourcing?run={run}` (+ `thread` when the URL carries a valid one), otherwise `/roles/{roleId}/sourcing`; `roles-dashboard.spec.ts` keeps the bare-route case and gains a `?run=` case.
- `unfinished-review-runs.tsx` (+ test): "{n} undecided" with `n = pendingCount + skippedCount` from the unchanged read; one action "Review undecided · {n}" → `/roles/{roleId}/sourcing?thread={strategyId}&run={runId}&resultsReview=undecided`; keep "View results".
- Tests: `sourcing-actions.test.ts` (`/review` revalidation expectations), `route-authorization-policy.test.ts` (remove the old module), `sourcing/page.test.tsx`.
- `en.json`: delete `Product.Role.review.*` and `Product.rejection.navigationUnavailable` if unused.
- Docs: `AGENTS.md` boundary paragraphs (review on the results table and card view; Approve/Reject per row; stored decision shown; Decision filter; no Skip; `skipped` reads as undecided; bulk, AI highlights, logos still deferred; every later mention of the review screen or passes), `README.md` route table and review paragraph, `docs/PRD.md` §3.3 / V1-REV-1 / V1-REV-4 / V1-SCR-8, `docs/design_handoff_provena_os/README.md:132`, `pro-268` and `pro-271` marked `Superseded`, this plan's log.

**Acceptance criteria:**

- [ ] `grep -rn "skipReviewedCandidate\|/review?\|candidateReviewHref\|Product.Role.review\|review-screen\|scoped-review-query" apps` is empty.
- [ ] `/roles/{id}/review?run={run}` lands on that run; the unfinished list opens the run with `resultsReview=undecided`.
- [ ] Catalogue tests pass; `pnpm check` and the sourcing e2e suite green; Prettier on docs; `git diff --check` clean; links verified.

**Validation:** `pnpm check`; `pnpm test:e2e`. **Rollback:** revert. **Handoff:** the grep above, which P4 needs.

### P4 — Retire Skip and the queue/detail reads at the database

**Outcome:** The database offers no Skip and no per-candidate queue/detail read; stored `skipped` rows stay valid.

**Base branch/PR:** `main` after P3 · **Depends on:** P1, P3

**Owned paths and resources:** the P4 rows of the conflict map. Must not touch: `apps/web`.

**Behavior and boundaries:**

- Migration (timestamp later than P1's; `20261010000000` reserved): drop `private.skip_reviewed_candidate`, both `private.load_candidate_review_queue` overloads and `_unchecked`, `private.load_candidate_review_detail` and `_unchecked`; keep approve/reject accepting `('pending','skipped')`, the check constraint, the `review_action` enum, `load_unfinished_candidate_review_runs` and the `alsoIn.decision` vocabulary; head and floors move.
- pgTAP: delete `158_*`; rewrite the queue/detail calls in `156`, `157`, `159` and `185` against the facet read (`184` gains a D4 facet assertion; `178` and `183` had none); new `186_*` (`hasnt_function` ×3, approve/reject on a `skipped` row, floor).
- TypeScript: remove the Skip command, queue and detail port methods/types from `packages/application/src/candidate-review.ts` and `index.ts`; drop the adapters in `candidate-review-repository.ts` and `client.ts`; delete their tests; trim `scripts/local/verify-candidate-review-concurrency.ts`.
- Docs: inventory and floor lines; one sentence in the AGENTS.md review paragraph; runbook cutover and rollback (forward migration re-creating the functions from `20260922004517` / `20260923073824`).

**Acceptance criteria:**

- [ ] `pnpm db:test`, `pnpm check:database:core`, `pnpm check` green; `pnpm check:foundation` once on the final head.
- [ ] The grep for the six names returns only historical migration text; a `skipped` row can still be approved or rejected.

## Rollout and recovery

| Phase | Entry condition               | Action                                                            | Evidence                  | Abort/rollback condition              |
| ----- | ----------------------------- | ----------------------------------------------------------------- | ------------------------- | ------------------------------------- |
| P1    | D1–D8 answered (2026-10-08)   | Merge the foundation (one or two stacked PRs); floor move cutover | pgTAP, CI, five e2e specs | Any decision write other than today's |
| P2∥P3 | P1 on `main`                  | Merge in any order; the second rebases `en.json`                  | e2e, catalogue tests      | A Member path with no way to decide   |
| P4    | P3 on `main`; P3's grep empty | Drop SQL; floor move cutover                                      | pgTAP, `check:foundation` | Any caller found → hold the migration |

No hosted environment is activated by this plan.

## Validation evidence

| Scope      | Command or evidence                                                    | Result  | SHA/date | Owner |
| ---------- | ---------------------------------------------------------------------- | ------- | -------- | ----- |
| Narrow     | `pnpm db:test` (P1, P4)                                                | Planned |          |       |
| Narrow     | `pnpm test:e2e -- sourcing-run sourcing-candidate-cards …`             | Planned |          |       |
| Repository | `pnpm check`; `pnpm check:database:core`; `pnpm check:foundation` (P4) | Planned |          |       |
| Remote CI  | CI + Database workflows on each PR head                                | Planned |          |       |

## Open decisions

None. D1–D8 were answered by the owner on 2026-10-08, each with the
recommended option recorded in **Product decisions** above:

| Decision | Answer                                                                                            | Owner | Status             |
| -------- | ------------------------------------------------------------------------------------------------- | ----- | ------------------ |
| D1       | Match-evidence block replaces "Overview"                                                          | Owner | Decided 2026-10-08 |
| D2       | No contact block; LinkedIn icon in the card header                                                | Owner | Decided 2026-10-08 |
| D3       | Approve · Reject only; no checkbox, no Maybe; bulk decisions out of scope                         | Owner | Decided 2026-10-08 |
| D4       | Already-skipped rows are undecided; buttons shown; counted as undecided; no data rewrite          | Owner | Decided 2026-10-08 |
| D5       | No undo in this project; "Reverse decision" is a follow-up                                        | Owner | Decided 2026-10-08 |
| D6       | `?resultsView=` URL param only, default table, nothing stored                                     | Owner | Decided 2026-10-08 |
| D7       | Decision filter All/Undecided/Approved/Rejected, default All; the unfinished list opens Undecided | Owner | Decided 2026-10-08 |
| D8       | Near-misses get the same Approve / Reject                                                         | Owner | Decided 2026-10-08 |

## Progress log

| Date         | SHA          | Change or evidence                                                                                                                                                                                                                                                                                                                | Next step                                                                    |
| ------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `2026-10-08` | `fbb4ea16b9` | Plan drafted from the verified base; no code change                                                                                                                                                                                                                                                                               | Owner answers D1–D8; create Linear tickets                                   |
| `2026-10-08` | `fbb4ea16b9` | Owner answered D1–D8 (all recommended options); Linear project P-PRO-18 and tickets created                                                                                                                                                                                                                                       | Start P1 in its own worktree                                                 |
| `2026-10-08` | PRO-329 head | P1 implemented locally on `feat/pro-329-candidate-review-foundation` (migration `20261009000000`, facets read, inline Approve/Reject, five specs); see `candidate-review-revamp/pro-329-foundation.md` section 11 for the corrections P2 to P4 need                                                                               | Push, open the PR; P2, P3, P4 branch from it                                 |
| `2026-10-08` | `4dfc2d27d`  | P3 implemented on `feat/pro-332-remove-review-screen` (stacked on PR #705): review route redirects, screen/Skip/passes deleted, unfinished list opens Decision = Undecided, `existingDecision()` reads the facets, boundary docs rewritten; see `candidate-review-revamp/pro-332-remove-review-screen.md`                         | Open the PR against PR #705; PRO-333 starts after the handoff grep is posted |
| `2026-10-08` | `9a0ada7e1`  | P4 implemented on `feat/pro-333-retire-review-skip` (stacked on PR #709): migration `20261010000000` drops the six functions, pgTAP 156/157/159/184/185 rewritten, 158 deleted, 186 added, ports and adapters removed, concurrency script races a stored skipped row; see `candidate-review-revamp/pro-333-retire-review-skip.md` | Final gates, then open the PR against PR #709                                |

## Completion and archive

- [ ] Outcome and acceptance criteria are evidenced.
- [ ] Every stack branch targets the recorded base and applicable CI is green.
- [ ] Shared resources are released and temporary flags/data are resolved.
- [ ] Lasting product decisions moved to the PRD (§3.3, V1-REV-1/4, V1-SCR-8).
- [ ] `pro-268` and `pro-271` plans marked Superseded; follow-up for "Reverse decision" (D5) and bulk decisions (V1-REV-9) tracked. (Superseded marked by PRO-332; follow-ups not yet tracked)
- [ ] Plan status is `Done` or `Superseded` and its successor is linked.
