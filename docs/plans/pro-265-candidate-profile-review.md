# PRO-265: Open a completed run in candidate profile review

| Field                    | Value                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | Implemented on 2026-09-21; final validation tracked in the PR                                                                   |
| Owner                    | Shivam Suri                                                                                                                     |
| Tracking                 | [PRO-265 / AF-01](https://linear.app/provena-os/issue/PRO-265/open-a-completed-sourcing-run-in-a-real-candidate-profile-review) |
| Parent                   | [Approval Flow implementation plan](https://linear.app/provena-os/document/approval-flow-implementation-plan-fe9ef1c1b4e9)      |
| Target                   | Completed sourcing run → saved candidate profile, with stable navigation                                                        |
| Target branch            | `main`                                                                                                                          |
| Verified repository base | `4822acb746942364fbbbad6023a8a246c1fbe8fe`                                                                                      |
| Last verified            | `2026-09-21`                                                                                                                    |
| Review cadence           | Before implementation, after a material rebase, and when upstream sourcing contracts change                                     |

## Outcome and scope

A Member selects **Review · N remaining** beneath a completed sourcing run,
reads a saved profile in the existing full-page review route, and can navigate
through every reviewable result in that run. Reload and a newer run do not
change the selected run, result, profile or scoring evidence.

Deliver this as one coherent PR containing protected reads, application ports,
web composition, profile presentation, tests and current-boundary documentation.
The steps below are implementation order, not separate layer-only PRs.

PRO-265 has no ticket dependencies. Approval, rejection and durable skipping
belong to PRO-266, PRO-267 and PRO-268. The AF-01 screen offers working
Previous/Next and Exit navigation, with no Approve/Reject/Skip or bulk controls.
Browsing a profile does not record a decision or decrement remaining counts.
No new Server Action is necessary for this read-only slice.

Additional profile descriptions/degrees belong to PRO-269; publication handoff
belongs to PRO-270; integrated review-to-publication acceptance belongs to
PRO-271. There is no new provider call, profile enrichment, scoring job,
pipeline transition, review action, outbox event or release gate in this ticket.

## Research baseline before implementation

| Finding                                                                                                                                                                         | Code evidence                                                                                                                                                                                                                                           | Implementation consequence                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| The review route loads real Role identity but passes only company and role names to a fixture screen.                                                                           | [Review route](<../../apps/web/src/app/(workspace)/roles/[roleId]/review/page.tsx>), [review screen](../../apps/web/src/features/roles/components/review-screen.tsx)                                                                                    | Replace the existing screen's data and sample controls.                                                                                              |
| Review cycles three sample people using a local index and invented progress; existing browser tests assert those interactions.                                                  | [Review screen](../../apps/web/src/features/roles/components/review-screen.tsx), [app browser tests](../../apps/web/e2e/app.spec.ts)                                                                                                                    | Replace the fixture assertions with persisted-record acceptance rather than preserving the fake actions.                                             |
| Results choose the newest completed **or evaluating** run and page fifty rows by match rank. The public row model lacks result ID and review disposition.                       | [Results application contract](../../packages/application/src/sourcing-run.ts), [results read](../../supabase/migrations/20260920150000_sourcing_profile_judgement.sql), [view model](../../apps/web/src/features/roles/sourcing-results-view-model.ts) | Add explicit run selection and stable result identity; review starts only after completion.                                                          |
| Results display mutable `app.people` fields, while each result already pins a profile snapshot and strategy version.                                                            | [Results SQL](../../supabase/migrations/20260920150000_sourcing_profile_judgement.sql), [persistence SQL](../../supabase/migrations/20260919120000_sourcing_signal_ranking.sql)                                                                         | The profile card needs its own exact-snapshot read; table rows cannot supply its evidence.                                                           |
| Snapshot schema v2 stores photo, LinkedIn URL, headline, location, multiple current/past jobs, and schools. Jobs have month-precision dates; schools have year-precision dates. | [Normalizer](../../packages/application/src/sourcing-run-normalizer.ts)                                                                                                                                                                                 | The requested profile can be built from stored data without changing ingestion.                                                                      |
| The normalizer retains at most ten current jobs, ten past jobs and ten schools, and discards descriptions/degrees. Older v1 snapshots have less detail.                         | [Normalizer](../../packages/application/src/sourcing-run-normalizer.ts)                                                                                                                                                                                 | Support historical versions and truthful gaps; do not describe the card as a complete LinkedIn profile or infer truncation from exactly ten entries. |
| Evaluations and criterion outcomes are stored against a result and strategy; permanently failed judgement batches can leave a completed run partially scored.                   | [F13 evaluation migration](../../supabase/migrations/20260920150000_sourcing_profile_judgement.sql)                                                                                                                                                     | Keep provider facts, deterministic signals and model judgement distinct; nullable tier is not an error.                                              |
| Results already contain review dispositions; candidacies contain the current pipeline state.                                                                                    | [Schema baseline](../../supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql), [Prisma projection](../../packages/database/prisma/schema.prisma)                                                                                    | Build read projections over these records, with no new queue/progress tables.                                                                        |

The issue and parent plan were read from Linear; PRO-265 has no comments.
At the research stage, code and existing tests were inspected but not executed.
The table records the pre-implementation checkout, not a hosted deployment.
The pre-existing untracked
`docs/plans/candidate-review.md` and `.codex/` are outside this change.

## Implementation sequence

### 1. Define the review read contracts and state model

Add `packages/application/src/candidate-review.ts` for read use cases and ports,
plus a bounded, version-aware stored-profile decoder. Put shared wire schemas
in `packages/contracts` where needed and export them through public package
entry points; follow the database package's existing application-export boundary.

The queue read returns run identity/number/status, pinned strategy identity,
whole-run counts, and a bounded page or selected-result neighborhood containing
result IDs, rank, candidacy identity/state and disposition. It never returns
every profile. A separate detail read returns only the selected snapshot,
observation time, exact evaluation and criterion evidence.

Keep these outcomes explicit: invalid request, forbidden/not found, run not
finished, empty run, no reviewable candidates, no pending candidates, selected
result no longer reviewable, missing/unsupported profile detail, and read
unavailable. Queued, running and evaluating use their actual status in the
not-finished state; failed/cancelled runs have no Review entry. A missing
optional photo or school is a field-level gap, not a detail-read failure.

Use independent queue/count and detail result states so a malformed profile or
failed detail query cannot turn run counts into zero or hide Exit/navigation.

### 2. Add protected PostgreSQL reads

Create one additive migration through
`pnpm db:migration:new -- candidate_profile_review_reads`.
Proposed functions are `private.load_candidate_review_queue` and
`private.load_candidate_review_detail`; finalize signatures with their typed
ports. The queue can return a small rank-keyed window around an explicitly
selected result, enabling Previous/Next without loading full-run profiles.

Both functions must:

- Verify the active Member/auth-user pair and reuse the repository's Company
  and Role read-access rules. Do not invent owner-only permissions. Preserve
  archived-Role history where existing Role reads permit it; it grants no
  decision capability.
- Verify the exact Role → run → result association, the run's source and pinned
  strategy, and result → candidacy/person/snapshot relationships. An ID from a
  different Role or run is never substituted with a valid default.
- Return queue targets only for completed runs, historically `eligible`
  results linked to the same Role's still-`surfaced` candidacy, with `pending`
  disposition and no current Company suppression. Skipped counts are exposed,
  but the revisit pass is PRO-268. Preserve historical eligibility/disposition
  when lifecycle or suppression makes a row unavailable now.
- Order by `(match_rank, result_id)` and navigate over the whole run. Use
  existing `(sourcing_run_id, match_rank)` indexing first; ranks are already
  unique per run. Add an index only if query-plan evidence warrants it.
- Compute counts before pagination and without parsing/joining profile detail:
  stored results, pending reviewable, approved, rejected, skipped and excluded
  or no-longer-actionable rows. Keep current readiness separate from historical
  approval counts; zero pending must not imply that everybody was approved.
- Load `result.profile_snapshot_id`, including its stored schema version and
  `observed_at`. Never fall back to a Person's or Candidacy's current snapshot.
- Select scoring only when result, strategy, profile, Role and person match.
  F13 currently writes one evaluation per result/strategy; unexpected duplicate
  evaluations must yield an explicit inconsistent-evidence state rather than
  fan out the card or arbitrarily combine criteria. Criteria come from the
  selected evaluation and pinned strategy, not the currently edited strategy.

Follow existing private-function ownership, empty `search_path`, qualified SQL,
explicit EXECUTE grants to `provena_web`, and revoked default/public/browser
role access. Tables stay default-deny. This matches the existing protected-read
architecture and [Supabase's function-security guidance](https://supabase.com/docs/guides/database/functions).

Add `packages/database/src/candidate-review-repository.ts`, runtime validation
of inputs/results, and composition in `packages/database/src/client.ts`.
No profile payload or name should appear in errors or read diagnostics.

### 3. Pin the sourcing and review navigation

Use `/roles/[roleId]/review?run=<runId>&candidate=<resultId>`; `candidate`
identifies a **sourcing result**, not a Person or Candidacy. Validate Role and
query UUIDs, including duplicate/malformed parameters, on the server.

Add an explicitly run-scoped results read, proposed
`private.load_sourcing_run_results_for_run_page`, with the same protected
association checks. Retain the old results function's signature/return contract
for compatible older callers. Extend the application loader and web projection
to accept an optional run, include result identity/disposition, and select the
new read for updated callers. Its optional run parameter retains the current
newest-run table behavior when absent; an invalid explicit run never falls back
to newest. Keep the legacy function for older callers, without requiring the
new application decoder to accept two different row shapes.

Update the Sourcing route, `sourcing-results-data.ts`,
`sourcing-results-view-model.ts` and `sourcing-results.tsx`:

- Load review counts for the **run the table actually selected**, independently
  of profile detail. Show the Review entry beneath the results/pagination only
  when that run is complete and has reviewable candidates. An incomplete
  judgement pass does not block a completed run.
- Display a truthful not-finished, empty, excluded-only or unavailable state
  where appropriate. If a newer queued/running run exists while an older
  completed table is displayed, the entry clearly belongs to the older run.
- Carry `run` through pagination and Exit links. Exit returns to
  `/roles/[roleId]/sourcing?run=<runId>`; a historical table identifies its run
  even though the strategy/Run controls above still concern current strategy.
- Have the Review link pin the first pending result from the whole-run read,
  regardless of the visible table page. Previous/Next links update `candidate`
  while preserving `run`; Back/Forward and reload use those identities.
- A valid run-only URL resolves the first pending result and canonicalizes the
  URL. A bare `/review` redirects to Sourcing to select a completed run. An
  invalid or mismatched explicit selection is refused, and a now-ineligible
  selection is explained with a link to the next eligible result.

Do not add an unfinished-runs dashboard or durable resume cursor here; PRO-268
owns those. A bookmarked explicit historical run remains readable now.

### 4. Replace the fixture screen with the saved-profile card

Add `candidate-review-data.ts` and `candidate-review-view-model.ts` beside the
existing Role feature loaders. Keep the route thin and separate queue/count and profile-detail failure states.
The server loader reads the queue first and keeps its result when detail fails. Reuse the existing
full-page shell, Card, Avatar/Image/Fallback, Badge, Alert, Empty and Skeleton.
Remove fixture people, fake progress, sample criteria, bulk table/dialogs and
local decision handlers from `review-screen.tsx`.

The card presents:

- Header: saved name, photo or initials, headline, location, current role
  summary and a safe stored LinkedIn profile link opening in a new tab.
- Current work: every stored current position, with no merging of concurrent
  jobs. Past experience: every stored role, including separate promotions,
  sorted deterministically with undated entries retained.
- Dates: render year/month precision as stored. Current means current **when
  observed**, not verified current today. If durations are displayed, use the
  domain partial-date helpers and snapshot observation time, preserving bounds
  or approximate labels instead of inventing exact dates or today's tenure.
- Education: schools and available attendance dates. Use localized missing-data
  copy for absent history; no invented degrees, descriptions or company logos.
- Match evidence: stored score and optional tier/reason; deterministic signal
  evidence and model assessments labelled separately. Keep `partial`, `missed`,
  `unknown` and unavailable distinct. Signal-only runs do not imply a tier;
  failed judgement does not imply poor fit. Do not present model explanations
  as provider facts or manufacture citations from empty evidence JSON.
- Provenance: snapshot observation time, run number and pinned strategy version.
  State that this is saved search data rather than a complete current profile.

Decode legacy v1 and current v2 snapshots using an allow-list, with nullable
missing fields and validated partial dates. Validate LinkedIn URLs using the
existing domain normalizer and permit safe HTTPS photo URLs only. Render text
and structured elements, never raw profile HTML. Use direct browser image
loading through the existing Avatar primitive with fallback on failure; no new
server image proxy or provider fetch. Unsupported schema versions remain an
explicit detail state, not permission to use a newer snapshot.

Put all visible/accessibility copy in `apps/web/messages/en.json`, using current
semantic colour and typography tokens. Focus the candidate heading after
profile navigation and announce position changes without treating them as
saved decisions. Keep full keyboard operation and reflow at 320px; long names,
companies and missing-data messages must not force horizontal scrolling.

### 5. Prove the contract at each boundary

| Layer                        | Required coverage                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| pgTAP                        | Inactive/mismatched actor; forbidden runtime roles; cross-Role and mismatched run/result/profile/strategy; completed versus queued/running/evaluating/failed; empty and excluded-only runs; current suppression and changed candidacy state; more than fifty results with rank gaps; whole-run counts; exact snapshot/evaluation after a newer run; no writes from reads.                                      |
| Application/database adapter | Runtime-invalid UUIDs, cursors and database envelopes; typed outcomes; bounded decoding of v1/v2 profiles; null score/tier and partial judgement; duplicate/mismatched evaluation handling; invalid URLs, malformed optional dates and unsupported versions.                                                                                                                                                   |
| Web unit/route               | Correct pinned URLs; first result independent of visible table page; queue survives detail failure; concurrent jobs, promotions, missing schools/photos/dates; no fixture decision/bulk controls; safe links and localization.                                                                                                                                                                                 |
| Playwright                   | Create synthetic persisted runs via existing sourcing test helpers; open Review from results; navigate beyond row fifty in final rank order; reload/Back/Forward; complete a newer run and verify the old result/profile remains selected; Exit and pagination stay pinned; completed partially scored run; image success/failure/missing states; keyboard focus, accessibility scan and 320px/desktop reflow. |

Add focused tests beside the new application/repository/view-model modules and
`apps/web/e2e/candidate-review.spec.ts`. Extend
`apps/web/e2e/sourcing-fixture.ts` for photos, schools, location and exact
snapshot/evaluation IDs. The fixture checksum now covers the complete synthetic stored profile so the
changed-profile regression creates two distinct snapshots.
Intercept synthetic image requests in browser tests instead of depending on a
remote image host.

Update the existing review expectations in `apps/web/e2e/app.spec.ts` and
`apps/web/e2e/roles-dashboard.spec.ts`, plus existing results adapter/view-model
tests affected by the added identity or run parameter. Preserve unrelated
Sourcing coverage.

### 6. Compatibility, documentation and release

Update schema revision/compatibility metadata and tests. The new web build
requires the new functions, so raise its minimum revision and the known schema
head. Preserve the existing database minimum-runtime floor and worker minimum
for an additive, backward-compatible migration. Check backup classification,
grant verification and Prisma drift; no new tables or stored data are expected,
so avoid unnecessary Prisma model or backup-policy changes.

Amend PRD V1-SCR-7's explicit “no Review Queue hop” statement and qualify
V1-SCR-8's currently unavailable actions. Update README/AGENTS current-boundary
statements to say persisted profile browsing is available while decision
commands remain future work. The issue intentionally changes the old entry
contract; it does not activate the PRD's bulk actions or paid enrichment.

Apply the additive migration before deploying the web build. No feature flag,
worker deployment, backfill or provider enablement is required by this slice.
For recovery, retain the migration; fix the read/UI forward or withdraw the
new entry. Do not describe a web rollback that restores the old fake decision
controls as a safe product state.

## Validation and completion evidence

Use repository Node `24.19.0` and pnpm `11.24.0`. Run focused application,
database adapter and web tests during implementation. Before handoff run:

1. `pnpm check:foundation` — includes `pnpm check`, pgTAP, migration/drift,
   database access, recovery and workflow integration validation.
2. `pnpm local:setup` — restore the required local runtime provisioning.
3. `pnpm test:e2e` — all required browser lanes, including the new profile
   journey and affected existing tests; inspect desktop and narrow states.

Serialize the disposable database resets and fixed-port suites with other work.

Local implementation evidence on 2026-09-21:

- `pnpm check` passed within the foundation run: formatting, lint, architecture,
  typechecks, workspace tests and both production builds.
- The focused database adapter suites passed 69 tests. The focused web
  view-model/component and independent-loader suites passed 9 tests.
- `pnpm db:test` passed 111 files and 5,465 assertions, including 23 protected
  candidate-review read assertions. Schema drift, initial foundation/concurrency
  checks, Sending observation concurrency and backup recovery also passed.
- Final `pnpm local:setup` passed. The user's local Supabase configuration was
  restored byte-for-byte, retaining its pre-existing skip-worktree flag.
- Full `pnpm check:foundation` could not finish its workflow-runtime phase:
  an unrelated existing Inngest process owns required ports 8288/8289. The
  required `pnpm test:e2e` port preflight also refused that environment.
  The process was preserved and neither ownership guard was bypassed. Final
  integration, enrollment/Triage acceptance and browser evidence must come from
  the clean current-head `CI` and `Database` workflows recorded in the PR.
- [Before/after visual evidence](pro-265-visuals/README.md) uses explicit
  synthetic standalone component renders. Desktop and 320px after captures were
  inspected with zero document overflow; they are not persisted-browser proof.

The PR records the final current-head workflow results without changing this
historical local-validation record.

Done means every PRO-265 acceptance criterion is evidenced, the profile remains
bound to its run after newer sourcing work, counts survive detail failure, and
the activated screen contains only working read/navigation controls. Handoff
to PRO-266 includes the protected queue/detail contracts, evidence identities
and refusal states that its durable approval command must recheck.
